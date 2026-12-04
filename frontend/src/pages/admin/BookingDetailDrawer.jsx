import { X, Copy, Printer, FileSpreadsheet, Clock, Film, MapPin, Armchair, CreditCard, History } from 'lucide-react';
import { formatBookingDate as fmtDt, orderLabels, paymentLabels, paymentMethods } from './bookingDisplay';

const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const transactionLabels = {
  ...orderLabels,
  FAILED: 'Thất bại',
  ISSUED: 'Đã phát hành vé',
  REFUND_REQUIRED: 'Cần hoàn tiền',
  REFUND_PENDING: 'Chờ hoàn tiền',
  REFUND_PROCESSING: 'Đang hoàn tiền',
  REFUNDED: 'Đã hoàn tiền',
  REFUND_FAILED: 'Hoàn tiền thất bại',
};
export default function BookingDetailDrawer({ booking, loading, error, onClose, onCopy, onPrint, onExportOne }) {
  const combos = booking?.priceSnapshot?.combos;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="booking-detail-title"
        className="w-full max-w-xl h-full bg-[#11152F] border-l border-[#AA9BFF]/25 text-[#F8F7FF] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-[#0B1026]/80">
          <div>
            <h2 id="booking-detail-title" className="text-base font-bold text-white">Chi tiết đơn đặt vé</h2>
            {booking?.bookingCode && (
              <p className="text-xs text-cyan-300 font-mono mt-0.5">{booking.bookingCode}</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {booking && (
              <>
                <button
                  type="button"
                  onClick={() => onCopy(booking.bookingCode)}
                  className="p-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
                  title="Sao chép mã vé"
                >
                  <Copy className="w-4 h-4" />
                </button>
                {booking.canPrint && (
                  <button
                    type="button"
                    onClick={() => onPrint(booking)}
                    className="p-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
                    title="In vé"
                  >
                    <Printer className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onExportOne(booking)}
                  className="p-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
                  title="Xuất đơn Excel"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg bg-slate-800/80 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 cursor-pointer"
              aria-label="Đóng"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-sm">
          {loading ? (
            <div className="py-12 text-center text-slate-400">Đang tải chi tiết đơn...</div>
          ) : error ? (
            <p role="alert" className="text-rose-300">{error}</p>
          ) : booking && (
            <>
              {/* Khách hàng & Trạng thái */}
              <div className="grid grid-cols-2 gap-3 bg-[#0B1026]/70 border border-slate-800 rounded-xl p-4">
                <div>
                  <div className="text-[11px] text-slate-400">Khách hàng</div>
                  <div className="font-semibold text-white mt-0.5">{booking.customerName || '—'}</div>
                  <div className="text-xs text-slate-300 mt-0.5">{booking.customerPhone || '—'}</div>
                  <div className="text-xs text-slate-400 truncate">{booking.customerEmail || '—'}</div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-slate-400">Trạng thái đơn / Thanh toán</div>
                  <div className="font-bold text-cyan-300 mt-0.5">{orderLabels[booking.status] || '—'}</div>
                  <div className="text-xs text-amber-300 mt-0.5">{paymentLabels[booking.paymentStatus] || '—'}</div>
                  <div className="text-xs text-slate-400 mt-0.5">{paymentMethods[booking.paymentMethod] || '—'}</div>
                </div>
              </div>

              {/* Thời gian đặt & thanh toán */}
              <div className="bg-[#0B1026]/70 border border-slate-800 rounded-xl p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-cyan-300 uppercase">
                  <Clock className="w-3.5 h-3.5" /> Thời gian
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-slate-400">Đặt vé:</span>{' '}
                    <span className="text-white font-mono">{fmtDt(booking.createdAt)}</span>
                  </div>
                  <div>
                    <span className="text-slate-400">Thanh toán:</span>{' '}
                    <span className="text-white font-mono">{fmtDt(booking.paidAt)}</span>
                  </div>
                </div>
              </div>

              {/* Suất chiếu & Phòng */}
              <div className="bg-[#0B1026]/70 border border-slate-800 rounded-xl p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-purple-300 uppercase">
                  <Film className="w-3.5 h-3.5" /> Suất chiếu & Phòng
                </div>
                <div className="flex items-start gap-3">
                  {booking.showtime?.movie?.poster && (
                    <img
                      src={booking.showtime.movie.poster}
                      alt={booking.showtime.movie.title}
                      className="w-12 h-16 object-cover rounded-lg border border-slate-700 shrink-0"
                    />
                  )}
                  <div className="space-y-1 text-xs">
                    <div className="font-bold text-white text-sm">{booking.showtime?.movie?.title || '—'}</div>
                    <div className="text-slate-300">
                      Giờ chiếu: <span className="font-mono text-cyan-300">{fmtDt(booking.showtime?.startTime)}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-slate-300">
                      <MapPin className="w-3.5 h-3.5 text-amber-400" />
                      <span>{booking.showtime?.roomName || '—'}</span>
                      {booking.showtime?.roomType && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-amber-300">
                          {booking.showtime.roomType}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Toàn bộ ghế */}
              <div className="bg-[#0B1026]/70 border border-slate-800 rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-emerald-300 uppercase">
                  <span className="flex items-center gap-2"><Armchair className="w-3.5 h-3.5" /> Danh sách ghế</span>
                  <span>{booking.seatCodes?.length || 0} ghế</span>
                </div>
                <ul aria-label="Danh sách ghế" className="flex flex-wrap gap-1.5">
                  {(booking.seatCodes || []).map((code) => (
                    <li key={code} className="px-2 py-1 rounded bg-slate-800 border border-slate-700 text-xs font-mono text-white">
                      {code}
                    </li>
                  ))}
                </ul>
              </div>

              {/* Combo & Tổng tiền */}
              <div className="bg-[#0B1026]/70 border border-slate-800 rounded-xl p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-300 uppercase">
                  <CreditCard className="w-3.5 h-3.5" /> Combo & Thanh toán
                </div>
                {combos?.length > 0 ? (
                  <ul className="space-y-1 text-xs text-slate-300">
                    {combos.map((c, idx) => (
                      <li key={idx} className="flex justify-between">
                        <span>{c.name} × {c.quantity}</span>
                        <span className="font-mono">{money.format((c.price || 0) * (c.quantity || 1))}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-xs text-slate-300">{booking.concessions || 'Không kèm combo'}</div>
                )}
                <div className="pt-2 border-t border-slate-800 flex items-center justify-between font-bold">
                  <span>Tổng tiền</span>
                  <span className="text-base text-cyan-300 font-mono">{money.format(booking.totalAmount || 0)}</span>
                </div>
              </div>

              {/* Giao dịch & Lịch sử hủy/đổi */}
              {(booking.transaction || (booking.refunds && booking.refunds.length > 0) || (booking.exchangeHistory && booking.exchangeHistory.length > 0) || booking.cancelledAt) && (
                <div className="bg-[#0B1026]/70 border border-slate-800 rounded-xl p-4 space-y-2 text-xs">
                  <div className="flex items-center gap-2 font-bold text-slate-300 uppercase">
                    <History className="w-3.5 h-3.5" /> Lịch sử giao dịch & Hủy/Đổi
                  </div>
                  {booking.transaction && (
                    <div className="text-slate-300">
                      Mã GD: <span className="font-mono text-white">{booking.transaction.transactionNo || booking.transaction._id}</span> ({transactionLabels[booking.transaction.status] || '—'})
                    </div>
                  )}
                  {booking.cancelledAt && (
                    <div className="text-rose-300">
                      Đã hủy lúc: {fmtDt(booking.cancelledAt)} {booking.cancelReason ? `— ${booking.cancelReason}` : ''}
                    </div>
                  )}
                  {booking.refunds?.map((r) => (
                    <div key={r._id} className="text-emerald-300">
                      Hoàn tiền: {money.format(r.amount || 0)} ({transactionLabels[r.status] || '—'}) — {fmtDt(r.createdAt)}
                    </div>
                  ))}
                  {booking.exchangeHistory?.map((ex, i) => (
                    <div key={i} className="text-amber-300">
                      Đổi suất: {fmtDt(ex.exchangedAt || ex.createdAt)}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
