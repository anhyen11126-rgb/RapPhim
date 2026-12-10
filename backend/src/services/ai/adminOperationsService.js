import Movie from '../../models/Movie.js';
import Room from '../../models/Room.js';
import Showtime from '../../models/Showtime.js';
import Booking from '../../models/Booking.js';
import SupportTicket from '../../models/SupportTicket.js';
import SupportConversation from '../../models/SupportConversation.js';
import { getFilmBusinessYearReport } from '../filmBusinessService.js';
import { getYearFinanceConfiguration } from '../filmBusinessConfigService.js';
import { ScheduleConflict } from '../../controllers/adminController.js';
import { analyzeRoomIncident } from '../roomIncident.js';
import { computeShowtimeLifecycle } from '../showtimeLifecycleService.js';
import { formatVietnamDateKey } from '../../utils/statisticsUtils.js';
import { removeVietnameseTones } from './intentService.js';
import { formatVND } from './pricingService.js';

const dayKey = date => formatVietnamDateKey(date, 'YYYY-MM-DD');
const clock = date => new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit',
}).format(new Date(date));
const dateTime = date => `${clock(date)} ${formatVietnamDateKey(date)}`;
const counts = async (model, statuses, filter = {}) =>
  Promise.all(statuses.map(async ([status, label]) => `${label}: ${await model.countDocuments({ ...filter, status })}`));

export async function readAdminOperations({ message, window, now }) {
  const query = removeVietnameseTones(message);
  const period = { createdAt: { $gte: window.startDate, $lte: now } };
  if (/\b(su co|bao tri|room incident|maintenance)\b/.test(query)) {
    const number = query.match(/\b(?:phong|room|p)\s*0*(\d+)\b/)?.[1];
    const roomId = query.match(/\b(?:room id|roomid)\s*[:#]?\s*([a-f0-9]{24})\b/)?.[1];
    const showtimeId = query.match(/\b(?:showtime id|showtimeid|suat)\s*[:#]?\s*([a-f0-9]{24})\b/)?.[1];
    let scope;
    if (showtimeId) scope = { mode: 'SINGLE', showtimeId };
    else if (number || roomId) {
      const rooms = await Room.find(roomId ? { _id: roomId } : {
        roomNumber: Number(number),
      }).select('_id').limit(2).lean();
      if (rooms.length !== 1) return 'Cần xác định duy nhất phòng nguồn. Hãy nhập Room ID hoặc Showtime ID.';
      scope = { mode: 'FUTURE', fromRoomId: String(rooms[0]._id) };
      const dates = message.match(/\b\d{4}-\d{2}-\d{2}\b/g) || [];
      if (dates.length) scope = { ...scope, mode: 'RANGE', startDate: dates[0], endDate: dates.at(-1) };
    } else {
      const rooms = await Room.find({ $or: [{ status: 'MAINTENANCE' }, { 'maintenance.startTime': { $ne: null } }] })
        .select('name maintenance.startTime').sort({ roomNumber: 1 }).limit(11).lean();
      const list = rooms.slice(0, 10).map(room => room.name).join(', ');
      return `${list ? 'Phòng có bảo trì: ' + list + (rooms.length > 10 ? ', …' : '') + '. ' : 'Không có phòng được đánh dấu bảo trì. '}Nhập số phòng hoặc Showtime ID để xem phương án điều phối.`;
    }
    try {
      const incident = await analyzeRoomIncident(scope);
      const stays = incident.protected.filter(row => row.kind === 'CUSTOMER').length;
      const plan = incident.plans.slice(0, 3).map(item => {
        const details = item.changes.slice(0, 3).map(row =>
          `${row.title}, ${row.before.room} lúc ${dateTime(row.before.start)} → ${row.after ? row.after.room + ' lúc ' + dateTime(row.after.start) : 'đề xuất giảm suất'}`);
        return `Phương án ${item.strategy}: ${item.changes.length} suất thay đổi, giảm ${item.capacityLost} ghế. ${details.join('; ')}${item.changes.length > 3 ? '; …' : ''}`;
      });
      return [`Sự cố phòng: ${incident.count} suất ảnh hưởng, ${incident.protected.length} suất được bảo vệ (${stays} liên quan đến khách/thanh toán).`,
        ...plan, plan.length ? 'Mở Quản lý suất chiếu để kiểm tra lại và xác nhận phương án.' :
          'Chưa có phương án khả thi trong phạm vi này. Mở Quản lý suất chiếu để xem chi tiết.'].join('\n');
    } catch (error) {
      if (!(error instanceof ScheduleConflict)) throw error;
      return `${error.message} Kiểm tra lại nguồn sự cố trong Quản lý suất chiếu.`;
    }
  }
  if (/\b(cskh|cham soc khach hang|ho tro khach|hoi thoai|phieu ho tro|support|handoff)\b/.test(query)) {
    const [threads, tickets] = await Promise.all([
      counts(SupportConversation, [['WAITING', 'Chờ nhân viên'], ['ACTIVE', 'Đang hỗ trợ']]),
      counts(SupportTicket, [['PENDING', 'Chờ xử lý'], ['PROCESSING', 'Đang xử lý']]),
    ]);
    return `Hàng chờ CSKH hiện tại\nChat: ${threads.join(' · ')}\nPhiếu hỗ trợ: ${tickets.join(' · ')}\nMở Quản lý CSKH để xem hồ sơ, tiếp nhận hoặc phản hồi.`;
  }
  if (/\b(tai chinh|chi phi|loi nhuan|doanh thu thuan|hoa von|finance|net revenue|expenses?|profit)\b/.test(query)) {
    const customStart = dayKey(window.startDate);
    const customEnd = dayKey(window.endDate);
    const years = [...new Set([Number(customStart.slice(0, 4)), Number(customEnd.slice(0, 4))])];
    const reports = await Promise.all(years.map(async year => {
      const configuration = await getYearFinanceConfiguration(year);
      return getFilmBusinessYearReport({ year, ...configuration,
        filters: { timeRange: 'custom', customStart, customEnd, timeline: false, revenueBasis: 'sales' }, respectPeriod: true });
    }));
    const elapsed = reports.filter(report => report.monthly.some(month => month.hasData && month.status !== 'FUTURE'));
    if (!elapsed.length) return 'Kỳ báo cáo chưa có dữ liệu tài chính để kết luận.';
    const result = ['SIMULATED', 'VERIFIED'].map(source => {
      const values = elapsed.map(report => source === 'SIMULATED' ? report.summary.model.SIMULATED : report.summary.actual);
      const label = source === 'SIMULATED' ? 'Mô phỏng · chi phí dự toán' : 'Xác minh · chi phí ghi nhận';
      const revenue = values.reduce((sum, value) => sum + value.revenue, 0);
      const cost = values.every(value => value.cost != null) ? values.reduce((sum, value) => sum + value.cost, 0) : null;
      const completed = elapsed.reduce((sum, report) => sum + report.completedRevenue[source], 0);
      return label + ': Doanh thu bán thuần ' + formatVND(revenue) +
        ', doanh thu khai thác theo ngày chiếu ' + formatVND(completed) + '. ' + (cost == null
        ? 'Chưa đủ dữ liệu chi phí để kết luận lợi nhuận.'
        : 'Chi phí ' + formatVND(cost) + ', lợi nhuận tạm tính trước khấu hao ' + formatVND(revenue - cost) + '.');
    });
    return ['Tài chính ' + window.label + ' · doanh thu bán theo ngày mua', ...result,
      'Xem Thống kê & Báo cáo để đối soát và xem mục tiêu hòa vốn chi tiết.'].join('\n');
  }
  if (/\b(don (?:dat )?ve|hoan tien|huy ve|doi ve|booking|refund|ticket orders?)\b/.test(query)) {
    const code = message.match(/\b((?:DVN|DAV|MTX|BK|VE)[-_]?[A-Z0-9]{3,36}(?:[-_][A-Z0-9]{2,8})?)\b/i)?.[1];
    if (code) {
      const booking = await Booking.findOne({ bookingCode: code.toUpperCase() })
        .select('bookingCode status paymentStatus refundStatus showtimeId').populate('showtimeId', 'startTime').lean();
      if (!booking) return 'Không tìm thấy đơn theo mã đã nhập. Kiểm tra lại tại Quản lý đặt vé.';
      return `Đơn ${booking.bookingCode}: ${booking.status} · thanh toán ${booking.paymentStatus}${booking.refundStatus ? ' · hoàn tiền ' + booking.refundStatus : ''}${booking.showtimeId?.startTime ? ' · suất ' + dateTime(booking.showtimeId.startTime) : ''}. Mở Quản lý đặt vé để kiểm tra và xác nhận thao tác.`;
    }
    const statuses = await counts(Booking, [['PAID', 'Đã ghi nhận'], ['PENDING', 'Chờ xử lý'], ['CANCELLED', 'Đã hủy'], ['EXCHANGED', 'Đã đổi']], period);
    const paid = await Promise.all(['SIMULATED', 'VERIFIED'].map(paymentStatus => Booking.countDocuments({ ...period, status: 'PAID', paymentStatus })));
    return `Đơn vé ${window.label}\n${statuses.join(' · ')}\nTrong nhóm đã ghi nhận: ${paid[0]} mô phỏng, ${paid[1]} xác minh.\nNhập mã đơn để tra cứu trạng thái, hoặc mở Quản lý đặt vé để xác nhận thay đổi.`;
  }
  if (/\b(lich chieu|suat chieu|showtimes?|schedule)\b/.test(query) &&
      !/\b(lap day|vang khach|cao diem|it khach|chi so|hieu suat|dieu chinh|occupancy|low traffic|adjust|doi lich|xoa suat|tao suat|huy suat)\b/.test(query)) {
    const dates = message.match(/\b\d{4}-\d{2}-\d{2}\b/g) || [];
    const day = dates[0] || dayKey(new Date(+now + (/\b(ngay mai|tomorrow)\b/.test(query) ? 86400000 : 0)));
    const start = new Date(day + 'T00:00:00+07:00');
    if (!Number.isFinite(+start) || dayKey(start) !== day) return 'Vui lòng nhập ngày chiếu hợp lệ theo định dạng YYYY-MM-DD.';
    const filter = { startTime: { $gte: start, $lt: new Date(+start + 86400000) } };
    const [total, slots] = await Promise.all([
      Showtime.countDocuments(filter),
      Showtime.find(filter).select('movieId roomName roomId movieDuration startTime endTime cleaningMinutes cleaningEndTime cancelledAt lifecycleStatus')
        .populate('movieId', 'title duration').populate('roomId', 'name').sort({ startTime: 1, _id: 1 }).limit(10).lean(),
    ]);
    return [`Lịch chiếu ${day}: ${total} suất${total > slots.length ? ', hiển thị 10 suất đầu' : ''}.`,
      ...slots.map(slot => `${clock(slot.startTime)} · ${slot.movieId?.title || 'Thiếu thông tin phim'} · ${slot.roomId?.name || slot.roomName || 'Chưa rõ phòng'} · ${computeShowtimeLifecycle(slot, now).lifecycleStatus}`),
      'Mở Quản lý suất chiếu để xem đầy đủ và xác nhận thay đổi.'].join('\n');
  }
  if (/\b(danh muc phim|quan ly phim|phim dang chieu|phim sap chieu|phim da chieu|movie catalog|now showing|coming soon)\b/.test(query)) {
    const status = /\b(sap chieu|coming soon)\b/.test(query) ? 'COMING_SOON' :
      /\b(da chieu)\b/.test(query) ? 'ENDED' : /\b(dang chieu|now showing)\b/.test(query) ? 'NOW_SHOWING' : null;
    const filter = status ? { status } : {};
    const [total, movies] = await Promise.all([
      Movie.countDocuments(filter),
      Movie.find(filter).select('title status releaseDate').sort({ releaseDate: -1, _id: 1 }).limit(10).lean(),
    ]);
    return [`Danh mục phim: ${total} phim${total > movies.length ? ', hiển thị 10 phim gần nhất theo ngày phát hành' : ''}.`,
      ...movies.map(movie => `${movie.title} · ${{ NOW_SHOWING: 'Đang chiếu', COMING_SOON: 'Sắp chiếu', ENDED: 'Đã kết thúc' }[movie.status] || 'Chưa rõ trạng thái'}${movie.releaseDate ? ' · ' + formatVietnamDateKey(movie.releaseDate) : ''}`),
      'Mở Quản lý phim để xem đầy đủ và xác nhận thay đổi.'].join('\n');
  }
  return null;
}
