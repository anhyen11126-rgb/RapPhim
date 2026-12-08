import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:5000/api',
  withCredentials: true,
  timeout: 12000,
  headers: {
    'Content-Type': 'application/json',
  },
});

export function avatarSrc(value) {
  return value?.startsWith('/auth/avatar/image/')
    ? api.defaults.baseURL.replace(/\/$/, '') + value
    : value;
}

export function invalidateStoredSession(token) {
  if (!token) return;
  let invalidated = false;
  for (const storage of [localStorage, sessionStorage]) {
    if (storage.getItem('token') !== token) continue;
    ['token', 'user', 'adminUser'].forEach(key => storage.removeItem(key));
    invalidated = true;
  }
  if (invalidated) {
    window.dispatchEvent(new CustomEvent('authChange', { detail: { invalidated: true } }));
  }
}

export function revokeStoredSession() {
  const token = localStorage.getItem('token') || sessionStorage.getItem('token');
  if (token) fetch(api.defaults.baseURL + '/auth/logout', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token }, credentials: 'include', keepalive: true,
  }).catch(() => {});
}

const reconnecting = new Map();

function waitForApi(baseURL) {
  if (!reconnecting.has(baseURL)) {
    const check = async () => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 750));
        try {
          const { data } = await axios.get('/health', { baseURL, timeout: 1000 });
          if (data?.status === 'OK' && data.database?.connected) return true;
        } catch {
          // A dev backend may still be restarting or waiting for MongoDB.
        }
      }
      return false;
    };
    reconnecting.set(baseURL, check().finally(() => reconnecting.delete(baseURL)));
  }
  return reconnecting.get(baseURL);
}

// Interceptor cho Request: gắn token từ localStorage hoặc sessionStorage
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token') || sessionStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Interceptor cho Response: tự động xóa phiên đăng nhập khi token hết hạn (401)
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;
    const offline = ['ERR_NETWORK', 'ECONNABORTED'].includes(error.code) || error.response?.data?.code === 'DATABASE_UNAVAILABLE';
    if (offline && config?.method === 'get' && !config.retriedAfterReconnect
      && !config.signal?.aborted && await waitForApi(config.baseURL) && !config.signal?.aborted) {
      return api.request({ ...config, retriedAfterReconnect: true });
    }
    if (error.response && error.response.status === 401) {
      const url = error.config?.url || '';
      // Không clear token nếu đang trong chính luồng đăng nhập/đăng ký thất bại
      if (!url.includes('/auth/login') && !url.includes('/auth/register')) {
        const headers = error.config?.headers;
        const bearer = headers?.get?.('Authorization') ?? headers?.Authorization;
        invalidateStoredSession(bearer?.match(/^Bearer ([^\s]+)$/i)?.[1]);
      }
    }
    return Promise.reject(error);
  }
);

export default api;

