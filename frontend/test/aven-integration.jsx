import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import api from '../src/services/api';
import ChatWidget from '../src/components/chat/ChatWidget';
import SeatSelectionPage from '../src/pages/client/SeatSelectionPage';
import SupportPage from '../src/pages/client/SupportPage';
import MyTicketsPage from '../src/pages/client/MyTicketsPage';
import SupportChatManagePage from '../src/pages/admin/SupportChatManagePage';

// Component fixture only. All application transports return local, synthetic data.
const root = createRoot(document.getElementById('root'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (condition, label) => { if (!condition) throw new Error(label); };
const until = async (predicate, label) => {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await sleep(10);
  }
  throw new Error(label);
};
const content = () => document.getElementById('root').textContent;
const button = label => [...document.querySelectorAll('button')].find(el => el.textContent.includes(label));
const setInput = input => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'fixture');
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
const submit = async () => {
  const input = document.querySelector('form input');
  setInput(input);
  await sleep(10);
  input.form.requestSubmit();
};
const card = (version, seat) => ({
  type: 'BUDGET_PLAN', movie: { title: 'Film ' + version }, showtime: { time: version === 1 ? '18:00' : '19:30' },
  seats: { suggested: [seat] }, combo: { name: 'Combo ' + version },
  totalCostFormatted: version === 1 ? '330.000đ' : '343.000đ', bookingLink: '/booking/seat/slot',
  ctaLabel: 'Chọn ' + seat, disclaimers: ['Kiểm tra giá tại checkout'],
});
const replies = [];
let stream;
let hotline = '1900 0017';
let ticketStatus;
window.fixtureFetch = async (request) => {
  const url = new URL(request.url || request, location.href);
  if (url.pathname.endsWith('/ai/chat')) return (await replies.shift()());
  if (url.pathname.endsWith('/cskh/stream')) return new Response(new ReadableStream({ start(controller) { stream = controller; } }));
  if (url.pathname.endsWith('/cskh/messages')) return Response.json({
    messages: [], status: 'WAITING', updatedAt: '2026-12-08T00:00:00Z',
  });
  return Response.json({});
};
const statuses = ['VERIFIED', 'PENDING', 'LEGACY_UNVERIFIED', 'SIMULATED', 'SANDBOX'];
api.defaults.adapter = async config => {
  let data = {};
  if (config.url.includes('/seats')) data = {
    saleStatus: 'OPEN_FOR_SALE', showtime: { id: 'slot', movie: { title: 'Film 2' } },
    seats: [{ id: 'f2', seatNumber: 'F2', row: 'F', col: 2, type: 'VIP', status: 'BOOKED', price: 100000 }],
  };
  if (config.url === '/cinemas') data = [{ isFlagship: true, hotline }];
  if (config.url === '/support/tickets/lookup') data = {
    ticket: { ticketCode: 'fixture', content: 'Private support request', status: ticketStatus },
  };
  if (config.url === '/support/faqs') data = [];
  if (config.url === '/support/admin/tickets') data = {
    tickets: [{ id: 'staff-ticket', ticketCode: 'FILTER-' + config.params.status, status: 'PROCESSING', category: 'Hỗ trợ' }],
  };
  if (config.url === '/bookings/my-bookings') data = statuses.map((paymentStatus, i) => ({
    id: 't' + i, bookingCode: 'TEST' + i, status: 'PAID', paymentStatus, createdAt: '2026-12-08',
  }));
  return { data, status: 200, config, headers: {} };
};
async function run() {
  localStorage.setItem('token', 'fixture-account-a');
  localStorage.setItem('user', JSON.stringify({ id: 'a', role: 'CUSTOMER' }));
  root.render(<MemoryRouter><ChatWidget/><Routes><Route path="/booking/seat/:showtimeId" element={<SeatSelectionPage/>}/><Route path="*" element={null}/></Routes></MemoryRouter>);
  await until(() => button('AVEN'), 'widget');
  button('AVEN').click();
  await until(() => document.querySelector('form input'), 'chat form');
  for (const [version, seat] of [[1, 'F1'], [2, 'F2']]) {
    replies.push(() => Response.json({ reply: 'Lượt ' + version + ' [Mở suất ' + version + '](/booking/seat/slot)', richCard: card(version, seat) }));
    await submit();
    await until(() => button('Chọn ' + seat), 'current CTA ' + seat);
  }
  for (const label of ['19:30', '343.000đ', 'Combo 2', 'Ghế chưa được giữ', 'Giá tạm tính', 'Thông tin tại thời điểm']) check(content().includes(label), label);
  for (const label of ['330.000đ', 'Combo 1', 'Chọn F1']) check(!content().includes(label), 'old card ' + label);
  check(!button('Mở suất 1') && button('Mở suất 2'), 'inline history CTA');
  button('Chọn F2').click();
  await until(() => content().includes('Ghế [F2] không còn khả dụng'), 'conflict with latest inventory');
  check(document.querySelector('[data-seat-code="F2"]')?.dataset.selected === 'false', 'booked seat excluded from selection');
  window.dispatchEvent(new CustomEvent('openChatWidget', { detail: { mode: 'AI' } }));
  await until(() => document.querySelector('form input'), 'reopen');
  replies.push(() => Response.json({ reply: 'Chính sách mới: 12 giờ • 1900 0017. Thanh toán chưa xác minh. [Nhắn chuyên viên](#live-staff-chat)' }));
  await submit();
  await until(() => content().includes('12 giờ • 1900 0017. Thanh toán chưa xác minh.'), 'policy and payment warning');
  button('Nhắn chuyên viên').click();
  await until(() => content().includes('Chờ tiếp nhận') && stream, 'handoff');
  for (const [status, label, hour] of [['ACTIVE', 'Đã tiếp nhận', '01'], ['RESOLVED', 'Đã giải quyết', '02']]) {
    const updatedAt = '2026-12-08T' + hour + ':00:00Z';
    const event = { status, updatedAt, message: { id: status, sender_type: 'STAFF', content: 'CSKH ' + hour, created_at: updatedAt } };
    stream.enqueue(new TextEncoder().encode('event: cskh_message\ndata: ' + JSON.stringify(event) + '\n\n'));
    await until(() => content().includes(label) && content().includes('CSKH ' + hour), 'stream ' + status);
  }
  document.querySelector('[title="Quay lại AVEN AI"]').click();
  await until(() => document.querySelector('input[placeholder*="English"]'), 'return to AI');
  for (const failure of [() => Response.json({}, { status: 503 }), () => { throw new DOMException('timeout', 'TimeoutError'); }]) {
    const previous = content().split('chưa thể tải').length;
    replies.push(failure);
    await submit();
    await until(() => content().split('chưa thể tải').length > previous, 'API error feedback');
  }
  let finish;
  replies.push(() => new Promise(resolve => { finish = resolve; }));
  await submit();
  await until(() => finish, 'pending request');
  localStorage.setItem('token', 'fixture-new-account');
  localStorage.setItem('user', JSON.stringify({ id: 'b', role: 'CUSTOMER' }));
  window.dispatchEvent(new CustomEvent('authChange'));
  finish(Response.json({ reply: 'PRIVATE_LATE' }));
  await sleep(80);
  check(!content().includes('PRIVATE_LATE') && !content().includes('Lượt 1'), 'late or previous account');
  root.render(<MemoryRouter><SupportPage/></MemoryRouter>);
  await until(() => document.querySelector('a[href="tel:19000017"]'), 'current contact');
  hotline = '';
  window.dispatchEvent(new Event('focus'));
  await until(() => content().includes('Chưa có số hotline đã xác nhận') && !document.querySelector('a[href="tel:19000017"]'), 'removed hotline');
  const lookup = document.querySelector('input[placeholder*="mã phiếu"]');
  setInput(lookup);
  await sleep(10);
  for (const [status, label] of [['PENDING', 'Chờ tiếp nhận'], ['PROCESSING', 'Đang xử lý'], ['RESOLVED', 'Đã giải quyết']]) {
    ticketStatus = status;
    lookup.form.requestSubmit();
    await until(() => content().includes(label) && content().includes('Private support request'), 'ticket ' + status);
  }
  localStorage.setItem('token', 'fixture-account-c');
  window.dispatchEvent(new CustomEvent('authChange'));
  await until(() => !content().includes('Private support request'), 'clear ticket on switch');
  root.render(<MemoryRouter><MyTicketsPage/></MemoryRouter>);
  await until(() => content().includes('TEST4'), 'wallet');
  for (const [i, label] of ['Đã xác minh', 'Chờ thanh toán', 'Chưa đối soát', 'Mô phỏng', 'Môi trường thử nghiệm'].entries()) {
    const code = [...document.querySelectorAll('span')].find(el => el.textContent === '#TEST' + i);
    check(code?.parentElement.textContent.includes(label), 'payment ' + statuses[i]);
    if (statuses[i] === 'LEGACY_UNVERIFIED') {
      code.click();
      await until(() => content().includes('Chưa đối soát. Mã soát vé chưa khả dụng.'), 'legacy ticket detail');
    }
  }
  root.render(<MemoryRouter><SupportChatManagePage/></MemoryRouter>);
  await until(() => button('Phiếu yêu cầu hỗ trợ'), 'staff console');
  button('Phiếu yêu cầu hỗ trợ').click();
  await until(() => button('Đang xử lý'), 'staff processing filter');
  button('Đang xử lý').click();
  await until(() => content().includes('FILTER-PROCESSING'), 'staff processing results');
}
run().then(() => document.title = 'G17_PASS').catch(err => document.title = 'G17_FAIL ' + err.message);
