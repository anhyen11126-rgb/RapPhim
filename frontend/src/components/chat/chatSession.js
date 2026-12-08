import axios from 'axios';
import api, { invalidateStoredSession } from '../../services/api';

const transport = axios.create({ ...api.defaults, adapter: 'fetch', withCredentials: false });

export function createChatSession(token, readToken) {
  const lifetime = new AbortController();
  const guestKey = token ? null : Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, '0')).join('');
  const current = () => !lifetime.signal.aborted && token === readToken();
  async function request(method, url, data, config = {}) {
    if (!current()) throw new axios.CanceledError();
    try {
      return await transport.request({
        ...config, method, url, data,
        signal: config.signal ? AbortSignal.any([config.signal, lifetime.signal]) : lifetime.signal,
        headers: { ...config.headers, ...(guestKey && url === '/ai/chat' && { 'x-aven-session': guestKey }), Authorization: token ? `Bearer ${token}` : false },
      });
    } catch (error) {
      if (current() && error.response?.status === 401) invalidateStoredSession(token);
      throw error;
    }
  }
  return {
    current,
    close: () => lifetime.abort(),
    get: (url, config) => request('get', url, undefined, config),
    post: (url, data, config) => request('post', url, data, config),
  };
}
