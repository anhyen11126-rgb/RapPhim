import api from './api';

const base = (import.meta.env.VITE_SOCIAL_API_BASE_URL || api.defaults.baseURL).replace(/\/$/, '') + '/auth/social';
const storageKey = 'davenor_social_oauth';

export async function socialRequest(path, body) {
  const response = await fetch(base + path, body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  } : {});
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'Không thể hoàn tất đăng nhập. Vui lòng thử lại.');
  return data;
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function beginSocialLogin(provider, target, rememberMe) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  sessionStorage.setItem(storageKey, JSON.stringify({ verifier, target, rememberMe }));
  window.location.assign(base + '/' + provider + '/start?challenge=' + base64url(new Uint8Array(hash)));
}

export function readSocialReturn() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const code = params.get('social_code');
  const error = params.get('social_error');
  if (!code && !error) return null;
  history.replaceState(history.state, '', location.pathname + location.search);
  const raw = sessionStorage.getItem(storageKey);
  sessionStorage.removeItem(storageKey);
  let flow;
  try { flow = JSON.parse(raw); } catch { /* Expired or invalid local flow. */ }
  return { code, error, ...flow };
}
