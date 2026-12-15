import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CalendarDays, Camera, ContactRound, Info, KeyRound, LockKeyhole, Mail, MapPin, Phone, UserRound, UsersRound } from 'lucide-react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import NavAvatarModal from '../../components/navbar/NavAvatarModal';
import ContactChangeDialog from './ContactChangeDialog';
import BirthDatePicker from './BirthDatePicker';
import { AuthDialog, AuthField, AuthMessage, AuthSubmit } from '../../components/auth/AuthLayout';
import api, { avatarSrc, invalidateStoredSession } from '../../services/api';

const genderLabels = { FEMALE: 'Nữ', MALE: 'Nam', OTHER: 'Khác' };
const panel = 'rounded-2xl border border-[#AA9BFF]/25 bg-[var(--bg-secondary)] p-5 sm:p-6';
const input = 'w-full rounded-xl border border-[#AA9BFF]/30 bg-[var(--bg-main)] px-3 py-2.5 text-sm text-white focus:border-[#83F5FF] focus:outline-none';
const primary = 'rounded-xl bg-gradient-to-r from-[#F9B8FF] via-[#D99BFF] to-[#86DEFF] px-4 py-2.5 text-sm font-bold text-[#0B1026] disabled:opacity-60';
const secondary = 'rounded-xl border border-[#AA9BFF]/40 px-4 py-2.5 text-sm font-semibold text-[#E9D5FF] hover:bg-[#20204B] disabled:opacity-60';
const accountInput = 'h-10 w-full min-w-0 rounded-lg border border-[#AA9BFF]/30 bg-[var(--bg-main)] px-2.5 text-sm text-white focus:border-[#83F5FF] focus:outline-none';
const readToken = () => localStorage.getItem('token') || sessionStorage.getItem('token');
const loginState = { from: '/profile' };
const todayInVietnam = () => new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
const formatBirthDate = value => value ? value.split('-').reverse().join('/') : '';

function subscribeToSession(callback) {
  window.addEventListener('storage', callback);
  window.addEventListener('authChange', callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener('authChange', callback);
  };
}

function updateMenu(profile, token) {
  for (const storage of [localStorage, sessionStorage]) {
    if (storage.getItem('token') !== token) continue;
    let cached;
    try { cached = JSON.parse(storage.getItem('user')); } catch { continue; }
    if (cached?.id !== profile.id) continue;
    storage.setItem('user', JSON.stringify({ ...cached, name: profile.name, avatar: profile.avatar, email: profile.email, phone: profile.phone }));
  }
  window.dispatchEvent(new Event('authChange'));
}

function Field({ label, value, children }) {
  const caption = <span className="block text-xs font-semibold text-[#BEC5E5]">{label}</span>;
  if (children) return <label className="block min-w-0 space-y-1.5">{caption}{children}</label>;
  return (
    <div className="min-w-0 space-y-1.5">
      {caption}
      <p className="break-words text-sm text-white">{value || 'Chưa cập nhật'}</p>
    </div>
  );
}

function AccountField({ label, value, icon: Icon, change, children }) {
  const Container = children ? 'label' : 'div';
  return (
    <Container className="flex min-h-23 min-w-0 items-center gap-3 rounded-xl border border-[#AA9BFF]/30 bg-[var(--bg-main)]/85 px-3 py-2.5 transition-colors hover:border-[#AA9BFF]/60 hover:bg-[#171936] sm:px-4">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#A855F7]/15 text-[#83F5FF]">
        <Icon size={16} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 space-y-1">
        <span className="block text-xs font-semibold text-[#BEC5E5]">{label}</span>
        {children || <span className="line-clamp-2 block break-words text-sm text-white" title={value}>{value || 'Chưa cập nhật'}</span>}
      </span>
      {change && <button type="button" aria-label={`Thay đổi ${label.toLowerCase()}`} onClick={change}
        className="shrink-0 rounded-lg border border-[#AA9BFF]/35 px-2 py-1.5 text-xs font-semibold text-[#D99BFF] hover:bg-[#20204B]">
        Thay đổi
      </button>}
    </Container>
  );
}

export default function CustomerProfilePage() {
  const token = useSyncExternalStore(subscribeToSession, readToken);
  const navigate = useNavigate();
  const [openedWithSession] = useState(() => Boolean(readToken()));
  if (!token) {
    if (!openedWithSession) return <Navigate to="/login" replace state={loginState} />;
    return <div className="mx-auto max-w-5xl px-4 py-8">
      <p className="mb-3 text-[#BEC5E5]" role="status">Phiên đăng nhập đã kết thúc.</p>
      <Link className="text-[#83F5FF] underline" to="/login" state={loginState}>Đăng nhập</Link>
    </div>;
  }
  const finishPasswordChange = () => {
    const activeToken = readToken();
    // Session revocation can arrive before the password response.
    if (activeToken && activeToken !== token) return;
    navigate('/login', { replace: true, state: loginState });
    invalidateStoredSession(token);
  };
  return <CustomerProfile key={token} token={token} onPasswordChanged={finishPasswordChange} />;
}

function CustomerProfile({ token, onPasswordChanged }) {
  const [profile, setProfile] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState(null);
  const [birthDateOpen, setBirthDateOpen] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileNotice, setProfileNotice] = useState(null);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [contact, setContact] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordChallenge, setPasswordChallenge] = useState(null);
  const passwordOtpField = useRef(null);

  useEffect(() => {
    if (!passwordChallenge) return;
    const frame = requestAnimationFrame(() => passwordOtpField.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [passwordChallenge]);

  useEffect(() => {
    const request = new AbortController();
    api.get('/auth/profile', { signal: request.signal })
      .then(({ data }) => {
        if (!request.signal.aborted && readToken() === token) setProfile(data);
      })
      .catch(error => {
        if (!request.signal.aborted) {
          setLoadError(error.response?.data?.message || 'Không thể tải thông tin cá nhân. Vui lòng thử lại.');
        }
      });
    return () => request.abort();
  }, [token]);

  const edit = () => {
    const { name, dateOfBirth, gender, address } = profile;
    setProfileNotice(null);
    setDraft({ name, dateOfBirth, gender, address });
  };

  const cancel = () => {
    setDraft(null);
    setProfileNotice(null);
  };

  const updateField = event => {
    const { name, value } = event.target;
    setDraft(current => ({ ...current, [name]: value }));
  };

  const save = async event => {
    event.preventDefault();
    const name = draft.name.trim();
    if (!name) return setProfileNotice({ error: true, text: 'Vui lòng nhập họ và tên.' });
    setProfileBusy(true);
    setProfileNotice(null);
    try {
      const { data } = await api.patch('/auth/profile', { ...draft, name, address: draft.address.trim() });
      if (readToken() !== token) return;
      setProfile(data);
      setDraft(null);
      updateMenu(data, token);
      setProfileNotice({ text: 'Đã lưu thông tin cá nhân.' });
    } catch (error) {
      setProfileNotice({ error: true, text: error.response?.data?.message || 'Không thể lưu thông tin. Vui lòng thử lại.' });
    } finally {
      setProfileBusy(false);
    }
  };

  const changeAvatar = updated => {
    if (readToken() !== token || updated.id !== profile.id) return;
    setProfile(current => ({ ...current, avatar: updated.avatar }));
    updateMenu({ ...profile, avatar: updated.avatar }, token);
    setProfileNotice({ text: 'Đã cập nhật ảnh đại diện.' });
  };

  const changePassword = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const { currentPassword, newPassword, confirmPassword } = Object.fromEntries(new FormData(form));
    if (newPassword !== confirmPassword) return setPasswordError('Mật khẩu xác nhận chưa khớp.');
    if (new TextEncoder().encode(newPassword).length > 72) return setPasswordError('Mật khẩu mới tối đa 72 byte.');
    setPasswordBusy(true);
    setPasswordError('');
    try {
      const passwords = { currentPassword, newPassword, confirmPassword };
      const { data } = await api.post('/auth/profile/password/otp', passwords);
      form.reset();
      setPasswordChallenge({ ...passwords, challenge: data.challenge });
    } catch (error) {
      setPasswordError(error.response?.data?.message || 'Không thể đổi mật khẩu. Vui lòng thử lại.');
    } finally {
      setPasswordBusy(false);
    }
  };

  const closePasswordOtp = () => {
    if (passwordBusy) return;
    setPasswordChallenge(null);
    setPasswordError('');
  };

  const confirmPasswordOtp = async event => {
    event.preventDefault();
    const otp = new FormData(event.currentTarget).get('otp');
    setPasswordBusy(true);
    setPasswordError('');
    try {
      await api.put('/auth/profile/password', { ...passwordChallenge, otp });
      setPasswordChallenge(null);
      onPasswordChanged();
    } catch (error) {
      setPasswordError(error.response?.data?.message || 'Không thể xác minh mã. Vui lòng thử lại.');
    } finally {
      setPasswordBusy(false);
    }
  };

  if (!profile) {
    return (
      <section className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <h1 className="text-2xl font-black text-white">Thông tin cá nhân</h1>
        <p className="mt-4 text-[#BEC5E5]" role={loadError ? 'alert' : 'status'}>{loadError || 'Đang tải hồ sơ…'}</p>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-5xl space-y-5 px-4 py-8 sm:px-6 sm:py-10">
      <h1 className="w-fit bg-gradient-to-r from-[#F9B8FF] via-[#D99BFF] to-[#86DEFF] bg-clip-text text-3xl font-black text-transparent">
        Thông tin cá nhân
      </h1>
      <section className={`${panel} flex flex-wrap items-center gap-4`} aria-label="Hồ sơ">
        <div className="flex h-18 w-18 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#AA9BFF]/50 bg-[#20204B] text-[#83F5FF]">
          {profile.avatar
            ? <img src={avatarSrc(profile.avatar)} alt="Ảnh đại diện" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
            : <UserRound size={29} aria-hidden="true" />}
        </div>
        <p className="min-w-0 flex-1 break-words text-xl font-bold text-white">{profile.name || 'Chưa cập nhật'}</p>
        <button type="button" className={`${secondary} inline-flex items-center gap-2`}
          disabled={profileBusy} onClick={() => setAvatarOpen(true)}>
          <Camera size={16} aria-hidden="true" /> Thay đổi ảnh đại diện
        </button>
      </section>

      <section className="rounded-2xl bg-gradient-to-br from-[var(--pink)]/45 via-[#A855F7]/45 to-[var(--cyan)]/40 p-px shadow-[0_0_24px_#A855F71A]" aria-labelledby="account-profile-heading">
        <form onSubmit={save} className="rounded-[15px] bg-[var(--bg-secondary)] p-4 sm:p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h2 id="account-profile-heading" className="flex items-center gap-2.5 text-lg font-bold text-white">
              <ContactRound size={20} className="text-[#83F5FF]" aria-hidden="true" />
              Thông tin tài khoản
            </h2>
            {!draft && <button type="button" className={secondary} onClick={edit}>Chỉnh sửa</button>}
          </div>
          <fieldset disabled={profileBusy} className="min-w-0">
            <div className="grid auto-rows-fr grid-cols-1 gap-3 sm:grid-cols-2">
              <AccountField label="Họ và tên" icon={UserRound} value={profile.name}>
                {draft && <input className={accountInput} name="name" autoComplete="name" autoFocus required maxLength={120} value={draft.name} onChange={updateField} />}
              </AccountField>
              <AccountField label="Email" icon={Mail} value={profile.email} change={draft ? () => setContact('email') : undefined} />
              <AccountField label="Số điện thoại" icon={Phone} value={profile.phone} change={draft ? () => setContact('phone') : undefined} />
              <AccountField label="Ngày sinh" icon={CalendarDays} value={formatBirthDate(profile.dateOfBirth)}>
                {draft && <button className={`${accountInput} text-left`} type="button" aria-label="Chọn ngày sinh"
                  aria-haspopup="dialog" onClick={() => setBirthDateOpen(true)}>
                  {formatBirthDate(draft.dateOfBirth) || 'Chưa cập nhật'}
                </button>}
              </AccountField>
              <AccountField label="Giới tính" icon={UsersRound} value={genderLabels[profile.gender]}>
                {draft && <select className={accountInput} name="gender" value={draft.gender} onChange={updateField}>
                  <option value="">Chưa cập nhật</option>
                  {Object.entries(genderLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>}
              </AccountField>
              <AccountField label="Địa chỉ" icon={MapPin} value={profile.address}>
                {draft && <input className={accountInput} name="address" autoComplete="street-address" maxLength={300} value={draft.address} onChange={updateField} />}
              </AccountField>
            </div>
          </fieldset>
          {draft && <div className="mt-5 space-y-3">
            <p className="flex items-start gap-2 rounded-xl border border-[#83F5FF]/25 bg-[#42DFFF]/5 px-3 py-2.5 text-xs text-[#BEC5E5]">
              <Info size={16} className="shrink-0 text-[#83F5FF]" aria-hidden="true" />
              Dùng nút Thay đổi cạnh email hoặc số điện thoại để xem phương thức xác minh.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className={secondary} onClick={cancel} disabled={profileBusy}>Hủy bỏ</button>
              <button type="submit" className={primary} disabled={profileBusy}>{profileBusy ? 'Đang lưu…' : 'Lưu thay đổi'}</button>
            </div>
          </div>}
          {profileNotice && <p role={profileNotice.error ? 'alert' : 'status'}
            className={`mt-4 text-sm ${profileNotice.error ? 'text-rose-300' : 'text-[#83F5FF]'}`}>{profileNotice.text}</p>}
        </form>
      </section>

      <section className={panel} aria-labelledby="account-security-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="account-security-heading" className="flex items-center gap-2 text-lg font-bold text-white">
            <LockKeyhole size={18} className="text-[#83F5FF]" aria-hidden="true" /> Bảo mật
          </h2>
          {!passwordOpen && <button type="button" className={secondary} onClick={() => setPasswordOpen(true)}>Đổi mật khẩu</button>}
        </div>
        {passwordOpen && !passwordChallenge && <form onSubmit={changePassword} className="mt-5 space-y-4">
          <fieldset disabled={passwordBusy} className="min-w-0">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Mật khẩu hiện tại">
                <input className={input} type="password" name="currentPassword" autoComplete="current-password" required />
              </Field>
              <Field label="Mật khẩu mới">
                <input className={input} type="password" name="newPassword" autoComplete="new-password" required minLength={6} maxLength={72} />
              </Field>
              <Field label="Xác nhận mật khẩu mới">
                <input className={input} type="password" name="confirmPassword" autoComplete="new-password" required minLength={6} maxLength={72} />
              </Field>
            </div>
          </fieldset>
          <p className="text-xs text-[#BEC5E5]">Bạn sẽ đăng nhập lại sau khi đổi mật khẩu.</p>
          {passwordError && <p role="alert" className="text-sm text-rose-300">{passwordError}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primary} disabled={passwordBusy}>{passwordBusy ? 'Đang đổi…' : 'Lưu mật khẩu'}</button>
            <button type="button" className={secondary} disabled={passwordBusy} onClick={() => {
              setPasswordOpen(false);
              setPasswordError('');
            }}>Hủy bỏ</button>
          </div>
        </form>}
      </section>

      {birthDateOpen && draft && <BirthDatePicker value={draft.dateOfBirth} today={todayInVietnam()}
        onClose={() => setBirthDateOpen(false)} onConfirm={dateOfBirth => {
          setDraft(current => ({ ...current, dateOfBirth }));
          setBirthDateOpen(false);
        }} />}
      {passwordChallenge && <AuthDialog title="Xác nhận đổi mật khẩu" onClose={closePasswordOtp}>
        <p className="auth-intro">Nhập mã 6 chữ số đã gửi đến email hiện tại của tài khoản. Mã có hiệu lực 5 phút.</p>
        <AuthMessage error={passwordError} />
        <form className="auth-form" onSubmit={confirmPasswordOtp}>
          <AuthField ref={passwordOtpField} label="Mã OTP" icon={KeyRound} name="otp" inputMode="numeric" autoComplete="one-time-code"
            pattern="[0-9]{6}" maxLength={6} disabled={passwordBusy} />
          <AuthSubmit busy={passwordBusy}>Xác nhận đổi mật khẩu</AuthSubmit>
        </form>
      </AuthDialog>}
      {avatarOpen && <NavAvatarModal isOpen currentUser={profile} onClose={() => setAvatarOpen(false)}
        onCustomerAvatarChange={changeAvatar} />}
      {contact && <ContactChangeDialog channel={contact} currentEmail={profile.email} onClose={() => setContact('')} onChanged={value => {
        if (readToken() !== token) return;
        const updated = { ...profile, [contact]: value };
        setProfile(updated);
        updateMenu(updated, token);
        setContact('');
        setProfileNotice({ text: contact === 'email' ? 'Đã đổi email đăng nhập.' : 'Đã đổi số điện thoại đăng nhập.' });
      }} />}
    </section>
  );
}
