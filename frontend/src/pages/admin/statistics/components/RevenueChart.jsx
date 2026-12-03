import React, { useEffect, useId, useRef, useState } from 'react';
import { formatExactCurrency, formatNumber } from '../utils/statisticsFormatter';

/**
 * Tạo đường cong Monotone Cubic Spline (Fritsch-Carlson) qua tập điểm (x, y)
 * Đảm bảo đường biểu đồ mềm mại nhưng KHÔNG bao giờ vượt quá/thấp hơn giá trị thực tế (no overshoot).
 */
function buildMonotonePath(points) {
  if (!points || points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  if (points.length === 2) {
    return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)} L ${points[1].x.toFixed(2)} ${points[1].y.toFixed(2)}`;
  }

  const n = points.length;
  const dx = [];
  const dy = [];
  const m = [];

  for (let i = 0; i < n - 1; i++) {
    dx[i] = points[i + 1].x - points[i].x;
    dy[i] = points[i + 1].y - points[i].y;
    m[i] = dx[i] !== 0 ? dy[i] / dx[i] : 0;
  }

  const tangents = new Array(n).fill(0);
  tangents[0] = m[0];
  tangents[n - 1] = m[n - 2];

  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (m[i - 1] + m[i]) / 2;
    }
  }

  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const alpha = tangents[i] / m[i];
      const beta = tangents[i + 1] / m[i];
      const s = alpha * alpha + beta * beta;
      if (s > 9) {
        const tau = 3 / Math.sqrt(s);
        tangents[i] = tau * alpha * m[i];
        tangents[i + 1] = tau * beta * m[i];
      }
    }
  }

  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const segDx = (p1.x - p0.x) / 3;
    const cp1x = p0.x + segDx;
    const cp1y = p0.y + tangents[i] * segDx;
    const cp2x = p1.x - segDx;
    const cp2y = p1.y - tangents[i + 1] * segDx;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
  }

  return d;
}

/**
 * Định dạng nhãn trục Y dễ đọc: 0 đ, 5 triệu, 10 triệu, 15 triệu, 20 triệu...
 */
function formatYAxisLabel(val) {
  const num = Number(val || 0);
  if (num === 0) return '0 đ';
  if (num >= 1000000000) {
    const b = Number((num / 1000000000).toFixed(1));
    return `${String(b).replace('.', ',')} tỷ`;
  }
  if (num >= 1000000) {
    const m = Number((num / 1000000).toFixed(1));
    return `${String(m).replace('.', ',')} triệu`;
  }
  if (num >= 1000) {
    return `${Number((num / 1000).toFixed(2)).toLocaleString('vi-VN')}k ₫`;
  }
  return `${num} đ`;
}

/**
 * Tự động tính giới hạn trục Y và danh sách 5 mốc chia đẹp (ví dụ 0, 5tr, 10tr, 15tr, 20tr)
 */
function computeYAxisScale(maxDataValue) {
  const rawMax = Math.max(Number(maxDataValue || 0), 4);
  const niceSteps = [
    1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000,
    250000,
    500000,
    1000000,
    2000000,
    2500000,
    4000000,
    5000000,
    10000000,
    15000000,
    20000000,
    25000000,
    50000000,
    100000000,
  ];
  const targetStep = rawMax / 4;
  const step = niceSteps.find((s) => s >= targetStep) || Math.ceil(targetStep / 5000000) * 5000000;
  const maxDomain = step * 4;
  const ticks = [0, step, step * 2, step * 3, maxDomain];
  return { maxDomain, ticks };
}

function buildSeries(points, baseline) {
  const segments = [];
  let current = [];
  for (const point of [...points, null]) {
    if (point) {
      current.push(point);
    } else if (current.length) {
      segments.push(current);
      current = [];
    }
  }
  const lines = segments.map(buildMonotonePath);
  return {
    line: lines.join(' '),
    area: segments.map((segment, index) =>
      `${lines[index]} L ${segment.at(-1).x} ${baseline} L ${segment[0].x} ${baseline} Z`
    ).join(' '),
  };
}

const dayKey = (day) => day.fullDate || day.date;
const hasValue = (amount) => typeof amount === 'number' && Number.isFinite(amount);
const formatAmount = (amount) => hasValue(amount) ? formatExactCurrency(amount) : 'Chưa có dữ liệu';

const hasExpensePoint = (day) =>
  day.hasExpenseData ?? (day.status !== 'FUTURE' && day.expense != null);

const RevenueChart = ({ data = [], loading = false, showExpenseOverlay = false, financeMode, expenseLabel = 'Chi phí đã ghi nhận' }) => {
  const [hoverIndex, setHoverIndex] = useState(null);
  const [width, setWidth] = useState(0);
  const [firstDay, setFirstDay] = useState(null);
  const [chartStyle, setChartStyle] = useState('line');
  const [seriesMode, setSeriesMode] = useState('category');
  const svgRef = useRef(null);
  const viewportRef = useRef(null);
  const dragRef = useRef(null);
  const gradientId = useId();
  const isFuturePeriod = data.length > 0 && data.every((day) =>
    day.status === 'FUTURE' && !(showExpenseOverlay && hasExpensePoint(day)));
  const showChart = !loading && data.length > 0 && !isFuturePeriod;
  const visibleCount = Math.max(4, Math.floor((Math.min(width || 600, 760) - 60) / (chartStyle === 'bar' ? 47 : 35)));
  const maxStart = Math.max(0, data.length - visibleCount);
  const storedStart = firstDay == null ? -1 : data.findIndex((day) => dayKey(day) === firstDay);
  const start = storedStart < 0 ? maxStart : Math.min(storedStart, maxStart);
  const visibleData = data.slice(start, start + visibleCount);

  const moveTo = (index) => {
    const next = Math.max(0, Math.min(maxStart, index));
    setFirstDay(next === maxStart ? null : dayKey(data[next]));
    setHoverIndex(null);
  };

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!showChart || !viewport) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [showChart]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !maxStart) return;
    let scroll = 0;
    const onWheel = (event) => {
      if (event.ctrlKey || (!event.shiftKey && Math.abs(event.deltaX) <= Math.abs(event.deltaY))) return;
      event.preventDefault();
      scroll += (event.deltaX || event.deltaY) * (event.deltaMode === 1 ? 16 : 1);
      const days = Math.trunc(scroll / 25);
      if (!days) return;
      scroll -= days * 25;
      setFirstDay((current) => {
        const previous = current == null ? -1 : data.findIndex((day) => dayKey(day) === current);
        const next = Math.max(0, Math.min(maxStart, (previous < 0 ? maxStart : previous) + days));
        return next === maxStart ? null : dayKey(data[next]);
      });
      setHoverIndex(null);
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [data, maxStart, showChart]);

  if (loading) {
    return (
      <div className="h-72 flex items-center justify-center bg-[var(--bg-secondary)]/60 rounded-2xl border border-[var(--border-default)]">
        <div className="w-8 h-8 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!showChart) {
    return (
      <div className="min-h-24 flex flex-col items-center justify-center bg-[var(--bg-secondary)]/60 rounded-2xl border border-[var(--border-default)] text-slate-400 text-xs">
        <svg className="w-8 h-8 text-slate-600 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.5"
            d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
          />
        </svg>
        <span>{isFuturePeriod
          ? 'Kỳ báo cáo chưa đến'
          : 'Chưa có dữ liệu doanh thu trong kỳ'}</span>
      </div>
    );
  }

  // Kích thước hệ tọa độ SVG chuẩn (responsive 100% bên trong khung chứa)
  const SVG_WIDTH = 760;
  const SVG_HEIGHT = 276;
  const PAD_LEFT = 72;
  const PAD_RIGHT = 26;
  const PAD_TOP = 20;
  const PAD_BOTTOM = 36;
  const PLOT_WIDTH = SVG_WIDTH - PAD_LEFT - PAD_RIGHT;
  const PLOT_HEIGHT = SVG_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const BASE_Y = PAD_TOP + PLOT_HEIGHT;

  const maxDataVal = data.reduce((max, day) => Math.max(
    max, day.netRevenue ?? 0, day.ticketRevenue ?? 0, day.concessionRevenue ?? 0,
    showExpenseOverlay && hasExpensePoint(day) ? day.expense : 0
  ), 0);
  const { maxDomain, ticks: yTicks } = computeYAxisScale(maxDataVal);

  const dayWidth = PLOT_WIDTH / visibleData.length;
  const barWidth = Math.min(26, dayWidth * 0.34);
  const getX = (idx) => chartStyle === 'bar' ? PAD_LEFT + (idx + 0.5) * dayWidth : visibleData.length <= 1
    ? PAD_LEFT + PLOT_WIDTH / 2
    : PAD_LEFT + (idx / (visibleData.length - 1)) * PLOT_WIDTH;

  const getY = (val) => {
    const clamped = Math.max(0, Math.min(maxDomain, Number(val || 0)));
    return PAD_TOP + PLOT_HEIGHT - (clamped / maxDomain) * PLOT_HEIGHT;
  };

  const getPoints = (field) => visibleData.map((day, index) =>
    day.status !== 'FUTURE' && hasValue(day[field])
      ? { x: getX(index), y: getY(day[field]) }
      : null);
  const byPayment = !financeMode && seriesMode === 'payment';
  const ticketPoints = getPoints(byPayment ? 'verifiedRevenue' : 'ticketRevenue');
  const comboPoints = getPoints(byPayment ? 'simulatedRevenue' : 'concessionRevenue');
  const ticket = buildSeries(ticketPoints, BASE_Y);
  const combo = buildSeries(comboPoints, BASE_Y);
  const netPoints = getPoints('netRevenue');
  const totals = data.reduce((sum, day) => day.status === 'FUTURE' ? sum : ({
    net: sum.net + (day.netRevenue ?? 0),
    verified: sum.verified + (day.verifiedRevenue ?? 0),
    simulated: sum.simulated + (day.simulatedRevenue ?? 0),
  }), { net: 0, verified: 0, simulated: 0 });
  const tickStep = Math.max(1, Math.ceil(visibleData.length / Math.max(3, Math.floor((width || 600) / 48))));
  const xTickIndices = visibleData.map((_, index) => index).filter((index) =>
    index === visibleData.length - 1 ||
    (index % tickStep === 0 && index <= visibleData.length - 1 - tickStep));

  const handlePointerMove = (event) => {
    const drag = dragRef.current;
    if (drag?.id === event.pointerId) {
      const distance = event.clientX - drag.x;
      if (!drag.active && Math.abs(distance) < 5) return;
      drag.active = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      moveTo(drag.start - Math.round(distance / 35));
      return;
    }
    if (event.pointerType === 'touch') return;
    const rect = svgRef.current.getBoundingClientRect();
    const scale = Math.min(rect.width / SVG_WIDTH, rect.height / SVG_HEIGHT);
    const inset = (rect.width - SVG_WIDTH * scale) / 2;
    const position = (event.clientX - rect.left - inset) / scale;
    const ratio = Math.max(0, Math.min(1, (position - PAD_LEFT) / PLOT_WIDTH));
    setHoverIndex(chartStyle === 'bar' ? Math.min(visibleData.length - 1, Math.floor(ratio * visibleData.length))
      : Math.round(ratio * (visibleData.length - 1)));
  };

  const endDrag = (event) => {
    if (dragRef.current?.id === event.pointerId) dragRef.current = null;
  };

  const hoveredItem = hoverIndex == null ? null : visibleData[hoverIndex];
  const hoveredX = hoveredItem ? getX(hoverIndex) : null;

  return (
    <div className="space-y-1 select-none" data-expense-overlay={showExpenseOverlay ? 'true' : 'false'}>
      <div className="flex flex-wrap justify-end gap-2 text-xs text-slate-300">
        {!financeMode && <select aria-label="Nhóm doanh thu" value={seriesMode} onChange={event => setSeriesMode(event.target.value)}
          className="mr-auto rounded-md border border-slate-700 bg-[var(--bg-secondary)] px-2 py-1">
          <option value="category">Vé / Combo</option>
          <option value="payment">Xác minh / Mô phỏng</option>
        </select>}
        <button type="button" aria-pressed={chartStyle === 'line'} onClick={() => setChartStyle('line')}>Đường</button>
        <button type="button" aria-pressed={chartStyle === 'bar'} onClick={() => setChartStyle('bar')}>Cột</button>
      </div>
      {/* Vùng Biểu đồ Area + Line SVG */}
      <div ref={viewportRef} className="relative w-full overflow-hidden">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
          className={`block h-64 w-full touch-pan-y overflow-visible sm:h-72 ${maxStart ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'}`}
          onPointerDown={(event) => {
            if (maxStart && event.isPrimary && event.button === 0) {
              dragRef.current = { id: event.pointerId, x: event.clientX, start, active: false };
            }
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          onPointerLeave={(event) => {
            if (!dragRef.current?.active) endDrag(event);
            setHoverIndex(null);
          }}
        >
          <defs>
            {/* Vùng Gradient nhẹ phía dưới đường Doanh thu vé (Tím Holographic) */}
            <linearGradient id={`${gradientId}-ticket`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#A855F7" stopOpacity="0.34" />
              <stop offset="65%" stopColor="#7C3AED" stopOpacity="0.10" />
              <stop offset="100%" stopColor="#7C3AED" stopOpacity="0.0" />
            </linearGradient>

            {/* Vùng Gradient rất nhẹ phía dưới đường Doanh thu Combo (Vàng Gold) */}
            <linearGradient id={`${gradientId}-combo`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Các đường lưới ngang mảnh & Nhãn trục Y */}
          {yTicks.map((tickVal, idx) => {
            const yPos = getY(tickVal);
            return (
              <g key={idx}>
                <line
                  x1={PAD_LEFT}
                  y1={yPos}
                  x2={SVG_WIDTH - PAD_RIGHT}
                  y2={yPos}
                  stroke="#1E293B"
                  strokeWidth="1"
                  strokeDasharray={tickVal === 0 ? undefined : '4 4'}
                />
                <text
                  x={PAD_LEFT - 10}
                  y={yPos + 4}
                  textAnchor="end"
                  fill="#94A3B8"
                  fontSize="11"
                  fontWeight="600"
                >
                  {formatYAxisLabel(tickVal)}
                </text>
              </g>
            );
          })}

          {/* Vùng Area dưới đường Doanh thu vé */}
          {chartStyle === 'bar' && [ticketPoints, comboPoints].map((points, series) =>
            points.map((point, index) => {
              if (!point) return null;
              const height = BASE_Y - point.y;
              if (!height) return null;
              return (
                <rect
                  key={`${series}-${index}`}
                  x={point.x + (series ? 2 : -barWidth - 2)}
                  y={point.y}
                  width={barWidth}
                  height={height}
                  rx="2"
                  fill={series ? '#F59E0B' : '#A855F7'}
                />
              );
            }))}
          <path d={buildSeries(netPoints, BASE_Y).line} fill="none" stroke="#67E8F9"
            strokeWidth="1.6" strokeDasharray="4 4" pointerEvents="none" />
          {chartStyle === 'line' && ticket.area && <path d={ticket.area} fill={`url(#${gradientId}-ticket)`} />}

          {/* Vùng Area nhẹ dưới đường Doanh thu combo */}
          {chartStyle === 'line' && combo.area && <path d={combo.area} fill={`url(#${gradientId}-combo)`} />}

          {/* Đường Line Doanh thu Bắp nước & Combo (Màu vàng gold #F59E0B) */}
          {chartStyle === 'line' && combo.line && (
            <path
              d={combo.line}
              fill="none"
              stroke="#F59E0B"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Đường Line Doanh thu Vé xem phim (Màu tím holographic #A855F7) */}
          {chartStyle === 'line' && ticket.line && (
            <path
              d={ticket.line}
              fill="none"
              stroke="#A855F7"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {showExpenseOverlay && visibleData.map((day, index) => hasExpensePoint(day) && (
            <rect key={day.fullDate || day.date} x={getX(index) - 3} y={getY(day.expense) - 3}
              width="6" height="6" rx="1" fill="#94A3B8" />
          ))}
          {/* Các điểm chấm nhỏ trên đường biểu đồ */}
          {chartStyle === 'line' && ticketPoints.map((pt, idx) => pt && (
            <circle
              key={`tk-${idx}`}
              cx={pt.x}
              cy={pt.y}
              r={hoverIndex === idx ? 5 : 2.2}
              fill={hoverIndex === idx ? '#FFFFFF' : '#C084FC'}
              stroke="#9333EA"
              strokeWidth={hoverIndex === idx ? 2.5 : 1}
            />
          ))}

          {chartStyle === 'line' && comboPoints.map((pt, idx) => pt && (
            <circle
              key={`cb-${idx}`}
              cx={pt.x}
              cy={pt.y}
              r={hoverIndex === idx ? 4.5 : 1.8}
              fill={hoverIndex === idx ? '#FEF3C7' : '#FBBF24'}
              stroke="#D97706"
              strokeWidth={hoverIndex === idx ? 2 : 1}
            />
          ))}

          {/* Đường gióng dọc khi Hover */}
          {hoveredItem && (
            <line
              x1={hoveredX}
              y1={PAD_TOP}
              x2={hoveredX}
              y2={BASE_Y}
              stroke="#A855F7"
              strokeWidth="1.2"
              strokeDasharray="3 3"
              opacity="0.75"
            />
          )}

          {/* Nhãn ngày trên Trục X (Đã lọc thông minh để không bao giờ tràn khung) */}
          {xTickIndices.map((idx) => {
            const item = visibleData[idx];
            if (!item) return null;
            const xPos = getX(idx);
            const isFirst = idx === 0;
            const isLast = idx === visibleData.length - 1;
            const anchor = isFirst ? 'start' : isLast ? 'end' : 'middle';
            const adjustedX = isFirst ? Math.max(PAD_LEFT - 4, xPos - 6) : isLast ? Math.min(SVG_WIDTH - 4, xPos + 4) : xPos;

            return (
              <g key={`xtick-${idx}`}>
                <line
                  x1={xPos}
                  y1={BASE_Y}
                  x2={xPos}
                  y2={BASE_Y + 5}
                  stroke="#334155"
                  strokeWidth="1"
                />
                <text
                  x={adjustedX}
                  y={BASE_Y + 21}
                  textAnchor={anchor}
                  fill="#94A3B8"
                  fontSize="11"
                  fontWeight="600"
                >
                  {item.date}
                </text>
              </g>
            );
          })}
        </svg>

        {/* Tooltip Doanh thu khi di chuột vào 1 ngày bất kỳ (Mục 5) */}
        {hoveredItem && (
          <div
            style={{
              left: `clamp(4px, ${(hoveredX / SVG_WIDTH) * 100 - 25}%, calc(100% - min(17rem, 95%) - 4px))`,
              top: '10px',
            }}
            className="absolute z-30 pointer-events-none bg-[#090D24]/95 border border-purple-500/40 rounded-2xl px-3.5 py-2.5 text-xs text-white shadow-2xl backdrop-blur-md w-max max-w-[min(17rem,95%)] space-y-1.5"
          >
            <div className="font-bold text-purple-300 border-b border-slate-800 pb-1 flex items-center justify-between">
              <span>Ngày: {dayKey(hoveredItem)}</span>
            </div>
            {hoveredItem.status === 'FUTURE' ? (
              <div>
                <p>Ngày chưa đến</p>
                {showExpenseOverlay && hasExpensePoint(hoveredItem) && <>
                  <p>{expenseLabel}: {formatExactCurrency(hoveredItem.expense)}</p>
                  <p>Lợi nhuận: {formatAmount(hoveredItem.profit)}</p>
                </>}
              </div>
            ) : (
            <div className="space-y-1 text-[11px]">
              <div className="flex items-center justify-between gap-4">
                <span className="text-slate-300 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-purple-400"></span>
                  <span>Doanh thu vé:</span>
                </span>
                <strong className="text-purple-300 font-bold">
                  {formatAmount(hoveredItem.ticketRevenue)}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-slate-300 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-400"></span>
                  <span>Doanh thu combo:</span>
                </span>
                <strong className="text-amber-300 font-bold">
                  {formatAmount(hoveredItem.concessionRevenue)}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-800/90">
                <span className="text-slate-200 font-semibold">Tổng doanh thu:</span>
                <strong className="text-emerald-400 font-black">
                  {formatAmount(hoveredItem.netRevenue)}
                </strong>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-0.5 text-slate-400">
                {(!financeMode || financeMode === 'VERIFIED') && <span>Đã xác minh: <strong className="text-white">{formatAmount(hoveredItem.verifiedRevenue)}</strong></span>}
                {(!financeMode || financeMode === 'SIMULATED') && <span>Mô phỏng: <strong className="text-white">{formatAmount(hoveredItem.simulatedRevenue)}</strong></span>}
                {hoveredItem.unclassifiedRevenue > 0 && <span>Chưa phân loại: <strong className="text-white">{formatAmount(hoveredItem.unclassifiedRevenue)}</strong></span>}
                {showExpenseOverlay && <span>{expenseLabel}: <strong className="text-white">
                  {hasExpensePoint(hoveredItem) ? formatExactCurrency(hoveredItem.expense) : 'Chưa ghi nhận'}
                </strong></span>}
                {showExpenseOverlay && <span>Lợi nhuận: <strong className="text-white">{hasValue(hoveredItem.profit) ? formatAmount(hoveredItem.profit) : 'Chưa xác định'}</strong></span>}
                <span>Số vé đã bán: <strong className="text-cyan-300">{hasValue(hoveredItem.tickets) ? `${formatNumber(hoveredItem.tickets)} vé` : '—'}</strong></span>
                <span>Số đơn hợp lệ: <strong className="text-white">{hasValue(hoveredItem.orders) ? `${formatNumber(hoveredItem.orders)} đơn` : '—'}</strong></span>
              </div>
            </div>
            )}
          </div>
        )}
      </div>

      {maxStart > 0 && (
        <div className="group flex items-center gap-1 px-2 text-slate-500 hover:text-purple-300 focus-within:text-purple-300">
          <button type="button" aria-label="Xem ngày cũ hơn" disabled={start === 0} onClick={() => moveTo(start - 1)}
            className="grid h-4 w-4 place-items-center rounded text-sm leading-none disabled:opacity-30">‹</button>
          <input type="range" min={0} max={maxStart} value={start}
            aria-label="Di chuyển biểu đồ theo ngày"
            aria-valuetext={`${dayKey(visibleData[0])} – ${dayKey(visibleData.at(-1))}`}
            onChange={(event) => moveTo(Number(event.target.value))}
            className="h-4 min-w-0 flex-1 cursor-pointer appearance-none bg-transparent outline-none focus-visible:ring-1 focus-visible:ring-violet-400/60 [&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-slate-800 [&::-webkit-slider-thumb]:h-1 [&::-webkit-slider-thumb]:w-8 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-violet-400/45 group-hover:[&::-webkit-slider-thumb]:bg-violet-300/80 [&::-moz-range-track]:h-1 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-slate-800 [&::-moz-range-thumb]:h-1 [&::-moz-range-thumb]:w-8 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-violet-400/45 group-hover:[&::-moz-range-thumb]:bg-violet-300/80" />
          <button type="button" aria-label="Xem ngày mới hơn" disabled={start === maxStart} onClick={() => moveTo(start + 1)}
            className="grid h-4 w-4 place-items-center rounded text-sm leading-none disabled:opacity-30">›</button>
        </div>
      )}

      {/* Legend Chú giải */}
      <div className="flex flex-wrap items-center justify-between text-xs text-slate-400 pt-3 border-t border-[var(--border-default)]/80">
        <div className="flex flex-wrap items-center gap-5">
          <span className="flex items-center space-x-2">
            <span className="w-3 h-1 rounded-full bg-purple-400 inline-block"></span>
            <span className="text-slate-300 font-medium">{byPayment ? 'Đã xác minh' : 'Doanh thu vé xem phim'}</span>
          </span>
          <span className="flex items-center space-x-2">
            <span className="w-3 h-1 rounded-full bg-amber-400 inline-block"></span>
            <span className="text-slate-300 font-medium">{byPayment ? 'Mô phỏng' : 'Doanh thu bắp nước & Combo'}</span>
          </span>
        </div>
        {showExpenseOverlay && data.some(hasExpensePoint) &&
          <span className="text-slate-300">▪ {expenseLabel}</span>}
        <span className="text-[11px] text-slate-500">
          Tổng kỳ {formatAmount(totals.net)} · Xác minh {formatAmount(totals.verified)} · Mô phỏng {formatAmount(totals.simulated)}
        </span>
      </div>
    </div>
  );
};

export default RevenueChart;
