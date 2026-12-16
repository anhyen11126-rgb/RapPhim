import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';
import { financeHints } from './financeHints.js';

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
