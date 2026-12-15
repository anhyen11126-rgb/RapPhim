import { useState } from 'react';
import { UserRound } from 'lucide-react';
import { avatarSrc } from '../../services/api';

function CustomerAvatarImage({ src }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <UserRound size={15} role="img" aria-label="Ảnh đại diện mặc định" />;
  return (
    <img src={src} alt="Ảnh đại diện khách hàng" referrerPolicy="no-referrer" draggable={false}
      onError={() => setFailed(true)} className="size-full object-cover" />
  );
}

export default function ChatCustomerAvatar({ avatar, staffView = false }) {
  const src = avatarSrc(avatar);
  const colors = staffView
    ? 'border-slate-700 bg-slate-800 text-cyan-300'
    : 'mt-0.5 border-[#A855F7]/40 bg-[#A855F7]/20 text-[#F4A5FF]';
  return (
    <span className={`grid size-7 shrink-0 place-items-center overflow-hidden rounded-full border ${colors}`}>
      <CustomerAvatarImage key={src} src={src} />
    </span>
  );
}
