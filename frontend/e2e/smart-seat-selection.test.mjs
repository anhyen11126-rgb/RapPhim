import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';
import Cinema from '../../backend/src/models/Cinema.js';
import Movie from '../../backend/src/models/Movie.js';
import Room from '../../backend/src/models/Room.js';
import Showtime from '../../backend/src/models/Showtime.js';
import ShowtimeSeat from '../../backend/src/models/ShowtimeSeat.js';
import showtimeRoutes from '../../backend/src/routes/showtimeRoutes.js';
import { businessDate } from '../../backend/src/services/bookingPolicy.js';
import { buildStandard88SeatTemplates } from '../../backend/src/utils/roomLayoutConfig.js';

const requireBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const express = requireBackend('express');
const mongoose = requireBackend('mongoose');
const { MongoMemoryReplSet } = requireBackend('mongodb-memory-server');

const roomTypes = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'];
const canPick = seat => seat.status === 'AVAILABLE';
const seatNode = (page, code) => page.locator('[data-seat-code="' + code + '"]');
const waitForSelected = (page, codes) => page.waitForFunction(expected => {
  const selected = [...document.querySelectorAll('[data-seat-code][data-selected="true"]')]
    .map(seat => seat.dataset.seatCode);
  return selected.length === expected.length && expected.every(code => selected.includes(code));
}, codes);

async function sweep(page, codes) {
  const points = await Promise.all(codes.map(code => seatNode(page, code).boundingBox()));
  assert.ok(points.every(Boolean));
  const move = rect => page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await move(points[0]);
  await page.mouse.down();
  for (const point of points.slice(1)) await move(point);
  await page.mouse.up();
}

test('Smart seat selection on the nine-room isolated catalog', async t => {
  const replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  let browser;
  let server;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await mongoose.disconnect();
    await replica.stop();
  });
  await mongoose.connect(replica.getUri('davenor_smart_seats'));
  assert.equal(mongoose.connection.name, 'davenor_smart_seats');

  const cinema = await Cinema.create({ name: 'Smart seat fixture', address: 'Fixture', isFlagship: true });
  const startTime = new Date(Date.now() + 60 * 60000);
  const movie = await Movie.create({
    title: 'Smart seating fixture', genre: 'Fixture', posterUrl: '/fixture.jpg', duration: 100,
    releaseMonths: [businessDate(startTime).slice(0, 7)],
  });
  const slots = [];
  for (const [index, type] of roomTypes.flatMap(type => [type, type, type]).entries()) {
    const room = await Room.create({ cinemaId: cinema.id, name: type + ' ' + (index + 1), roomType: type,
      roomNumber: index + 1, totalSeats: 88 });
    const slot = await Showtime.create({ movieId: movie.id, cinemaId: cinema.id, roomId: room.id,
      roomName: room.name, startTime, price: 100000 });
    await ShowtimeSeat.insertMany(buildStandard88SeatTemplates().map(seat => ({
      ...seat, roomId: room.id, showtimeId: slot.id,
      status: seat.seatNumber === 'A2' ? 'BOOKED' : seat.seatNumber === 'A4' ? 'HOLDING' : 'AVAILABLE',
      ...(seat.seatNumber === 'A4' && { holdExpiresAt: new Date(Date.now() + 15 * 60000) }),
    })));
    slots.push({ id: slot.id, type, firstOfType: index % 3 === 0 });
  }

  const dist = new URL('../dist/', import.meta.url);
  const app = express().use('/api/showtimes', showtimeRoutes).use(express.static(fileURLToPath(dist)));
  app.use((_req, res) => res.sendFile(fileURLToPath(new URL('index.html', dist))));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ args: [
    '--use-gl=angle', '--use-angle=swiftshader-webgl', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox',
  ] });
  const useLocalNetwork = page => page.route('**/*', route =>
    route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  await useLocalNetwork(desktop);
  desktop.setDefaultTimeout(15000);
  const unexpectedWrites = [];
  desktop.on('request', request => {
    if (/\/api\/(?:showtimes|bookings)\//.test(request.url()) && request.method() !== 'GET') {
      unexpectedWrites.push(request.method());
    }
  });

  for (const { id, type, firstOfType } of slots) {
    await t.test(type + ' ' + (slots.findIndex(slot => slot.id === id) + 1), async () => {
      const data = await fetch(origin + '/api/showtimes/' + id + '/seats').then(res => res.json());
      assert.equal(data.saleStatus, 'OPEN_FOR_SALE');
      assert.equal(data.seats.length, 88);
      const available = data.seats.filter(canPick);
      const codes = available.map(seat => seat.seatNumber);
      const standard = available.filter(seat => seat.type === 'STANDARD').map(seat => seat.seatNumber);
      const total = available.reduce((sum, seat) => sum + (seat.type === 'STANDARD' ? data.ticketPrices.standard : data.ticketPrices.vip), 0);
      await desktop.goto(origin + '/booking/seat/' + id, { waitUntil: 'domcontentloaded' });
      const grid = desktop.getByLabel('Sơ đồ ghế', { exact: true });
      await grid.scrollIntoViewIfNeeded();
      assert.equal(await grid.locator('[data-seat-code]').count(), 88);
      const toolbar = desktop.getByRole('group', { name: 'Chọn ghế hàng loạt' });

      await seatNode(desktop, 'A1').getByRole('button').click();
      await waitForSelected(desktop, ['A1']);
      await seatNode(desktop, 'A1').getByRole('button').press('Space');
      await waitForSelected(desktop, []);

      // A2 is sold, A4 is held. Crossing either seat, even at speed, cannot add it.
      await sweep(desktop, ['A1', 'A6', 'A1', 'A6']);
      await waitForSelected(desktop, ['A1', 'A3', 'A5', 'A6']);
      await sweep(desktop, ['A6', 'A1', 'A6']);
      await waitForSelected(desktop, []);
      await sweep(desktop, ['A1', 'C1']);
      await waitForSelected(desktop, ['A1', 'B1', 'C1']);
      await toolbar.getByRole('button', { name: 'Bỏ chọn tất cả' }).click();
      await sweep(desktop, ['A1', 'B2', 'C3']);
      await waitForSelected(desktop, ['A1', 'B2', 'C3']);
      await toolbar.getByRole('button', { name: 'Bỏ chọn tất cả' }).click();

      const row = grid.getByRole('button', { name: 'Chọn hoặc bỏ chọn hàng A', exact: true }).first();
      await row.click();
      await waitForSelected(desktop, codes.filter(code => code.startsWith('A')));
      await row.click();
      await waitForSelected(desktop, []);
      await grid.getByRole('button', { name: 'Chọn hoặc bỏ chọn hàng H', exact: true }).last().click();
      await waitForSelected(desktop, ['H1', 'H2', 'H3', 'H4']);
      await toolbar.getByRole('button', { name: 'Bỏ chọn tất cả' }).click();
      await toolbar.getByRole('button', { name: 'Ghế tiêu chuẩn' }).click();
      await waitForSelected(desktop, standard);
      await toolbar.getByRole('button', { name: 'Ghế tiêu chuẩn' }).click();
      await waitForSelected(desktop, []);
      await toolbar.getByRole('button', { name: 'Ghế VIP' }).click();
      await waitForSelected(desktop, codes.filter(code => !standard.includes(code)));
      await toolbar.getByRole('button', { name: 'Chọn tất cả ghế trống' }).click();
      await waitForSelected(desktop, codes);
      await desktop.getByText(total.toLocaleString('vi-VN') + ' đ', { exact: true }).waitFor();
      await desktop.getByText('Đang chọn:', { exact: false }).filter({ hasText: String(codes.length) }).first().waitFor();
      await toolbar.getByRole('button', { name: 'Bỏ chọn tất cả' }).click();

      await desktop.getByText('Gợi Ý Ghế Thông Minh (AI Smart Recommender)').click();
      await desktop.getByRole('button', { name: '3 Ghế', exact: true }).click();
      const recommendation = desktop.waitForResponse(response => response.url().includes('/recommend-seats') && response.ok());
      await desktop.getByRole('button', { name: /Tìm ghế tối ưu/i }).click();
      const { bestRecommendation } = await (await recommendation).json();
      await desktop.getByRole('button', { name: /Chọn cụm ghế này/ }).click();
      assert.equal(bestRecommendation.seatCodes.length, 3);
      await waitForSelected(desktop, bestRecommendation.seatCodes);

      if (firstOfType) {
        const chosen = bestRecommendation.seatCodes;
        await desktop.getByRole('button', { name: 'Xem góc nhìn 3D' }).click();
        await desktop.locator('.theater-shell').waitFor();
        await desktop.locator('.theater-canvas canvas').waitFor({ state: 'attached' });
        const mini = desktop.getByLabel('Sơ đồ ghế thu nhỏ');
        assert.equal(await mini.locator('[data-selected="true"]').count(), 3);
        const summary = desktop.locator('.theater-summary');
        const price = chosen.reduce((sum, code) => sum + (standard.includes(code) ? data.ticketPrices.standard : data.ticketPrices.vip), 0);
        assert.match(await summary.innerText(), new RegExp(price.toLocaleString('vi-VN').replace(/\./g, '\\.')));
        await mini.getByRole('button', { name: 'Xem ghế ' + chosen[0], exact: true }).click();
        await summary.getByRole('button', { name: /Bỏ chọn ghế/ }).click();
        await desktop.getByRole('button', { name: 'Xem sơ đồ 2D' }).click();
        await waitForSelected(desktop, chosen.slice(1));
      }
    });
  }

  await t.test('mobile tap and native touch scroll', async () => {
    const page = await browser.newPage(devices['iPhone 13']);
    await useLocalNetwork(page);
    page.setDefaultTimeout(15000);
    await page.goto(origin + '/booking/seat/' + slots[0].id, { waitUntil: 'domcontentloaded' });
    const grid = page.getByLabel('Sơ đồ ghế', { exact: true });
    await grid.evaluate(element => {
      element.scrollLeft = 0;
      window.scrollBy({ top: element.getBoundingClientRect().top - 180, behavior: 'instant' });
    });
    const target = await grid.evaluate(element => {
      for (const button of element.querySelectorAll('[data-seat-code] button')) {
        const { x, y, width, height } = button.getBoundingClientRect();
        const center = { x: Math.floor(x + width / 2), y: Math.floor(y + height / 2) };
        if (center.y > 150 && center.y < 570 && center.x > 30 && center.x < 350
          && button.contains(document.elementFromPoint(center.x, center.y))) {
          return { ...center, code: button.closest('[data-seat-code]').dataset.seatCode };
        }
      }
      return null;
    });
    assert.ok(target, 'A selectable seat is in the visible portion of the mobile map');
    await page.touchscreen.tap(target.x, target.y);
    await waitForSelected(page, [target.code]);
    const box = await grid.boundingBox();
    const client = await page.context().newCDPSession(page);
    const x = Math.floor(box.x + box.width - 35);
    const y = Math.floor(Math.min(box.y + box.height / 2, 620));
    const before = await grid.evaluate(element => element.scrollLeft);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let step = 1; step <= 12; step++) {
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - step * 15, y }] });
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(prior => document.querySelector('[aria-label="Sơ đồ ghế"]').scrollLeft > prior, before);
    await waitForSelected(page, [target.code]);

    const verticalStart = await grid.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      return {
        x: Math.floor(bounds.left + bounds.width / 2),
        y: Math.floor(Math.max(bounds.top + 24, 160)),
        scrollY: window.scrollY,
      };
    });
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: verticalStart.x, y: verticalStart.y }],
    });
    for (let step = 1; step <= 10; step++) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove', touchPoints: [{ x: verticalStart.x, y: verticalStart.y + step * 12 }],
      });
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(prior => window.scrollY < prior, verticalStart.scrollY);
    await waitForSelected(page, [target.code]);
    await page.close();
  });
  assert.deepEqual(unexpectedWrites, []);
  assert.equal(await ShowtimeSeat.countDocuments({ status: 'BOOKED' }), 9);
  assert.equal(await ShowtimeSeat.countDocuments({ status: 'HOLDING' }), 9);
});
