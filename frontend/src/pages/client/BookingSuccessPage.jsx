import TicketQr from '../../components/checkout/TicketQr';
import React, { useState, useEffect } from 'react';
import { useLocation, Link, useNavigate } from 'react-router-dom';
import api from '../../services/api';

const seatTypeLabels = { STANDARD: 'Thường', VIP: 'VIP', SWEETBOX: 'Sweetbox' };
const seatLookupKey = code => code.trim().toUpperCase().replace(/^([A-Z])0+(?=\d)/, '$1');

function getConcessionLines(booking) {
  if (booking?.priceSnapshot?.combos?.length) return booking.priceSnapshot.combos;
  return (booking?.concessions || '').split(/,\s*(?=\d+\s*[x×])/i).filter(Boolean).map(line => {
    const match = line.match(/^\s*(\d+)\s*[x×]\s*(.+)$/i);
    return match ? { name: match[2], quantity: Number(match[1]) } : { name: line.trim() };
  });
}

const BookingSuccessPage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const booking = location.state?.booking;
  const movie = booking?.showtime?.movie;
  const showtimeId = booking?.showtime?.id || booking?.showtimeId;
  const roomId = booking?.roomId;
  const movieId = booking?.movieId;
  const [seatMap, setSeatMap] = useState(null);

  // Nếu truy cập thẳng trang này mà không qua bước checkout, chuyển hướng sang trang Vé Của Tôi
  useEffect(() => {
    if (!booking) {
      navigate('/my-tickets', { replace: true });
    }
  }, [booking, navigate]);

  useEffect(() => {
    if (!showtimeId) return;
    const request = new AbortController();
    api.get('/showtimes/' + encodeURIComponent(showtimeId) + '/seats', { signal: request.signal })
      .then(({ data }) => {
        if (request.signal.aborted || data.showtime?.id !== showtimeId ||
          (roomId && data.roomId !== roomId) || (movieId && data.showtime.movie?.id !== movieId)) return;
        setSeatMap({
          showtimeId, roomId, movieId,
          format: data.ticketPrices?.roomTypeLabel,
          seats: new Map((data.seats || []).map(seat => [seatLookupKey(seat.seatNumber), seat])),
        });
      })
      .catch(() => { /* Older tickets can still show their saved seat codes. */ });
    return () => request.abort();
  }, [showtimeId, roomId, movieId]);

  const verifiedMap = seatMap?.showtimeId === showtimeId && seatMap?.roomId === roomId &&
    seatMap?.movieId === movieId ? seatMap : null;
  const seatCodes = (Array.isArray(booking?.seatNumbers) ? booking.seatNumbers : (booking?.seats || '').split(','))
    .map(code => code.trim()).filter(Boolean);
  const seatGroups = new Map();
  const seatRows = new Map();
  for (const code of seatCodes) {
    const seat = verifiedMap?.seats.get(seatLookupKey(code));
    const type = seatTypeLabels[seat?.type] || 'Chưa rõ loại';
    const row = seat?.row || code.match(/^[A-Z]+(?=\d)/i)?.[0].toUpperCase();
    const rowLabel = row ? `Hàng ${row}` : 'Chưa rõ hàng';
    seatGroups.set(type, (seatGroups.get(type) || 0) + 1);
    if (!seatRows.has(rowLabel)) seatRows.set(rowLabel, []);
    seatRows.get(rowLabel).push(code);
  }
  const concessions = getConcessionLines(booking);
  const poster = movie?.posterUrl || movie?.poster;
  const movieDetails = [movie?.genre, movie?.duration > 0 && `${movie.duration} phút`].filter(Boolean).join(' • ');

  // Dữ liệu đặt vé chuẩn xác từ kết quả thực tế
  const ticketData = {
    bookingCode: booking?.bookingCode || '',
    customerName: booking?.customerName || '',
    customerEmail: booking?.customerEmail || '',
    customerPhone: booking?.customerPhone || '',
    movieTitle: movie?.title || 'Thông tin phim chưa khả dụng',
    theaterName: booking?.showtime?.theater?.name || booking?.showtime?.cinema?.name || "D'AVENOR Thanh Khê Plaza",
    roomName: booking?.showtime?.roomName || 'Phòng chiếu',
    time: booking?.showtime?.startTime
      ? new Date(booking.showtime.startTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
      : (booking?.time || '19:15'),
    date: booking?.showtime?.startTime
      ? new Date(booking.showtime.startTime).toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit' })
      : (booking?.date || 'Hôm nay'),
    totalAmount: booking?.totalAmount || 0,
    paymentMethod: booking?.paymentMethod === 'VNPAY' ? 'VNPAY-QR' : (booking?.paymentMethod || 'MOMO'),
  };

  const [copied, setCopied] = useState(false);
  const handleCopyCode = async () => {
    await navigator.clipboard.writeText(ticketData.bookingCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-main)] pb-16 selection:bg-[#7C3AED] selection:text-white">
      {/* 1. THANH TIẾN TRÌNH 3 BƯỚC */}
      <div className="pt-8 pb-6 flex items-center justify-center px-4">
        {/* Hộp viên thuốc trung tâm bo tròn */}
        <div className="inline-flex items-center bg-[var(--bg-secondary)]/90 border border-[#AA9BFF]/25 rounded-full px-4 sm:px-6 py-2 shadow-lg backdrop-blur-md overflow-x-auto max-w-full">
            {/* BƯỚC 1: Hoàn thành (Chọn ghế) */}
            <div className="flex items-center space-x-2.5 shrink-0">
              <div className="w-5 h-5 rounded-full bg-emerald-500 flex items-center justify-center text-white shadow-sm shrink-0">
                <svg className="w-3 h-3 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
              <div className="flex flex-col text-left">
                <span className="text-[9px] font-bold text-[var(--text-muted)] uppercase tracking-wider leading-none">
                  BƯỚC 1
                </span>
                <span className="text-xs font-extrabold text-white leading-tight mt-0.5">
                  Chọn ghế
                </span>
              </div>
            </div>

            {/* Đường line kết nối xanh lá giữa bước 1 và bước 2 */}
            <div className="w-3 sm:w-20 md:w-24 h-[1.5px] bg-emerald-500/80 mx-1.5 sm:mx-4 shrink-0"></div>

            {/* BƯỚC 2: Hoàn thành (Đồ ăn & Thanh toán) */}
            <div className="flex items-center space-x-2.5 shrink-0">
              <div className="w-5 h-5 rounded-full bg-emerald-500 flex items-center justify-center text-white shadow-sm shrink-0">
                <svg className="w-3 h-3 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
              <div className="flex flex-col text-left">
                <span className="text-[9px] font-bold text-[var(--text-muted)] uppercase tracking-wider leading-none">
                  BƯỚC 2
                </span>
                <span className="text-xs font-extrabold text-white leading-tight mt-0.5">
                  Đồ ăn & Thanh toán
                </span>
              </div>
            </div>

            {/* Đường line kết nối giữa bước 2 và bước 3 */}
            <div className="w-3 sm:w-20 md:w-24 h-[1.5px] bg-[#AA9BFF]/30 mx-1.5 sm:mx-4 shrink-0"></div>

            {/* BƯỚC 3: Đang ở đây (Active Capsule Vé điện tử) */}
            <div className="flex items-center space-x-2.5 bg-[#20204B] border border-[#42DFFF]/50 rounded-full pl-1.5 pr-4 py-1 shadow-[0_0_18px_rgba(66,223,255,0.3)] shrink-0">
              <div className="w-6 h-6 rounded-full bg-gradient-to-r from-[#F4A5FF] via-[#A855F7] to-[#42DFFF] text-[#0B1026] flex items-center justify-center text-xs shadow-sm shrink-0">
                🎟️
              </div>
              <div className="flex flex-col text-left">
                <span className="text-[9px] font-bold text-[#42DFFF] uppercase tracking-wider leading-none">
                  BƯỚC 3
                </span>
                <span className="text-xs font-black text-white leading-tight mt-0.5">
                  Vé điện tử
                </span>
              </div>
            </div>
          </div>
      </div>

      <div className="max-w-[1560px] mx-auto px-6 sm:px-10 lg:px-14">
        {/* 2. HEADER THÔNG BÁO THÀNH CÔNG */}
        <div className="text-center max-w-2xl mx-auto mb-10">
          {/* Logo dấu tích xanh tròn phát sáng */}
          <div className="w-16 h-16 rounded-full bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center mx-auto mb-3 shadow-[0_0_25px_rgba(16,185,129,0.3)]">
            <span className="text-emerald-400 text-2xl font-black">✓</span>
          </div>

          <div className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-bold mb-3">
            <span>🛡️</span>
            <span>GIAO DỊCH HOÀN TẤT THÀNH CÔNG</span>
          </div>

          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black bg-gradient-to-r from-[#F4A5FF] via-[#C56BFF] via-[#83F5FF] to-[#F4A5FF] bg-clip-text text-transparent tracking-tight">
            Đặt vé mô phỏng thành công
          </h1>

          <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-2.5 leading-relaxed">
            {booking?.paymentMode === 'SANDBOX'
              ? 'Vé VNPay Sandbox đã có trong Vé của tôi. Mã QR chỉ dùng trong môi trường thử nghiệm.'
              : 'Vé mô phỏng đã có trong mục Vé của tôi. Mã QR áp dụng cho toàn bộ ghế trong đơn.'}
          </p>
        </div>

        {/* 3. BỐ CỤC 2 CỘT: VÉ ĐIỆN TỬ (TRÁI) & CÔNG CỤ XUẤT TRÌNH + CHỈ DẪN (PHẢI) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start mb-10">
          {/* CỘT TRÁI (7 CỘT): CUỐNG VÉ ĐIỆN TỬ E-TICKET CINEMA PASS CÓ VẾT CẮT TICKET CHUẨN MẪU */}
          <div className="lg:col-span-7 min-w-0 bg-[var(--bg-secondary)] border border-[#AA9BFF]/25 rounded-3xl shadow-2xl relative">
            {/* PHẦN TRÊN CỦA VÉ */}
            <div className="p-4 sm:p-6 space-y-4">
              {/* Mã vé & Huy hiệu VIP */}
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#AA9BFF]/20">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                    Mã vé
                  </span>
                  <span title={ticketData.bookingCode}
                    className="truncate max-w-44 text-xs font-black font-mono text-[#42DFFF] bg-[#7C3AED]/30 px-2 py-0.5 rounded border border-[#A855F7]/30">
                    #{ticketData.bookingCode}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="shrink-0 text-[10px] text-[var(--text-muted)] hover:text-white bg-[var(--bg-main)] px-2 py-0.5 rounded border border-[#AA9BFF]/20 transition-colors cursor-pointer"
                    title="Sao chép mã vé"
                    aria-label="Sao chép mã vé"
                  >
                    {copied ? 'Đã sao chép' : '📋'}
                  </button>
                </div>

                <span className="shrink-0 text-[10px] font-black uppercase tracking-wider text-[#42DFFF] bg-[#7C3AED]/30 border border-[#A855F7]/40 px-2.5 py-0.5 rounded-full flex items-center gap-1 shadow-sm">
                  <span>✪</span>
                  <span className="hidden sm:inline">VIP PREMIERE</span>
                </span>
              </div>

              {/* Thông tin phim & Poster thu nhỏ */}
              <div className="flex items-start space-x-4 sm:space-x-5">
                <div className="w-20 h-28 sm:w-24 sm:h-34 rounded-xl overflow-hidden bg-[var(--bg-main)] border border-[#AA9BFF]/25 shrink-0 shadow-md relative">
                  {poster && <img
                    src={poster}
                    alt={ticketData.movieTitle}
                    className="w-full h-full object-cover"
                  />}
                  {movie?.ageRating && <span className="absolute top-1 left-1 bg-red-600 text-white font-black text-[9px] px-1 py-0.2 rounded">
                    {movie.ageRating}
                  </span>}
                </div>

                <div className="flex-1 min-w-0">
                  {verifiedMap?.format && <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                    <span className="bg-[#20204B] text-[#83F5FF] font-extrabold text-[10px] px-2.5 py-0.5 rounded-full border border-[#AA9BFF]/30 uppercase tracking-wider">
                      {verifiedMap.format}
                    </span>
                  </div>}

                  <h3 className="text-xl sm:text-2xl font-black text-white">
                    {ticketData.movieTitle}
                  </h3>
                  {movieDetails && <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-1">{movieDetails}</p>}
                  {movie?.description && <p className="line-clamp-2 text-xs text-[var(--text-muted)] mt-1"
                    title={movie.description}>{movie.description}</p>}

                  <div className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded bg-[#20204B] border border-[#AA9BFF]/25 text-[#42DFFF] text-[10px] font-bold mt-3">
                    <svg className="w-3.5 h-3.5 text-[#42DFFF] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" fill="currentColor" fillOpacity="0.15"></path>
                      <path d="m9 12 2 2 4-4" strokeWidth="2.5"></path>
                    </svg>
                    <span>Bảo hiểm hủy vé D'AVENOR Protection kích hoạt</span>
                  </div>
                </div>
              </div>

              {/* Lưới 4 thông số: Rạp chiếu, Suất chiếu, Vị trí ghế, Thanh toán */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-[#AA9BFF]/20 text-xs">
                <div>
                  <span className="text-[10px] text-[var(--text-muted)] block font-medium">📽️ Rạp chiếu</span>
                  <span className="font-bold text-white text-xs sm:text-sm block mt-0.5 truncate">{ticketData.theaterName}</span>
                  <span className="text-[10px] text-[#42DFFF] font-semibold">{ticketData.roomName}</span>
                </div>

                <div>
                  <span className="text-[10px] text-[var(--text-muted)] block font-medium">🕒 Suất chiếu</span>
                  <span className="font-bold text-white text-xs sm:text-sm block mt-0.5">{ticketData.time}</span>
                  <span className="text-[10px] text-[var(--text-muted)]">{ticketData.date}</span>
                </div>

                <div>
                  <span className="text-[10px] text-[var(--text-muted)] block font-medium">💺 Vị trí ghế</span>
                  <span className="font-black text-[#42DFFF] text-sm sm:text-base block mt-0.5">{seatCodes.length} ghế</span>
                  <ul className="text-[10px] text-[var(--text-muted)] font-medium">
                    {[...seatGroups].map(([type, quantity]) => <li key={type}>{quantity} × {type}</li>)}
                  </ul>
                </div>

                <div>
                  <span className="text-[10px] text-[var(--text-muted)] block font-medium">💳 Thanh toán</span>
                  <span className="font-black text-emerald-400 text-sm sm:text-base block mt-0.5">
                    {ticketData.totalAmount.toLocaleString('vi-VN')} đ
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)]">{ticketData.paymentMethod}</span>
                </div>
              </div>

              {seatRows.size > 0 && (
                <details className="rounded-xl border border-[#AA9BFF]/20 bg-[var(--bg-main)] text-xs">
                  <summary className="cursor-pointer px-3 py-2 font-bold text-[#42DFFF]">Mã ghế theo hàng</summary>
                  <ul tabIndex={0} aria-label="Danh sách mã ghế theo hàng"
                    className="max-h-32 overflow-y-auto overscroll-contain border-t border-[#AA9BFF]/20 px-3 py-1 focus-visible:outline-[#42DFFF]">
                    {[...seatRows].map(([row, codes]) => (
                      <li key={row} className="flex items-baseline gap-3 py-1.5">
                        <span className="shrink-0 font-semibold text-[var(--text-muted)]">{row}</span>
                        <span className="min-w-0 break-words font-mono text-white">{codes.join(', ')}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {/* Hàng bắp nước kèm theo */}
              <div className="bg-[var(--bg-main)] border border-[#AA9BFF]/20 rounded-xl p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-[#7C3AED]/20 border border-[#A855F7]/30 flex items-center justify-center text-sm text-[#42DFFF] shrink-0">
                      🍿
                    </div>
                    <span className="text-[10px] text-[#42DFFF] font-bold block uppercase tracking-wider">
                      Bắp nước đã đặt
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 text-[var(--text-muted)] text-[11px] font-medium bg-[var(--bg-secondary)] px-2 py-1 rounded-lg border border-[#AA9BFF]/20">
                    <span className="text-[#42DFFF]">👤</span>
                    <span className="min-w-0 break-words">{ticketData.customerName} • Thẻ Vàng</span>
                  </div>
                </div>
                {concessions.length ? (
                  <ul aria-label="Sản phẩm bắp nước" className="divide-y divide-[#AA9BFF]/20">
                    {concessions.map(({ name, quantity, concessionId }, index) => (
                      <li key={`${concessionId || name}-${index}`} className="flex justify-between gap-3 py-1.5">
                        <span className="min-w-0 break-words font-bold text-white">{name}</span>
                        {quantity != null && <span className="shrink-0 tabular-nums text-[#42DFFF] font-bold">×{quantity}</span>}
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-[var(--text-muted)]">Chưa đặt bắp nước</p>}
              </div>
            </div>

            {/* VẾT CẮT KHUYẾT CUỐNG VÉ RĂNG CƯA GIỮA (INWARD NOTCH CUTOUTS & PERFORATION) */}
            <div className="relative flex items-center justify-between w-full h-8 my-3">
              {/* Vết khuyết bên trái (Inward Notch Left) */}
              <div className="absolute -left-[1px] top-1/2 -translate-y-1/2 z-20 pointer-events-none select-none">
                <svg width="14" height="28" viewBox="0 0 14 28" fill="none">
                  <path
                    d="M 1 0 A 13 14 0 0 1 1 28 L 0 28 L 0 0 Z"
                    fill="#0B1026"
                  />
                  <path
                    d="M 1 0 A 13 14 0 0 1 1 28"
                    fill="none"
                    stroke="#AA9BFF"
                    strokeOpacity="0.25"
                    strokeWidth="1.2"
                  />
                </svg>
              </div>

              {/* Đường nét đứt xé vé */}
              <div className="w-full border-t border-dashed border-[#AA9BFF]/30 mx-3.5"></div>

              {/* Vết khuyết bên phải (Inward Notch Right - Đối xứng hoàn hảo) */}
              <div className="absolute -right-[1px] top-1/2 -translate-y-1/2 z-20 pointer-events-none select-none -scale-x-100">
                <svg width="14" height="28" viewBox="0 0 14 28" fill="none">
                  <path
                    d="M 1 0 A 13 14 0 0 1 1 28 L 0 28 L 0 0 Z"
                    fill="#0B1026"
                  />
                  <path
                    d="M 1 0 A 13 14 0 0 1 1 28"
                    fill="none"
                    stroke="#AA9BFF"
                    strokeOpacity="0.25"
                    strokeWidth="1.2"
                  />
                </svg>
              </div>
            </div>

            {/* PHẦN DƯỚI: MÃ CHECK-IN NHANH VÀ MÃ VẠCH */}
            <div className="p-4 sm:p-6 text-center space-y-4">
              <div>
                <span className="text-xs sm:text-sm font-black uppercase tracking-wider text-[#42DFFF] block">
                  MÃ CHECK-IN NHANH
                </span>
                <p className="text-[11px] sm:text-xs text-[var(--text-muted)] mt-1.5 max-w-sm mx-auto leading-relaxed">
                  Quét mã bên dưới để vào phòng chiếu và nhận bắp nước tại line ưu tiên D'AVENOR Express.
                </p>
              </div>

              {/* Khối Mã QR Trắng trung tâm với biểu tượng phim ở giữa */}
              <div className="inline-block max-w-full p-4 sm:p-6 bg-white rounded-3xl shadow-2xl relative border-4 border-[#AA9BFF]/30 my-2 [&_img]:max-w-full [&_img]:h-auto">
                <TicketQr token={booking?.qrToken} size={220} />
                {/* Logo icon cuộn phim ở tâm mã QR */}
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 rounded-xl bg-[#7C3AED] text-white flex items-center justify-center shadow-lg border-2 border-white">
                  <svg className="w-5 h-5 text-white" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M18 3v2h-2V3H8v2H6V3H4v18h2v-2h2v2h8v-2h2v2h2V3h-2zM8 17H6v-2h2v2zm0-4H6v-2h2v2zm0-4H6V7h2v2zm10 8h-2v-2h2v2zm0-4h-2v-2h2v2zm0-4h-2V7h2v2z" />
                  </svg>
                </div>
              </div>

              {/* Mã vạch Barcode dạng SVG nét chuẩn */}
              <div className="pt-2 pb-1">
                <div className="flex items-center justify-center space-x-[2px] h-12 w-72 max-w-full mx-auto">
                  {[3, 1, 4, 1, 2, 4, 1, 3, 2, 1, 4, 2, 1, 3, 4, 1, 2, 3, 1, 4, 2, 1, 3, 2, 4, 1, 2, 3, 1, 4, 1, 3, 2].map((w, idx) => (
                    <div key={idx} className="bg-slate-300 h-full rounded-xs" style={{ width: `${w * 1.8}px` }}></div>
                  ))}
                </div>
                <span className="font-mono text-xs font-bold text-[var(--text-muted)] tracking-[0.45em] block mt-2 select-all">
                  8 9 3 8 5 2 0 &nbsp; 9 8 2 3 4 1
                </span>
              </div>

              {/* Thông báo thời gian có mặt & Đồng hồ đếm ngược */}
              <div className="bg-[var(--bg-main)] border border-[#AA9BFF]/25 rounded-2xl p-3.5 sm:p-4 flex items-center justify-between text-xs text-left shadow-md mt-4">
                <div className="flex items-center space-x-3">
                  <div className="w-8 h-8 rounded-full bg-[#7C3AED]/20 border border-[#A855F7]/30 flex items-center justify-center text-[#42DFFF] text-sm shrink-0">
                    ⏰
                  </div>
                  <div>
                    <span className="font-bold text-white block text-xs sm:text-sm">Có mặt trước giờ chiếu 15 phút</span>
                  </div>
                </div>

                <div className="text-right shrink-0 pl-2">
                  <span className="text-[#42DFFF] font-mono font-black text-sm sm:text-base block">
                    03:38:23
                  </span>
                  <span className="text-[10px] text-[#929ABD] block mt-0.5">Đếm ngược</span>
                </div>
              </div>
            </div>
          </div>

          {/* CỘT PHẢI (5 CỘT): LƯU TRỮ, CHỈ DẪN & HỖ TRỢ KHẨN CẤP */}
          <div className="lg:col-span-5 space-y-5">
            {/* THẺ 1: LƯU TRỮ & XUẤT TRÌNH VÉ */}
            <div className="bg-[var(--bg-secondary)] border border-[#AA9BFF]/25 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-3">
              <span className="text-xs font-black uppercase tracking-wider text-white flex items-center gap-2">
                <span>📥</span>
                <span>Lưu Trữ & Xuất Trình Vé</span>
              </span>

              {/* Nút lớn tải PDF với Holographic gradient */}
              <button
                type="button"
                onClick={() => window.print()}
                className="w-full bg-gradient-to-r from-[#F4A5FF] via-[#A855F7] via-[#42DFFF] to-[#83F5FF] text-[#0B1026] font-black py-3 rounded-2xl text-xs sm:text-sm shadow-[0_0_16px_rgba(168,85,247,0.35),0_0_24px_rgba(66,223,255,0.20)] hover:brightness-110 flex items-center justify-center space-x-2 transition-all cursor-pointer hover:scale-[1.01]"
              >
                <span>📥</span>
                <span>Tải vé xuống (PDF Bản Chuẩn)</span>
              </button>

              {/* 2 Nút Apple Wallet & Google Wallet */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  className="bg-[var(--bg-main)] hover:bg-[#20204B] border border-[#AA9BFF]/25 text-[var(--text-main)] font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center space-x-1.5 transition-colors cursor-pointer"
                >
                  <span></span>
                  <span>Apple Wallet</span>
                </button>
                <button
                  type="button"
                  className="bg-[var(--bg-main)] hover:bg-[#20204B] border border-[#AA9BFF]/25 text-[var(--text-main)] font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center space-x-1.5 transition-colors cursor-pointer"
                >
                  <span>Ⓖ</span>
                  <span>Google Wallet</span>
                </button>
              </div>

              {/* 2 Nút Chia sẻ bạn bè & Lịch sử đặt vé */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="bg-[var(--bg-main)] hover:bg-[#20204B] border border-[#AA9BFF]/25 text-[var(--text-muted)] hover:text-[var(--text-main)] font-semibold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center space-x-1.5 transition-colors cursor-pointer"
                >
                  <span>🔗</span>
                  <span>Chia sẻ bạn bè</span>
                </button>
                <Link
                  to="/my-tickets"
                  className="bg-[var(--bg-main)] hover:bg-[#20204B] border border-[#AA9BFF]/25 text-[var(--text-muted)] hover:text-[var(--text-main)] font-semibold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center space-x-1.5 transition-colors text-center"
                >
                  <span>🕒</span>
                  <span>Lịch sử đặt vé</span>
                </Link>
              </div>

              {/* Nút Quay về Trang Chủ */}
              <Link
                to="/"
                className="w-full bg-[var(--bg-main)] hover:bg-[#20204B] border border-[#AA9BFF]/25 text-[var(--text-muted)] hover:text-[var(--text-main)] font-bold py-2.5 rounded-xl text-xs flex items-center justify-center space-x-2 transition-colors block text-center mt-2"
              >
                <span>🏠</span>
                <span>Quay về Trang Chủ</span>
              </Link>
            </div>

            {/* THẺ 2: CHỈ DẪN VÀO RẠP & ĐỖ XE */}
            <div className="bg-[var(--bg-secondary)] border border-[#AA9BFF]/25 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-white flex items-center gap-1.5">
                  <span>🧭</span>
                  <span>Chỉ Dẫn Vào Rạp & Đỗ Xe</span>
                </span>
                <span className="text-[10px] bg-[#7C3AED]/30 border border-[#A855F7]/30 text-[#42DFFF] font-bold px-2 py-0.5 rounded">
                  Tầng 5 - Lotte Center
                </span>
              </div>

              {/* Bản đồ định vị */}
              <div className="w-full h-32 rounded-2xl overflow-hidden bg-[var(--bg-main)] border border-[#AA9BFF]/25 relative shadow">
                <img
                  src="https://images.unsplash.com/photo-1524661135-423995f22d0b?w=600&auto=format&fit=crop"
                  alt="Cinema Location Map"
                  className="w-full h-full object-cover filter brightness-[0.7] contrast-110"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#0B1026]/90 to-transparent"></div>
                <div className="absolute bottom-2.5 left-3 flex items-center space-x-1.5 text-xs font-bold text-white">
                  <span>📍</span>
                  <span>Số Liễu Giai, Ba Đình, Hà Nội</span>
                </div>
              </div>

              {/* 3 Điều cần lưu ý */}
              <div className="space-y-2.5 text-xs text-[var(--text-muted)]">
                <div className="flex items-start space-x-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#20204B] border border-[#AA9BFF]/30 text-[10px] font-bold text-[#42DFFF] flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <p className="leading-relaxed">
                    Gửi xe máy tại Hầm B2 hoặc Ô tô tại Xóm B1 (Quét vé xem phim tại quầy vé để nhận ưu đãi gửi xe 4h miễn phí).
                  </p>
                </div>

                <div className="flex items-start space-x-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#20204B] border border-[#AA9BFF]/30 text-[10px] font-bold text-[#42DFFF] flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <p className="leading-relaxed">
                    Đi thang máy trực tiếp lên Tầng 5, sảnh phòng chiếu IMAX C3 nằm cạnh lối vào Premier Lounge.
                  </p>
                </div>

                <div className="flex items-start space-x-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#20204B] border border-[#AA9BFF]/30 text-[10px] font-bold text-[#42DFFF] flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <p className="leading-relaxed">
                    Nhận kính 3D Laser cao cấp đã được khử khuẩn ngay tại cổng soát vé.
                  </p>
                </div>
              </div>
            </div>

            {/* THẺ 3: HỖ TRỢ KHẨN CẤP TẠI RẠP */}
            <div className="bg-[var(--bg-secondary)] border border-[#AA9BFF]/25 rounded-2xl p-4 flex items-center justify-between shadow-xl">
              <div className="flex items-center space-x-3">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 text-lg">
                  📞
                </div>
                <div>
                  <h5 className="font-bold text-xs text-white">Hỗ trợ khẩn cấp tại rạp</h5>
                  <p className="text-[10px] text-[var(--text-muted)]">Tổng đài viên giải quyết đổi suất/hoàn huỷ</p>
                </div>
              </div>

              <a
                href="tel:19008899"
                className="px-3.5 py-1.5 rounded-xl bg-[#7C3AED]/25 hover:bg-[#7C3AED]/40 border border-[#A855F7]/40 text-[#42DFFF] font-black text-xs transition-colors flex items-center space-x-1"
              >
                <span>📞</span>
                <span>1900 8899</span>
              </a>
            </div>
          </div>
        </div>

        {/* 4. BANNER TÍCH LŨY ĐIỂM THƯỞNG CINEMA REWARDS */}
        <div className="bg-[var(--bg-secondary)] border border-[#AA9BFF]/25 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-xl">
          <div className="flex items-center space-x-3.5">
            <span className="text-2xl shrink-0">🎁</span>
            <div>
              <h4 className="font-black text-sm text-white">Tích lũy 30 Điểm Cinema Rewards</h4>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                {movie?.title ? `Vé xem ${movie.title}` : 'Vé này'} đã cộng điểm thành viên vào tài khoản của bạn, đổi bắp nước miễn phí vào lần xem kế tiếp!
              </p>
            </div>
          </div>

          <button
            type="button"
            className="px-5 py-2 rounded-xl bg-[#20204B] hover:bg-[#25234D] text-[var(--text-main)] font-bold text-xs transition-colors border border-[#AA9BFF]/25 shrink-0 cursor-pointer shadow"
          >
            Xem ví quà tặng
          </button>
        </div>
      </div>
    </div>
  );
};

export default BookingSuccessPage;
