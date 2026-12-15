import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

export const financeHints = {
  revenue: 'Bán thuần của các đơn hợp lệ theo ngày mua, gồm vé và bắp nước, sau giảm giá và hoàn đủ điều kiện. Nguồn mô phỏng và nguồn đã xác minh được tách riêng.',
  cost: 'Ở nguồn mô phỏng, tổng gồm chi phí cố định và biến đổi theo mô hình. Ở nguồn thực tế, dùng chứng từ chi phí đã ghi nhận trong kỳ. Chi trả trong sổ tiền được theo dõi riêng.',
  fixed: 'Phần chi phí cố định đã xác định khi dữ liệu chưa đủ để tính tổng chi phí. Báo cáo giữ trống chỉ tiêu chưa tính được.',
  profit: 'Bán thuần trừ tổng chi phí trong kỳ. Chỉ tiêu trước khấu hao và trước thuế, khác số dư tiền và quỹ dự phòng.',
  opening: 'Số dư vận hành đầu kỳ lọc, bằng số dư mở sổ và toàn bộ biến động vận hành trước kỳ.',
  receipts: 'Tổng tiền thu trong kỳ từ các sự kiện giao dịch đủ điều kiện theo nguồn đang xem. Nếu có thu/hoàn ghi tay chưa đối chiếu, sổ dùng các dòng đã ghi để tránh cộng trùng.',
  refunds: 'Tổng tiền hoàn trong kỳ theo sự kiện hoàn và nguồn đang xem. Khoản này làm giảm số dư vận hành.',
  due: 'Số còn phải trả đầu kỳ cộng các khoản phải chi được ghi sổ trong kỳ.',
  paid: 'Tổng các khoản thanh toán cho nghĩa vụ phải chi được ghi vào sổ tiền trong kỳ.',
  outstanding: 'Số còn phải trả của các khoản đã ghi sổ sau khi đối trừ các lần thanh toán theo khoản tham chiếu.',
  operating: 'Số dư đầu kỳ cộng tiền thu, trừ tiền hoàn và đã chi, trừ tiền chuyển vào quỹ dự phòng và cộng tiền chuyển từ quỹ về vận hành.',
  shortfall: 'Phần còn phải chi vượt số dư vận hành. Khi số dư đủ, giá trị là 0.',
  reserveOpening: 'Số dư quỹ ngay trước kỳ, tính từ vốn quỹ mở sổ và các lần chuyển quỹ trước đó.',
  reserveAdded: 'Tổng tiền chuyển từ vận hành sang quỹ trong kỳ.',
  reserveUsed: 'Tổng tiền chuyển từ quỹ về vận hành trong kỳ. Khoản điều chuyển chưa phải chi phí.',
  reserveBalance: 'Số dư quỹ đầu kỳ cộng tiền bổ sung và trừ tiền sử dụng. Đây là số dư quỹ.',
  reserveBudget: 'Ngân sách dự phòng cấu hình cho tháng, theo dõi riêng với số dư quỹ và tổng chi phí.',
  reserveAllocation: 'Ngân sách dự phòng theo cấu hình, quy đổi theo phần tháng thuộc kỳ lọc. Chỉ tiêu theo dõi riêng, ngoài tổng chi phí và số dư quỹ.',
  threshold: 'Chi phí cố định dự toán của kỳ chia cho tỷ lệ đóng góp dự toán. Tỷ lệ đóng góp là phần doanh thu còn lại sau giá vốn bắp nước và phí thanh toán.',
  breakVariable: 'Doanh thu mục tiêu tại hòa vốn trừ chi phí cố định dự toán.',
  remainingRevenue: 'Phần chi phí cố định chưa được bù bằng doanh thu trừ chi phí biến đổi lũy kế, quy đổi sang doanh thu theo tỷ lệ đóng góp dự toán. Giá trị tối thiểu là 0.',
  recovery: 'Doanh thu ghi nhận trừ chi phí biến đổi lũy kế, chia chi phí cố định mục tiêu. Tỷ lệ có thể vượt 100% khi đã bù hết chi phí cố định.',
  forecast: 'Dự kiến từ sức chứa suất còn lại, gồm suất kế hoạch, nhân tỷ lệ lấp đầy dự báo rồi trừ vé đã bán cho các suất đó. Kết quả nhân doanh thu bình quân giả định trên mỗi vé. Cơ sở theo ngày chiếu cộng doanh thu bán trước chưa ghi nhận; cơ sở ngày mua đã ghi số bán trước.',
  sales: 'Tiền bán thuần theo ngày tạo đơn trong giờ Việt Nam, theo nguồn doanh thu của báo cáo.',
  screened: 'Tiền từ các suất trong kỳ ngày chiếu đã hoàn tất phim và thời gian vệ sinh tính tới thời điểm đối soát.',
  accruedCost: 'Chi phí lũy kế trong kỳ. Nguồn mô phỏng dùng bản quyền, vận hành phân bổ, giá vốn và phí theo mô hình; nguồn đã xác minh dùng chi phí trực tiếp và phân bổ từ chứng từ.',
  filmProfit: 'Lãi hoặc lỗ tạm tính bằng doanh thu theo cơ sở đang báo cáo trừ chi phí của phim; chi phí chung toàn rạp còn được đối soát riêng.',
  margin: 'Lợi nhuận chia doanh thu của phim. Chỉ tính khi có đủ chi phí và doanh thu dương.',
  ticketsToBreakEven: 'Làm tròn lên chi phí cố định mục tiêu chia mức đóng góp mỗi vé. Mức đóng góp gồm doanh thu vé, bắp nước bình quân dự toán, trừ giá vốn và phí bình quân.',
  license: 'Chi phí bản quyền phim theo kỳ, tính từ cấu hình bản quyền hiệu lực và phần kỳ đã phát sinh.',
  allocated: 'Ngân sách vận hành phòng phân bổ cho phim theo phút chiếu và phút vệ sinh, theo thời điểm đối soát.',
  variable: 'Giá vốn dự toán theo doanh thu bắp nước và tỷ lệ giá vốn, cộng phí dự toán theo cơ sở doanh thu tính phí.',
  common: 'Chi phí chung chưa quy vào phim, gồm phần vận hành còn lại và chi phí chuẩn bị đủ điều kiện ở cấp toàn rạp.',
  preparation: 'Chi phí chuẩn bị dự toán theo ngày ghi trong cấu hình, nằm trong phần chi phí chung khi báo cáo toàn rạp.',
};

export default function FinanceHint({ label, topic }) {
  const id = useId();
  const anchor = useRef(null);
  const panel = useRef(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const closing = () => { setPinned(false); setOpen(false); };

  useLayoutEffect(() => {
    if (!open) return undefined;
    const position = () => {
      if (!anchor.current || !panel.current) return;
      const rect = anchor.current.getBoundingClientRect();
      const popover = panel.current;
      const gap = 6;
      const width = popover.offsetWidth;
      const height = popover.offsetHeight;
      popover.style.left = Math.max(gap, Math.min(rect.left, innerWidth - width - gap)) + 'px';
      popover.style.top = Math.max(gap, rect.bottom + height + gap > innerHeight
        ? rect.top - height - gap : rect.bottom + gap) + 'px';
    };
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const outside = event => {
      if (!anchor.current?.contains(event.target) && !panel.current?.contains(event.target)) closing();
    };
    const escape = event => { if (event.key === 'Escape') closing(); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return <>
    <button ref={anchor} type="button" aria-label={'Giải thích ' + label} aria-describedby={open ? id : undefined}
      aria-expanded={open} className="ml-1 inline-flex min-h-6 min-w-6 items-center justify-center rounded align-middle text-cyan-300 hover:bg-cyan-950 focus-visible:outline focus-visible:outline-cyan-300"
      onPointerEnter={event => { if (event.pointerType === 'mouse') setOpen(true); }}
      onPointerLeave={() => { if (!pinned && document.activeElement !== anchor.current) setOpen(false); }}
      onFocus={() => setOpen(true)} onBlur={() => { if (!pinned) setOpen(false); }}
      onClick={() => { if (pinned) closing(); else { setPinned(true); setOpen(true); } }}>
      <Info size={14} aria-hidden="true" />
    </button>
    {open && createPortal(<span ref={panel} id={id} role="tooltip"
      className="fixed z-[110] w-[min(19rem,calc(100vw-12px))] whitespace-normal rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-left text-xs font-normal text-slate-100 shadow-xl">
      {financeHints[topic]}
    </span>, document.body)}
  </>;
}
