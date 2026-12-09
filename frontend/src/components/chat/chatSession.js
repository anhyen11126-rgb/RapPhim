import axios from 'axios';
import api, { invalidateStoredSession } from '../../services/api';

const transport = axios.create({ ...api.defaults, adapter: 'fetch', withCredentials: false });
const guestStorageKey = 'aven.guest-session';
const continuationStorageKey = 'aven.continuation';

function readSession(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function writeSession(key, value) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // Storage can be disabled. The active chat still works in memory.
  }
}

export function createChatSession(token, readToken) {
  const lifetime = new AbortController();
  const guestKey = token ? null : readSession(guestStorageKey) ||
    Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, '0')).join('');
  if (guestKey) writeSession(guestStorageKey, guestKey);
  const current = () => !lifetime.signal.aborted && token === readToken();
  async function request(method, url, data, config = {}) {
    if (!current()) throw new axios.CanceledError();
    try {
      const chat = url === '/ai/chat';
      const saved = chat && !data?.sessionContext ? readSession(continuationStorageKey) : null;
      const response = await transport.request({
        ...config, method, url, data: saved ? { ...data, sessionContext: { continuation: saved } } : data,
        signal: config.signal ? AbortSignal.any([config.signal, lifetime.signal]) : lifetime.signal,
        headers: { ...config.headers, ...(guestKey && url === '/ai/chat' && { 'x-aven-session': guestKey }), Authorization: token ? `Bearer ${token}` : false },
      });
      if (chat && current() && !config.signal?.aborted) {
        writeSession(continuationStorageKey, response.data?.sessionContext?.continuation);
      }
      return response;
    } catch (error) {
      if (current() && error.response?.status === 401) invalidateStoredSession(token);
      throw error;
    }
  }
  return {
    current,
    close: () => lifetime.abort(),
    resetAi: () => writeSession(continuationStorageKey, null),
    get: (url, config) => request('get', url, undefined, config),
    post: (url, data, config) => request('post', url, data, config),
  };
}
