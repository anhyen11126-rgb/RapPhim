const dateTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export const formatBookingDate = (value) => {
  if (!value || !Number.isFinite(+new Date(value))) return '—';
  return dateTime.format(new Date(value)).replace(',', '');
};

export const orderLabels = {
  PAID: 'Đã thanh toán',
  PENDING: 'Chờ thanh toán',
  CANCELLED: 'Đã hủy',
  EXCHANGED: 'Đã đổi suất',
};

export const paymentLabels = {
  SIMULATED: 'Mô phỏng',
  VERIFIED: 'Đã xác minh',
  SANDBOX: 'Môi trường thử nghiệm',
  PENDING: 'Chờ thanh toán',
  FAILED: 'Thất bại',
  LEGACY_UNVERIFIED: 'Chưa đối soát',
};

export const paymentMethods = {
  MOMO: 'MoMo', VNPAY: 'VNPay', CASH: 'Tiền mặt', ATM: 'Thẻ ATM', VISA: 'Thẻ Visa',
};
