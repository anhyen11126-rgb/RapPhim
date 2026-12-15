import { isJwtTokenRevoked } from '../../middleware/cskhChatSecurity.js';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import Booking from '../../models/Booking.js';
import PaymentIntent from '../../models/PaymentIntent.js';
import User from '../../models/User.js';
import AdminUser from '../../models/AdminUser.js';
import { customerSessionFields, isCurrentCustomerSession, isCustomerRole } from '../customerSession.js';
import {
  DEFAULT_BOOKING_POLICY,
  canChangeTicket,
  ticketChangeDeadline,
} from '../bookingPolicy.js';
import { getVNDateParts, getRelativeDayLabel } from './timezoneUtils.js';
import { formatVND } from './pricingService.js';
import { sandboxAvailable } from '../payment/vnpay.js';
import { checkoutMode } from '../payment/paymentMode.js';

const getJwtSecret = () => process.env.JWT_SECRET;

const STATUS_LABELS_VI = {
  PAID: 'Đã thanh toán thành công ✅',
  PENDING: 'Đơn đang chờ xác nhận thanh toán',
  CANCELLED: 'Đã hủy ❌',
  EXCHANGED: 'Đã đổi suất chiếu 🔄',
};

const STATUS_LABELS_EN = {
  PAID: 'Paid ✅',
  PENDING: 'Order awaiting payment confirmation',
  CANCELLED: 'Cancelled ❌',
  EXCHANGED: 'Exchanged 🔄',
};

const normalizePhone = (phone = '') => String(phone || '').replace(/[\s.-]/g, '').trim();

/**
 * Xác thực JWT từ Authorization header (Bearer token).
 * TUYỆT ĐỐI KHÔNG tin tưởng email/SĐT hoặc vai trò tự khai từ req.body.
 */
export const extractAuthenticatedUserFromHeader = async (authHeader = '', {includeMembership = false} = {}) => {
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice(7).trim();
  if (!token || isJwtTokenRevoked(token)) return null;

  const secret = getJwtSecret();
  if (!secret) return null;

  try {
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    const userId = decoded?.id || decoded?.userId || decoded?._id || null;

    if (userId && mongoose.connection.readyState === 1 && mongoose.Types.ObjectId.isValid(String(userId))) {
      const fields = includeMembership ? 'points role' : 'name email phone role';
      const dbUser = await User.findById(userId).select(`${fields} ${customerSessionFields}`).lean().catch(() => null);
      if (dbUser) {
        if (isCustomerRole(dbUser.role) && !isCurrentCustomerSession(decoded, dbUser)) return null;
        return {
          id: String(dbUser._id),
          name: dbUser.name || decoded.name || 'Khách hàng',
          email: String(dbUser.email || '').toLowerCase().trim(),
          phone: normalizePhone(dbUser.phone || ''),
          role: dbUser.role || 'CUSTOMER',
          ...(includeMembership ? {points:dbUser.points} : {}),
        };
      }
      const adminUser = await AdminUser.findById(userId).select('name email role').lean().catch(() => null);
      if (adminUser) {
        return {
          id: String(adminUser._id),
          name: adminUser.name || decoded.name || 'Quản trị viên',
          email: String(adminUser.email || '').toLowerCase().trim(),
          phone: '',
          role: adminUser.role || 'ADMIN',
        };
      }
    }

    return null;
  } catch {
    return null;
  }
};

/**
 * Kiểm tra tin nhắn có cố tình cung cấp email / SĐT của người khác để xem vé không.
 */
const detectsThirdPartyIdentifier = (message = '', authUser = null) => {
  const raw = String(message || '');
  const emailMatch = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (emailMatch && authUser?.email) {
    if (emailMatch[0].toLowerCase().trim() !== String(authUser.email).toLowerCase().trim()) {
      return true;
    }
  }
  const phoneMatch = raw.match(/\b((?:\+?84|0)[35789]\d{8})\b/);
  if (phoneMatch && authUser?.phone) {
    const cleanTarget = normalizePhone(phoneMatch[1]).replace(/^\+84/, '0');
    const cleanSelf = normalizePhone(authUser.phone).replace(/^\+84/, '0');
    if (cleanSelf && cleanTarget !== cleanSelf) {
      return true;
    }
  }
  return false;
};

/**
 * Truy vấn đơn đặt vé thuộc quyền sở hữu của đúng người dùng đã xác thực.
 * Phân biệt rõ:
 * - mode = 'LATEST': Chỉ lấy đơn đặt vé mới nhất vừa thực hiện (Mục 8.1)
 * - mode = 'HISTORY': Lấy lịch sử đặt vé và phân nhóm trạng thái (Mục 8.2)
 * - mode = 'OTHER_USER': Từ chối truy cập vé của người khác (Mục 8.3)
 */
export const lookupUserBookings = async ({
  authUser = null,
  bookingCode = null,
  mode = 'HISTORY',
  userMessage = '',
  nowDate = new Date(),
  mockBookings = null,
}) => {
  if (mode === 'OTHER_USER' || (authUser && detectsThirdPartyIdentifier(userMessage, authUser))) {
    return {
      forbiddenOtherUser: true,
      requiresAuth: false,
      bookings: [],
      notFoundForUser: false,
    };
  }

  // Nếu chưa đăng nhập mà cố tra theo email/SĐT người khác
  if (!authUser && /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|\b(?:0[35789]\d{8})\b/.test(userMessage)) {
    return {
      forbiddenOtherUser: true,
      requiresAuth: false,
      bookings: [],
      notFoundForUser: false,
    };
  }

  if (!authUser || !authUser.id || (authUser.role && authUser.role !== 'CUSTOMER')) {
    return { requiresAuth: true, bookings: [], notFoundForUser: false, forbiddenOtherUser: false };
  }

  const userIdStr = String(authUser.id || '').trim();
  const requestedCode = bookingCode ? String(bookingCode).trim().toUpperCase() : null;
  const maxLimit = mode === 'LATEST' && !requestedCode ? 1 : 20;

  let rawBookings = [];

  if (Array.isArray(mockBookings)) {
    const owned = mockBookings.filter((b) => {
      const bUserId = b.userId ? String(b.userId).trim() : '';
      if (!bUserId || bUserId !== userIdStr) return false;
      if (requestedCode && String(b.bookingCode || '').toUpperCase() !== requestedCode) return false;
      return true;
    });
    owned.sort((a, b) => new Date(b.createdAt || b.startTime || 0) - new Date(a.createdAt || a.startTime || 0));
    rawBookings = owned.slice(0, maxLimit);
  } else {
    if (mongoose.connection.readyState !== 1) {
      return {
        requiresAuth: false,
        bookings: [],
        notFoundForUser: false,
        forbiddenOtherUser: false,
        dbUnavailable: true,
      };
    }

    if (!mongoose.isObjectIdOrHexString(userIdStr)) return { requiresAuth: true, bookings: [] };
    const query = { userId: userIdStr };
    if (requestedCode) {
      query.bookingCode = new RegExp(`^${requestedCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    }

    rawBookings = await Booking.find(query)
      .populate({
        path: 'showtimeId',
        select: 'movieId cinemaId roomName formatFeature startTime cancelledAt lifecycleStatus',
        populate: [
          { path: 'movieId', select: 'title ageRating' },
          { path: 'cinemaId', select: 'name' },
        ],
      })
      .sort({ createdAt: -1 })
      .limit(maxLimit)
      .lean().catch(() => null);
    if (rawBookings === null) return { requiresAuth: false, bookings: [], dbUnavailable: true };
  }

  const formatted = rawBookings.map((b) => {
    const st = b.showtimeId && typeof b.showtimeId === 'object' ? b.showtimeId : null;
    const movieTitle = st?.movieId?.title || b.movieTitle || 'Phim tại rạp';
    const cinemaName = st?.cinemaId?.name || b.cinemaName || "D'AVENOR Thanh Khê Plaza";
    const roomName = st?.roomName || b.roomName || 'Phòng chiếu tiêu chuẩn';
    const startTime = st?.startTime || b.startTime || null;
    const startObj = startTime ? new Date(startTime) : null;
    const isPastShowtime = Boolean(startObj && !Number.isNaN(startObj.getTime()) && startObj.getTime() <= nowDate.getTime());
    const vnParts = startTime ? getVNDateParts(startTime) : null;
    const relativeLabel = startTime ? getRelativeDayLabel(startTime, nowDate) : '';
    const statusUpper = String(b.status || 'PENDING').toUpperCase();
    const paymentStatusUpper = String(b.paymentStatus || 'LEGACY_UNVERIFIED').toUpperCase();
    const paymentLabels = {
      VERIFIED: ['Thanh toán đã xác minh', 'Payment verified'],
      SIMULATED: ['Thanh toán mô phỏng', 'Simulated payment'],
      SANDBOX: ['Thanh toán thử nghiệm', 'Sandbox payment'],
      PENDING: ['Đang chờ xác nhận thanh toán', 'Awaiting payment confirmation'],
      FAILED: ['Thanh toán thất bại', 'Payment failed'],
    };
    const labels = statusUpper === 'PAID' && paymentStatusUpper !== 'VERIFIED'
      ? paymentLabels[paymentStatusUpper] || ['Chưa xác minh thanh toán', 'Payment unverified']
      : [STATUS_LABELS_VI[statusUpper] || statusUpper, STATUS_LABELS_EN[statusUpper] || statusUpper];
    if (statusUpper !== 'PAID' && !(statusUpper === 'PENDING' && paymentStatusUpper === 'PENDING')) {
      const payment = paymentLabels[paymentStatusUpper] || ['Chưa xác minh thanh toán', 'Payment unverified'];
      labels[0] = (statusUpper === 'PENDING' ? 'Đơn đang chờ xử lý' : labels[0]) + ' · ' + payment[0];
      labels[1] = (statusUpper === 'PENDING' ? 'Order pending' : labels[1]) + ' · ' + payment[1];
    }

    let bucket = 'LATEST_ACTIVE';
    if (statusUpper === 'CANCELLED') {
      bucket = 'CANCELLED';
    } else if (statusUpper === 'EXCHANGED') {
      bucket = 'EXCHANGED';
    } else if (statusUpper === 'PENDING' || (statusUpper === 'PAID' && !['VERIFIED','SIMULATED','SANDBOX'].includes(paymentStatusUpper))) {
      bucket = 'PAYMENT_REVIEW';
    } else if (isPastShowtime || b.isCheckedIn) {
      bucket = 'PAST_WATCHED';
    }

    return {
      bookingCode: b.bookingCode || '',
      movieTitle,
      cinemaName,
      roomName,
      time: vnParts ? vnParts.timeStr : '',
      date: vnParts ? vnParts.displayDate : '',
      relativeDayLabel: relativeLabel,
      seats: String(b.seats || '').trim(),
      concessions: String(b.concessions || '').trim(),
      totalAmount: Number(b.totalAmount) || 0,
      totalAmountFormatted: formatVND(b.totalAmount || 0),
      status: statusUpper,
      paymentStatus: paymentStatusUpper,
      refundStatus: b.refundStatus || 'NONE',
      paymentMode: b.paymentMode || null,
      statusLabelVi: labels[0],
      statusLabelEn: labels[1],
      paymentMethod: b.paymentMethod || '',
      isCheckedIn: Boolean(b.isCheckedIn),
      isPastShowtime,
      showtimeCancelled: Boolean(st?.cancelledAt || st?.lifecycleStatus === 'CANCELLED'),
      startTimeIso: startObj && !Number.isNaN(startObj.getTime()) ? startObj.toISOString() : null,
      policySnapshot: b.policySnapshot ? { ...b.policySnapshot } : null,
      bucket,
      createdAt: b.createdAt || null,
    };
  });

  return {
    requiresAuth: false,
    forbiddenOtherUser: false,
    mode,
    bookings: formatted,
    notFoundForUser: Boolean(requestedCode && formatted.length === 0),
  };
};

export function buildOwnRefundStatusReply(result) {
  if (result.requiresAuth) return 'Bạn cần đăng nhập bằng tài khoản đã đặt vé để kiểm tra khoản hoàn.';
  if (result.dbUnavailable) return 'Mình chưa xác minh được trạng thái hoàn tiền lúc này. Bạn có thể thử lại hoặc [liên hệ CSKH](/support).';
  const booking=result.bookings?.[0];
  if (!booking || result.forbiddenOtherUser) return 'Mình chưa tìm thấy đơn này trong tài khoản của bạn. Bạn có thể kiểm tra lại mã đơn hoặc [liên hệ CSKH](/support).';
  const labels={
    NONE:'Chưa có xác nhận hoàn tiền cho đơn này.',
    SIMULATED:'Khoản hoàn được ghi nhận ở chế độ mô phỏng.',
    PENDING:'Khoản hoàn đang chờ xử lý.',
    REFUNDED:'Hệ thống ghi nhận trạng thái đã hoàn tiền.',
    FAILED:'Yêu cầu hoàn tiền chưa thành công.',
  };
  const refundStatus=booking.paymentStatus==='SIMULATED'&&booking.refundStatus==='REFUNDED'
    ? 'SIMULATED' : booking.refundStatus;
  return (booking.status==='CANCELLED'?'Đơn đã hủy. ':'')+
    (labels[refundStatus]||labels.NONE)+' Nếu cần đối chiếu số dư, bạn có thể [liên hệ CSKH](/support).';
}

export async function describeRecentPaymentAttempt({authUser,nowDate,mockAttempts}) {
  if (authUser?.role!=='CUSTOMER' || !authUser.id) return null;
  const oldest=new Date(+nowDate-15*60000);
  let attempts;
  if (Array.isArray(mockAttempts)) {
    attempts=mockAttempts.filter(attempt=>String(attempt.userId)===String(authUser.id) &&
      +new Date(attempt.createdAt)>=+oldest && +new Date(attempt.createdAt)<=+nowDate);
  } else {
    if (mongoose.connection.readyState!==1 || !mongoose.isObjectIdOrHexString(authUser.id)) return null;
    attempts=await PaymentIntent.find({userId:authUser.id,createdAt:{$gte:oldest,$lte:nowDate}})
      .select('status mode -_id').limit(2).setOptions({timeoutMS:1500}).lean().catch(()=>null);
    if (!attempts) return 'Mình chưa xác minh được lần thanh toán vừa thực hiện.';
  }
  if (!attempts.length) return null;
  if (attempts.length>1) return 'Có nhiều giao dịch gần đây. Hãy mở đúng trang thanh toán hoặc nhờ CSKH đối chiếu giao dịch vừa thực hiện.';
  const [attempt]=attempts;
  const statuses={
    PENDING:'đang chờ xác nhận', FAILED:'được ghi nhận thất bại', CANCELLED:'đã hủy',
    PAID:'đã ghi nhận thanh toán, đang chờ cấp vé', ISSUED:'đã cấp vé',
    REFUND_REQUIRED:'cần đối chiếu hoàn tiền',
  };
  const status=statuses[attempt.status];
  return status && attempt.mode==='SANDBOX' ? 'Lần thanh toán thử nghiệm gần đây '+status+'.' :
    'Mình chưa xác minh được trạng thái của lần thanh toán này.';
}

const formatSingleTicketBlock = (b, lang = 'vi', indexPrefix = '') => {
  if (lang === 'en') {
    const timePart = b.time ? `**${b.time}** (${b.date})` : 'Updating time';
    const checkInNote = b.isCheckedIn ? ' • Checked in' : '';
    const comboNote = b.concessions ? `\n  🍿 Concessions: ${b.concessions}` : '';
    return `${indexPrefix}🎟️ Code: **\`${b.bookingCode}\`** — **${b.movieTitle}**\n  🕒 Showtime: ${timePart} | **${b.roomName}** (${b.cinemaName})\n  💺 Seats: **${b.seats}** | Total: **${b.totalAmountFormatted}** (${b.paymentMethod || 'Online'})\n  📌 Status: **${b.statusLabelEn}**${checkInNote}${comboNote}`;
  }

  const timePart = b.time ? `**${b.time}** (${b.relativeDayLabel || b.date})` : 'Đang cập nhật giờ';
  const checkInNote = b.isCheckedIn ? ' • Đã soát vé' : ' • Chưa soát vé';
  const comboNote = b.concessions ? `\n  🍿 Combo: ${b.concessions}` : '';
  return `${indexPrefix}🎟️ Mã đặt vé: **\`${b.bookingCode}\`** — **${b.movieTitle}**\n  🕒 Suất chiếu: ${timePart} | **${b.roomName}** (${b.cinemaName})\n  💺 Ghế: **${b.seats}** | Tổng tiền: **${b.totalAmountFormatted}** (${b.paymentMethod || 'Online'})\n  📌 Trạng thái: **${b.statusLabelVi}**${checkInNote}${comboNote}`;
};

/**
 * Tạo phản hồi chuẩn xác, bảo mật cho intent BOOKING_LOOKUP (hỗ trợ VI & EN)
 */
export const buildBookingLookupReply = ({
  lookupResult,
  bookingCode = null,
  authUser = null,
  primaryCinema = {},
  language = 'vi',
}) => {
  const isEn = language === 'en';
  const cinemaHotline = primaryCinema?.hotline || (isEn ? 'unconfirmed' : 'chưa xác minh');

  // 8.3. Chặn xem vé của người khác
  if (lookupResult.forbiddenOtherUser) {
    return {
      reply: isEn
        ? 'Sorry, I cannot provide another person\'s booking information for security reasons. You can only look up tickets belonging to your own account.'
        : 'Xin lỗi, mình không thể cung cấp thông tin đặt vé của người khác vì lý do bảo mật. Bạn chỉ có thể tra cứu những vé thuộc tài khoản của mình.',
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  if (lookupResult.requiresAuth) {
    return {
      reply: isEn
        ? '🔐 Please [sign in to your account](/auth), then open [My Tickets](/my-tickets) to see your bookings.'
        : '🔐 Bạn vui lòng [đăng nhập tài khoản đã đặt vé](/auth), rồi mở [Vé của tôi](/my-tickets) để xem các đơn của mình.',
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  if (lookupResult.dbUnavailable) {
    return {
      reply: isEn
        ? 'I cannot load information from the system right now. Please try again in a few minutes!'
        : 'Hiện tại mình chưa thể tải được thông tin từ hệ thống. Bạn vui lòng thử lại sau ít phút nhé!',
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  if (lookupResult.notFoundForUser) {
    return {
      reply: isEn
        ? `I could not find booking code **${bookingCode}** under your account (**${authUser?.name || 'yours'}**). For security reasons, you can only view tickets belonging to your own account. If you need payment reconciliation, please contact Hotline **${cinemaHotline}**.`
        : `Mình không tìm thấy đơn đặt vé có mã **${bookingCode}** gắn với tài khoản **${authUser?.name || 'của bạn'}**. Vì lý do bảo mật, bạn chỉ có thể tra cứu những vé thuộc tài khoản của mình (hoặc liên hệ Hotline **${cinemaHotline}** nếu cần đối soát giao dịch).`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // 8.1b. Khi ở trang Vé của tôi hỏi "vé này" (NEAREST_UPCOMING)
  if (lookupResult.mode === 'NEAREST_UPCOMING' && !bookingCode && Array.isArray(lookupResult.bookings) && lookupResult.bookings.length > 0) {
    const picked = pickNearestUpcomingBooking(lookupResult.bookings);
    if (picked?.bucket === 'LATEST_ACTIVE') {
      return {
        reply: isEn
          ? `🎟️ **Your upcoming ticket (${authUser?.name || 'Account'}):**\n\n${formatSingleTicketBlock(picked, 'en')}\n\n👉 [View My Tickets & QR Code ➔](/my-tickets)`
          : `🎟️ **Vé sắp chiếu gần nhất của ${authUser?.name || 'bạn'}:**\n\n${formatSingleTicketBlock(picked, 'vi')}\n\n👉 [Mở Vé của tôi & Mã QR ➔](/my-tickets)`,
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }
  }

  // 8.1. Kiểm tra vé vừa đặt (chỉ hiển thị đơn mới nhất, không đổ toàn bộ lịch sử cũ)
  if (lookupResult.mode === 'LATEST' && !bookingCode) {
    const latest = lookupResult.bookings?.[0];
    if (!latest || (latest.bucket === 'PAST_WATCHED' && latest.isPastShowtime)) {
      return {
        reply: isEn
          ? 'I could not find any new ticket booking on your account at the moment.'
          : 'Hiện tại mình chưa tìm thấy giao dịch đặt vé mới nào của bạn.',
        movieCard: null,
        movieCards: [],
        quickReplies: [],
        recommendedMovie: '',
      };
    }

    return {
      reply: isEn
        ? `🎟️ **Your latest ticket booking (${authUser?.name || 'Account'}):**\n\n${formatSingleTicketBlock(latest, 'en')}\n\n👉 [View My Tickets & QR Code ➔](/my-tickets)`
        : `🎟️ **Giao dịch đặt vé mới nhất của ${authUser?.name || 'bạn'}:**\n\n${formatSingleTicketBlock(latest, 'vi')}\n\n👉 [Mở Vé của tôi & Mã QR ➔](/my-tickets)`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // Trường hợp chưa có bất kỳ đơn vé nào
  if (!lookupResult.bookings || lookupResult.bookings.length === 0) {
    return {
      reply: isEn
        ? 'I could not find any ticket bookings under your account at the moment.'
        : 'Hiện tại mình chưa tìm thấy giao dịch đặt vé mới nào của bạn.',
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // Nếu tra theo 1 mã cụ thể thuộc chính chủ
  if (bookingCode && lookupResult.bookings.length === 1) {
    const b = lookupResult.bookings[0];
    return {
      reply: isEn
        ? `🎟️ **Ticket Details:**\n\n${formatSingleTicketBlock(b, 'en')}\n\n👉 [Open My Tickets ➔](/my-tickets)`
        : `🎟️ **Chi tiết đơn đặt vé của ${authUser?.name || 'bạn'}:**\n\n${formatSingleTicketBlock(b, 'vi')}\n\n👉 [Mở Vé của tôi & Mã QR ➔](/my-tickets)`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  // 8.2. Xem lịch sử đặt vé: Phân biệt rõ 4 nhóm (Vé mới nhất / Vé đã xem / Vé đã hủy / Vé chưa thanh toán)
  const newestActive = lookupResult.bookings.filter((b) => b.bucket === 'LATEST_ACTIVE');
  const pastWatched = lookupResult.bookings.filter((b) => b.bucket === 'PAST_WATCHED');
  const paymentReview = lookupResult.bookings.filter((b) => b.bucket === 'PAYMENT_REVIEW');
  const cancelled = lookupResult.bookings.filter((b) => b.bucket === 'CANCELLED');

  const sections = [];
  const exchanged = lookupResult.bookings.filter(b => b.bucket === 'EXCHANGED');
  if (exchanged.length) {
    const title = isEn ? '**Exchanged bookings:**' : '**Đơn đã đổi suất:**';
    sections.push(title + '\n' + exchanged.map((b,i) => formatSingleTicketBlock(b, language, (i+1)+'. ')).join('\n\n'));
  }
  if (newestActive.length > 0) {
    const title = isEn ? '🟢 **Latest / Upcoming Tickets:**' : '🟢 **Vé mới nhất / Sắp xem:**';
    sections.push(
      `${title}\n${newestActive.map((b, i) => formatSingleTicketBlock(b, language, `${i + 1}. `)).join('\n\n')}`
    );
  }
  if (paymentReview.length > 0) {
    const title = isEn ? '⏳ **Payment status to review:**' : '⏳ **Đơn cần đối chiếu thanh toán:**';
    sections.push(
      `${title}\n${paymentReview.map((b, i) => formatSingleTicketBlock(b, language, `${i + 1}. `)).join('\n\n')}`
    );
  }
  if (pastWatched.length > 0) {
    const title = isEn ? '🎬 **Past Watched Tickets:**' : '🎬 **Vé đã xem trong quá khứ:**';
    sections.push(
      `${title}\n${pastWatched.map((b, i) => formatSingleTicketBlock(b, language, `${i + 1}. `)).join('\n\n')}`
    );
  }
  if (cancelled.length > 0) {
    const title = isEn ? '❌ **Cancelled Tickets:**' : '❌ **Vé đã hủy:**';
    sections.push(
      `${title}\n${cancelled.map((b, i) => formatSingleTicketBlock(b, language, `${i + 1}. `)).join('\n\n')}`
    );
  }

  const header = isEn
    ? `🎟️ **Booking History for ${authUser?.name || 'your account'} (${lookupResult.bookings.length} bookings):**`
    : `🎟️ **Lịch sử đặt vé của ${authUser?.name || 'bạn'} (${lookupResult.bookings.length} đơn):**`;
  const footer = isEn
    ? '👉 [Open My Tickets & QR Codes ➔](/my-tickets)'
    : '👉 [Mở Vé của tôi & Mã QR ➔](/my-tickets)';

  return {
    reply: `${header}\n\n${sections.join('\n\n')}\n\n${footer}`,
    movieCard: null,
    movieCards: [],
    quickReplies: [],
    recommendedMovie: '',
  };
};
export const pickNearestUpcomingBooking = (bookings = [], nowDate = new Date()) => {
  if (!Array.isArray(bookings) || bookings.length === 0) return null;
  const nowMs = nowDate.getTime();
  const upcomingActive = bookings
    .filter((b) => {
      if (b.bucket !== 'LATEST_ACTIVE' || b.status !== 'PAID' || b.isCheckedIn) return false;
      if (!b.startTimeIso) return !b.isPastShowtime;
      const stMs = new Date(b.startTimeIso).getTime();
      return !Number.isNaN(stMs) && stMs > nowMs;
    })
    .sort((a, b) => new Date(a.startTimeIso || 0) - new Date(b.startTimeIso || 0));

  return upcomingActive[0] || bookings[0] || null;
};

const formatRemainingDuration = (ms, isEn = false) => {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return isEn
    ? `**${hours} hours ${minutes} minutes**`
    : `**${hours} giờ ${minutes} phút**`;
};

const formatDeadlineVN = (deadlineDate) => {
  const parts = getVNDateParts(deadlineDate);
  return parts ? `${parts.timeStr} (${parts.displayDate})` : deadlineDate.toISOString();
};

/**
 * Kiểm tra điều kiện Đổi / Hủy thực tế của một đơn vé thuộc đúng authUser dựa trên policySnapshot lưu trên đơn
 * (fallback DEFAULT_BOOKING_POLICY 24h cho đơn cũ thiếu snapshot).
 */
export const buildTicketEligibilityReply = ({
  lookupResult,
  bookingCode = null,
  action = 'BOTH',
  nowDate = new Date(),
  defaultPolicy = DEFAULT_BOOKING_POLICY,
  primaryCinema = {},
  language = 'vi',
  authUser = null,
  requireExplicitSelection = false,
}) => {
  const isEn = language === 'en';
  const cinemaHotline = primaryCinema?.hotline || (isEn ? 'unconfirmed' : 'chưa xác minh');
  const sysCancelHours = Number.isFinite(Number(defaultPolicy?.cancelCutoffHours))
    ? Number(defaultPolicy.cancelCutoffHours)
    : DEFAULT_BOOKING_POLICY.cancelCutoffHours;
  const sysExchangeHours = Number.isFinite(Number(defaultPolicy?.exchangeCutoffHours))
    ? Number(defaultPolicy.exchangeCutoffHours)
    : DEFAULT_BOOKING_POLICY.exchangeCutoffHours;

  if (lookupResult.forbiddenOtherUser) {
    return {
      reply: isEn
        ? "Sorry, I cannot provide or check another person's booking information for security reasons. You can only check tickets belonging to your own account."
        : 'Xin lỗi, mình không thể cung cấp hay kiểm tra thông tin đặt vé của người khác vì lý do bảo mật. Bạn chỉ có thể kiểm tra những vé thuộc tài khoản của mình.',
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  if (lookupResult.requiresAuth) {
    return {
      reply: isEn
        ? `🔐 Please **sign in to your account** so I can check the exact exchange/cancellation deadline on your ticket.\n• Current general policy: cancel online at least **${sysCancelHours} hours** and exchange at least **${sysExchangeHours} hours** before showtime.\n\n👉 [Sign in ➔](/auth)`
        : `🔐 Bạn vui lòng **đăng nhập tài khoản** để mình đối chiếu chính xác hạn đổi/hủy lưu trên vé của bạn nhé!\n• Chính sách chung hiện tại: hủy trực tuyến trước giờ chiếu tối thiểu **${sysCancelHours} giờ** và đổi suất trước tối thiểu **${sysExchangeHours} giờ**.\n\n👉 [Đăng nhập ngay ➔](/auth)`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  if (lookupResult.dbUnavailable) {
    return {
      reply: isEn
        ? 'I cannot load booking information from the system right now. Please try again in a few minutes!'
        : 'Hiện tại mình chưa thể tải được thông tin đơn vé từ hệ thống. Bạn vui lòng thử lại sau ít phút nhé!',
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  if (lookupResult.notFoundForUser) {
    return {
      reply: isEn
        ? `I could not find booking code **${bookingCode}** under your account (**${authUser?.name || 'yours'}**). For security reasons, I can only check tickets owned by your account.`
        : `Mình không tìm thấy đơn đặt vé có mã **${bookingCode}** thuộc tài khoản **${authUser?.name || 'của bạn'}**. Vì lý do bảo mật, bạn chỉ có thể kiểm tra vé thuộc chính tài khoản của mình.`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  if (requireExplicitSelection && !bookingCode && lookupResult.bookings?.length > 1) {
    return { reply: isEn ? 'Which booking should I check? Please provide the booking code.' :
      'Bạn muốn kiểm tra vé nào? Cho mình mã đơn trên trang Vé của tôi để đối chiếu chính sách của đúng vé.',
      movieCard:null,movieCards:[],quickReplies:[],recommendedMovie:'' };
  }
  const target = bookingCode
    ? lookupResult.bookings?.[0] || null
    : pickNearestUpcomingBooking(lookupResult.bookings || [], nowDate);

  if (!target) {
    return {
      reply: isEn
        ? `I could not find any ticket bookings under your account at the moment.\n• Current policy: cancel at least **${sysCancelHours} hours** and exchange at least **${sysExchangeHours} hours** before showtime.`
        : `Hiện tại mình chưa tìm thấy đơn đặt vé nào trong tài khoản của bạn.\n• Chính sách hiện hành: hủy trước giờ chiếu tối thiểu **${sysCancelHours} giờ** và đổi suất trước tối thiểu **${sysExchangeHours} giờ**.`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  const snapshot = target.policySnapshot || {};
  const cancelCutoffHours = Number.isFinite(Number(snapshot.cancelCutoffHours))
    ? Number(snapshot.cancelCutoffHours)
    : DEFAULT_BOOKING_POLICY.cancelCutoffHours;
  const exchangeCutoffHours = Number.isFinite(Number(snapshot.exchangeCutoffHours))
    ? Number(snapshot.exchangeCutoffHours)
    : DEFAULT_BOOKING_POLICY.exchangeCutoffHours;

  const headerVi = `🎟️ **Kiểm tra điều kiện vé \`${target.bookingCode}\` — ${target.movieTitle} (${target.time || '--:--'} ${target.date || ''}, ${target.roomName}):**`;
  const headerEn = `🎟️ **Eligibility Check for \`${target.bookingCode}\` — ${target.movieTitle} (${target.time || '--:--'} ${target.date || ''}, ${target.roomName}):**`;

  if (target.status !== 'PAID') {
    return {
      reply: isEn
        ? `${headerEn}\n• Ticket status is **${target.statusLabelEn}**, so online exchange/cancellation is not applicable.\n\n👉 [Open My Tickets ➔](/my-tickets)`
        : `${headerVi}\n• Đơn vé hiện ở trạng thái **${target.statusLabelVi}** nên không áp dụng đổi suất hoặc hủy trực tuyến.\n\n👉 [Mở Vé của tôi ➔](/my-tickets)`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  if (target.paymentStatus && target.paymentStatus !== 'SIMULATED' &&
      !(target.paymentStatus === 'SANDBOX' && target.paymentMode === 'SANDBOX' && sandboxAvailable())) {
    return {
      reply: isEn ? headerEn + '\nOnline ticket changes are unavailable for this payment type. [Contact cinema support](#live-staff-chat).' :
        headerVi + '\nHình thức thanh toán của vé này cần nhân viên kiểm tra trước khi đổi hoặc hủy. [Nhắn CSKH](#live-staff-chat).',
      movieCard: null, movieCards: [], quickReplies: [], recommendedMovie: '',
    };
  }

  if (target.isCheckedIn) {
    return {
      reply: isEn
        ? `${headerEn}\n• ❌ This ticket has already been **checked in**, so it can no longer be exchanged or cancelled.`
        : `${headerVi}\n• ❌ Vé đã được **soát vé (check-in)** nên không còn hỗ trợ đổi suất hoặc hủy vé.`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  if (!target.startTimeIso || target.isPastShowtime) {
    return {
      reply: isEn
        ? `${headerEn}\n• ❌ This showtime has already started or passed, so it is no longer eligible for exchange or cancellation.`
        : `${headerVi}\n• ❌ Suất chiếu của vé này đã bắt đầu hoặc đã qua nên không còn đủ điều kiện đổi suất hay hủy vé.`,
      movieCard: null,
      movieCards: [],
      quickReplies: [],
      recommendedMovie: '',
    };
  }

  const startObj = new Date(target.startTimeIso);
  const canEx = canChangeTicket(startObj, nowDate, exchangeCutoffHours);
  const exDeadline = ticketChangeDeadline(startObj, exchangeCutoffHours);
  const exLeftMs = exDeadline.getTime() - nowDate.getTime();

  const canCan = canChangeTicket(startObj, nowDate, cancelCutoffHours);
  const canDeadline = ticketChangeDeadline(startObj, cancelCutoffHours);
  const canLeftMs = canDeadline.getTime() - nowDate.getTime();

  const untilShowMs = startObj.getTime() - nowDate.getTime();
  const lines = [];

  if (action !== 'CANCEL') {
    if (canEx && target.paymentStatus === 'SIMULATED' && checkoutMode() !== 'SIMULATED') {
      lines.push(isEn ? '• The exchange deadline has not passed. Online exchange is currently unavailable.' :
        '• Vé còn trong hạn đổi. Chức năng đổi trực tuyến hiện chưa khả dụng.');
    } else if (canEx) {
      lines.push(
        isEn
          ? `• ✅ **Showtime Exchange: ELIGIBLE** — policy on this ticket requires at least **${exchangeCutoffHours} hours** before showtime (deadline: **${formatDeadlineVN(exDeadline)}**, remaining ${formatRemainingDuration(exLeftMs, true)}).`
          : `• ✅ **Đổi suất chiếu: ĐỦ ĐIỀU KIỆN** — chính sách lưu trên đơn yêu cầu trước giờ chiếu tối thiểu **${exchangeCutoffHours} giờ** (hạn chót: **${formatDeadlineVN(exDeadline)}**, còn ${formatRemainingDuration(exLeftMs, false)}).`
      );
    } else {
      lines.push(
        isEn
          ? `• ❌ **Online Exchange: PAST DEADLINE** — policy on this ticket requires at least **${exchangeCutoffHours} hours** before showtime (deadline was **${formatDeadlineVN(exDeadline)}**; showtime starts in ${formatRemainingDuration(untilShowMs, true)}). You may contact Hotline **${cinemaHotline}** for counter support up to 60 minutes prior.`
          : `• ❌ **Đổi suất trực tuyến: ĐÃ QUÁ HẠN** — chính sách lưu trên đơn yêu cầu trước giờ chiếu tối thiểu **${exchangeCutoffHours} giờ** (hạn chót lúc **${formatDeadlineVN(exDeadline)}**, suất chiếu chỉ còn ${formatRemainingDuration(untilShowMs, false)}). Bạn có thể liên hệ Hotline **${cinemaHotline}** để kiểm tra hỗ trợ tại quầy trước giờ chiếu 60 phút.`
      );
    }
  }

  if (action !== 'EXCHANGE') {
    if (canCan) {
      lines.push(
        isEn
          ? `• ✅ **Online Cancellation: ELIGIBLE** — policy on this ticket requires at least **${cancelCutoffHours} hours** before showtime (deadline: **${formatDeadlineVN(canDeadline)}**, remaining ${formatRemainingDuration(canLeftMs, true)}).`
          : `• ✅ **Hủy vé trực tuyến: ĐỦ ĐIỀU KIỆN** — chính sách lưu trên đơn yêu cầu trước giờ chiếu tối thiểu **${cancelCutoffHours} giờ** (hạn chót: **${formatDeadlineVN(canDeadline)}**, còn ${formatRemainingDuration(canLeftMs, false)}).`
      );
    } else {
      lines.push(
        isEn
          ? `• ❌ **Online Cancellation: PAST DEADLINE** — policy on this ticket requires at least **${cancelCutoffHours} hours** before showtime (deadline was **${formatDeadlineVN(canDeadline)}**; showtime starts in ${formatRemainingDuration(untilShowMs, true)}).`
          : `• ❌ **Hủy vé trực tuyến: ĐÃ QUÁ HẠN** — chính sách lưu trên đơn yêu cầu trước giờ chiếu tối thiểu **${cancelCutoffHours} giờ** (hạn chót lúc **${formatDeadlineVN(canDeadline)}**, suất chiếu chỉ còn ${formatRemainingDuration(untilShowMs, false)}).`
      );
    }
  }

  const footer = isEn
    ? `\n\n👉 [Open My Tickets to perform action ➔](/my-tickets)\n*(No changes have been made to your booking yet.)*`
    : `\n\n👉 [Mở trang Vé của tôi để thực hiện ➔](/my-tickets)\n*(Hệ thống chưa tự động thay đổi đơn vé của bạn.)*`;

  return {
    reply: `${isEn ? headerEn : headerVi}\n${lines.join('\n')}${footer}`,
    movieCard: null,
    movieCards: [],
    quickReplies: [],
    recommendedMovie: '',
  };
};
