import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const git = (...args) => execFileSync('git', args, {
  encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
});
const list = value => value.split('\0').filter(Boolean);
const oid = value => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value ?? '');
const zero = value => /^0+$/.test(value);
const conflict = /^(?:<{7}|>{7}|\|{7})(?: .+)?$/;
const knownSecret = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[A-Za-z0-9_-]{35}|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-[\w-]{15,}|sk_(?:live|test)_[\w-]{16,})\b|(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql):\/\/[^\s/:@<>]+:[^\s/@<>]+@/i;
const credential = /(?:JWT_SECRET|VNP_HASH_SECRET|GOOGLE_CLIENT_SECRET|FACEBOOK_CLIENT_SECRET|GEMINI_API_KEY|EMAIL_PASS|AWS_SECRET_ACCESS_KEY)\s*[:=]\s*(?:['"]([^'"\r\n]+)['"]|([^\s,;]+))/i;

function forbiddenPath(path) {
  const segments = path.toLowerCase().split('/');
  const leaf = segments.at(-1);
  return segments.some(segment => ['.cache', 'cache', 'backup', 'backups', 'node_modules', 'dist'].includes(segment))
    || (/^\.env(?:\.|$)/.test(leaf) && !/^\.env(?:\.[\w-]+)?\.example$/.test(leaf))
    || /(?:\.dpapi|\.pem|\.pfx|\.p12|\.key|\.bson|\.dump|\.bak|\.db|\.zip|\.tar\.gz|\.sqlite3?)$/i.test(leaf);
}

function isSecret(text, path) {
  if (knownSecret.test(text)) return true;
  const match = text.match(credential);
  if (!match) return false;
  const value = match[1] ?? match[2];
  if (!match[1] && (value.startsWith('process.env.') || /^[a-zA-Z_][\w.]*$/.test(value) && !path.includes('.env'))) return false;
  if (!value || /^<[^>]+>$|^\$\{|^YOUR_|^EXAMPLE_|CHANGE_ME|^REPLACE_ME/i.test(value)) return false;
  return !(path.startsWith('backend/test/') && /test|isolated|fixture|placeholder/i.test(value));
}

function checkRange(base, head) {
  if (!oid(base) || !oid(head) || zero(base) || zero(head)) throw new Error('Khoảng commit không hợp lệ.');
  try {
    git('merge-base', '--is-ancestor', base, head);
  } catch {
    throw new Error('HEAD chưa bao gồm base. Fetch và hợp nhất origin/main trước.');
  }
  const files = list(git('diff', '--no-renames', '--name-only', '-z', base, head));

  const commits = git('rev-list', `${base}..${head}`).trim().split('\n').filter(Boolean);
  for (const commit of commits) {
    // Compare to the first parent. Other parent commits in this range are scanned separately.
    const previous = git('rev-parse', `${commit}^1`).trim();
    const addedFiles = list(git('diff', '--no-renames', '--name-only', '--diff-filter=ACMRT', '-z', previous, commit));
    for (const path of addedFiles) {
      if (forbiddenPath(path)) throw new Error(`Tệp cục bộ hoặc nhạy cảm trong commit ${commit.slice(0, 7)}: ${path}`);
      const patch = git('--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--unified=0', previous, commit, '--', path);
      let hunk = false;
      for (const line of patch.split('\n')) {
        if (line.startsWith('@@ ')) hunk = true;
        if (!hunk || line[0] !== '+') continue;
        const content = line.slice(1);
        if (conflict.test(content.trimEnd())) throw new Error(`Dấu conflict trong ${path}`);
        if (isSecret(content, path)) throw new Error(`Dấu hiệu secret trong ${path} (commit ${commit.slice(0, 7)}).`);
      }
    }
  }
  try {
    git('diff', '--check', base, head);
  } catch {
    throw new Error('Diff có lỗi khoảng trắng hoặc dấu conflict.');
  }

  const shared = files.some(path => ['package.json', 'package-lock.json', '.gitattributes'].includes(path) || path.startsWith('scripts/')
    || path.startsWith('.github/workflows/') || path.startsWith('.githooks/'));
  return {
    backend: shared || files.some(path => path.startsWith('backend/') || path === 'frontend/src/utils/cinemaCalendar.js'),
    frontend: shared || files.some(path => path.startsWith('frontend/')),
  };
}

function runTests(part, root = process.cwd()) {
  if (!['backend', 'frontend'].includes(part)) throw new Error('Phạm vi test không hợp lệ.');
  // Keep only platform, npm cache and certificate settings. Never inherit app credentials.
  const allowed = /^(PATH|PATHEXT|HOME|USERPROFILE|SYSTEMROOT|SYSTEMDRIVE|COMSPEC|WINDIR|TEMP|TMP|TMPDIR|APPDATA|LOCALAPPDATA|XDG_CACHE_HOME|NODE_EXTRA_CA_CERTS|NPM_CONFIG_CACHE)$/i;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key)));
  env.CI = 'true';
  env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = '1';
  const cwd = join(root, part);
  for (const args of [
    ['ci', '--prefer-offline', '--no-audit', '--no-fund'],
    part === 'backend' ? ['test'] : ['run', 'build'],
  ]) {
    const result = spawnSync('npm', args, {
      cwd, env, stdio: 'inherit', shell: process.platform === 'win32',
    });
    if (result.error || result.status !== 0) throw new Error(`${part}: npm ${args.join(' ')} thất bại.`);
  }
}

function testSnapshot(head, plan) {
  if (!plan.backend && !plan.frontend) return;
  const parent = realpathSync(tmpdir());
  const folder = mkdtempSync(join(parent, 'movietix-pre-push-'));
  if (dirname(realpathSync(folder)) !== parent) throw new Error('Thư mục kiểm thử nằm ngoài vùng tạm.');
  try {
    const archive = join(folder, 'source.tar');
    git('archive', '--format=tar', '-o', archive, head, 'backend', 'frontend');
    execFileSync('tar', ['-xf', 'source.tar'], { cwd: folder, stdio: 'inherit' });
    if (plan.backend) runTests('backend', folder);
    if (plan.frontend) runTests('frontend', folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function prePush(remote) {
  if (git('ls-files', '-u').trim() || ['MERGE_HEAD', 'rebase-apply', 'rebase-merge', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']
    .some(name => existsSync(git('rev-parse', '--git-path', name).trim()))) {
    throw new Error('Git còn conflict hoặc thao tác hợp nhất chưa hoàn tất.');
  }
  for (const line of readFileSync(0, 'utf8').trim().split(/\r?\n/).filter(Boolean)) {
    const [localRef, head, remoteRef, advertised] = line.trim().split(/\s+/);
    if (remoteRef !== 'refs/heads/main') continue;
    if (remote !== 'origin' || localRef !== 'refs/heads/main' || !oid(head) || zero(head)) {
      throw new Error('Chỉ push nhánh main cục bộ sang origin/main; không xóa main.');
    }
    let tracked;
    try { tracked = git('rev-parse', '--verify', 'refs/remotes/origin/main').trim(); }
    catch { throw new Error('Chưa có origin/main cục bộ. Chạy git fetch origin main.'); }
    if (tracked !== advertised) throw new Error('origin/main đã thay đổi. Fetch và đồng bộ lại trước khi push.');
    const plan = checkRange(advertised, head);
    testSnapshot(head, plan);
    console.log('Main pre-push PASS.');
  }
}

try {
  const [command, first, second] = process.argv.slice(2);
  if (command === 'check') {
    const plan = checkRange(first, second);
    const output = `backend=${plan.backend}\nfrontend=${plan.frontend}\n`;
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
    process.stdout.write(output);
  } else if (command === 'test') {
    runTests(first);
  } else if (command === 'hook') {
    prePush(first);
  } else {
    throw new Error('Cách dùng: node scripts/main-check.mjs check <base SHA> <head SHA>.');
  }
} catch (error) {
  console.error(error.status === undefined ? error.message : 'Lệnh Git hoặc tar thất bại trong kiểm tra main.');
  process.exitCode = 1;
}
