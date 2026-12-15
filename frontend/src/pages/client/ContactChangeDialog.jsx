import { useEffect, useRef, useState } from 'react';
import { KeyRound, Mail, Phone } from 'lucide-react';
import { AuthDialog, AuthField, AuthMessage, AuthSubmit } from '../../components/auth/AuthLayout';
import api from '../../services/api';

export default function ContactChangeDialog({ channel, currentEmail, onClose, onChanged }) {
  const isPhone = channel === 'phone';
  const [value, setValue] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const field = useRef(null);
  useEffect(() => { field.current?.focus(); }, [sentTo]);
  const close = () => { if (!busy) onClose(); };
  const endpoint = '/auth/profile/contact/' + channel;

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (sentTo) {
        const { data } = await api.put(endpoint, { [channel]: sentTo, otp });
        onChanged(data[channel]);
      } else {
        const target = value.trim().toLowerCase();
        await api.post(endpoint + '/otp', { [channel]: target });
        setSentTo(target);
      }
    } catch (err) {
      const message = err.response?.data?.message || 'Thao tác chưa hoàn tất. Vui lòng thử lại.';
      const delay = err.response?.data?.retryAfter;
      setError(delay ? `${message} (Chờ ${delay} giây.)` : message);
    } finally {
      setBusy(false);
    }
  }

  return <AuthDialog title={isPhone ? 'Thay đổi số điện thoại' : 'Thay đổi email'} onClose={close}>
    <p className="auth-intro">{sentTo
      ? `Nhập mã 6 chữ số gửi đến ${isPhone ? currentEmail : sentTo}.`
      : isPhone ? 'OTP gửi qua Gmail đến email hiện tại. Nếu không còn truy cập email, hãy đổi email trước.'
        : 'Mã xác thực chỉ gửi đến email mới. Sau khi xác nhận, các phiên khác sẽ bị thu hồi.'}</p>
    <AuthMessage error={error} />
    <form className="auth-form" onSubmit={submit}>
      {sentTo
        ? <AuthField ref={field} label="Mã OTP" icon={KeyRound} inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{6}" maxLength={6} required value={otp} onChange={event => setOtp(event.target.value.replace(/\D/g, ''))} />
        : <AuthField ref={field} label={isPhone ? 'Số điện thoại mới' : 'Email mới'} icon={isPhone ? Phone : Mail}
          type={isPhone ? 'tel' : 'email'} autoComplete={isPhone ? 'tel' : 'email'} maxLength={isPhone ? 32 : 254}
          value={value} onChange={event => setValue(event.target.value)} />}
      {sentTo && <button className="auth-link" type="button" disabled={busy} onClick={() => {
        setSentTo('');
        setOtp('');
        setError('');
      }}>Sửa thông tin hoặc gửi lại mã</button>}
      <AuthSubmit busy={busy}>{sentTo ? (isPhone ? 'Xác nhận số điện thoại mới' : 'Xác nhận email mới') : 'Gửi mã xác thực'}</AuthSubmit>
    </form>
  </AuthDialog>;
}
