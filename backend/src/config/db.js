import { execFileSync } from 'node:child_process';
import dns from 'node:dns';
import net from 'node:net';
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Tự động load file .env từ thư mục backend/ hoặc root bất kể thư mục thực thi
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env') });
dotenv.config();

/**
 * Kiểm tra một chuỗi máy chủ DNS có phải địa chỉ IPv4/IPv6 hợp lệ (có hoặc không kèm :port) hay không.
 */
const isValidDnsServerEntry = (entry) => {
  if (typeof entry !== 'string') return false;
  const trimmed = entry.trim();
  if (!trimmed) return false;

  // Hỗ trợ dạng [IPv6]:port
  const bracketMatch = trimmed.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (bracketMatch) {
    const ip = bracketMatch[1];
    const port = bracketMatch[2] ? Number(bracketMatch[2]) : 53;
    return net.isIP(ip) === 6 && Number.isInteger(port) && port >= 1 && port <= 65535;
  }

  // Hỗ trợ IPv4 hoặc IPv6 thuần
  if (net.isIP(trimmed) !== 0) {
    return true;
  }

  // Hỗ trợ dạng IPv4:port
  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon > 0 && trimmed.indexOf(':') === lastColon) {
    const ipPart = trimmed.slice(0, lastColon);
    const portPart = Number(trimmed.slice(lastColon + 1));
    return net.isIP(ipPart) === 4 && Number.isInteger(portPart) && portPart >= 1 && portPart <= 65535;
  }

  return false;
};

const isLoopbackDns = (entry) => {
  const clean = String(entry || '').trim().toLowerCase();
  return !clean || clean === '127.0.0.1' || clean === '::1' || clean === '[::1]';
};

/**
 * Trên Windows, thư viện c-ares của Node.js đôi khi fallback về 127.0.0.1 dù Windows có DNS hợp lệ
 * (gây lỗi querySrv ECONNREFUSED do Windows không lắng nghe port 53 trên localhost).
 * Khi không cấu hình DNS_SERVERS và dns.getServers() chỉ toàn loopback, tự động đồng bộ đúng
 * DNS mặc định hiện tại của card mạng Windows (không hard-code Google DNS).
 */
const readWindowsAdapterDnsServers = () => {
  if (process.platform !== 'win32') return [];
  try {
    const output = execFileSync('netsh', ['interface', 'ipv4', 'show', 'dnsservers'], {
      encoding: 'utf8',
      timeout: 2500,
      windowsHide: true,
    });
    const servers = [];
    const seen = new Set();
    let skipSection = false;

    for (const rawLine of output.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.includes('"')) {
        skipSection = /loopback|vmnet/i.test(line);
        continue;
      }
      if (skipSection) continue;
      const ipMatch = line.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/);
      if (ipMatch) {
        const ip = ipMatch[1];
        if (net.isIP(ip) === 4 && !ip.startsWith('127.') && ip !== '0.0.0.0' && !seen.has(ip)) {
          seen.add(ip);
          servers.push(ip);
        }
      }
    }
    return servers;
  } catch {
    return [];
  }
};

/**
 * Cấu hình máy chủ DNS tùy chọn từ biến môi trường DNS_SERVERS (ví dụ: DNS_SERVERS=8.8.8.8,8.8.4.4)
 * trước khi thực hiện truy vấn SRV kết nối MongoDB Atlas.
 * - Nếu DNS_SERVERS không được thiết lập hoặc để trống: giữ nguyên cơ chế DNS mặc định của Node.js/OS;
 *   nếu c-ares trên Windows rơi về 127.0.0.1, tự đồng bộ đúng DNS của card mạng Windows hiện tại.
 * - Chỉ áp dụng các địa chỉ IP DNS hợp lệ.
 */
export const configureOptionalDnsServers = (rawEnvValue = process.env.DNS_SERVERS) => {
  const raw = typeof rawEnvValue === 'string' ? rawEnvValue.trim() : '';
  if (!raw) {
    const currentServers = dns.getServers();
    const hasUsableDns = currentServers.some((srv) => !isLoopbackDns(srv));
    if (!hasUsableDns) {
      const winServers = readWindowsAdapterDnsServers();
      if (winServers.length > 0) {
        try {
          dns.setServers(winServers);
          const applied = dns.getServers();
          console.log(
            `🌐 [DNS Config] Node.js c-ares rơi về loopback (${currentServers.join(', ') || 'trống'}) — đã đồng bộ DNS hệ thống Windows: ${applied.join(', ')}`
          );
          return {
            configured: false,
            syncedFromOs: true,
            servers: applied,
            invalidEntries: [],
          };
        } catch {
          // giữ nguyên mặc định nếu không set được
        }
      }
    }
    return {
      configured: false,
      servers: currentServers,
      invalidEntries: [],
    };
  }

  const tokens = raw
    .split(/[,\s;]+/)
    .map((item) => item.trim())
    .filter(Boolean);

  const validServers = [];
  const invalidEntries = [];
  const seen = new Set();

  for (const token of tokens) {
    if (isValidDnsServerEntry(token)) {
      if (!seen.has(token)) {
        seen.add(token);
        validServers.push(token);
      }
    } else {
      invalidEntries.push(token);
    }
  }

  if (invalidEntries.length > 0) {
    console.warn(
      `⚠️ [DNS Config] Bỏ qua giá trị DNS_SERVERS không hợp lệ: ${invalidEntries.join(', ')}`
    );
  }

  if (validServers.length === 0) {
    console.warn(
      '⚠️ [DNS Config] Không tìm thấy địa chỉ IP DNS hợp lệ trong DNS_SERVERS. Giữ nguyên DNS mặc định của hệ thống.'
    );
    return {
      configured: false,
      servers: dns.getServers(),
      invalidEntries,
    };
  }

  try {
    dns.setServers(validServers);
    const applied = dns.getServers();
    console.log(`🌐 [DNS Config] Đã áp dụng DNS_SERVERS tùy chỉnh cho Node.js: ${applied.join(', ')}`);
    return {
      configured: true,
      servers: applied,
      invalidEntries,
    };
  } catch (error) {
    console.warn(`⚠️ [DNS Config] Không thể áp dụng DNS_SERVERS (${error.message}). Giữ nguyên DNS mặc định.`);
    return {
      configured: false,
      servers: dns.getServers(),
      invalidEntries,
      error: error.message,
    };
  }
};

/**
 * Xác định chế độ Database đang kích hoạt ('LIVE' | 'DEMO')
 * Mặc định luôn là 'LIVE' (movietix_db).
 */
export const getActiveDbMode = () => {
  const mode = (process.env.DB_MODE || 'LIVE').trim().toUpperCase();
  if (mode !== 'LIVE' && mode !== 'SANDBOX') throw new Error('DB_MODE must be LIVE or SANDBOX.');
  return mode;
};

export const resolveMongoUri = () => {
  if (getActiveDbMode() === 'SANDBOX') {
    if (!process.env.MONGODB_SANDBOX_URI) throw new Error('MONGODB_SANDBOX_URI is required.');
    return process.env.MONGODB_SANDBOX_URI;
  }
  const uri = process.env.MONGODB_LIVE_URI || process.env.MONGODB_URI;
  if (!uri || !/^mongodb(?:\+srv)?:\/\/[^/?]+\/movietix_db(?:\?.*)?$/.test(uri)) {
    throw new Error('MongoDB URI must select movietix_db.');
  }
  return uri;
};

const connectDB = async () => {
  configureOptionalDnsServers();
  const mode = getActiveDbMode();
  const dbName = mode === 'SANDBOX' ? 'movietix_sandbox_db' : 'movietix_db';
  const buildIndexes = process.env.MONGODB_BUILD_INDEXES !== 'false';
  const conn = await mongoose.connect(resolveMongoUri(), {
    dbName, serverSelectionTimeoutMS: 15000, autoIndex: buildIndexes, autoCreate: buildIndexes,
  });
  if (conn.connection.name !== dbName) {
    await mongoose.disconnect();
    throw new Error('Unexpected MongoDB database.');
  }
  return conn;
};

export default connectDB;
