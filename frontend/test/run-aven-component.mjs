import { build } from 'vite';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const browser = process.env.CHROMIUM_BINARY || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const voucher = process.argv[2] === 'voucher';
const bundle = await build({
  configFile: false, logLevel: 'error',
  build: { write: false, rolldownOptions: { input: voucher ? 'test/voucher-limits.jsx' : 'test/aven-integration.jsx' } },
});
const files = new Map(bundle.output.map(item => [item.fileName, item.code ?? item.source]));
const entry = bundle.output.find(item => item.isEntry).fileName;
const server = createServer((req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'");
  if (req.url === '/') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<div id="root"></div><script>window.fetch=(...args)=>window.fixtureFetch(...args)</script><script type="module" src="/${entry}"></script>`);
  } else {
    const asset = files.get(req.url.slice(1));
    res.writeHead(asset ? 200 : 404, { 'Content-Type': 'application/javascript' });
    res.end(asset);
  }
});
const profile = await mkdtemp(join(tmpdir(), 'aven-component-'));
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { stdout } = await promisify(execFile)(browser, [
    '--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--user-data-dir=' + profile, '--dump-dom', '--virtual-time-budget=15000',
    'http://127.0.0.1:' + server.address().port,
  ], { timeout: 60000, maxBuffer: 2_000_000, windowsHide: true });
  const result = stdout.match(/<title>([^<]*)<\/title>/)?.[1];
  if (result !== (voucher ? 'VOUCHER_PASS' : 'G17_PASS')) throw new Error(result || 'Component fixture did not finish');
  console.log(voucher ? 'PASS Admin voucher limits component' : 'PASS AVEN frontend component integration');
} finally {
  server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
