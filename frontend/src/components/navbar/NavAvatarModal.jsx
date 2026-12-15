import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../../services/api';
import AvatarCropEditor from './AvatarCropEditor';

const hologram = 'bg-gradient-to-r from-[#F9B8FF] via-[#D99BFF] to-[#86DEFF] text-[#0B1026]';
const supportedImages = ['image/png', 'image/jpeg', 'image/webp'];
const maxImageBytes = 2 * 1024 * 1024;

const PRESET_AVATARS = [
  {
    id: 'spiderman',
    name: 'Spider-Man',
    url: 'https://images.unsplash.com/photo-1635805737707-575885ab0820?w=300&auto=format&fit=crop',
    tag: 'Marvel',
  },
  {
    id: 'dune',
    name: 'Dune Sci-Fi',
    url: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=300&auto=format&fit=crop',
    tag: 'Sci-Fi',
  },
  {
    id: 'cyberpunk',
    name: 'Cyberpunk Hero',
    url: 'https://images.unsplash.com/photo-1607604276583-eef5d076aa5f?w=300&auto=format&fit=crop',
    tag: 'Action',
  },
  {
    id: 'batman',
    name: 'Dark Knight',
    url: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=300&auto=format&fit=crop',
    tag: 'DC',
  },
  {
    id: 'vip_gold',
    name: "D'Avenor VIP Gold",
    url: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=300&auto=format&fit=crop',
    tag: 'VIP',
  },
  {
    id: 'popart',
    name: 'Pop Art Cinema',
    url: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=300&auto=format&fit=crop',
    tag: 'Art',
  },
  {
    id: 'retro_3d',
    name: '3D Glasses Movie',
    url: 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=300&auto=format&fit=crop',
    tag: 'Cinema',
  },
  {
    id: 'filmreel',
    name: 'Film Director',
    url: 'https://images.unsplash.com/photo-1517604931442-7e0c8ed2963c?w=300&auto=format&fit=crop',
    tag: 'Director',
  },
];

export default function NavAvatarModal({ isOpen, ...props }) {
  return isOpen ? <AvatarDialog {...props} /> : null;
}

function AvatarDialog({ onClose, currentUser, setCurrentUser, onCustomerAvatarChange }) {
  const existingAvatar = currentUser?.avatar || '';
  const [tab, setTab] = useState('presets');
  const [selection, setSelection] = useState({ url: existingAvatar, file: null, version: 0 });
  const [editorStatus, setEditorStatus] = useState(existingAvatar ? 'loading' : 'idle');
  const [adjusted, setAdjusted] = useState(false);
  const [urlInput, setUrlInput] = useState(existingAvatar.startsWith('https://') ? existingAvatar : '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useRef(null);
  const fileInputRef = useRef(null);
  const canvasRef = useRef(null);
  const titleId = useId();
  const hasSelection = Boolean(selection.file || selection.url);
  const unchanged = !selection.file && selection.url === existingAvatar && !adjusted;
  const canSave = !saving && (unchanged || !hasSelection || ['ready', 'external'].includes(editorStatus));

  useEffect(() => {
    const previous = document.activeElement;
    dialogRef.current.focus({ preventScroll: true });
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  function selectImage({ url = '', file = null } = {}) {
    setSelection(current => ({ url, file, version: current.version + 1 }));
    setEditorStatus(url || file ? 'loading' : 'idle');
    setAdjusted(false);
    setError('');
  }

  function selectFile(file) {
    if (!file || saving) return;
    if (!supportedImages.includes(file.type)) return setError('Chỉ hỗ trợ ảnh PNG, JPEG hoặc WebP.');
    if (file.size > maxImageBytes) return setError('Kích thước file ảnh không được vượt quá 2 MB.');
    selectImage({ file });
    setTab('upload');
  }

  function pasteImage(event) {
    if (saving || event.target.closest('input:not([type="range"]), textarea, [contenteditable="true"]')) return;
    const file = Array.from(event.clipboardData.files).find(item => item.type.startsWith('image/'));
    if (!file) return;
    event.preventDefault();
    selectFile(file);
  }

  function dropImage(event) {
    const file = event.dataTransfer.files[0];
    if (!file) return;
    event.preventDefault();
    selectFile(file);
  }

  function selectUrl() {
    const value = urlInput.trim();
    let url;
    try { if (value.length <= 2048) url = new URL(value); } catch { /* Invalid URL. */ }
    if (url?.protocol !== 'https:' || url.username || url.password) {
      return setError('Chỉ nhận URL ảnh HTTPS không chứa thông tin đăng nhập.');
    }
    selectImage({ url: url.href });
  }

  async function save() {
    if (!canSave) return;
    if (unchanged) {
      onClose();
      return;
    }

    try {
      setSaving(true);
      setError('');
      const avatar = editorStatus === 'ready'
        ? canvasRef.current.toDataURL('image/png')
        : selection.url;
      const { data } = await api.put('/auth/avatar', { avatar });
      if (onCustomerAvatarChange) {
        onCustomerAvatarChange(data.user);
      } else {
        const updatedUser = { ...currentUser, avatar: data.user.avatar };
        for (const storage of [localStorage, sessionStorage]) {
          if (!storage.getItem('token')) continue;
          for (const key of ['user', 'adminUser']) {
            if (storage.getItem(key)) storage.setItem(key, JSON.stringify(updatedUser));
          }
        }
        setCurrentUser(updatedUser);
        window.dispatchEvent(new Event('authChange'));
      }
      onClose();
    } catch (err) {
      setError(err.response?.data?.message || 'Không thể cập nhật ảnh đại diện. Vui lòng thử lại.');
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[100] grid place-items-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
        onPaste={pasteImage}
        onDragOver={event => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault();
        }}
        onDrop={dropImage}
        onKeyDown={event => { if (event.key === 'Escape' && !saving) onClose(); }}
        className="w-full min-w-0 max-w-lg max-h-[calc(100dvh-1.5rem)] overflow-x-hidden overflow-y-auto overscroll-contain bg-[var(--bg-secondary)] border border-[#AA9BFF]/30 rounded-3xl shadow-2xl p-4 sm:p-6 space-y-4 outline-none animate-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between gap-2 border-b border-[#AA9BFF]/20 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="text-xl" aria-hidden="true">🖼️</span>
            <div>
              <h3 id={titleId} className="text-base font-black uppercase tracking-wider text-white">Đổi ảnh đại diện</h3>
              <p className="text-[11px] text-[#BEC5E5]">Cá nhân hóa tài khoản D'AVENOR CINEMA của bạn</p>
            </div>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Đóng"
            className="grid size-8 shrink-0 place-items-center rounded-full border border-[#AA9BFF]/30 text-xs text-[#BEC5E5] hover:bg-[#20204B] hover:text-white">
            ✕
          </button>
        </div>

        <fieldset disabled={saving} className="min-w-0 space-y-4">
          <div className="rounded-2xl border border-[#AA9BFF]/25 bg-[var(--bg-main)] p-4">
            <AvatarCropEditor key={selection.version} selection={selection} canvasRef={canvasRef}
              onStatus={setEditorStatus} onAdjust={() => setAdjusted(true)}>
              <p className="break-words text-xs font-bold text-white">{currentUser?.name}</p>
              {hasSelection && <button type="button" onClick={() => { selectImage(); setUrlInput(''); }}
                className="text-[11px] font-semibold text-[#D99BFF] underline hover:text-[#83F5FF]">
                Gỡ ảnh đại diện
              </button>}
            </AvatarCropEditor>
          </div>

          {error && <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{error}</p>}

          <div className="grid grid-cols-3 gap-1 rounded-xl border border-[#AA9BFF]/20 bg-[var(--bg-main)] p-1 text-xs">
            {[['presets', 'Bộ sưu tập phim'], ['upload', 'Tải ảnh lên'], ['url', 'Dán link ảnh']].map(([value, label]) => (
              <button key={value} type="button" aria-pressed={tab === value} onClick={() => setTab(value)}
                className={`min-w-0 rounded-lg px-1 py-1.5 font-bold transition-colors ${tab === value ? hologram : 'text-[#BEC5E5] hover:bg-[#20204B] hover:text-white'}`}>
                {label}
              </button>
            ))}
          </div>

          {tab === 'presets' && (
            <div className="grid max-h-48 grid-cols-4 gap-2 overflow-y-auto pr-1">
              {PRESET_AVATARS.map(item => {
                const selected = selection.url === item.url;
                return (
                  <button key={item.id} type="button" aria-pressed={selected} onClick={() => selectImage({ url: item.url })}
                    className={`relative flex min-w-0 flex-col items-center rounded-xl border p-1 transition-colors ${selected ? 'border-[#D99BFF] bg-[#20204B]' : 'border-[#AA9BFF]/20 bg-[var(--bg-main)] hover:border-[#83F5FF]'}`}>
                    <img src={item.url} alt="" referrerPolicy="no-referrer" className="mb-1 size-10 rounded-full object-cover sm:size-12" />
                    <span className="w-full truncate text-[10px] font-bold text-white" title={item.name}>{item.name}</span>
                    <span className="text-[9px] font-semibold text-[#D99BFF]">{item.tag}</span>
                    {selected && <span aria-hidden="true" className={`absolute right-1 top-1 grid size-4 place-items-center rounded-full text-[9px] font-black ${hologram}`}>✓</span>}
                  </button>
                );
              })}
            </div>
          )}

          {tab === 'upload' && (
            <button type="button" onClick={() => fileInputRef.current?.click()}
              className="w-full rounded-2xl border border-dashed border-[#AA9BFF]/45 bg-[var(--bg-main)] p-4 text-center hover:border-[#83F5FF]">
              <span className="block text-xs font-bold text-white">Chọn ảnh, kéo thả hoặc nhấn Ctrl + V để dán ảnh</span>
              <span className="mt-1 block text-[11px] text-[#BEC5E5]">PNG, JPEG, WebP · Tối đa 2 MB · Cmd + V trên Mac</span>
            </button>
          )}
          <input ref={fileInputRef} type="file" accept={supportedImages.join(',')} className="hidden"
            onChange={event => {
              selectFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />

          {tab === 'url' && (
            <div className="flex gap-2">
              <input type="url" aria-label="URL ảnh HTTPS" value={urlInput} maxLength={2048}
                onChange={event => setUrlInput(event.target.value)}
                placeholder="https://example.com/my-photo.jpg"
                className="min-w-0 flex-1 rounded-xl border border-[#AA9BFF]/30 bg-[var(--bg-main)] px-3 py-2 text-xs text-white placeholder:text-[#929ABD] focus:border-[#83F5FF] focus:outline-none"
              />
              <button type="button" onClick={selectUrl}
                className="shrink-0 rounded-xl border border-[#AA9BFF]/35 px-3 py-2 text-xs font-bold text-white hover:bg-[#20204B]">
                Xem thử
              </button>
            </div>
          )}
        </fieldset>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#AA9BFF]/20 pt-3">
          <button type="button" onClick={onClose} disabled={saving}
            className="rounded-xl border border-[#AA9BFF]/30 px-4 py-2 text-xs font-bold text-[#BEC5E5] hover:bg-[#20204B] hover:text-white">
            Hủy bỏ
          </button>
          <button type="button" onClick={save} disabled={!canSave}
            className={`rounded-xl px-5 py-2 text-xs font-black shadow-[0_0_16px_#A855F73A] hover:brightness-105 disabled:opacity-50 ${hologram}`}>
            {saving ? 'Đang lưu…' : 'Lưu thay đổi'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
