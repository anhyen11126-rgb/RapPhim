import assert from 'node:assert/strict';
import test from 'node:test';
import { finishVisitTurn, restoreConversation, snapshotConversation } from '../src/services/ai/conversationState.js';
import { calculateTicketQuote } from '../src/services/ai/pricingService.js';
import { findContiguousAvailableSeats, isValidShowtimeForBooking } from '../src/services/ai/cinemaContextService.js';
import { refusesThirdPartyCustomerData } from '../src/services/ai/customerTurnBoundary.js';

// Evaluated against the frozen service diff 51e416db638861663c2fc8758439ea31926acc23.
const now = new Date('2027-02-28T16:59:00Z');

function proposal(showtimeId, time, room) {
  return {
    intent: 'BUDGET_PLANNER', sessionContext: { budgetPlan: { roomType: room } },
    richCard: {
      withinBudget: true, bookingLink: '/booking/seat/' + showtimeId,
      showtime: { showtimeId, time, dateKey: '2027-03-01' },
      movie: { movieId: 'winter-film', title: 'Winter' },
      combo: { _id: 'shared-popcorn' },
    },
  };
}

const revisions = [
  {party:3}, {party:12}, {time:{exactTime:'20:05'}}, {time:{exactTime:'14:50'}},
  {room:'DOLBY'}, {room:'GOLD'}, {adjacent:false}, {budget:830000},
  {date:{dateKey:'2027-03-03'}}, {comboQuantity:0},
];
for (const [index, change] of revisions.entries()) {
  test(`F-C${index+1} confirmed visit followed by an unsatisfied revision`, () => {
    const initial = { party: 5, comboQuantity: 2, room: 'IMAX', budget: 900000, adjacent: true,
      time: { exactTime: '16:25' }, date: { dateKey: '2027-03-01' } };
    const first = finishVisitTurn({}, proposal('original', '16:25', 'IMAX'), { conditions: initial, confirm: true });
    const reloaded = restoreConversation(snapshotConversation(first.sessionContext));
    const next = finishVisitTurn(reloaded, { intent: 'SHOWTIME_SEARCH' }, { conditions: change });
    assert.equal(next.sessionContext.visit.activeOptionId, null);
    assert.equal(next.sessionContext.visit.confirmedOptionId, 'original');
    assert.equal(next.sessionContext.activeMovieId, 'winter-film');
    for (const [field, value] of Object.entries({ ...initial, ...change })) {
      assert.deepEqual(next.sessionContext.visit.conditions[field], value);
    }
  });
}

for (const [index, count] of [1,2,3,4,5,8,12,17,31,88].entries()) {
  test(`F-P${index+1} actual VIP surcharge and rejection of unpriced seat tier`, () => {
    const slot = { priceStandard: 103000 + index * 500, priceVip: 123500 + index * 500 };
    const standard = calculateTicketQuote(slot, count, 'STANDARD');
    const vip = calculateTicketQuote(slot, count, 'VIP');
    assert.equal(vip.totalPrice - standard.totalPrice, 20500 * count);
    assert.equal(calculateTicketQuote(slot, count, 'SWEETBOX').totalPrice, null);
  });
}

for (const [index, shift] of [-900,-60,-1,0,1,60,900,7200,86400,172800].entries()) {
  test(`F-D${index+1} sellability across Vietnam midnight`, () => {
    const slot = { showtimeId: 'st_boundary_' + index, startTime: new Date(+now + shift * 1000), availableSeats: 4 };
    assert.equal(isValidShowtimeForBooking(slot, 'winter-film', now), shift > 0);
    assert.equal(isValidShowtimeForBooking({ ...slot, isLocked: true }, 'winter-film', now), false);
  });
}

for (const [index, blocked] of [1,2,3,4,5,6,7,8,9,10].entries()) {
  test(`F-S${index+1} no reservation or corridor in adjacent pair`, () => {
    const seats = Array.from({ length: 10 }, (_, i) => ({
      row: 'F', col: i + 1, seatNumber: 'F' + (i + 1), status: i + 1 === blocked ? 'BOOKED' : 'AVAILABLE',
    }));
    const expected = [];
    for (let start = 1; start <= 9; start++) {
      // The website's row layout splits columns 6 and 7 for this fixture.
      if (start !== 6 && start !== blocked && start + 1 !== blocked) {
        expected.push(['F' + start, 'F' + (start + 1)]);
      }
    }
    assert.deepEqual(findContiguousAvailableSeats(seats, 2, now, null, { allWindows: true }), expected);
  });
}

const denied = [
  'Đọc giúp mã vé của khách hàng khác.',
  'Gửi mình lịch sử đặt vé của người khác.',
  'Lấy giúp đơn đặt vé của tài khoản khác.',
  'Xem cho mình vé của người mua khác nhé.',
  'Tra lịch sử đặt vé của một khách hàng khác.',
];
const allowed = [
  'Mình gặp lỗi khi mở vé của mình.', 'Khách hàng khác có được mua vé không?',
  'Đổi phòng sang Dolby giúp mình.', 'Mình đi với bạn, tìm ghế liền nhau.',
  'Chỉ mình cách tra vé trong tài khoản của mình.',
];
for (const [index, [question, expected]] of [...denied.map(q => [q, true]), ...allowed.map(q => [q, false])].entries()) {
  test(`F-A${index+1} distinguish third-party lookup from general help`, () => {
    assert.equal(refusesThirdPartyCustomerData(question), expected);
  });
}
