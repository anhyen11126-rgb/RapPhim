import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createConnection } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const api = 'http://localhost:5000/api';
const site = 'http://localhost:5173';
const entry = fileURLToPath(new URL('../frontend/src/main.jsx', import.meta.url)).replaceAll('\\', '/');
const isWindows = process.platform === 'win32';
const windowsConsoleInterrupt = 0xC000013A;
const owned = new Map();
const lifetime = new AbortController();
let keepAlive;
let shutdown;

const get = (url) => fetch(url, {
  signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(2000)]),
});

function canConnect(port, host) {
  return new Promise(resolve => {
    const socket = createConnection({ port, host, timeout: 500 });
    const finish = (connected) => {
      socket.destroy();
      resolve(connected);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.once('timeout', () => finish(false));
  });
}

async function occupied(port) {
  return (await Promise.all([canConnect(port, '127.0.0.1'), canConnect(port, '::1')])).some(Boolean);
}

async function backendReady() {
  const response = await get(api + '/health').catch(() => null);
  if (!response) return false;
  const health = await response.json().catch(() => null);
  if (!response.ok || health?.database?.type !== 'MongoDB Atlas' || health.dbMode !== 'LIVE') {
    throw new Error('Cổng 5000 không trả health của backend D’AVENOR ở chế độ LIVE.');
  }
  if (health.status === 'DISCONNECTED') return false;
  if (health.database.name !== 'movietix_db' || health.checkoutMode !== 'SIMULATED'
      || !health.message?.includes("D'AVENOR CINEMA Backend API")) {
    throw new Error('Backend cổng 5000 không đúng MongoDB hoặc chế độ thanh toán của dự án.');
  }
  return health.status === 'OK' && health.database.connected === true;
}

async function frontendReady() {
  const [main, client] = await Promise.all([
    get(site + '/src/main.jsx').catch(() => null),
    get(site + '/src/services/api.js').catch(() => null),
  ]);
  if (!main || !client) return false;
  const [source, apiSource] = await Promise.all([main.text(), client.text()]);
  if (!main.ok || !client.ok || !source.includes(JSON.stringify(entry))) {
    throw new Error('Cổng 5173 không chạy frontend Vite của thư mục dự án này.');
  }
  const viteEnv = apiSource.match(/^import\.meta\.env\s*=\s*(\{[^\n]+?\});/m);
  const configured = viteEnv ? JSON.parse(viteEnv[1]).VITE_API_URL : undefined;
  if (configured && configured.replace(/\/$/, '') !== api) {
    throw new Error('Frontend cổng 5173 đang trỏ API khác http://localhost:5000/api.');
  }
  if (!configured && !apiSource.includes(api)) {
    throw new Error('Không xác minh được địa chỉ API của frontend cổng 5173.');
  }
  return true;
}

async function waitUntil(probe, label, seconds) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    lifetime.signal.throwIfAborted();
    if (await probe()) return;
    await delay(400, undefined, { signal: lifetime.signal });
  }
  throw new Error(`Hết thời gian chờ ${label} sẵn sàng.`);
}

function start(name, tool, args, env) {
  lifetime.signal.throwIfAborted();
  const directory = new URL(`../${name}/`, import.meta.url);
  const require = createRequire(new URL('package.json', directory));
  const manifestPath = require.resolve(`${tool}/package.json`);
  const executable = resolve(dirname(manifestPath), require(manifestPath).bin[tool]);
  // Keep the watcher under the launcher directly, without an intermediate npm/cmd process.
  const child = spawn(process.execPath, [executable, ...args], {
    cwd: fileURLToPath(directory),
    env: { ...process.env, ...env },
    detached: true,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  owned.set(name, child);
  child.stdout.pipe(process.stdout, { end: false });
  child.stderr.pipe(process.stderr, { end: false });
  child.once('error', error => {
    owned.delete(name);
    if (!lifetime.signal.aborted) fail(error);
  });
  child.once('exit', (code, signal) => {
    owned.delete(name);
    if (lifetime.signal.aborted) return;
    if (isWindows && (code >>> 0) === windowsConsoleInterrupt) {
      console.log(`${name} nhận tín hiệu dừng từ Windows. Đang dừng dự án.`);
      void stop(130);
      return;
    }
    fail(new Error(`${name} đã dừng (${code ?? signal}).`));
  });
}

async function stopChild(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  if (isWindows) {
    const taskkill = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    });
    try {
      const [code] = await once(taskkill, 'exit');
      if (code !== 0 && child.exitCode === null && child.signalCode === null) {
        throw new Error(`Không dừng được tiến trình đã tạo (PID ${child.pid}).`);
      }
    } catch (error) {
      if (child.exitCode === null && child.signalCode === null) throw error;
    }
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  await exited;
}

function stop(code) {
  if (shutdown) return shutdown;
  process.exitCode = code;
  lifetime.abort();
  clearInterval(keepAlive);
  shutdown = Promise.allSettled([...owned.values()].reverse().map(stopChild)).then(results => {
    for (const result of results) {
      if (result.status === 'rejected') {
        console.error(result.reason.message);
        process.exitCode = 1;
      }
    }
  });
  return shutdown;
}

function fail(error) {
  console.error(error.message);
  void stop(1);
}

const stopFromSignal = () => void stop(0);
process.on('SIGINT', stopFromSignal);
process.on('SIGTERM', stopFromSignal);
if (isWindows) {
  process.on('SIGBREAK', stopFromSignal);
  process.on('SIGHUP', stopFromSignal);
}

try {
  if (!process.env.npm_execpath) throw new Error('Hãy chạy npm run dev từ thư mục gốc.');
  const reuseBackend = await occupied(5000);
  if (!reuseBackend) start('backend', 'nodemon', ['--exitcrash', 'src/server.js'], { PORT: '5000' });
  await waitUntil(backendReady, 'backend cổng 5000 và MongoDB', 45);
  if (reuseBackend) console.log('Đang dùng lại backend cổng 5000 đã sẵn sàng.');

  const reuseFrontend = await occupied(5173);
  if (!reuseFrontend) start('frontend', 'vite', ['--port', '5173', '--strictPort'], { VITE_API_URL: api });
  await waitUntil(frontendReady, 'frontend cổng 5173', 25);
  if (reuseFrontend) console.log('Đang dùng lại frontend cổng 5173.');
  lifetime.signal.throwIfAborted();

  console.log(`D’AVENOR CINEMA sẵn sàng tại ${site}`);
  keepAlive = setInterval(() => {}, 10000);
} catch (error) {
  if (!lifetime.signal.aborted) fail(error);
}
