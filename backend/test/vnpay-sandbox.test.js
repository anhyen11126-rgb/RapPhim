import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import Booking from '../src/models/Booking.js';
import AdminUser from '../src/models/AdminUser.js';
import Cinema from '../src/models/Cinema.js';
import Concession from '../src/models/Concession.js';
import Movie from '../src/models/Movie.js';
import Room from '../src/models/Room.js';
import Showtime from '../src/models/Showtime.js';
import ShowtimeSeat from '../src/models/ShowtimeSeat.js';
import User from '../src/models/User.js';
import BookingPolicyConfig, { POLICY_ID } from '../src/models/BookingPolicyConfig.js';
import PaymentIntent from '../src/models/PaymentIntent.js';
import Promotion from '../src/models/Promotion.js';
import PaymentRefund from '../src/models/PaymentRefund.js';
import bookingRoutes from '../src/routes/bookingRoutes.js';
import vnpayRoutes from '../src/routes/vnpayRoutes.js';
import { processSandboxPayments, reconcileOne, settleRefund } from '../src/services/payment/sandboxBooking.js';
import { sandboxAvailable } from '../src/services/payment/vnpay.js';
import { businessDate, nextBusinessMonth } from '../src/services/bookingPolicy.js';
import { buildStandard88SeatTemplates } from '../src/utils/roomLayoutConfig.js';

let mongo, server, url, user, rival, admin, room, movie;
const http = globalThis.fetch;
const merchant = 'TEST0001';
const secret = 'isolated-fixture-not-a-vnpay-key';
const sign = value => createHmac('sha512', secret).update(value).digest('hex');
const auth = account => 'Bearer ' + jwt.sign({ id: String(account._id) }, process.env.JWT_SECRET);

before(async () => {
  Object.assign(process.env, {
    DB_MODE: 'SANDBOX', PAYMENT_PROVIDER: 'vnpay', PAYMENT_MODE: 'sandbox', VNP_TMN_CODE: merchant,
    VNP_HASH_SECRET: secret, VNP_RETURN_URL: 'https://example.invalid/api/payments/vnpay/return',
    VNP_IPN_URL: 'https://example.invalid/api/payments/vnpay/ipn', VNP_FRONTEND_RETURN_URL: 'https://example.invalid/checkout',
    JWT_SECRET: 'sandbox-fixture-jwt',
  });
  delete process.env.VNP_PAYMENT_URL;
  delete process.env.VNP_API_URL;
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri('movietix_sandbox_db'));
  assert.equal(mongoose.connection.name, 'movietix_sandbox_db');
  await Promise.all([PaymentIntent.init(), PaymentRefund.init(), Booking.init(), ShowtimeSeat.init()]);
  [user, rival] = await User.create([
    { name: 'Sandbox A', email: 'sandbox-a@example.invalid', phone: '0900000011', password: 'test-hash' },
    { name: 'Sandbox B', email: 'sandbox-b@example.invalid', phone: '0900000012', password: 'test-hash' },
  ]);
  admin = await AdminUser.create({ name: 'Sandbox Admin', email: 'sandbox-admin@example.invalid', password: 'test-hash' });
  const cinema = await Cinema.create({ name: 'Isolated cinema', address: 'Isolated address' });
  room = await Room.create({ cinemaId: cinema._id, name: 'Isolated IMAX', roomType: 'IMAX Laser' });
  movie = await Movie.create({ title: 'Sandbox feature', posterUrl: '/test.jpg', genre: 'test', duration: 90, releaseDate: null });
  const app = express().use(express.json()).use('/bookings', bookingRoutes).use('/payments/vnpay', vnpayRoutes);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

beforeEach(t => {
  const month = nextBusinessMonth(businessDate(new Date()).slice(0, 7));
  t.mock.timers.enable({ apis: ['Date'], now: new Date(month + '-01T09:00:00+07:00') });
});

async function createSlot(startTime = new Date(Date.now() + 2 * 86400000)) {
  const slot = await Showtime.create({ movieId: movie._id, cinemaId: room.cinemaId, roomId: room._id,
    roomName: room.name, startTime, price: 100000 });
  await ShowtimeSeat.insertMany(buildStandard88SeatTemplates().map(seat => ({
    ...seat, showtimeId: slot._id, roomId: room._id, status: 'AVAILABLE',
  })));
  return slot;
}
async function start(slot, account = user, key = randomUUID(), combos = [], voucherCode) {
  const response = await http(url + '/bookings/checkout', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: auth(account), 'Idempotency-Key': key },
    body: JSON.stringify({ showtimeId: slot.id, seatNumbers: ['A1'], customerName: account.name,
      customerPhone: account.phone, paymentMethod: 'VNPAY', combos, voucherCode }),
  });
  if (response.status !== 202) return { code: response.status };
  const { payment } = await response.json();
  assert.equal(new URL(payment.paymentUrl).hostname, 'sandbox.vnpayment.vn');
  assert.equal(new URL(payment.paymentUrl).searchParams.get('vnp_Version'), '2.1.0');
  return PaymentIntent.findOne({ reference: payment.reference });
}
function callback(intent, transaction, overrides = {}) {
  const values = {
    vnp_TmnCode: merchant, vnp_TxnRef: intent.reference, vnp_Amount: String(intent.amount * 100),
    vnp_TransactionNo: transaction, vnp_ResponseCode: '00', vnp_TransactionStatus: '00', ...overrides,
  };
  const params = new URLSearchParams(Object.entries(values).sort(([a], [b]) => a.localeCompare(b)));
  params.set('vnp_SecureHash', sign(params.toString()));
  return params;
}
const ipn = params => http(url + '/payments/vnpay/ipn?' + params).then(response => response.json());

test('Sandbox voucher is consumed only once on issuance and exhausted rival enters refund queue', async () => {
  const voucher = await Promotion.create({ type: 'VOUCHER', code: 'SBX16C', discountValue: '10K', expiryDate: '31/12/2099', usageLimit: 1 });
  const a = await start(await createSlot(), user, randomUUID(), [], voucher.code);
  const b = await start(await createSlot(), rival, randomUUID(), [], voucher.code);
  assert.equal((await Promotion.findById(voucher.id)).usedCount, 0);
  await ipn(callback(a, '1601'));
  await ipn(callback(a, '1601'));
  await ipn(callback(b, '1602'));
  assert.equal((await PaymentIntent.findById(a.id)).status, 'ISSUED');
  assert.equal((await PaymentIntent.findById(b.id)).status, 'REFUND_REQUIRED');
  const status = await http(url + '/payments/vnpay/intents/' + b.reference, { headers: { Authorization: auth(rival) } });
  assert.match((await status.json()).voucherFailureMessage, /hết lượt/);
  assert.equal((await Promotion.findById(voucher.id)).usedCount, 1);
  assert.equal(await Booking.countDocuments({ paymentIntentId: b.id }), 0);
  assert.equal((await PaymentRefund.findOne({ intentId: b.id })).amount, b.amount);
  await PaymentRefund.deleteMany({ intentId: b.id });
});

test('GĐ18 late verified payment after a limit edit issues no ticket and queues one refund', async t => {
  const { editVoucherLimits } = await import('../src/services/voucherUsage.js');
  const voucher = await Promotion.create({ type: 'VOUCHER', code: 'LATE18', discountValue: '10K', usageLimit: 1, expiryDate: '31/12/2099' });
  const slot = await createSlot();
  const key = randomUUID();
  const intent = await start(slot, user, key, [], voucher.code);
  assert.equal((await start(slot, user, key, [], voucher.code)).id, intent.id);
  await mongoose.connection.transaction(session => editVoucherLimits(voucher.id, { usageLimit: 0 }, session));
  t.mock.timers.setTime(+intent.expiresAt + 1000);
  const retry = await start(slot, user, key, [], voucher.code);
  assert.equal(retry.code, 409);
  await Promise.all([ipn(callback(intent, '1801')), ipn(callback(intent, '1801'))]);
  assert.equal((await PaymentIntent.findById(intent.id)).status, 'REFUND_REQUIRED');
  const refunds = await PaymentRefund.find({ intentId: intent.id });
  assert.equal(refunds.length, 1);
  assert.equal(refunds[0].amount, intent.amount);
  assert.equal(await Booking.countDocuments({ paymentIntentId: intent._id }), 0);
  assert.equal((await Promotion.findById(voucher.id)).usedCount, 0);
  await PaymentRefund.deleteMany({ intentId: intent.id });
});

test('Sandbox claims combo stock only after verification and refunds a paid order with no stock', async () => {
  const item = await Concession.create({ name: 'Sandbox stock fixture', price: 40000, stock: 1 });
  const firstSlot = await createSlot();
  const secondSlot = await createSlot();
  const combos = [{ id: item.id, quantity: 1 }];
  const winner = await start(firstSlot, user, randomUUID(), combos);
  const rivalIntent = await start(secondSlot, rival, randomUUID(), combos);
  assert.equal((await Concession.findById(item.id)).stock, 1);
  await ipn(callback(winner, '901'));
  assert.equal((await PaymentIntent.findById(winner.id)).status, 'ISSUED');
  assert.equal((await Concession.findById(item.id)).stock, 0);
  await ipn(callback(rivalIntent, '902'));
  assert.equal((await PaymentIntent.findById(rivalIntent.id)).status, 'REFUND_REQUIRED');
  assert.equal(await Booking.countDocuments({ showtimeId: secondSlot.id }), 0);
  assert.equal((await PaymentRefund.findOne({ intentId: rivalIntent.id })).amount, rivalIntent.amount);
  await PaymentRefund.deleteMany({ intentId: rivalIntent.id });
});

test('PAY-01/05/06/07/08/09/10/12/17/20: signed callbacks, no holds, concurrency and verified issuance', async () => {
  const slot = await createSlot();
  const key = randomUUID();
  const first = await start(slot, user, key);
  assert.equal((await start(slot, user, key)).id, first.id);
  const second = await start(slot, rival);
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 0);
  assert.equal((await ShowtimeSeat.findOne({ showtimeId: slot._id, seatNumber: 'A1' })).status, 'AVAILABLE');
  const signed = callback(first, '101');
  const forged = new URLSearchParams(signed);
  forged.set('vnp_SecureHash', '0'.repeat(128));
  assert.equal((await ipn(forged)).RspCode, '97');
  assert.equal((await ipn(callback(first, '101', { vnp_Amount: '100' }))).RspCode, '04');
  for (const params of [forged, signed]) {
    const response = await http(url + '/payments/vnpay/return?' + params, { redirect: 'manual' });
    assert.equal(response.status, 303);
    assert.equal(new URL(response.headers.get('location')).searchParams.has('payment'), params === signed);
    assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 0);
  }
  await Promise.all([ipn(signed), ipn(callback(second, '102'))]);
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 1);
  assert.equal(await PaymentRefund.countDocuments({ status: 'REFUND_PENDING' }), 1);
  const winner = await Booking.findOne({ showtimeId: slot._id });
  assert.match(winner.qrToken, /^SBX-/);
  assert.equal(winner.paymentStatus, 'SANDBOX');
  assert.ok(['02', '00'].includes((await ipn(signed)).RspCode));
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 1);
  const beyondSalesWindow = await createSlot(new Date(Date.now() + 73 * 3600000));
  assert.equal((await start(beyondSalesWindow)).code, 400);
  const nextMonth = nextBusinessMonth(businessDate(new Date()).slice(0, 7));
  assert.equal((await start(await createSlot(new Date(nextMonth + '-01T08:00:00+07:00')))).code, 400);
});

test('PAY-03/04/11/16: failed and cancelled callbacks, recover after checkout write abort using signed QueryDR fixture', async t => {
  const slot = await createSlot();
  const rejected = await start(slot);
  const cancelled = await start(slot);
  await ipn(callback(rejected, '201', { vnp_ResponseCode: '12', vnp_TransactionStatus: '02' }));
  await ipn(callback(cancelled, '202', { vnp_ResponseCode: '24', vnp_TransactionStatus: '02' }));
  assert.equal((await PaymentIntent.findById(rejected.id)).status, 'FAILED');
  assert.equal((await PaymentIntent.findById(cancelled.id)).status, 'CANCELLED');
  const paid = await start(slot);
  const stub = t.mock.method(Booking, 'create', async () => { throw new Error('Isolated write failure'); });
  await ipn(callback(paid, '203'));
  stub.mock.restore();
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 0);
  assert.equal((await ShowtimeSeat.findOne({ showtimeId: slot._id, seatNumber: 'A1' })).status, 'AVAILABLE');
  assert.equal((await PaymentIntent.findById(paid.id)).status, 'PAID');
  await reconcileOne(await PaymentIntent.findById(paid.id));
  assert.equal(await Booking.countDocuments({ showtimeId: slot._id }), 1);
  const querySlot = await createSlot();
  const queryIntent = await start(querySlot);
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const input = JSON.parse(options.body);
    assert.equal(input.vnp_Command, 'querydr');
    return gatewayFixture(queryIntent, 'querydr', '204', '01', '00');
  });
  await reconcileOne(queryIntent);
  assert.equal((await PaymentIntent.findById(queryIntent.id)).status, 'ISSUED');
});

function gatewayFixture(intent, command, transactionNo, type, status, amount = intent.amount) {
  const fields = ['ResponseId', 'Command', 'ResponseCode', 'Message', 'TmnCode', 'TxnRef', 'Amount', 'BankCode',
    'PayDate', 'TransactionNo', 'TransactionType', 'TransactionStatus', 'OrderInfo'];
  const values = ['fixed', command, '00', 'fixture', merchant, intent.reference, amount * 100, 'NCB',
    '20261215120000', transactionNo, type, status, 'fixture'];
  const data = Object.fromEntries(fields.map((key, index) => ['vnp_' + key, values[index]]));
  data.vnp_SecureHash = sign([...values, ...(command === 'querydr' ? ['', ''] : [])].join('|'));
  return new Response(JSON.stringify(data));
}

test('PAY-13/14/15/18/19/22: sandbox refund outbox, signed acknowledgement stays pending, no live mode', async t => {
  const slot = await createSlot();
  const intent = await start(slot);
  await ipn(callback(intent, '401'));
  const booking = await Booking.findOne({ showtimeId: slot._id });
  const cancel = await http(url + '/bookings/' + booking.id + '/cancel', { method: 'POST', headers: { Authorization: auth(user) } });
  assert.equal(cancel.status, 200);
  const refund = await PaymentRefund.findOne({ bookingId: booking._id });
  assert.equal(refund.status, 'REFUND_PENDING');
  let sends = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    sends++;
    return gatewayFixture(intent, 'refund', '501', '02', '05');
  });
  await Promise.all([settleRefund(refund), settleRefund(refund)]);
  assert.equal(sends, 1);
  assert.equal((await PaymentRefund.findById(refund.id)).status, 'REFUND_PROCESSING');
  assert.equal((await Booking.findById(booking.id)).refundStatus, 'PENDING');
  t.mock.reset();
  t.mock.method(globalThis, 'fetch', async () => gatewayFixture(intent, 'querydr', '501', '02', '00'));
  await reconcileOne(await PaymentIntent.findById(intent.id));
  assert.equal((await PaymentRefund.findById(refund.id)).status, 'REFUNDED');
  assert.equal((await Booking.findById(booking.id)).refundStatus, 'REFUNDED');
  process.env.DB_MODE = 'LIVE';
  try {
    assert.equal(sandboxAvailable(), false);
    await processSandboxPayments();
    assert.equal((await http(url + '/payments/vnpay/ipn?' + callback(intent, '401'))).status, 503);
    const scan = await http(url + '/bookings/check-in', {
      method: 'POST', headers: { Authorization: auth(admin), 'Content-Type': 'application/json' },
      body: JSON.stringify({ qrToken: booking.qrToken }),
    });
    assert.equal(scan.status, 403);
  } finally { process.env.DB_MODE = 'SANDBOX'; }
});


test('verified VNPay preserves the intent policy through an Admin configuration change', async () => {
  const slot = await createSlot();
  const key = randomUUID();
  const intent = await start(slot, user, key);
  assert.equal(intent.ticket.policySnapshot.salesLeadHours, 72);
  assert.equal(intent.ticket.policySnapshot.cancelCutoffHours, 24);
  await BookingPolicyConfig.create({
    _id: POLICY_ID, version: 1, salesLeadHours: 24, cancelCutoffHours: 6, exchangeCutoffHours: 12,
  });
  try {
    assert.equal((await start(slot, user, key)).reference, intent.reference);
    const payload = callback(intent, '799001');
    await ipn(payload);
    await ipn(payload);
    const issued = await Booking.findOne({ paymentIntentId: intent._id }).lean();
    assert.equal(await Booking.countDocuments({ paymentIntentId: intent._id }), 1);
    assert.deepEqual(issued.policySnapshot, intent.ticket.policySnapshot);
    assert.equal(issued.paymentStatus, 'SANDBOX');
  } finally {
    await BookingPolicyConfig.deleteOne({ _id: POLICY_ID });
  }
});


test('a verified pre-policy intent keeps the legacy month rule and issues without a policy snapshot', async () => {
  const slot = await createSlot();
  const intent = await start(slot, user);
  await PaymentIntent.updateOne({ _id: intent._id }, { $unset: { 'ticket.policySnapshot': 1 } });
  await ipn(callback(intent, '799002'));
  const issued = await Booking.findOne({ paymentIntentId: intent._id }).lean();
  assert.equal(issued.paymentStatus, 'SANDBOX');
  assert.equal(issued.policySnapshot, undefined);
});
