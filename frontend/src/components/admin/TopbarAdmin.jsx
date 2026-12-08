import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { avatarSrc, revokeStoredSession } from '../../services/api';
import NavAvatarModal from '../navbar/NavAvatarModal';

const readStoredAdmin = () => {
  try {
    return JSON.parse(
      localStorage.getItem('adminUser') ||
        sessionStorage.getItem('adminUser') ||
        localStorage.getItem('user') ||
        sessionStorage.getItem('user') ||
        '{}'
    );
  } catch {
    return {};
  }
};

const TopbarAdmin = () => {
  const navigate = useNavigate();
  const [admin, setAdmin] = useState(readStoredAdmin);
  const [isAvatarModalOpen, setIsAvatarModalOpen] = useState(false);

  useEffect(() => {
    const syncAdmin = () => setAdmin(readStoredAdmin());
    window.addEventListener('authChange', syncAdmin);
    window.addEventListener('storage', syncAdmin);
    return () => {
      window.removeEventListener('authChange', syncAdmin);
      window.removeEventListener('storage', syncAdmin);
    };
  }, []);

  const handleLogout = () => {
    revokeStoredSession();
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('adminUser');
    sessionStorage.removeItem('token');
    sessionStorage.removeItem('user');
    sessionStorage.removeItem('adminUser');
    window.dispatchEvent(new CustomEvent('authChange', { detail: { invalidated: true } }));
    navigate('/login');
  };

  return (
    <header className="h-16 bg-[var(--bg-secondary)] border-b border-[var(--border-default)] px-4 sm:px-6 flex items-center justify-between text-white">
      <div className="flex items-center space-x-3">
        <span className="text-xs font-black uppercase tracking-wider text-[var(--lavender)] bg-violet-500/10 border border-violet-500/25 px-2.5 py-1 rounded-lg">
          Quản trị
        </span>
        <span className="text-xs text-slate-400 hidden sm:inline font-medium">
          D'AVENOR CINEMA Management
        </span>
      </div>

      <div className="flex items-center space-x-3 sm:space-x-4">
        {/* Thông tin Admin - Bấm để đổi Avatar */}
        <button
          type="button"
          onClick={() => setIsAvatarModalOpen(true)}
          title="Đổi ảnh đại diện"
          className="flex items-center space-x-2.5 pl-2 border-l border-[var(--border-default)] hover:opacity-90 transition-opacity cursor-pointer group"
        >
          <div className="w-8 h-8 rounded-full overflow-hidden bg-gradient-to-tr from-red-600 to-amber-600 flex items-center justify-center text-xs font-black text-white shadow ring-1 ring-white/10 group-hover:ring-blue-400/60 transition-all">
            {admin.avatar ? (
              <img
                src={avatarSrc(admin.avatar)}
                referrerPolicy="no-referrer"
                alt={admin.name || 'Admin'}
                className="w-full h-full object-cover"
              />
            ) : (
              admin.name ? admin.name[0] : 'A'
            )}
          </div>
          <div className="text-left hidden md:block">
            <span className="text-xs font-bold text-white block leading-tight">{admin.name || 'Ban Quản Trị'}</span>
            <span className="text-[10px] text-red-400 font-semibold block leading-none">Admin</span>
          </div>
        </button>

        {/* Nút đăng xuất đồng bộ */}
        <button
          onClick={handleLogout}
          className="text-xs bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white border border-red-500/30 px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer"
        >
          Đăng xuất
        </button>
      </div>

      <NavAvatarModal
        isOpen={isAvatarModalOpen}
        onClose={() => setIsAvatarModalOpen(false)}
        currentUser={admin}
        setCurrentUser={setAdmin}
      />
    </header>
  );
};

export default TopbarAdmin;
