import './avenAvatar.css';

export default function AvenAvatar({ size = 'message', busy = false }) {
  return (
    <span className={`aven-avatar aven-avatar--${size}${busy ? ' aven-avatar--busy' : ''}`}>
      <img src="/aven-avatar.webp" alt="AVEN AI" draggable={false} />
    </span>
  );
}
