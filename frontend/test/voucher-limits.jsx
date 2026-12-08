import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import PromotionManagePage from '../src/pages/admin/PromotionManagePage';
import CheckoutPage from '../src/pages/client/CheckoutPage';
import api from '../src/services/api';

const check = (ok, label) => { if (!ok) throw new Error(label); };
const until = async predicate => {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for component');
};
const button = label => [...document.querySelectorAll('button')].find(b => b.textContent.includes(label));
const set = (input, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
const campaign = { id: 'fixture', type: 'VOUCHER', code: 'DAVENOR20', isActive: true,
  usageLimit: 100, perUserLimit: 1, usedCount: 85, remainingUses: 15 };
const writes = [];
const alerts = [];
api.defaults.adapter = async config => {
  const response = data => ({ data, status: 200, headers: {}, config });
  if (config.url === '/showtimes/slot/seats') return response({
    saleStatus: 'OPEN_FOR_SALE', checkoutMode: 'SIMULATED', checkoutAvailable: true,
    seats: [{ seatNumber: 'A1', status: 'AVAILABLE', price: 100000 }], showtime: { id: 'slot' },
  });
  if (config.url === '/concessions') return response([]);
  if (config.url === '/promotions/apply') return response({ success: true, discountAmount: 20000 });
  if (config.url === '/bookings/checkout') throw { response: { status: 409, data: { code: 'VOUCHER_EXHAUSTED', message: 'Voucher đã hết lượt.' } } };
  if (config.method === 'patch' || config.method === 'post') {
    writes.push({ method: config.method, url: config.url, body: JSON.parse(config.data) });
    if (config.method === 'patch') Object.assign(campaign, { usageLimit: 85, remainingUses: 0 });
  }
  return { data: config.url === '/admin/promotions' ? [campaign] : {}, status: 200, headers: {}, config };
};
window.alert = message => alerts.push(message);
async function run() {
  const root = createRoot(document.getElementById('root'));
  root.render(<MemoryRouter><PromotionManagePage/></MemoryRouter>);
  await until(() => button('Chỉnh hạn mức'));
  check(document.body.textContent.includes('Đã dùng 85 · Còn 15'), 'initial quota');
  button('Chỉnh hạn mức').click();
  await until(() => document.querySelector('form'));
  const fields = document.querySelectorAll('input[type=number]');
  check(fields.length === 2 && fields[0].value === '100' && fields[1].value === '1', 'editable limits');
  set(fields[0], '85');
  set(fields[1], '');
  button('Lưu hạn mức').click();
  await until(() => writes.length === 1 && !document.querySelector('form') && document.body.textContent.includes('Hết lượt'));
  const edit = writes[0];
  check(edit.method === 'patch' && edit.url === '/admin/promotions/fixture/limits', 'edit endpoint');
  check(edit.body.usageLimit === 85 && edit.body.perUserLimit === null && !('usedCount' in edit.body), 'edit payload');
  button('Tạo Mã Ưu Đãi Mới').click();
  await until(() => document.querySelector('form input[required]'));
  const [title, code] = document.querySelectorAll('form input[required]');
  set(title, 'New voucher');
  set(code, 'NEW16C');
  button('Kích hoạt Voucher').click();
  await until(() => writes.length === 2);
  check(writes[1].method === 'post' && writes[1].body.usageLimit === null && writes[1].body.perUserLimit === null, 'create unlimited');
  localStorage.setItem('token', 'fixture');
  root.render(<MemoryRouter key="checkout" initialEntries={[{ pathname: '/checkout', state: { showtimeId: 'slot', selectedSeats: ['A1'] } }]}>
    <Routes><Route path="/checkout" element={<CheckoutPage/>}/></Routes>
  </MemoryRouter>);
  await until(() => button('Thanh toán mô phỏng') && !button('Thanh toán mô phỏng').disabled);
  set(document.querySelector('input[placeholder="Nhập mã giảm giá..."]'), 'DAVENOR20');
  button('Áp dụng').click();
  await until(() => document.body.textContent.includes('Đã giảm với'));
  button('Thanh toán mô phỏng').click();
  await until(() => button('Xác nhận mô phỏng'));
  button('Xác nhận mô phỏng').click();
  await until(() => alerts.some(msg => msg.includes('Voucher đã hết lượt')));
  await until(() => !document.body.textContent.includes('Đã giảm với') && button('Áp dụng'));
}
run().then(() => document.title = 'VOUCHER_PASS').catch(error => document.title = 'FAIL ' + error.message);
