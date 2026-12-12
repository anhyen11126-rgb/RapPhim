import React, { useEffect, useRef, useState } from 'react';

function QuantityButton({ title, delta, disabled, onChange }) {
  const timer = useRef(null);
  const repeated = useRef(false);
  const latestChange = useRef(onChange);
  useEffect(() => { latestChange.current = onChange; }, [onChange]);
  const stop = () => {
    clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (disabled) clearTimeout(timer.current);
  }, [disabled]);

  function start(event) {
    if (!event.isPrimary || event.button !== 0) return;
    repeated.current = false;
    stop();
    event.currentTarget.setPointerCapture(event.pointerId);
    let interval = 150;
    const step = () => {
      repeated.current = true;
      latestChange.current(delta);
      timer.current = setTimeout(step, interval);
      interval = Math.max(45, interval - 15);
    };
    timer.current = setTimeout(step, 350);
  }

  return (
    <button type="button" aria-label={title} disabled={disabled}
      onPointerDown={start} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}
      onContextMenu={event => event.preventDefault()}
      onClick={event => {
        if (event.detail === 0 || !repeated.current) onChange(delta);
        repeated.current = false;
      }}
      className={`w-7 h-7 touch-manipulation select-none rounded-lg text-white flex items-center justify-center font-bold text-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
        delta > 0 ? 'cinema-action' : 'bg-[var(--bg-surface)] hover:bg-slate-700'
      }`}>
      {delta > 0 ? '+' : '−'}
    </button>
  );
}

function ConcessionQuantity({ item, quantity, onQuantityChange }) {
  const [emptyInput, setEmptyInput] = useState(false);
  const max = item.stock ?? Number.MAX_SAFE_INTEGER;
  const update = (value, absolute) => onQuantityChange(item.id, value, absolute);
  const change = delta => {
    setEmptyInput(false);
    update(delta);
  };

  if (quantity === 0) {
    return (
      <button
        type="button"
        disabled={max === 0}
        onClick={() => change(1)}
        className="w-full sm:w-auto px-4 py-2 bg-[var(--bg-surface)] hover:cinema-action text-slate-200 hover:text-white rounded-xl text-xs font-bold transition-all border border-slate-700 hover:border-[var(--cyan)] flex items-center justify-center space-x-1.5 cursor-pointer shadow disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <span>+</span>
        <span>Thêm vào vé</span>
      </button>
    );
  }

  return (
    <div className="flex items-center space-x-2 bg-[var(--bg-surface)] rounded-xl border border-transparent p-1 shadow-md">
      <QuantityButton title={'Giảm 1 ' + item.title} delta={-1} onChange={change} />
      <input type="text" inputMode="numeric" pattern="[0-9]*"
        aria-label={'Số lượng ' + item.title}
        value={emptyInput ? '' : quantity}
        onFocus={event => event.currentTarget.select()}
        onBlur={() => setEmptyInput(false)}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
        }}
        onChange={event => {
          const value = event.target.value;
          if (!/^\d*$/.test(value)) return;
          setEmptyInput(value === '');
          if (value) update(Math.min(Number(value), max), true);
        }}
        className="w-7 min-w-0 bg-transparent text-center font-black text-sm text-white focus-visible:outline focus-visible:outline-[var(--violet)] rounded-sm" />
      <QuantityButton title={'Tăng 1 ' + item.title} delta={1} disabled={quantity >= max} onChange={change} />
    </div>
  );
}

const CheckoutCombos = ({
  popcornFlavors,
  selectedFlavor,
  setSelectedFlavor,
  concessions,
  comboQuantities,
  onQuantityChange,
  catalogStatus,
  onReload,
}) => {
  return (
    <div className="space-y-6">
      {/* Tiêu đề & Giới thiệu */}
      <div>
        <span className="text-amber-500 font-bold text-xs uppercase tracking-widest block mb-1">
          NÂNG TẦM CẢM XÚC
        </span>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h1 className="text-2xl sm:text-3xl font-black text-white">
            Combo Bắp Nước Rạp Chiếu
          </h1>
          <span className="text-xs px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 font-bold flex items-center gap-1.5 w-fit">
            <span>🍿</span>
            <span>Bắp nóng giòn tại quầy VIP</span>
          </span>
        </div>
        <p className="text-xs sm:text-sm text-slate-400 mt-2 leading-relaxed max-w-2xl">
          Tiết kiệm tới 25% khi đặt trước combo F&B online. Nhận đồ ăn nhanh chóng tại làn ưu tiên D'AVENOR Express không cần xếp hàng.
        </p>
      </div>

      {/* THANH CHỌN VỊ BẮP YÊU THÍCH */}
      <div className="bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-2xl p-4 shadow-xl">
        <div className="flex items-center justify-between mb-3">
          <span className="text-xs font-black text-white flex items-center gap-1.5">
            <span>👥</span>
            <span>Chọn vị bắp yêu thích của bạn</span>
          </span>
          <span className="text-[11px] text-slate-500">Áp dụng cho combo đã chọn</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {popcornFlavors.map((flavor) => {
            const isSelected = selectedFlavor === flavor.id;
            return (
              <button
                key={flavor.id}
                type="button"
                onClick={() => setSelectedFlavor(flavor.id)}
                className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center space-x-1 cursor-pointer border ${
                  isSelected
                    ? 'cinema-action border-[var(--violet)] text-white shadow-lg shadow-violet-700/30 ring-1 ring-[var(--violet)]'
                    : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-card)] text-slate-300 border-slate-700/70'
                }`}
              >
                <span>★</span>
                <span>{flavor.name}</span>
                {isSelected && <span className="ml-1">✓</span>}
              </button>
            );
          })}
        </div>
      </div>

      {/* DANH SÁCH THẺ COMBO & BẮP NƯỚC TỪ DATABASE */}
      <div className="space-y-4">
        {catalogStatus === 'loading' && <p role="status" className="text-sm text-slate-400">Đang tải thực đơn bắp nước…</p>}
        {catalogStatus === 'ready' && concessions.length === 0 && (
          <p role="status" className="text-sm text-slate-400">Hiện chưa có combo bắp nước đang bán.</p>
        )}
        {catalogStatus === 'error' && (
          <div role="status" className="flex items-center gap-3 text-sm text-slate-400">
            <span>Chưa tải được thực đơn bắp nước.</span>
            <button type="button" onClick={onReload} className="text-cyan-300 underline cursor-pointer">Tải lại</button>
          </div>
        )}
        {concessions.map((combo) => {
          const qty = comboQuantities[combo.id] || 0;
          const isAdded = qty > 0;

          return (
            <div
              key={combo.id}
              className={`bg-[var(--bg-secondary)] border ${
                isAdded ? 'border-[var(--cyan)]/70 shadow-lg shadow-blue-500/10' : 'border-[var(--border-default)]'
              } rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-center gap-4 transition-all`}
            >
              {/* Hình ảnh combo */}
              <div className="w-full sm:w-28 sm:h-28 rounded-xl overflow-hidden bg-[var(--bg-secondary)] shrink-0 border border-slate-700/60 shadow">
                <img
                  src={combo.image}
                  alt={combo.title}
                  className="w-full h-full object-cover"
                />
              </div>

              {/* Nội dung thông tin combo */}
              <div className="flex-1 min-w-0 w-full sm:w-auto">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-500 bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 rounded">
                    {combo.badge}
                  </span>
                  {isAdded && (
                    <span className="text-[10px] font-bold text-[var(--cyan)] bg-blue-500/10 px-2 py-0.5 rounded-full border border-[var(--cyan)]/20">
                      ✓ Đã thêm vào vé
                    </span>
                  )}
                </div>

                <h3 className="text-base font-black text-white">{combo.title}</h3>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed line-clamp-2">
                  {combo.desc}
                </p>

                <div className="flex items-center space-x-2 mt-2">
                  <span className="text-base font-black text-[var(--cyan)]">
                    {combo.price.toLocaleString('vi-VN')} đ
                  </span>
                </div>
              </div>

              <div className="shrink-0 w-full sm:w-auto flex justify-end">
                <ConcessionQuantity item={combo} quantity={qty} onQuantityChange={onQuantityChange} />
              </div>
            </div>
          );
        })}
      </div>

      {/* DẢI CAM KẾT CHẤT LƯỢNG NGUYÊN LIỆU */}
      <div className="bg-[var(--bg-main)] border border-[var(--border-default)]/90 rounded-2xl p-4 flex items-start space-x-3.5 shadow-lg">
        <svg
          className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" fill="currentColor" fillOpacity="0.12"></path>
          <path d="m9 12 2 2 4-4" strokeWidth="2.5"></path>
        </svg>
        <div className="text-xs leading-relaxed">
          <h4 className="font-bold text-white mb-0.5">
            Cam kết nguyên liệu chuẩn rạp phim quốc tế
          </h4>
          <p className="text-slate-400">
            Hạt ngô nhập khẩu không biến đổi gen (Non-GMO), chế biến với bơ thực vật nguyên chất không chứa Trans-fat.
          </p>
        </div>
      </div>
    </div>
  );
};

export default CheckoutCombos;

