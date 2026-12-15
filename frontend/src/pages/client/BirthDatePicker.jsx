import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { AuthDialog } from '../../components/auth/AuthLayout';
import './birthDatePicker.css';

const minimumYear = 1000;
const pad = value => String(value).padStart(2, '0');
const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const dateParts = value => {
  const [year, month, day] = value.split('-').map(Number);
  return { day, month, year };
};
const textParts = ({day, month, year}) => ({ day: pad(day), month: pad(month), year: String(year) });
const isoDate = ({day, month, year}) => `${year}-${pad(month)}-${pad(day)}`;
const stepThreshold = 32;
const animationMs = 175;

function DateWheel({ label, minimum = 1, maximum, value, format = pad, onChange }) {
  const id = useId();
  const wheel = useRef(null);
  const selected = useRef(value);
  const aligned = useRef(false);
  const gesture = useRef({ direction: 0, distance: 0, lastAt: -Infinity, stepAt: -Infinity, precise: false });
  const drag = useRef(null);
  const dragged = useRef(false);
  const index = value - minimum;
  const rows = Array.from({ length: maximum - minimum + 1 }, (_, offset) => offset + minimum);

  useLayoutEffect(() => {
    selected.current = value;
    const list = wheel.current;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let frame;
    // The dialog may open after the first layout pass.
    frame = requestAnimationFrame(() => {
      const height = list.firstElementChild.offsetHeight;
      const target = index * height;
      const start = list.scrollTop;
      const distance = target - start;
      if (!aligned.current || motion.matches || Math.abs(distance) > height * 3 || Math.abs(distance) < 1) {
        list.scrollTop = target;
        aligned.current = true;
        return;
      }
      const startTime = performance.now();
      const move = now => {
        const progress = Math.min(1, (now - startTime) / animationMs);
        list.scrollTop = start + distance * (1 - (1 - progress) ** 3);
        if (progress < 1) frame = requestAnimationFrame(move);
      };
      frame = requestAnimationFrame(move);
    });
    return () => cancelAnimationFrame(frame);
  }, [index, maximum, value]);

  function select(next) {
    const bounded = Math.min(maximum, Math.max(minimum, next));
    selected.current = bounded;
    onChange(bounded);
  }

  const scroll = useEffectEvent(event => {
    const mode = event.deltaMode;
    const { deltaX, deltaY } = event;
    if (event.ctrlKey || !deltaY || Math.abs(deltaX) > Math.abs(deltaY)) return;
    event.preventDefault();
    const direction = Math.sign(deltaY);
    // Line/page deltas represent a discrete notch regardless of their magnitude.
    if (mode !== WheelEvent.DOM_DELTA_PIXEL) {
      select(selected.current + direction);
      return;
    }
    const now = performance.now();
    const state = gesture.current;
    const magnitude = Math.abs(deltaY);
    if (now - state.lastAt > 140 || direction !== state.direction) {
      Object.assign(state, { direction, distance: 0, stepAt: -Infinity, precise: false });
    }
    state.lastAt = now;
    state.precise ||= magnitude < stepThreshold;
    if (state.precise) {
      state.distance = Math.min(stepThreshold, state.distance + magnitude);
      if (state.distance < stepThreshold || now - state.stepAt < 65) return;
      state.distance = 0;
      state.stepAt = now;
    }
    select(selected.current + direction);
  });

  useEffect(() => {
    const list = wheel.current;
    const handleWheel = event => scroll(event);
    list.addEventListener('wheel', handleWheel, { passive: false });
    return () => list.removeEventListener('wheel', handleWheel);
  }, []);

  function pointerDown(event) {
    dragged.current = false;
    if (event.pointerType === 'touch' && event.isPrimary) {
      drag.current = { id: event.pointerId, y: event.clientY };
    }
  }

  function pointerMove(event) {
    const touch = drag.current;
    if (touch?.id !== event.pointerId) return;
    const distance = touch.y - event.clientY;
    if (Math.abs(distance) < 8 && !dragged.current) return;
    if (!dragged.current) {
      dragged.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (Math.abs(distance) < stepThreshold) return;
    touch.y = event.clientY;
    select(selected.current + Math.sign(distance));
  }

  function pointerEnd(event) {
    if (drag.current?.id === event.pointerId) drag.current = null;
  }

  function keyDown(event) {
    const offset = { ArrowUp: -1, ArrowDown: 1, PageUp: -5, PageDown: 5 };
    const next = event.key === 'Home' ? minimum : event.key === 'End' ? maximum :
      Object.hasOwn(offset, event.key) ? selected.current + offset[event.key] : null;
    if (next === null) return;
    event.preventDefault();
    select(next);
  }

  return <div className="birth-date-picker__column">
    <div id={id} className="birth-date-picker__label">{label}</div>
    <div className="birth-date-picker__wheel" ref={wheel} role="listbox" tabIndex={0}
      aria-labelledby={id} aria-activedescendant={`${id}-${value}`} onKeyDown={keyDown}
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd}>
      {rows.map(item => <div key={item} id={`${id}-${item}`} role="option" aria-selected={item === value}
        className="birth-date-picker__option" data-distance={Math.min(3, Math.abs(value - item))}
        onClick={() => { if (!dragged.current) select(item); }}>{format(item)}</div>)}
    </div>
  </div>;
}

export default function BirthDatePicker({ value, today, onConfirm, onClose }) {
  const limit = dateParts(today);
  const [selection, setSelection] = useState(() => dateParts(value || today));
  const [text, setText] = useState(() => textParts(selection));
  const [error, setError] = useState('');

  const latestMonth = year => year === limit.year ? limit.month : 12;
  const latestDay = (year, month) => year === limit.year && month === limit.month ?
    limit.day : daysInMonth(year, month);

  function pick(part, number) {
    const next = { ...selection, [part]: number };
    next.month = Math.min(next.month, latestMonth(next.year));
    next.day = Math.min(next.day, latestDay(next.year, next.month));
    setSelection(next);
    setText(textParts(next));
    setError('');
  }

  function validInput(parts) {
    if (!/^\d{1,2}$/.test(parts.day) || !/^\d{1,2}$/.test(parts.month) || !/^\d{4}$/.test(parts.year)) return null;
    const year = Number(parts.year), month = Number(parts.month), day = Number(parts.day);
    if (year < minimumYear || year > limit.year || month < 1 || month > latestMonth(year) ||
        day < 1 || day > latestDay(year, month)) return null;
    return { day, month, year };
  }

  function type(part, raw, length) {
    const next = { ...text, [part]: raw.replace(/\D/g, '').slice(0, length) };
    setText(next);
    const date = validInput(next);
    if (date) setSelection(date);
    setError('');
  }

  function confirm(event) {
    event.preventDefault();
    if (Object.values(text).every(part => !part)) return onConfirm('');
    const date = validInput(text);
    if (!date) return setError('Nhập ngày sinh hợp lệ, không lớn hơn ngày hiện tại.');
    onConfirm(isoDate(date));
  }

  return <AuthDialog title="Ngày sinh" onClose={onClose} className="birth-date-picker">
    <div className="birth-date-picker__wheels">
      <DateWheel label="NGÀY" value={selection.day} maximum={latestDay(selection.year, selection.month)} onChange={value => pick('day', value)} />
      <DateWheel label="THÁNG" value={selection.month} maximum={latestMonth(selection.year)} onChange={value => pick('month', value)} />
      <DateWheel label="NĂM" minimum={minimumYear} maximum={limit.year} value={selection.year} format={String} onChange={value => pick('year', value)} />
    </div>
    <form className="birth-date-picker__form" onSubmit={confirm}>
      <fieldset>
        <legend>Hoặc nhập trực tiếp</legend>
        <div className="birth-date-picker__inputs">
          {[['day', 'Ngày', 'DD', 2], ['month', 'Tháng', 'MM', 2], ['year', 'Năm', 'YYYY', 4]].map(([part, label, placeholder, length]) =>
            <input key={part} aria-label={label} placeholder={placeholder} inputMode="numeric"
              maxLength={length} value={text[part]} onChange={event => type(part, event.target.value, length)} />)}
        </div>
      </fieldset>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button type="submit" className="auth-submit">Xác nhận ngày sinh</button>
    </form>
  </AuthDialog>;
}
