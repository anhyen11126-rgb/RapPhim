import express from 'express';
import { authenticateAdmin, authenticateCustomer } from '../middleware/authMiddleware.js';
import PaymentIntent from '../models/PaymentIntent.js';
import PaymentRefund from '../models/PaymentRefund.js';
import { sandboxAvailable, verifyCallback } from '../services/payment/vnpay.js';
import { reconcileOne, recordGatewayResult } from '../services/payment/sandboxBooking.js';

const router = express.Router();
router.use((_req, res, next) => sandboxAvailable() ? next() : res.sendStatus(503));
const validRef = ref => typeof ref === 'string' && /^[a-f\d]{30}$/.test(ref);

router.get('/ipn', async (req, res) => {
  const reply = RspCode => res.json({ RspCode, Message: ({
    '00': 'Confirm Success', '01': 'Order not found', '02': 'Order already confirmed',
    '04': 'Invalid amount', '97': 'Invalid checksum', '99': 'Unknown error',
  })[RspCode] });
  try {
    if (!verifyCallback(req.query) || req.query.vnp_TmnCode !== process.env.VNP_TMN_CODE) return reply('97');
    if (!validRef(req.query.vnp_TxnRef)) return reply('01');
    const intent = await PaymentIntent.findOne({ reference: req.query.vnp_TxnRef });
    if (!intent) return reply('01');
    if (Number(req.query.vnp_Amount) !== intent.amount * 100) return reply('04');
    if (['ISSUED', 'REFUND_REQUIRED'].includes(intent.status)) return reply('02');
    return reply(await recordGatewayResult(intent, req.query));
  } catch {
    return reply('99');
  }
});

router.get('/return', (req, res) => {
  const target = new URL(process.env.VNP_FRONTEND_RETURN_URL);
  if (verifyCallback(req.query) && req.query.vnp_TmnCode === process.env.VNP_TMN_CODE && validRef(req.query.vnp_TxnRef)) {
    target.searchParams.set('payment', req.query.vnp_TxnRef);
  } else {
    target.searchParams.set('paymentError', '1');
  }
  return res.redirect(303, target.toString());
});

router.get('/intents/:ref', authenticateCustomer, async (req, res) => {
  try {
    const intent = await PaymentIntent.findOne({ reference: req.params.ref, userId: req.user._id }).lean();
    if (!intent) return res.sendStatus(404);
    const refunds = await PaymentRefund.find({ intentId: intent._id }).select('status amount -_id').lean();
    res.set('Cache-Control', 'no-store');
    return res.json({ status: intent.status, paymentMode: intent.mode, refunds,
      voucherFailureMessage: intent.voucherFailureMessage,
      bookingCode: intent.status === 'ISSUED' ? 'SBX-' + intent.reference : undefined });
  } catch {
    return res.sendStatus(503);
  }
});

router.post('/intents/:ref/reconcile', authenticateAdmin, async (req, res) => {
  try {
    const intent = await PaymentIntent.findOne({ reference: req.params.ref });
    if (!intent) return res.sendStatus(404);
    const result = await reconcileOne(intent);
    if (!result) return res.json({ reconciled: true });
    return res.json({ responseCode: result.vnp_ResponseCode, transactionStatus: result.vnp_TransactionStatus,
      transactionType: result.vnp_TransactionType, transactionNo: result.vnp_TransactionNo });
  } catch {
    return res.sendStatus(502);
  }
});
export default router;
