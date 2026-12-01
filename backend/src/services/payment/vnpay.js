import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import mongoose from 'mongoose';

export const SANDBOX_DB = 'movietix_sandbox_db';
const payUrl = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
const apiUrl = 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction';
export const reference = () => randomBytes(15).toString('hex');

export function sandboxConfigured() {
  return process.env.DB_MODE === 'SANDBOX' && process.env.PAYMENT_PROVIDER === 'vnpay'
    && process.env.PAYMENT_MODE === 'sandbox' && /^[A-Za-z0-9]{8}$/.test(process.env.VNP_TMN_CODE || '')
    && Boolean(process.env.VNP_HASH_SECRET && process.env.VNP_RETURN_URL && process.env.VNP_IPN_URL
      && process.env.VNP_FRONTEND_RETURN_URL)
    && (!process.env.VNP_PAYMENT_URL || process.env.VNP_PAYMENT_URL === payUrl)
    && (!process.env.VNP_API_URL || process.env.VNP_API_URL === apiUrl);
}
export const sandboxAvailable = () => mongoose.connection.name === SANDBOX_DB && sandboxConfigured();
export function requireSandbox() {
  if (!sandboxAvailable()) throw new Error('Sandbox unavailable');
}
export const gatewayDate = (value = Date.now()) => new Date(+value + 7 * 3600000).toISOString().slice(0, 19).replace(/\D/g, '');
const sign = input => createHmac('sha512', process.env.VNP_HASH_SECRET).update(input).digest('hex');
const encode = value => encodeURIComponent(value).replace(/%20/g, '+');
const canonical = params => Object.keys(params).sort().map(key => encode(key) + '=' + encode(params[key])).join('&');
const matches = (input, hash) => typeof hash === 'string' && /^[a-f\d]{128}$/i.test(hash)
  && timingSafeEqual(Buffer.from(sign(input), 'hex'), Buffer.from(hash, 'hex'));
export const gatewayIp = ip => {
  const value = String(ip || '').replace(/^::ffff:/, '');
  return isIP(value) ? value : '127.0.0.1';
};
export function paymentUrl(intent, ip) {
  requireSandbox();
  const params = {
    vnp_Version: '2.1.0', vnp_Command: 'pay', vnp_TmnCode: intent.merchant,
    vnp_Amount: intent.amount * 100, vnp_CurrCode: 'VND', vnp_TxnRef: intent.reference,
    vnp_OrderInfo: 'Davenor ' + intent.reference, vnp_OrderType: 'other', vnp_Locale: 'vn',
    vnp_ReturnUrl: process.env.VNP_RETURN_URL, vnp_IpAddr: gatewayIp(ip),
    vnp_CreateDate: intent.gatewayDate, vnp_ExpireDate: gatewayDate(intent.expiresAt),
  };
  const input = canonical(params);
  return payUrl + '?' + input + '&vnp_SecureHash=' + sign(input);
}
export function verifyCallback(params) {
  requireSandbox();
  const fields = {};
  for (const [key, value] of Object.entries(params)) {
    if (!key.startsWith('vnp_') || typeof value !== 'string') return false;
    if (!['vnp_SecureHash', 'vnp_SecureHashType'].includes(key)) fields[key] = value;
  }
  return matches(canonical(fields), params.vnp_SecureHash);
}
const responseFields = [
  'ResponseId', 'Command', 'ResponseCode', 'Message', 'TmnCode', 'TxnRef', 'Amount', 'BankCode',
  'PayDate', 'TransactionNo', 'TransactionType', 'TransactionStatus', 'OrderInfo',
];
const join = (body, fields) => fields.map(key => body['vnp_' + key] ?? '').join('|');
export async function merchantRequest(intent, refund) {
  requireSandbox();
  if (intent.merchant !== process.env.VNP_TMN_CODE) throw new Error('Merchant changed');
  const command = refund ? 'refund' : 'querydr';
  const body = {
    vnp_RequestId: refund?.requestId || reference(), vnp_Version: '2.1.0', vnp_Command: command,
    vnp_TmnCode: intent.merchant, vnp_TxnRef: intent.reference, vnp_TransactionDate: intent.gatewayDate,
    vnp_CreateDate: gatewayDate(), vnp_IpAddr: gatewayIp(process.env.VNP_SERVER_IP),
    vnp_OrderInfo: (refund ? 'Refund ' : 'Query ') + intent.reference,
  };
  const prefix = ['RequestId', 'Version', 'Command', 'TmnCode'];
  const suffix = ['CreateDate', 'IpAddr', 'OrderInfo'];
  let fields = [...prefix, 'TxnRef', 'TransactionDate', ...suffix];
  if (refund) {
    Object.assign(body, {
      vnp_TransactionType: refund.amount === intent.amount ? '02' : '03',
      vnp_Amount: refund.amount * 100, vnp_TransactionNo: intent.transactionNo,
      vnp_CreateBy: 'Davenor',
    });
    fields = [...prefix, 'TransactionType', 'TxnRef', 'Amount', 'TransactionNo', 'TransactionDate', 'CreateBy', ...suffix];
  }
  body.vnp_SecureHash = sign(join(body, fields));
  const response = await fetch(apiUrl, {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error('Gateway HTTP error');
  const result = await response.json();
  const signedFields = refund ? responseFields : [...responseFields, 'PromotionCode', 'PromotionAmount'];
  if (!matches(join(result, signedFields), result.vnp_SecureHash)
    || result.vnp_Command !== command || result.vnp_TmnCode !== intent.merchant
    || result.vnp_TxnRef !== intent.reference) throw new Error('Unverified gateway response');
  return result;
}
