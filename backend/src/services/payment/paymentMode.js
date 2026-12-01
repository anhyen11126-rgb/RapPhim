import mongoose from 'mongoose';
import { permitsSimulatedCheckout } from '../bookingPolicy.js';
import { sandboxAvailable } from './vnpay.js';

export function checkoutMode() {
  if (sandboxAvailable()) return 'SANDBOX';
  if (permitsSimulatedCheckout(mongoose.connection.name)) return 'SIMULATED';
  return null;
}

export function simulatePayment(amount) {
  if (checkoutMode() !== 'SIMULATED' || !Number.isSafeInteger(amount) || amount < 0) {
    throw new Error('Simulated payment unavailable');
  }
  if (process.env.SIMULATED_PAYMENT_OUTCOME === 'declined') {
    const error = new Error('Thanh toán mô phỏng bị từ chối. Ghế chưa được đặt.');
    error.code = 'SIMULATED_PAYMENT_DECLINED';
    throw error;
  }
  return { paymentMode: 'SIMULATED', paymentStatus: 'SIMULATED' };
}
