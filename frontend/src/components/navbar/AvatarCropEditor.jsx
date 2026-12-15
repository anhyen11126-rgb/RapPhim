import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { avatarSrc } from '../../services/api';

const outputSize = 384;
const initialCrop = { x: 0, y: 0, zoom: 1, turns: 0 };
const smallButton = 'rounded-lg border border-[#AA9BFF]/35 px-2.5 py-1.5 text-xs font-semibold text-[#E9D5FF] hover:bg-[#20204B]';

function imageGeometry(image, crop) {
  const quarterTurn = crop.turns % 2 !== 0;
  const width = quarterTurn ? image.naturalHeight : image.naturalWidth;
  const height = quarterTurn ? image.naturalWidth : image.naturalHeight;
  const scale = crop.zoom / Math.min(width, height);
  return { scale, maxX: Math.max(0, (width * scale - 1) / 2), maxY: Math.max(0, (height * scale - 1) / 2) };
}

function loadImage(src, cors) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (cors) image.crossOrigin = 'anonymous';
    image.referrerPolicy = 'no-referrer';
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

export default function AvatarCropEditor({ selection, canvasRef, onStatus, onAdjust, children }) {
  const [asset, setAsset] = useState(null);
  const [crop, setCrop] = useState(initialCrop);
  const drag = useRef(null);
  const { file, url } = selection;
  const source = avatarSrc(url);
  const isReady = asset?.status === 'ready';

  useEffect(() => {
    if (!file && !source) return;
    let active = true;
    const objectUrl = file ? URL.createObjectURL(file) : null;
    const src = objectUrl || source;
    async function prepare() {
      let next;
      try {
        next = { status: 'ready', image: await loadImage(src, true) };
      } catch {
        // Some remote hosts allow an <img> but do not allow canvas export.
        if (url.startsWith('https://')) {
          try {
            next = { status: 'external', image: await loadImage(src, false) };
          } catch {
            next = { status: 'error' };
          }
        } else {
          next = { status: 'error' };
        }
      }
      if (active) {
        setAsset(next);
        onStatus(next.status);
      }
    }
    void prepare();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file, source, url, onStatus]);

  useLayoutEffect(() => {
    if (!isReady) return;
    const image = asset.image;
    const context = canvasRef.current.getContext('2d', { willReadFrequently: true });
    const size = outputSize;
    const { scale } = imageGeometry(image, crop);
    const width = image.naturalWidth * scale * size;
    const height = image.naturalHeight * scale * size;
    context.clearRect(0, 0, size, size);
    context.save();
    context.beginPath();
    context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    context.clip();
    context.translate(size * (0.5 + crop.x), size * (0.5 + crop.y));
    context.rotate(crop.turns * Math.PI / 2);
    context.drawImage(image, -width / 2, -height / 2, width, height);
    context.restore();
  }, [asset, canvasRef, crop, isReady]);

  function changeCrop(update) {
    setCrop(previous => {
      const next = update(previous);
      const { maxX, maxY } = imageGeometry(asset.image, next);
      return { ...next, x: Math.min(maxX, Math.max(-maxX, next.x)), y: Math.min(maxY, Math.max(-maxY, next.y)) };
    });
    onAdjust();
  }

  const nudge = (x, y) => changeCrop(previous => ({ ...previous, x: previous.x + x, y: previous.y + y }));
  const rotate = direction => changeCrop(previous => ({
    ...previous,
    x: -direction * previous.y,
    y: direction * previous.x,
    turns: (previous.turns + direction + 4) % 4,
  }));

  function moveImage(event) {
    const pointer = drag.current;
    if (pointer?.id !== event.pointerId) return;
    const width = event.currentTarget.getBoundingClientRect().width;
    nudge((event.clientX - pointer.x) / width, (event.clientY - pointer.y) / width);
    drag.current = { id: pointer.id, x: event.clientX, y: event.clientY };
  }

  function moveWithKeyboard(event) {
    const arrows = { ArrowLeft: [-0.03, 0], ArrowRight: [0.03, 0], ArrowUp: [0, -0.03], ArrowDown: [0, 0.03] };
    if (!arrows[event.key]) return;
    event.preventDefault();
    nudge(...arrows[event.key]);
  }

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div className={`${file || url ? 'size-32' : 'size-20'} shrink-0 rounded-full bg-gradient-to-tr from-[var(--pink)] via-[#A855F7] to-[var(--cyan)] p-0.5`}>
        <div className="grid size-full place-items-center rounded-full bg-[var(--bg-main)]">
          {isReady ? (
            <canvas ref={canvasRef} width={outputSize} height={outputSize}
              aria-label="Khung cắt ảnh đại diện" tabIndex={0}
              className="size-full touch-none select-none rounded-full cursor-grab active:cursor-grabbing focus-visible:outline-[#83F5FF]"
              onPointerDown={event => {
                if (drag.current || event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
              }}
              onPointerMove={moveImage}
              onLostPointerCapture={() => { drag.current = null; }}
              onKeyDown={moveWithKeyboard}
            />
          ) : asset?.status === 'external' ? (
            <img src={source} alt="Xem trước ảnh đại diện" referrerPolicy="no-referrer" className="size-full rounded-full object-cover" />
          ) : file || url ? (
            <span className="px-2 text-center text-xs text-[#BEC5E5]">{asset ? 'Ảnh chưa khả dụng' : 'Đang tải ảnh…'}</span>
          ) : (
            <svg className="size-11 text-[#BEC5E5]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path fillRule="evenodd" d="M7.5 6a4.5 4.5 0 119 0 4.5 4.5 0 01-9 0zM3.751 20.105a8.25 8.25 0 0116.498 0 .75.75 0 01-.437.695A18.683 18.683 0 0112 22.5c-2.786 0-5.433-.608-7.812-1.7a.75.75 0 01-.437-.695z" clipRule="evenodd" />
            </svg>
          )}
        </div>
      </div>
      <div className="w-full min-w-0 flex-1 space-y-2 text-center sm:text-left">
        {children}
        {isReady && <>
          <p className="text-[11px] text-[#BEC5E5]">Kéo ảnh trong khung để căn chỉnh.</p>
          <label className="flex items-center gap-2 text-xs text-[#BEC5E5]">
            <span>Thu phóng</span>
            <input type="range" min="1" max="4" step="0.01" value={crop.zoom}
              onChange={event => {
                const zoom = Number(event.target.value);
                changeCrop(previous => ({ ...previous, zoom }));
              }}
              className="min-w-0 flex-1 cursor-pointer accent-[#D99BFF]"
            />
          </label>
          <div className="flex flex-wrap justify-center gap-1.5 sm:justify-start">
            <button type="button" className={smallButton} onClick={() => rotate(-1)}>Xoay trái</button>
            <button type="button" className={smallButton} onClick={() => rotate(1)}>Xoay phải</button>
            <button type="button" className={smallButton} onClick={() => changeCrop(() => initialCrop)}>Đặt lại ảnh</button>
          </div>
        </>}
        {asset?.status === 'external' && <p className="text-xs text-[#BEC5E5]">Trang lưu ảnh không cho phép cắt ảnh trực tiếp. Bạn có thể giữ link hoặc chọn tệp ảnh để căn chỉnh.</p>}
        {asset?.status === 'error' && <p role="alert" className="text-xs text-rose-300">Không thể đọc ảnh. Hãy thử ảnh hoặc đường dẫn khác.</p>}
      </div>
    </div>
  );
}
