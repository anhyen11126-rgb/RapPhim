import adminRoutes from '../src/routes/adminRoutes.js';
import statisticsRoutes from '../src/routes/statisticsRoutes.js';
import cinemaRoutes from '../src/routes/cinemaRoutes.js';
import AdminUser from '../src/models/AdminUser.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import movieRoutes from '../src/routes/movieRoutes.js';
import Booking from '../src/models/Booking.js';
import Cinema from '../src/models/Cinema.js';
import Movie from '../src/models/Movie.js';
import Room from '../src/models/Room.js';
import Showtime from '../src/models/Showtime.js';
import User from '../src/models/User.js';
import { seedDemoReviews } from '../scripts/seedDemoReviews.js';
import statisticsService from '../src/services/statisticsService.js';

let server;
let mongo;
let url;
let userCheckedIn;
let userUnchecked;
let userNoTicket;
let userOtherMovie;
let cinema;
let room;
let movieMai;
let movieBoGia;
let movieLatMat;
let movieAvatar;

const modulePath = process.env.DAVENOR_TEST_MONGO_MODULE || 'mongodb-memory-server';

function makeToken(user) {
  return jwt.sign({ id: String(user._id) }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

before(async () => {
  process.env.JWT_SECRET = 'group03-test-secret';
  const { MongoMemoryReplSet } = createRequire(import.meta.url)(modulePath);
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri('davenor_group03'));
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

  const password = await bcrypt.hash('Group03Pass!', 4);
  [userCheckedIn, userUnchecked, userNoTicket, userOtherMovie] = await User.create([
    { name: 'Khách Đã Soát Vé', email: 'g3_checked@test.com', phone: '0907770001', password },
    { name: 'Khách Chưa Soát Vé', email: 'g3_unchecked@test.com', phone: '0907770002', password },
    { name: 'Khách Chưa Mua Vé', email: 'g3_noticket@test.com', phone: '0907770003', password },
    { name: 'Khách Phim Khác', email: 'g3_other@test.com', phone: '0907770004', password },
  ]);

  cinema = await Cinema.create({
    name: "D'AVENOR Thanh Khê Plaza",
    slug: 'g3-thanhkhe',
    city: 'Đà Nẵng',
    district: 'Thanh Khê',
    address: '295 Điện Biên Phủ, Đà Nẵng',
    isFlagship: true,
  });
  room = await Room.create({
    cinemaId: cinema._id,
    name: 'Phòng 01 - IMAX Laser',
    shortName: 'P01',
    roomType: 'IMAX Laser',
    totalSeats: 88,
  });

  [movieMai, movieBoGia, movieLatMat, movieAvatar] = await Movie.create([
    {
      title: 'Mai',
      slug: 'mai',
      genre: 'Tâm Lý, Tình Cảm',
      posterUrl: '/mai.jpg',
      duration: 131,
      status: 'NOW_SHOWING',
      releaseDate: new Date(Date.now() - 4 * 3600000),
      rating: 4.8,
      reviews: [{ userName: 'Đánh giá cũ 1', rating: 5, comment: 'Phim rất cảm động', verifiedAttendance: false }],
    },
    {
      title: 'Bố Già',
      slug: 'bo-gia',
      genre: 'Gia Đình, Hài',
      posterUrl: '/bogia.jpg',
      duration: 128,
      status: 'NOW_SHOWING',
      releaseDate: new Date(Date.now() - 4 * 3600000),
      rating: 4.7,
    },
    {
      title: 'Lật Mặt 7: Một Điều Ước',
      slug: 'lat-mat-7',
      genre: 'Gia Đình, Tâm Lý',
      posterUrl: '/latmat7.jpg',
      duration: 138,
      status: 'NOW_SHOWING',
      rating: 4.6,
    },
    {
      title: 'Avatar: Fire and Ash',
      slug: 'avatar-3',
      genre: 'Khoa Học Viễn Tưởng, Hành Động',
      posterUrl: '/avatar.jpg',
      duration: 180,
      status: 'COMING_SOON',
      rating: 4.9,
    },
  ]);

  // Mai starts with a future showtime and Bố Già has a completed screening.
  const futureStart = new Date(Date.now() + 2 * 3600 * 1000);
  const [stMai, stBoGia] = await Showtime.create([
    { movieId: movieMai._id, cinemaId: cinema._id, roomId: room._id, roomName: room.name, startTime: futureStart, endTime: new Date(futureStart.getTime() + 131 * 60000), price: 120000 },
    { movieId: movieBoGia._id, cinemaId: cinema._id, roomId: room._id, roomName: room.name, startTime: new Date(Date.now() - 4 * 3600000), endTime: new Date(Date.now() - 2 * 3600000), price: 120000 },
  ]);

  await Booking.create([
    { bookingCode: 'G3-CHK-1', userId: userCheckedIn._id, movieId: movieMai._id, roomId: room._id, showtimeId: stMai._id, customerName: userCheckedIn.name, customerPhone: userCheckedIn.phone, seats: 'A1', totalAmount: 120000, status: 'PAID', paymentStatus: 'SIMULATED', isCheckedIn: true, checkedInAt: new Date() },
    { bookingCode: 'G3-UNCHK-1', userId: userUnchecked._id, movieId: movieMai._id, roomId: room._id, showtimeId: stMai._id, customerName: userUnchecked.name, customerPhone: userUnchecked.phone, seats: 'A2', totalAmount: 120000, status: 'PAID', paymentStatus: 'SIMULATED', isCheckedIn: false },
    { bookingCode: 'G3-CANCEL-1', userId: userNoTicket._id, movieId: movieMai._id, roomId: room._id, showtimeId: stMai._id, customerName: userNoTicket.name, customerPhone: userNoTicket.phone, seats: 'A3', totalAmount: 120000, status: 'CANCELLED', paymentStatus: 'SIMULATED', isCheckedIn: true },
    { bookingCode: 'G3-OTHER-1', userId: userOtherMovie._id, movieId: movieBoGia._id, roomId: room._id, showtimeId: stBoGia._id, customerName: userOtherMovie.name, customerPhone: userOtherMovie.phone, seats: 'A4', totalAmount: 120000, status: 'PAID', paymentStatus: 'SIMULATED', isCheckedIn: true, checkedInAt: new Date() },
  ]);

  const app = express();
  app.use(express.json());
  app.use('/api/movies', movieRoutes);
  app.use('/api/admin/statistics', statisticsRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/cinemas', cinemaRoutes);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (mongoose.connection.readyState) await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('SEARCH-04: Vietnamese accent-insensitive & natural phrase search with exact-title ranking', async () => {
  const cases = [
    ['Mai', 'Mai'],
    ['mai', 'Mai'],
    ['MAI', 'Mai'],
    ['phim mai', 'Mai'],
    ['   phim   mai   ', 'Mai'],
    ['Bố Già', 'Bố Già'],
    ['bo gia', 'Bố Già'],
    ['phim bo gia', 'Bố Già'],
    ['Lật Mặt', 'Lật Mặt 7: Một Điều Ước'],
    ['lat mat', 'Lật Mặt 7: Một Điều Ước'],
    ['Avatar', 'Avatar: Fire and Ash'],
    ['phim avatar', 'Avatar: Fire and Ash'],
  ];

  for (const [q, expectedTitle] of cases) {
    const res = await fetch(`${url}/api/movies?search=${encodeURIComponent(q)}`);
    assert.equal(res.status, 200);
    const list = await res.json();
    assert.ok(list.length >= 1, `Expected results for query "${q}"`);
    assert.equal(list[0].title, expectedTitle, `Query "${q}" should rank "${expectedTitle}" first, got "${list[0].title}"`);
  }

  // Non-existent keyword returns empty array
  const noneRes = await fetch(`${url}/api/movies?search=${encodeURIComponent('khong ton tai xyz 999')}`);
  assert.deepEqual(await noneRes.json(), []);
});

test('SEARCH-07: Genre filter works standalone and combined with search keyword', async () => {
  const resGenre = await fetch(`${url}/api/movies?genre=${encodeURIComponent('Gia Đình')}`);
  const byGenre = await resGenre.json();
  assert.equal(byGenre.length, 2);

  const resCombined = await fetch(`${url}/api/movies?genre=${encodeURIComponent('Gia Đình')}&search=${encodeURIComponent('bo gia')}`);
  const combined = await resCombined.json();
  assert.equal(combined.length, 1);
  assert.equal(combined[0].title, 'Bố Già');
});

test('DETAIL-08, DETAIL-11 & REVIEW-01: Legacy ratings and demo reviews stay out of public data', async () => {
  const res = await fetch(`${url}/api/movies/${movieMai._id}`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.externalRating, undefined);
  assert.equal(data.rating, null, 'Verified customer rating starts null until verified review posted');
  assert.equal(data.demoReviews, undefined);
  assert.equal(data.reviews.length, 0);
  assert.equal((await Movie.findById(movieMai._id)).reviews.length, 1);
  await Movie.updateOne({ _id: movieLatMat._id }, { $push: { reviews: {
    userId: userNoTicket._id, verifiedAttendance: true, rating: 5, comment: 'Legacy vote without ticket',
  } } });
  const legacy = await (await fetch(`${url}/api/movies/${movieLatMat._id}`)).json();
  assert.equal(legacy.rating, null);
  assert.equal(legacy.reviews[0].rating, null);
  assert.equal(legacy.reviews[0].verifiedAttendance, false);

  // Non-existent movie ID -> 404 (not 500)
  const notFound = await fetch(`${url}/api/movies/600000000000000000000000`);
  assert.equal(notFound.status, 404);
  const badSlug = await fetch(`${url}/api/movies/invalid-movie-slug-404`);
  assert.equal(badSlug.status, 404);

  // Idempotent seedDemoReviews
  const run1 = await seedDemoReviews();
  const run2 = await seedDemoReviews();
  assert.ok(run1.reviewsAdded > 0);
  assert.equal(run2.reviewsAdded, 0, 'Running seedDemoReviews twice must not create duplicates');
});

test('REVIEW-03..08: Rating requires a completed screening and valid ticket', async () => {
  const postReview = async (user, body) => {
    const headers = { 'Content-Type': 'application/json' };
    if (user) headers.Authorization = `Bearer ${makeToken(user)}`;
    const res = await fetch(`${url}/api/movies/${movieMai._id}/reviews`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  // Unauthenticated -> 401
  assert.equal((await postReview(null, { rating: 5, comment: 'Test' })).status, 401);
  // Paid, future screening -> 403
  assert.equal((await postReview(userUnchecked, { rating: 5, comment: 'Test' })).status, 403);
  // Cancelled booking -> 403
  assert.equal((await postReview(userNoTicket, { rating: 5, comment: 'Test' })).status, 403);
  // Ticket for DIFFERENT movie -> 403
  assert.equal((await postReview(userOtherMovie, { rating: 5, comment: 'Test' })).status, 403);
  // Invalid rating / empty comment -> 400
  assert.equal((await postReview(userCheckedIn, { rating: 6, comment: 'Test' })).status, 400);
  assert.equal((await postReview(userCheckedIn, { rating: 5, comment: '   ' })).status, 400);

  assert.equal((await postReview(userCheckedIn, { rating: 5, comment: 'Too early' })).status, 403);
  const slot = await Showtime.findOne({ movieId: movieMai._id });
  await Showtime.updateOne({ _id: slot._id }, { $set: {
    startTime: new Date(Date.now() - 3600000), endTime: new Date(Date.now() + 3600000),
  } });
  assert.equal((await postReview(userCheckedIn, { rating: 5, comment: 'Still screening' })).status, 403);
  await Showtime.updateOne({ _id: slot._id }, { $set: {
    startTime: new Date(Date.now() - 4 * 3600000), endTime: new Date(Date.now() - 2 * 3600000),
  } });

  const created = await postReview(userUnchecked, { rating: 5, comment: '<script>alert(1)</script>Phim rất hay!' });
  assert.equal(created.status, 201);
  assert.equal(created.body.rating, 5);
  assert.equal(created.body.reviews.length, 1);
  assert.equal(created.body.review.comment.includes('<script>'), false, 'HTML tags must be stripped');

  // Re-submitting updates existing review without duplicating -> 200
  const updated = await postReview(userUnchecked, { rating: 4, comment: 'Cập nhật lại: 4 sao rất ổn' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.updated, true);
  assert.equal(updated.body.rating, 4);
  assert.equal(updated.body.reviews.length, 1, 'Must not duplicate review on update');
});

test('DISCUSSION UPGRADE: Comment vs Star Rating permissions, likes, replies, edit/delete/report, and strict rating aggregation', async () => {
  const apiCall = async (path, { method = 'GET', user = null, body = undefined } = {}) => {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (user) headers.Authorization = `Bearer ${makeToken(user)}`;
    const res = await fetch(`${url}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  // 1. Check viewerEligibility across all 4 roles on movieBoGia (clean slate)
  const guestDetail = await apiCall(`/api/movies/${movieBoGia._id}`);
  assert.equal(guestDetail.body.viewerEligibility.isLoggedIn, false);
  assert.equal(guestDetail.body.viewerEligibility.canComment, false);
  assert.equal(guestDetail.body.viewerEligibility.canRate, false);

  const noTicketDetail = await apiCall(`/api/movies/${movieBoGia._id}`, { user: userNoTicket });
  assert.equal(noTicketDetail.body.viewerEligibility.canComment, true);
  assert.equal(noTicketDetail.body.viewerEligibility.hasBookedTicket, false);
  assert.equal(noTicketDetail.body.viewerEligibility.canRate, false);

  const bookedUncheckedDetail = await apiCall(`/api/movies/${movieMai._id}`, { user: userUnchecked });
  assert.equal(bookedUncheckedDetail.body.viewerEligibility.hasBookedTicket, true);
  assert.equal(bookedUncheckedDetail.body.viewerEligibility.hasWatchedMovie, true);
  assert.equal(bookedUncheckedDetail.body.viewerEligibility.canRate, true);

  const watchedDetail = await apiCall(`/api/movies/${movieBoGia._id}`, { user: userOtherMovie });
  assert.equal(watchedDetail.body.viewerEligibility.hasWatchedMovie, true);
  assert.equal(watchedDetail.body.viewerEligibility.canRate, true);

  // 2. Logged-in WITHOUT ticket can post multiple plain comments (rating: null) but CANNOT rate stars (403)
  const blockedRate = await apiCall(`/api/movies/${movieBoGia._id}/reviews`, {
    method: 'POST',
    user: userNoTicket,
    body: { rating: 5, comment: 'Thử chấm sao khi chưa xem' },
  });
  assert.equal(blockedRate.status, 403);

  const plain1 = await apiCall(`/api/movies/${movieBoGia._id}/reviews`, {
    method: 'POST',
    user: userNoTicket,
    body: { rating: null, comment: 'Phim này có buồn không mọi người?' },
  });
  assert.equal(plain1.status, 201);
  assert.equal(plain1.body.review.rating, null);
  assert.equal(plain1.body.rating, null, 'Plain comment must NOT create a star average');
  assert.equal(plain1.body.verifiedRatingCount, 0);

  const plain2 = await apiCall(`/api/movies/${movieBoGia._id}/reviews`, {
    method: 'POST',
    user: userNoTicket,
    body: { comment: 'Mình hỏi thêm lịch cuối tuần có suất tối không?' },
  });
  assert.equal(plain2.status, 201);
  assert.equal(plain2.body.reviews.length, 2, 'Users can post multiple regular comments');

  // 3. Booked-not-checked-in user gets hasBookedTicket: true on plain comment
  const bookedComment = await apiCall(`/api/movies/${movieMai._id}/reviews`, {
    method: 'POST',
    user: userUnchecked,
    body: { comment: 'Mình đã đặt vé tối nay, hóng quá!' },
  });
  assert.equal(bookedComment.status, 201);
  assert.equal(bookedComment.body.review.hasBookedTicket, true);
  assert.equal(bookedComment.body.review.verifiedAttendance, true);
  assert.equal(bookedComment.body.review.rating, null);

  // 4. Like & unlike comment (1 like per account)
  const commentId = plain1.body.review._id;
  assert.equal((await apiCall(`/api/movies/${movieBoGia._id}/reviews/${commentId}/like`, { method: 'POST' })).status, 401);

  const liked = await apiCall(`/api/movies/${movieBoGia._id}/reviews/${commentId}/like`, {
    method: 'POST',
    user: userOtherMovie,
  });
  assert.equal(liked.status, 200);
  assert.equal(liked.body.liked, true);
  const likedReview = liked.body.reviews.find((r) => String(r._id) === String(commentId));
  assert.equal(likedReview.likesCount, 1);
  assert.equal(likedReview.likedByCurrentUser, true);

  const unliked = await apiCall(`/api/movies/${movieBoGia._id}/reviews/${commentId}/like`, {
    method: 'POST',
    user: userOtherMovie,
  });
  assert.equal(unliked.status, 200);
  assert.equal(unliked.body.liked, false);
  assert.equal(unliked.body.reviews.find((r) => String(r._id) === String(commentId)).likesCount, 0);

  // 5. Reply to comment (verified viewer reply gets verifiedAttendance: true) + like reply
  const replyRes = await apiCall(`/api/movies/${movieBoGia._id}/reviews/${commentId}/replies`, {
    method: 'POST',
    user: userOtherMovie,
    body: { comment: 'Mình xem rồi, phim vừa hài vừa cảm động lắm!' },
  });
  assert.equal(replyRes.status, 201);
  assert.equal(replyRes.body.reply.verifiedAttendance, true);
  const replyId = replyRes.body.reply._id;

  const replyLike = await apiCall(`/api/movies/${movieBoGia._id}/reviews/${commentId}/replies/${replyId}/like`, {
    method: 'POST',
    user: userNoTicket,
  });
  assert.equal(replyLike.status, 200);
  assert.equal(replyLike.body.liked, true);
  const parentAfterReplyLike = replyLike.body.reviews.find((r) => String(r._id) === String(commentId));
  assert.equal(parentAfterReplyLike.replies[0].likesCount, 1);

  // 6. Ownership checks on Edit (PATCH) and Report
  const forbiddenEdit = await apiCall(`/api/movies/${movieBoGia._id}/reviews/${commentId}`, {
    method: 'PATCH',
    user: userOtherMovie,
    body: { comment: 'Sửa trộm bình luận người khác' },
  });
  assert.equal(forbiddenEdit.status, 403);

  const ownEdit = await apiCall(`/api/movies/${movieBoGia._id}/reviews/${commentId}`, {
    method: 'PATCH',
    user: userNoTicket,
    body: { comment: 'Phim này có buồn không mọi người? (đã cập nhật câu hỏi)' },
  });
  assert.equal(ownEdit.status, 200);
  assert.ok(ownEdit.body.reviews.find((r) => String(r._id) === String(commentId)).updatedAt);

  const selfReport = await apiCall(`/api/movies/${movieBoGia._id}/reviews/${commentId}/report`, {
    method: 'POST',
    user: userNoTicket,
    body: { reason: 'Test' },
  });
  assert.equal(selfReport.status, 400);

  const validReport = await apiCall(`/api/movies/${movieBoGia._id}/reviews/${commentId}/report`, {
    method: 'POST',
    user: userOtherMovie,
    body: { reason: 'Spam' },
  });
  assert.equal(validReport.status, 200);

  // 7. Verified viewer posts a 5-star review; average is 5.0 and breakdown counts ONLY this 1 rating (not plain comments/replies/demo)
  const verifiedRate = await apiCall(`/api/movies/${movieBoGia._id}/reviews`, {
    method: 'POST',
    user: userOtherMovie,
    body: { rating: 5, comment: 'Rất đáng xem cùng gia đình!' },
  });
  assert.equal(verifiedRate.status, 201);
  assert.equal(verifiedRate.body.rating, 5);
  assert.equal(verifiedRate.body.verifiedRatingCount, 1);
  assert.equal(verifiedRate.body.ratingBreakdown.fiveStar, 1);
  assert.equal(verifiedRate.body.ratingBreakdown.oneStar, 0);

  const reviewId = verifiedRate.body.review._id;
  const editedRate = await apiCall(`/api/movies/${movieBoGia._id}/reviews/${reviewId}`, {
    method: 'PATCH', user: userOtherMovie, body: { rating: 4, comment: 'Cập nhật nhận xét' },
  });
  assert.equal(editedRate.status, 200);
  assert.equal(editedRate.body.ratingBreakdown.fourStar, 1);
  const detail = await apiCall(`/api/movies/${movieBoGia._id}`);
  assert.equal(detail.body.rating, 4);
  assert.equal(detail.body.verifiedRatingCount, 1);
  const catalog = await apiCall('/api/movies');
  assert.equal(catalog.body.find(item => item.id === String(movieBoGia._id)).rating, 4);
  const monthlyStats = await statisticsService.getReviewsStats({ timeRange: 'this_month' });
  const stat = monthlyStats.movies.find(item => String(item.id) === String(movieBoGia._id));
  assert.equal(stat.totalReviews, 1);
  assert.equal(stat.rating, 4);

  // 8. Deleting verified star rating resets movie average back to null
  const deletedRate = await apiCall(`/api/movies/${movieBoGia._id}/reviews/${verifiedRate.body.review._id}`, {
    method: 'DELETE',
    user: userOtherMovie,
  });
  assert.equal(deletedRate.status, 200);
  assert.equal(deletedRate.body.rating, null);
  assert.equal(deletedRate.body.verifiedRatingCount, 0);
  assert.equal(deletedRate.body.ratingBreakdown.fiveStar, 0);
  const archived = (await Movie.findById(movieBoGia._id)).reviews.id(verifiedRate.body.review._id);
  assert.ok(archived.deletedAt);
  assert.equal(archived.rating, 4);
  const refreshedDetail = await apiCall(`/api/movies/${movieBoGia._id}`);
  assert.equal(refreshedDetail.body.rating, null);
  assert.ok(!refreshedDetail.body.reviews.some(review => review._id === reviewId));
});


test('review rights and scores follow tickets across films, rooms, and re-releases', async t => {
  assert.equal(mongoose.connection.name, 'davenor_group03');
  const now = new Date('2030-11-30T18:00:00+07:00');
  t.mock.timers.enable({ apis: ['Date'], now });
  const manager = await AdminUser.create({ name: 'Review fixture admin', email: 'review-admin@example.test', password: 'fixture-hash' });
  const call = async (path, user, method = 'GET', body) => {
    const response = await fetch(url + '/api' + path, {
      method,
      headers: { 'content-type': 'application/json', ...(user ? { authorization: 'Bearer ' + makeToken(user) } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, data: response.headers.get('content-type')?.includes('json') ? await response.json() : null };
  };
  const newMovie = await call('/admin/movies', manager, 'POST', {
    title: 'Review fixture premiere', genre: 'Fixture', duration: 100, releaseMonth: '2030-12',
  });
  assert.equal(newMovie.status, 201, JSON.stringify(newMovie.data));
  const newPath = '/movies/' + newMovie.data.id;
  assert.equal((await call(newPath + '/reviews', userNoTicket, 'POST', { comment: 'Fixture discussion before any screening' })).status, 201);
  const invalid = await call(newPath + '/reviews', userNoTicket, 'POST', { rating: 5, comment: 'Fixture rating attempt without ticket' });
  assert.equal(invalid.status, 403);
  assert.match(invalid.data.message, /vé hợp lệ/);
  assert.equal((await call(newPath, userNoTicket)).data.verifiedRatingCount, 0);

  const fixtures = [
    [room, 'Moana 2', userCheckedIn, 'SIMULATED', 5],
    [await Room.create({ cinemaId: cinema._id, name: 'Fixture Dolby', roomType: 'Dolby Atmos' }), 'Review fixture Dolby', userOtherMovie, 'VERIFIED', 4],
    [await Room.create({ cinemaId: cinema._id, name: 'Fixture Gold', roomType: 'Gold Class' }), 'Review fixture Gold', userCheckedIn, 'SIMULATED', 3],
  ];
  const { fetchCinemaContextOptimized } = await import('../src/services/ai/cinemaContextService.js');
  for (const [screen, title, viewer, paymentStatus, rating] of fixtures) {
    const feature = await Movie.create({
      title, genre: 'Fixture', duration: 100, posterUrl: '/fixture.jpg',
      status: 'COMING_SOON', releaseDate: new Date('2030-12-01T00:00:00+07:00'),
      releaseMonths: ['2030-10', '2030-12'],
    });
    const [past, upcoming] = await Showtime.create([
      { movieId: feature.id, cinemaId: cinema.id, roomId: screen.id, roomName: screen.name,
        startTime: new Date('2030-10-20T15:00:00+07:00'), endTime: new Date('2030-10-20T16:40:00+07:00') },
      { movieId: feature.id, cinemaId: cinema.id, roomId: screen.id, roomName: screen.name,
        startTime: new Date('2030-12-01T18:00:00+07:00'), price: 100000 },
    ]);
    const ticket = {
      roomId: screen.id, customerName: viewer.name, customerPhone: viewer.phone,
      seats: 'A1', totalAmount: 100000, status: 'PAID', paymentStatus,
    };
    await Booking.create([
      { ...ticket, bookingCode: 'RV-W-' + feature.id, userId: viewer.id, showtimeId: past.id,
        isCheckedIn: true, checkedInAt: new Date('2030-10-20T14:50:00+07:00') },
      { ...ticket, bookingCode: 'RV-U-' + feature.id, userId: userUnchecked.id, movieId: feature.id, showtimeId: upcoming.id },
      { ...ticket, bookingCode: 'RV-F-' + feature.id, userId: userNoTicket.id, movieId: feature.id, showtimeId: past.id,
        isCheckedIn: true, checkedInAt: new Date(+now + 60000), paymentStatus: 'FAILED' },
    ]);
    const path = '/movies/' + feature.id;
    const canRate = await call(path, viewer);
    assert.equal(canRate.data.releaseStatus, 'COMING_SOON');
    assert.equal(canRate.data.viewerEligibility.canRate, true, screen.roomType);
    assert.equal((await call(path, userUnchecked)).data.viewerEligibility.ratingRestriction, 'SHOWTIME_NOT_ENDED');
    assert.equal((await call(path, userNoTicket)).data.viewerEligibility.ratingRestriction, 'NO_TICKET');
    const vote = await call(path + '/reviews', viewer, 'POST', { rating, comment: 'Fixture attendance review' });
    assert.equal(vote.status, 201, JSON.stringify(vote.data));
    const catalog = await call('/movies?genre=Fixture');
    const listed = catalog.data.find(item => item.id === feature.id);
    const stats = await call('/admin/statistics/reviews', manager);
    const adminEntry = stats.data.data.movies.find(item => item.id === feature.id);
    const cinemaSchedule = await call('/cinemas/' + cinema.id + '/showtimes?date=2030-12-01&view=published');
    const cinemaEntry = cinemaSchedule.data.movies.find(item => item.id === feature.id || item.movieId === feature.id);
    const context = await fetchCinemaContextOptimized({ targetMovieId: feature.id, nowDate: now });
    assert.equal((await call(path)).data.rating, rating);
    assert.equal(listed.rating, rating);
    assert.equal(listed.verifiedRatingCount, 1);
    assert.equal(adminEntry.rating, rating);
    assert.equal(adminEntry.totalReviews, 1);
    assert.equal(cinemaEntry?.rating, rating);
    assert.equal(context.movies[0].rating, rating);
    assert.equal(context.movies[0].verifiedRatingCount, 1);
    assert.equal((await call('/admin/movies/' + feature.id, manager, 'DELETE')).status, 200);
    assert.equal((await call(path, viewer)).status, 404);
    assert.equal((await call(path + '/reviews', viewer, 'POST', { comment: 'Archived attempt' })).status, 404);
    assert.equal((await call(path + '/reviews/' + vote.data.review._id, viewer, 'DELETE')).status, 404);
    assert.equal((await call('/admin/movies?status=ENDED', userNoTicket)).status, 403);
    assert.ok((await call('/admin/movies?status=ENDED', manager)).data.some(item => item.id === feature.id));
    assert.equal((await Movie.findById(feature.id)).reviews.length, 1);
    assert.equal(await Booking.countDocuments({ showtimeId: past.id }), 2);
  }
});


test('a paid ticket without check-in unlocks at endTime and remains valid days later', async t => {
  assert.equal(mongoose.connection.name, 'davenor_group03');
  const end = new Date('2031-01-01T00:10:00+07:00');
  const hour = 3600000;
  t.mock.timers.enable({ apis: ['Date'], now: +end - 3 * hour });
  const movie = await Movie.create({
    title: 'Review end-time fixture', genre: 'Fixture', posterUrl: '/test.jpg', duration: 100,
    releaseMonths: ['2030-12', '2031-01'], status: 'COMING_SOON',
  });
  const showtime = await Showtime.create({
    movieId: movie.id, cinemaId: cinema.id, roomId: room.id, roomName: room.name,
    startTime: new Date(+end - 100 * 60000), endTime: end,
  });
  const newBooking = (user, status, paymentStatus = 'SIMULATED') => ({
    bookingCode: 'REVIEW-END-' + user.id, userId: user.id, movieId: movie.id, showtimeId: showtime.id,
    customerName: user.name, customerPhone: user.phone, seats: 'A1', totalAmount: 100000,
    status, paymentStatus, isCheckedIn: false,
  });
  await Booking.create([
    newBooking(userUnchecked, 'PAID'),
    newBooking(userCheckedIn, 'PAID', 'VERIFIED'),
    newBooking(userNoTicket, 'CANCELLED'),
  ]);
  const path = url + '/api/movies/' + movie.id;
  const call = async (user, suffix = '', method = 'GET', data) => {
    const response = await fetch(path + suffix, {
      method, headers: { authorization: 'Bearer ' + makeToken(user), 'content-type': 'application/json' },
      body: data && JSON.stringify(data),
    });
    return { status: response.status, data: await response.json().catch(() => null) };
  };
  const review = (user, rating) => call(user, '/reviews', 'POST', { rating, comment: 'Nghiệm thu đánh giá sau suất chiếu' });
  const question = await call(userNoTicket, '/reviews', 'POST', { comment: 'Bình luận hỏi đáp' });
  assert.equal(question.status, 201);
  const early = await review(userUnchecked, 5);
  assert.equal(early.status, 403);
  assert.match(early.data.message, /khi suất chiếu kết thúc/);

  t.mock.timers.setTime(+end - 1);
  assert.equal((await call(userUnchecked)).data.viewerEligibility.canRate, false);
  assert.equal((await review(userUnchecked, 5)).status, 403);
  t.mock.timers.setTime(+end);
  assert.equal((await call(userUnchecked)).data.viewerEligibility.canRate, true);
  const firstVote = await review(userUnchecked, 5);
  assert.equal(firstVote.status, 201);
  assert.equal(firstVote.data.verifiedRatingCount, 1);
  assert.equal((await review(userNoTicket, 5)).status, 403);

  t.mock.timers.setTime(+end + 24 * hour);
  assert.equal((await call(userUnchecked)).data.viewerEligibility.canRate, true);
  t.mock.timers.setTime(+end + 96 * hour);
  assert.equal((await call(userUnchecked)).data.viewerEligibility.canRate, true);
  assert.equal((await review(userUnchecked, 3)).status, 200);
  assert.equal((await review(userCheckedIn, 4)).status, 201);
  const detail = await call(userUnchecked);
  assert.equal(detail.data.verifiedRatingCount, 2);
  assert.equal(detail.data.rating, 3.5);
  assert.equal(detail.data.commentCount, 3);
  const catalog = await fetch(url + '/api/movies?genre=Fixture').then(response => response.json());
  assert.equal(catalog.find(item => item.id === movie.id).rating, 3.5);
  assert.equal(catalog.find(item => item.id === movie.id).verifiedRatingCount, 2);

  const admin = await AdminUser.create({ name: 'End time fixture admin', email: 'end-review-admin@example.test', password: 'fixture-hash' });
  const archived = await fetch(url + '/api/admin/movies/' + movie.id, {
    method: 'DELETE', headers: { authorization: 'Bearer ' + makeToken(admin) },
  });
  assert.equal(archived.status, 200);
  assert.equal((await call(userUnchecked)).status, 404);
  assert.equal((await review(userUnchecked, 2)).status, 404);
  assert.equal((await call(userNoTicket, '/reviews', 'POST', { comment: 'Archived comment' })).status, 404);
  const adminSummary = await fetch(url + '/api/admin/statistics/reviews', {
    headers: { authorization: 'Bearer ' + makeToken(admin) },
  }).then(response => response.json());
  const stored = adminSummary.data.movies.find(item => item.id === movie.id);
  assert.equal(stored.rating, 3.5);
  assert.equal(stored.totalReviews, 2);
  assert.equal(await Booking.countDocuments({ showtimeId: showtime.id, isCheckedIn: true }), 0);
});
