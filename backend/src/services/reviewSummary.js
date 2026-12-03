import Booking from '../models/Booking.js';
import Showtime from '../models/Showtime.js';
import { computeShowtimeLifecycle } from './showtimeLifecycleService.js';

const STAR_KEYS = ['oneStar', 'twoStar', 'threeStar', 'fourStar', 'fiveStar'];

const toIdString = (val) => (val ? String(val) : null);

const normalizeLikes = (item, currentUserIdStr) => {
  const rawLikes = Array.isArray(item?.likes) ? item.likes.map((id) => String(id)) : [];
  const baseCount = Number.isFinite(Number(item?.likesCount)) ? Number(item.likesCount) : 0;
  const likesCount = item?.isDemo || !item?.userId
    ? baseCount + rawLikes.length
    : rawLikes.length;
  const likedByCurrentUser = Boolean(currentUserIdStr && rawLikes.includes(currentUserIdStr));
  return { likesCount, likedByCurrentUser };
};

const formatReply = (reply, currentUserIdStr) => {
  const { likesCount, likedByCurrentUser } = normalizeLikes(reply, currentUserIdStr);
  const isDemo = Boolean(reply?.isDemo || (!reply?.userId && !reply?.verifiedAttendance));
  return {
    _id: reply._id,
    userId: reply.userId || null,
    userName: reply.userName || 'Khán giả',
    comment: reply.comment || '',
    verifiedAttendance: Boolean(reply.verifiedAttendance && !isDemo),
    hasBookedTicket: Boolean((reply.hasBookedTicket || reply.verifiedAttendance) && !isDemo),
    isDemo,
    likesCount,
    likedByCurrentUser,
    createdAt: reply.createdAt || null,
    updatedAt: reply.updatedAt || null,
  };
};

export const isPublicReview = review => Boolean(review?.userId && !review.isDemo && !review.deletedAt);

export const isVerifiedRating = review =>
  isPublicReview(review) && review.verifiedAttendance === true
  && Number.isInteger(review.rating) && Boolean(STAR_KEYS[review.rating - 1]);

export const REVIEW_TICKET_FILTER = Object.freeze({
  status: 'PAID',
  paymentStatus: { $in: ['VERIFIED', 'SIMULATED'] },
});

export function hasReviewCheckIn(ticket, at) {
  return ticket.isCheckedIn === true && (!ticket.checkedInAt || +new Date(ticket.checkedInAt) <= +at);
}

export function hasCompletedReviewAttendance(ticket, slot, duration, at) {
  return hasReviewCheckIn(ticket, at) && Boolean(slot?.startTime)
    && +computeShowtimeLifecycle({ ...slot, movieDuration: duration }, at).endTime <= +at;
}

export async function verifyMovieReviewAttendance(movies) {
  const candidates = movies.flatMap(movie => (movie.reviews || []).filter(isVerifiedRating));
  if (!candidates.length) return movies;
  const tickets = await Booking.find({
    userId: { $in: [...new Set(candidates.map(review => String(review.userId)))] },
    ...REVIEW_TICKET_FILTER,
    isCheckedIn: true,
  }).select('userId movieId showtimeId isCheckedIn checkedInAt').lean();
  const slots = await Showtime.find({
    _id: { $in: tickets.map(ticket => ticket.showtimeId) },
    movieId: { $in: movies.map(movie => movie._id) },
    cancelledAt: null, lifecycleStatus: { $ne: 'CANCELLED' },
  }).select('movieId startTime endTime').lean();
  const slotById = new Map(slots.map(slot => [String(slot._id), slot]));
  const byViewerAndMovie = new Map();
  for (const ticket of tickets) {
    const slot = slotById.get(String(ticket.showtimeId));
    if (!slot || (ticket.movieId && String(ticket.movieId) !== String(slot.movieId))) continue;
    const key = `${slot.movieId}/${ticket.userId}`;
    const entries = byViewerAndMovie.get(key) || [];
    entries.push({ slot, ticket });
    byViewerAndMovie.set(key, entries);
  }
  return movies.map(movie => ({
    ...(movie.toObject?.() ?? movie),
    reviews: (movie.reviews || []).map(review => {
      if (!isVerifiedRating(review)) return review;
      const ratedAt = +new Date(review.ratingVerifiedAt || review.createdAt || 0);
      const matches = byViewerAndMovie.get(`${movie._id}/${review.userId}`) || [];
      const verified = matches.some(({ slot, ticket }) =>
        hasCompletedReviewAttendance(ticket, slot, movie.duration, ratedAt)
      );
      return verified ? review : { ...(review.toObject?.() ?? review), verifiedAttendance: false };
    }),
  }));
}

export async function summarizeMovieReviews(movie, currentUserId = null) {
  const [verifiedMovie] = await verifyMovieReviewAttendance([movie]);
  return summarizeReviews(verifiedMovie.reviews, currentUserId);
}

export function summarizeReviews(reviews = [], currentUserId = null) {
  const currentUserIdStr = toIdString(currentUserId);
  const ratingBreakdown = Object.fromEntries(STAR_KEYS.map(key => [key, 0]));
  const customerItems = reviews.filter(isPublicReview);
  const ratedByUser = new Map();
  for (const review of customerItems.filter(isVerifiedRating)) {
    const key = String(review.userId);
    const previous = ratedByUser.get(key);
    if (!previous || +new Date(review.updatedAt || review.createdAt || 0) > +new Date(previous.updatedAt || previous.createdAt || 0)) {
      ratedByUser.set(key, review);
    }
  }
  const verifiedRatings = [...ratedByUser.values()];
  const counted = new Set(verifiedRatings);
  let total = 0;
  for (const review of verifiedRatings) {
    ratingBreakdown[STAR_KEYS[review.rating - 1]]++;
    total += review.rating;
  }
  const formatted = customerItems.map(item => {
    const replies = (item.replies || []).filter(isPublicReview).map(reply => formatReply(reply, currentUserIdStr));
    return {
      _id: item._id,
      userId: item.userId,
      userName: item.userName || 'Khán giả',
      rating: counted.has(item) ? item.rating : null,
      comment: item.comment || '',
      createdAt: item.createdAt || null,
      updatedAt: item.updatedAt || null,
      source: 'CUSTOMER',
      isDemo: false,
      verifiedAttendance: Boolean(item.verifiedAttendance),
      hasBookedTicket: Boolean(item.hasBookedTicket || item.verifiedAttendance),
      ...normalizeLikes(item, currentUserIdStr),
      replies,
      repliesCount: replies.length,
    };
  });
  return {
    rating: verifiedRatings.length ? Number((total / verifiedRatings.length).toFixed(1)) : null,
    ratingCount: `${verifiedRatings.length} lượt đánh giá`,
    verifiedRatingCount: verifiedRatings.length,
    commentCount: formatted.length,
    ratingBreakdown,
    reviews: formatted,
  };
}
