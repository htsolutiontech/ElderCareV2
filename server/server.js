#!/usr/bin/env node
/*
 * BMElder Care — máy chủ API + cơ sở dữ liệu (SQLite tích hợp trong Node.js ≥ 22.13, không cần thư viện ngoài).
 *
 *   node server.js init                      tạo file .env với khóa bí mật ngẫu nhiên
 *   node server.js create-admin 0905xxxxxx   tạo tài khoản quản trị (hỏi mật khẩu)
 *   node server.js admin-password 0905xxxxxx đặt lại mật khẩu quản trị (khi quên)
 *   node server.js backup [file]             sao lưu CSDL (bản sao nhất quán, vẫn mã hóa từng trường)
 *   node server.js                           chạy máy chủ
 *   node server.js demo                      chạy DEMO trên laptop: tự tạo cấu hình + quản trị, phục vụ luôn giao diện,
 *                                            mở link HTTPS công khai qua Cloudflare Quick Tunnel (hoặc ngrok)
 *
 * Bảo mật: mã PIN/mật khẩu băm scrypt + pepper bí mật; số điện thoại tra cứu bằng HMAC; họ tên, số điện thoại,
 * dữ liệu sức khỏe mã hóa AES-256-GCM theo từng trường (khóa trong .env, không nằm trong CSDL);
 * phiên đăng nhập là token ngẫu nhiên, CSDL chỉ lưu mã băm; khóa tạm khi nhập sai; nhật ký truy cập.
 */
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const VERSION = '2.2.0';
const DIR = __dirname;

/* ---------------- Cấu hình (.env) ---------------- */
function loadEnv(file){
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#')) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}
const ENV_FILE = process.env.ENV_FILE || path.join(DIR, '.env');
const cmd = process.argv[2] || 'serve';
const TUNNEL_SUFFIXES = '.trycloudflare.com,.ngrok-free.app,.ngrok-free.dev,.ngrok.app';
function envTemplate(demo){
  return [
    '# BMElder Care API — GIỮ BÍ MẬT FILE NÀY. Mất DATA_KEY = không đọc được dữ liệu đã lưu.',
    'DATA_KEY=' + crypto.randomBytes(32).toString('base64'),
    'PORT=8787', 'HOST=127.0.0.1', 'DB_PATH=./data/bmelder.db',
    '# Địa chỉ trang web được phép gọi API (nhiều địa chỉ cách nhau dấu phẩy, không có dấu / ở cuối)',
    'ALLOWED_ORIGINS=https://htsolutiontech.github.io',
    '# Đặt 1 khi chạy sau Caddy/Nginx/đường hầm (để lấy đúng IP người dùng)', 'TRUST_PROXY=1',
    'SESSION_DAYS=30', 'LOG_RETENTION_DAYS=365', 'ADMIN_IDLE_MINUTES=30',
    '# Thông báo đẩy nhắc thuốc (Web Push): địa chỉ liên hệ gửi kèm cho dịch vụ push (mailto: hoặc https:)', 'VAPID_SUBJECT=mailto:admin@example.com',
    '# Zalo ZBS/ZNS (tùy chọn, có phí theo tin). Để trống = tắt.', 'ZALO_APP_ID=', 'ZALO_SECRET_KEY=', 'ZALO_REFRESH_TOKEN=', 'ZALO_TPL_PATIENT=', 'ZALO_TPL_FAMILY=', 'ZALO_DAILY_CAP=8',
    ...(demo ? ['# --- Chế độ DEMO trên laptop ---', 'SERVE_STATIC=1', 'ALLOWED_ORIGIN_SUFFIXES=' + TUNNEL_SUFFIXES, '# auto | cloudflared | ngrok | none', 'TUNNEL=auto', 'GITHUB_PAGES_URL=https://htsolutiontech.github.io/ElderCare/'] : []),
    ''
  ].join('\n');
}
if (cmd === 'demo' && !fs.existsSync(ENV_FILE)) {
  fs.writeFileSync(ENV_FILE, envTemplate(true), {mode:0o600});
  console.log('Đã tạo cấu hình demo: ' + ENV_FILE);
}
const ENV = {...loadEnv(ENV_FILE), ...process.env};
const CFG = {
  port: +(ENV.PORT || 8787),
  host: ENV.HOST || '127.0.0.1',
  dbPath: path.resolve(DIR, ENV.DB_PATH || './data/bmelder.db'),
  origins: String(ENV.ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean),
  trustProxy: ENV.TRUST_PROXY === '1',
  sessionDays: Math.min(90, Math.max(1, +(ENV.SESSION_DAYS || 30))),
  logDays: Math.max(30, +(ENV.LOG_RETENTION_DAYS || 365)),
  adminIdleMin: Math.max(5, +(ENV.ADMIN_IDLE_MINUTES || 30)),
  serveStatic: ENV.SERVE_STATIC === '1' || cmd === 'demo',
  staticDir: path.resolve(DIR, ENV.STATIC_DIR || '..'),
  originSuffixes: String(ENV.ALLOWED_ORIGIN_SUFFIXES || (cmd === 'demo' ? TUNNEL_SUFFIXES : '')).split(',').map(s => s.trim().toLowerCase()).filter(s => s.startsWith('.'))
};

if (cmd === 'init') {
  if (fs.existsSync(ENV_FILE)) { console.log('Đã có ' + ENV_FILE + ' — không ghi đè.'); process.exit(0); }
  fs.writeFileSync(ENV_FILE, envTemplate(false), {mode:0o600});
  console.log('Đã tạo ' + ENV_FILE + '. Sao lưu riêng DATA_KEY ở nơi an toàn (ngoài máy chủ).');
  process.exit(0);
}

if (!ENV.DATA_KEY || Buffer.from(ENV.DATA_KEY, 'base64').length !== 32) {
  console.error('Thiếu DATA_KEY hợp lệ (32 byte base64). Chạy: node server.js init');
  process.exit(1);
}
const MASTER = Buffer.from(ENV.DATA_KEY, 'base64');
const subkey = label => Buffer.from(crypto.hkdfSync('sha256', MASTER, Buffer.from('bmelder-salt-v1'), Buffer.from(label), 32));
const K_ENC = subkey('field-encryption'), K_PHONE = subkey('phone-lookup'), K_PEPPER = subkey('secret-pepper');

/* ---------------- Mã hóa ---------------- */
const b64u = b => Buffer.from(b).toString('base64url');
function seal(obj, aad){
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', K_ENC, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return ['g1', b64u(iv), b64u(ct), b64u(c.getAuthTag())].join('.');
}
function unseal(s, aad){
  if (!s) return null;
  const [v, iv, ct, tag] = String(s).split('.');
  if (v !== 'g1') throw new Error('bad-ciphertext');
  const d = crypto.createDecipheriv('aes-256-gcm', K_ENC, Buffer.from(iv, 'base64url'));
  d.setAAD(Buffer.from(aad)); d.setAuthTag(Buffer.from(tag, 'base64url'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8'));
}
const phoneHash = p => crypto.createHmac('sha256', K_PHONE).update(p).digest('hex');
const tokenHash = t => crypto.createHash('sha256').update(t).digest('hex');
const SCRYPT = {N:32768, r:8, p:1, maxmem:96 * 1024 * 1024};
const scryptP = (pw, salt) => new Promise((res, rej) => crypto.scrypt(pw, salt, 32, SCRYPT, (e, k) => e ? rej(e) : res(k)));
const peppered = secret => crypto.createHmac('sha256', K_PEPPER).update(String(secret)).digest();
async function hashSecret(secret){
  const salt = crypto.randomBytes(16);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, b64u(salt), b64u(await scryptP(peppered(secret), salt))].join('$');
}
async function verifySecret(secret, stored){
  try {
    const [alg, , , , salt, hash] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const k = await scryptP(peppered(secret), Buffer.from(salt, 'base64url'));
    const h = Buffer.from(hash, 'base64url');
    return h.length === k.length && crypto.timingSafeEqual(h, k);
  } catch (e) { return false; }
}
const DUMMY_HASH_P = hashSecret('dummy-' + crypto.randomBytes(8).toString('hex'));

/* ---------------- Cơ sở dữ liệu ---------------- */
const {DatabaseSync} = require('node:sqlite');
fs.mkdirSync(path.dirname(CFG.dbPath), {recursive:true, mode:0o700});
const db = new DatabaseSync(CFG.dbPath);
try { fs.chmodSync(CFG.dbPath, 0o600); } catch (e) {}
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA secure_delete = ON;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  code            TEXT UNIQUE,
  role            TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  phone_hash      TEXT NOT NULL UNIQUE,
  phone_enc       TEXT NOT NULL,
  profile_enc     TEXT NOT NULL,
  secret_hash     TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','locked')),
  lock_reason     TEXT,
  failed_count    INTEGER NOT NULL DEFAULT 0,
  lock_until      INTEGER NOT NULL DEFAULT 0,
  must_change     INTEGER NOT NULL DEFAULT 0,
  share_with_org  INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  last_login_at   INTEGER,
  last_seen_at    INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash   TEXT PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  last_logged  INTEGER NOT NULL DEFAULT 0,
  ip           TEXT,
  ua           TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS user_state (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data_enc   TEXT NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS records (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  type       TEXT NOT NULL,
  ts         INTEGER NOT NULL,
  data_enc   TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_records_user_ts ON records(user_id, ts);
CREATE TABLE IF NOT EXISTS consents (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version    TEXT NOT NULL,
  answers    TEXT NOT NULL,
  method     TEXT,
  texts_enc  TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_consents_user ON consents(user_id);
CREATE TABLE IF NOT EXISTS access_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts        INTEGER NOT NULL,
  user_code TEXT,
  role      TEXT,
  action    TEXT NOT NULL,
  target    TEXT,
  ok        INTEGER NOT NULL DEFAULT 1,
  detail    TEXT,
  ip        TEXT,
  ua        TEXT
);
CREATE INDEX IF NOT EXISTS idx_log_ts ON access_log(ts);
CREATE INDEX IF NOT EXISTS idx_log_user ON access_log(user_code, ts);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);
db.prepare(`INSERT OR IGNORE INTO meta(key, value) VALUES ('schema', '1')`).run();
if (!db.prepare('PRAGMA table_info(access_log)').all().some(c => c.name === 'target')) db.exec('ALTER TABLE access_log ADD COLUMN target TEXT');
db.exec('CREATE INDEX IF NOT EXISTS idx_log_target ON access_log(target, ts)');
const tx = fn => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
const now = () => Date.now();

/* ---------------- Cài đặt đơn vị ---------------- */
const DEFAULT_SETTINGS = {
  appName:'BMElder Care', orgName:'', supportPhone:'', registrationOpen:true, demoMode:false,
  voiceRecognition:'browser', consentVersion:'BME-CONSENT-2026.11-v2', partners:[]
};
function getSettings(){
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get('org');
  let v = {}; try { v = r ? JSON.parse(r.value) : {}; } catch (e) {}
  return {...DEFAULT_SETTINGS, ...v};
}
function saveSettings(s){ db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('org', JSON.stringify(s)); }

/* ---------------- Kiểm tra dữ liệu vào ---------------- */
class HttpErr extends Error { constructor(status, message, extra){ super(message); this.status = status; this.extra = extra; } }
const bad = (msg, extra) => new HttpErr(400, msg, extra);
function normPhone(p){
  let s = String(p || '').replace(/[\s.\-()]/g, '');
  if (s.startsWith('+84')) s = '0' + s.slice(3); else if (/^84\d{9}$/.test(s)) s = '0' + s.slice(2);
  if (!/^0(3|5|7|8|9)\d{8}$/.test(s)) throw bad('Số điện thoại di động không hợp lệ (10 số, bắt đầu bằng 03, 05, 07, 08, 09)');
  return s;
}
const WEAK = new Set(['000000','111111','222222','333333','444444','555555','666666','777777','888888','999999','123456','654321','012345','123123','112233','121212','696969','101010','159753','147258','123321','000123','111222']);
function checkPin(pin, phone, birthYear){
  pin = String(pin || '');
  if (!/^\d{6}$/.test(pin)) throw bad('Mã PIN gồm đúng 6 chữ số');
  const asc = '01234567890123', desc = '98765432109876';
  if (WEAK.has(pin) || asc.includes(pin) || desc.includes(pin) || /^(\d)\1{5}$/.test(pin) || /^(\d\d)\1\1$/.test(pin) || /^(\d{3})\1$/.test(pin)) throw bad('Mã PIN quá dễ đoán, xin chọn mã khác');
  if (phone && phone.endsWith(pin)) throw bad('Không dùng 6 số cuối điện thoại làm mã PIN');
  if (birthYear && pin.includes(String(birthYear))) throw bad('Không dùng năm sinh trong mã PIN');
  return pin;
}
const cleanText = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
const TERMS = ['bác','ông','bà','cô','chú','anh','chị'];
function checkProfile(b){
  const name = cleanText(b.name, 80);
  if (name.length < 2) throw bad('Xin nhập họ tên');
  const y = new Date().getFullYear(), birthYear = +b.birthYear;
  if (!Number.isInteger(birthYear) || birthYear < 1900 || birthYear > y) throw bad('Năm sinh không hợp lệ');
  if (y - birthYear < 18) throw bad('Người dưới 18 tuổi cần cha mẹ hoặc người giám hộ đăng ký giúp');
  const term = TERMS.includes(b.term) ? b.term : 'bác';
  const region = ['bac','trung','nam'].includes(b.region) ? b.region : 'trung';
  const gender = ['nam','nu',''].includes(b.gender) ? b.gender : '';
  return {name, birthYear, term, region, gender};
}
const RECORD_TYPES = new Set(['medication','medication-stop','dose','vital','checkin','homecare','homecare-status','prescription-scan','consent','consent-withdraw','profile','symptom-note']);
const CONSENT_KEYS = ['base','voice','family','share','research'];
function checkConsent(c){
  if (!c || typeof c !== 'object' || !c.answers) throw bad('Thiếu nội dung đồng ý');
  const answers = Object.fromEntries(CONSENT_KEYS.map(k => [k, c.answers[k] === true]));
  const texts = c.texts && typeof c.texts === 'object' ? Object.fromEntries(CONSENT_KEYS.filter(k => typeof c.texts[k] === 'string').map(k => [k, c.texts[k].slice(0, 3000)])) : {};
  return {version:cleanText(c.version, 60) || getSettings().consentVersion, answers, method:cleanText(c.method, 60) || 'chạm', texts};
}
const maskPhone = p => p ? p.slice(0, 3) + '****' + p.slice(-3) : '';

/* ---------------- Người dùng ---------------- */
const userCode = id => 'BN' + String(id).padStart(6, '0');
function profileOf(u){ return unseal(u.profile_enc, 'profile|' + u.phone_hash); }
function phoneOf(u){ return unseal(u.phone_enc, 'phone|' + u.phone_hash); }
const byCode = code => db.prepare('SELECT * FROM users WHERE code = ?').get(String(code || ''));
function publicUser(u){
  const p = profileOf(u) || {};
  const c = db.prepare('SELECT version, answers, method, created_at FROM consents WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(u.id);
  return {code:u.code, role:u.role, ...p, phone:phoneOf(u), share:!!u.share_with_org, mustChangePin:!!u.must_change, createdAt:u.created_at,
    consent:c ? {version:c.version, ...JSON.parse(c.answers), method:c.method, ts:c.created_at} : null};
}
function stateOf(u){
  const s = db.prepare('SELECT data_enc, version, updated_at FROM user_state WHERE user_id = ?').get(u.id);
  return s ? {data:unseal(s.data_enc, 'state|' + u.id), version:s.version, updatedAt:s.updated_at} : {data:null, version:0, updatedAt:0};
}
function insertConsent(userId, c){
  db.prepare('INSERT INTO consents(user_id, version, answers, method, texts_enc, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, c.version, JSON.stringify(c.answers), c.method, Object.keys(c.texts).length ? seal(c.texts, 'consent|' + userId) : null, now());
  db.prepare('UPDATE users SET share_with_org = ? WHERE id = ?').run(c.answers.share ? 1 : 0, userId);
}

/* ---------------- Phiên đăng nhập ---------------- */
function createSession(u, req, remember){
  const token = crypto.randomBytes(32).toString('base64url'), t = now();
  const ttl = u.role === 'admin' ? 8 * 3600e3 : remember ? CFG.sessionDays * 86400e3 : 12 * 3600e3;
  db.prepare('INSERT INTO sessions(token_hash, user_id, created_at, expires_at, last_used_at, last_logged, ip, ua) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(tokenHash(token), u.id, t, t + ttl, t, t, req.ip, req.ua);
  return {token, expiresAt:t + ttl};
}
function authenticate(req, role){
  const h = req.headers.authorization || '';
  const m = h.match(/^Bearer ([A-Za-z0-9_-]{20,100})$/);
  if (!m) throw new HttpErr(401, 'Cần đăng nhập');
  const th = tokenHash(m[1]), t = now();
  const s = db.prepare('SELECT s.*, u.role, u.status, u.code FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?').get(th);
  if (!s || s.expires_at < t) { if (s) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(th); throw new HttpErr(401, 'Phiên đăng nhập đã hết hạn, xin đăng nhập lại', {code:'expired'}); }
  if (s.role === 'admin' && t - s.last_used_at > CFG.adminIdleMin * 60e3) { db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(th); throw new HttpErr(401, 'Phiên quản trị tự khóa do lâu không thao tác', {code:'expired'}); }
  if (s.status !== 'active') { db.prepare('DELETE FROM sessions WHERE user_id = ?').run(s.user_id); throw new HttpErr(403, 'Tài khoản đang bị khóa. Xin liên hệ đơn vị quản lý.', {code:'locked'}); }
  if (role && s.role !== role) throw new HttpErr(403, 'Không có quyền');
  if (t - s.last_used_at > 60e3) db.prepare('UPDATE sessions SET last_used_at = ? WHERE token_hash = ?').run(t, th);
  db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(t, s.user_id);
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(s.user_id);
  return {u, session:s, th};
}

/* ---------------- Nhật ký truy cập ---------------- */
function log(req, action, {user = null, code = null, role = null, ok = true, detail = '', target = null} = {}){
  db.prepare('INSERT INTO access_log(ts, user_code, role, action, target, ok, detail, ip, ua) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(now(), code || (user && user.code) || null, role || (user && user.role) || null, action, target, ok ? 1 : 0, String(detail || '').slice(0, 300), req ? req.ip : null, req ? req.ua : null);
}

/* ---------------- Giới hạn tần suất (theo IP) ---------------- */
const buckets = new Map();
function limit(req, key, max, windowMs){
  const k = key + '|' + req.ip, t = now();
  let b = buckets.get(k);
  if (!b || b.reset < t) { b = {n:0, reset:t + windowMs}; buckets.set(k, b); }
  if (++b.n > max) throw new HttpErr(429, `Thao tác quá nhiều lần, xin thử lại sau ${Math.ceil((b.reset - t) / 60000)} phút`);
}
setInterval(() => { const t = now(); for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k); }, 60e3).unref();

/* ---------------- Đăng nhập: khóa tạm khi sai ---------------- */
async function checkLogin(req, u, secret, isAdmin){
  const t = now();
  if (u.status !== 'active') { log(req, isAdmin ? 'admin_login' : 'login', {user:u, ok:false, detail:'tài khoản bị khóa'}); throw new HttpErr(403, 'Tài khoản đang bị khóa. Xin liên hệ đơn vị quản lý.', {code:'locked'}); }
  if (u.lock_until > t) { const min = Math.ceil((u.lock_until - t) / 60000); log(req, isAdmin ? 'admin_login' : 'login', {user:u, ok:false, detail:'đang khóa tạm'}); throw new HttpErr(429, `Nhập sai nhiều lần. Xin thử lại sau ${min} phút.`, {code:'cooldown', minutes:min}); }
  if (await verifySecret(secret, u.secret_hash)) return true;
  const fails = u.failed_count + 1;
  let lockUntil = 0, status = 'active', reason = null;
  if (fails % 5 === 0) lockUntil = t + 15 * 60e3;
  if (!isAdmin && fails >= 15) { status = 'locked'; reason = 'Nhập sai mã PIN quá nhiều lần'; }
  db.prepare('UPDATE users SET failed_count = ?, lock_until = ?, status = ?, lock_reason = COALESCE(?, lock_reason) WHERE id = ?').run(fails, lockUntil, status, reason, u.id);
  log(req, isAdmin ? 'admin_login' : 'login', {user:u, ok:false, detail:`sai ${isAdmin ? 'mật khẩu' : 'mã PIN'} lần ${fails}`});
  if (status === 'locked') throw new HttpErr(403, 'Nhập sai quá nhiều lần, tài khoản đã bị khóa. Xin liên hệ đơn vị quản lý.', {code:'locked'});
  if (lockUntil) throw new HttpErr(429, 'Nhập sai 5 lần. Xin thử lại sau 15 phút.', {code:'cooldown', minutes:15});
  throw new HttpErr(401, `${isAdmin ? 'Số điện thoại hoặc mật khẩu' : 'Số điện thoại hoặc mã PIN'} không đúng. Còn ${5 - (fails % 5)} lần thử.`, {code:'wrong', left:5 - (fails % 5)});
}
function loginSuccess(req, u, remember){
  db.prepare('UPDATE users SET failed_count = 0, lock_until = 0, last_login_at = ?, last_seen_at = ? WHERE id = ?').run(now(), now(), u.id);
  return createSession(u, req, remember);
}

/* ---------------- Các API ---------------- */
const routes = [];
const route = (method, pattern, handler) => routes.push({method, re:new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler});

route('GET', '/api/health', () => ({ok:true, version:VERSION}));
route('GET', '/api/public/settings', () => publicSettings());

/* ---------------- Thông báo đẩy (Web Push) — nhắc thuốc khi ứng dụng đã đóng ----------------
   Chuẩn: RFC 8030 (Web Push), RFC 8291 (mã hóa aes128gcm), RFC 8292 (VAPID). Không cần thư viện ngoài.
   Máy chủ đọc lịch thuốc từ trạng thái đã mã hóa của người dùng (giải mã trong bộ nhớ), tự tính giờ uống
   theo múi giờ người dùng, gửi thông báo đúng giờ và nhắc lại sau 5 và 15 phút nếu chưa xác nhận.
   Nội dung thông báo trung tính (không ghi tên thuốc) vì hiện trên màn hình khóa. */
db.exec(`
CREATE TABLE IF NOT EXISTS push_subs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  tz TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh', created_at INTEGER NOT NULL, last_ok INTEGER, fails INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS push_sent (user_id INTEGER NOT NULL, dose_key TEXT NOT NULL, kind TEXT NOT NULL, sent_at INTEGER NOT NULL, PRIMARY KEY(user_id, dose_key, kind));
`);
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /^web\.push\.apple\.com$/, /(^|\.)push\.apple\.com$/];
function pushEndpointOk(u){ try { const x = new URL(u); if (ENV.PUSH_TEST_HOST && x.protocol === 'https:' && x.host === ENV.PUSH_TEST_HOST) return true; /* chỉ dùng khi kiểm thử */ return x.protocol === 'https:' && !x.port && PUSH_HOSTS.some(r => r.test(x.hostname)); } catch (e) { return false; } }
function vapidKeys(){
  let row = db.prepare("SELECT value FROM meta WHERE key = 'vapid'").get();
  if (!row) {
    const {privateKey} = crypto.generateKeyPairSync('ec', {namedCurve:'prime256v1'});
    const jwk = privateKey.export({format:'jwk'});
    db.prepare("INSERT INTO meta(key, value) VALUES ('vapid', ?)").run(seal(jwk, 'vapid'));
    row = db.prepare("SELECT value FROM meta WHERE key = 'vapid'").get();
  }
  const jwk = unseal(row.value, 'vapid');
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  return {jwk, publicKey:b64u(pub), key:crypto.createPrivateKey({key:jwk, format:'jwk'})};
}
let VAPID = null;
function vapidHeader(endpoint, subject, keys = VAPID, exp = Math.floor(now() / 1000) + 12 * 3600){
  const aud = new URL(endpoint).origin;
  const data = b64u(JSON.stringify({typ:'JWT', alg:'ES256'})) + '.' + b64u(JSON.stringify({aud, exp, sub:subject}));
  const sig = crypto.sign('sha256', Buffer.from(data), {key:keys.key, dsaEncoding:'ieee-p1363'});
  return `vapid t=${data}.${b64u(sig)}, k=${keys.publicKey}`;
}
/* RFC 8291: ECDH(P-256) + HKDF-SHA256 + AES-128-GCM, một bản ghi, rs = 4096. salt/asKey truyền vào được để kiểm thử theo vector của RFC. */
function hkdf(salt, ikm, info, len){ return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len)); }
function encryptPush(payload, p256dh, authSecret, opt = {}){
  const ua = Buffer.from(p256dh, 'base64url'), auth = Buffer.from(authSecret, 'base64url');
  if (ua.length !== 65 || ua[0] !== 4 || auth.length !== 16) throw new Error('Khóa đăng ký không hợp lệ');
  const ecdh = crypto.createECDH('prime256v1');
  if (opt.asPrivate) ecdh.setPrivateKey(Buffer.from(opt.asPrivate, 'base64url')); else ecdh.generateKeys();
  const asPub = ecdh.getPublicKey(), secret = ecdh.computeSecret(ua);
  const salt = opt.salt ? Buffer.from(opt.salt, 'base64url') : crypto.randomBytes(16);
  const ikm = hkdf(auth, secret, Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPub]), 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, body]);
}
function sendPush(sub, obj, {ttl = 1800, urgency = 'high'} = {}){
  return new Promise(resolve => {
    let body;
    try { body = encryptPush(JSON.stringify(obj), sub.p256dh, sub.auth); } catch (e) { return resolve({ok:false, status:0, err:e.message}); }
    const u = new URL(sub.endpoint);
    const req = require('node:https').request({method:'POST', hostname:u.hostname, port:u.port || 443, path:u.pathname + u.search, timeout:15000, headers:{
      'Content-Type':'application/octet-stream', 'Content-Encoding':'aes128gcm', 'Content-Length':body.length, TTL:String(ttl), Urgency:urgency,
      Authorization:vapidHeader(sub.endpoint, ENV.VAPID_SUBJECT || 'mailto:admin@bmelder.invalid')}}, res => {
      res.resume(); res.on('end', () => resolve({ok:res.statusCode >= 200 && res.statusCode < 300, status:res.statusCode}));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', e => resolve({ok:false, status:0, err:e.message}));
    req.end(body);
  });
}
async function pushToUser(userId, obj){
  const subs = db.prepare('SELECT * FROM push_subs WHERE user_id = ?').all(userId);
  let ok = 0;
  for (const s of subs) {
    const r = await sendPush(s, obj);
    if (r.ok) { ok++; db.prepare('UPDATE push_subs SET last_ok = ?, fails = 0 WHERE id = ?').run(now(), s.id); }
    else if (r.status === 404 || r.status === 410) db.prepare('DELETE FROM push_subs WHERE id = ?').run(s.id); // đăng ký đã hết hiệu lực
    else { db.prepare('UPDATE push_subs SET fails = fails + 1 WHERE id = ?').run(s.id); db.prepare('DELETE FROM push_subs WHERE id = ? AND fails >= 20').run(s.id); }
  }
  return {sent:ok, total:subs.length};
}
/* Lịch liều — cùng quy tắc với app.js: giờ theo buổi (S.st.times hoặc mặc định), trước ăn −30 phút, sau ăn +20 phút */
const PUSH_DEFAULT_TIMES = {sang:'07:00', trua:'11:30', chieu:'16:30', toi:'19:00', ngu:'21:00'};
const PUSH_SLOT = {sang:'sáng', trua:'trưa', chieu:'chiều', toi:'tối', ngu:'trước khi ngủ'};
function tzParts(t, tz){
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {timeZone:tz, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'}).formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return {day:`${p.year}-${p.month}-${p.day}`, min:+p.hour * 60 + +p.minute};
}
function dosesDue(st, t, tz){
  const {day, min} = tzParts(t, tz), out = [];
  for (const m of (st && st.meds) || []) {
    if (!m || m.stopped || !Array.isArray(m.slots)) continue;
    if (m.days && m.start) { const end = new Date(m.start + 'T00:00:00Z'); end.setUTCDate(end.getUTCDate() + +m.days); if (day >= end.toISOString().slice(0, 10)) continue; }
    if (m.start && day < m.start) continue;
    for (const slot of m.slots) {
      const hm = String((st.times && st.times[slot]) || PUSH_DEFAULT_TIMES[slot] || '').split(':').map(Number);
      if (hm.length < 2 || isNaN(hm[0])) continue;
      const due = hm[0] * 60 + hm[1] + (m.meal === 'trước ăn' ? -30 : m.meal === 'sau ăn' ? 20 : 0);
      const key = day + '|' + m.id + '|' + slot, d = (st.doses || {})[key] || {};
      if (d.status === 'taken' || d.status === 'missed' || d.status === 'skipped') continue;
      if (d.status === 'snooze' && Date.parse(d.until) > t) continue;
      out.push({key, slot, due, late:min - due});
    }
  }
  return out;
}
const PUSH_STEPS = [{kind:'due', at:0}, {kind:'r5', at:5}, {kind:'r15', at:15}];
let pushBusy = false;
async function pushTick(t = now()){
  if (pushBusy) return; pushBusy = true;
  try {
    const ids = new Set(db.prepare('SELECT DISTINCT user_id FROM push_subs').all().map(r => r.user_id));
    for (const r of db.prepare('SELECT DISTINCT patient_id FROM family_devices').all()) ids.add(r.patient_id);
    if (zaloReady()) for (const r of db.prepare('SELECT user_id FROM user_state WHERE updated_at > ?').all(t - 60 * 86400e3)) ids.add(r.user_id);
    for (const uid of ids) {
      const u = db.prepare("SELECT * FROM users WHERE id = ? AND status = 'active' AND role = 'user'").get(uid); if (!u) continue;
      let st; try { const r = db.prepare('SELECT data_enc FROM user_state WHERE user_id = ?').get(uid); st = r && unseal(r.data_enc, 'state|' + uid); } catch (e) { continue; }
      if (!st) continue;
      const tz = (db.prepare('SELECT tz FROM push_subs WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get(uid) || {}).tz || 'Asia/Ho_Chi_Minh';
      try { await remindUser(u, st, t, tz); } catch (e) { console.error('remindUser', uid, e.message); }
    }
    db.prepare('DELETE FROM push_sent WHERE sent_at < ?').run(t - 3 * 86400e3);
    db.prepare('DELETE FROM notify_log WHERE ts < ?').run(t - 400 * 86400e3);
  } catch (e) { console.error('pushTick', e.message); } finally { pushBusy = false; }
}
/* ---------------- Người nhà nhận cảnh báo + Zalo (tùy chọn) ----------------
   1) Máy người nhà: liên kết bằng mã mời (người cao tuổi tạo, có hiệu lực 48 giờ). Máy người nhà KHÔNG có tài khoản,
      KHÔNG xem được hồ sơ sức khỏe; chỉ nhận thông báo đẩy khi bác chưa xác nhận uống thuốc sau N phút (mặc định 20),
      và thông báo “đã xác nhận” khi bác uống sau đó. Miễn phí (dùng Web Push).
   2) Zalo (ZBS Template Message, trước đây ZNS): chỉ chạy khi máy chủ cấu hình ZALO_* trong .env và mẫu tin đã được Zalo duyệt.
      Có phí theo tin. Zalo chỉ cho gửi trong 06:00–22:00. Người dùng phải bật từng lựa chọn trong Cài đặt.
   Điều kiện pháp lý: chỉ gửi cho người nhà khi người dùng đã đồng ý mục “Liên hệ người nhà” trong bản đồng ý. */
db.exec(`
CREATE TABLE IF NOT EXISTS family_invites (code_hash TEXT PRIMARY KEY, patient_id INTEGER NOT NULL, label TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER);
CREATE TABLE IF NOT EXISTS family_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, secret_hash TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, last_ok INTEGER, fails INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS uq_family_dev ON family_devices(patient_id, endpoint);
CREATE TABLE IF NOT EXISTS notify_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, channel TEXT NOT NULL, kind TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT, ts INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_notify_ts ON notify_log(ts);
`);
const INVITE_ABC = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const newInviteCode = () => Array.from(crypto.randomBytes(8), b => INVITE_ABC[b % INVITE_ABC.length]).join('');
const inviteHash = c => crypto.createHash('sha256').update('fam|' + String(c).toUpperCase().replace(/[^0-9A-Z]/g, '')).digest('hex');
function consentFamily(u){ const c = db.prepare('SELECT answers FROM consents WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(u.id); try { return !!(c && JSON.parse(c.answers).family); } catch (e) { return false; } }
function displayName(u){ const p = profileOf(u) || {}; const last = String(p.name || '').trim().split(/\s+/).pop() || ''; const tm = String(p.term || '').trim(); return ((tm ? tm[0].toUpperCase() + tm.slice(1) + ' ' : '') + last).trim() || 'Người thân'; }
function notifyLog(uid, channel, kind, ok, detail = ''){ db.prepare('INSERT INTO notify_log(user_id, channel, kind, ok, detail, ts) VALUES (?, ?, ?, ?, ?, ?)').run(uid, channel, kind, ok ? 1 : 0, String(detail).slice(0, 300), now()); }
async function pushToFamily(patientId, obj){
  const devs = db.prepare('SELECT * FROM family_devices WHERE patient_id = ?').all(patientId);
  let ok = 0;
  for (const d of devs) {
    const r = await sendPush(d, obj);
    if (r.ok) { ok++; db.prepare('UPDATE family_devices SET last_ok = ?, fails = 0 WHERE id = ?').run(now(), d.id); }
    else if (r.status === 404 || r.status === 410) db.prepare('DELETE FROM family_devices WHERE id = ?').run(d.id);
    else { db.prepare('UPDATE family_devices SET fails = fails + 1 WHERE id = ?').run(d.id); db.prepare('DELETE FROM family_devices WHERE id = ? AND fails >= 20').run(d.id); }
  }
  return {sent:ok, total:devs.length};
}

/* --- Zalo ZBS/ZNS --- */
const ZALO = {base:(ENV.ZALO_API_BASE || 'https://business.openapi.zalo.me').replace(/\/+$/, ''), oauth:ENV.ZALO_OAUTH_URL || 'https://oauth.zaloapp.com/v4/oa/access_token',
  appId:ENV.ZALO_APP_ID || '', secret:ENV.ZALO_SECRET_KEY || '', tplPatient:ENV.ZALO_TPL_PATIENT || '', tplFamily:ENV.ZALO_TPL_FAMILY || '', cap:+ENV.ZALO_DAILY_CAP || 8};
const zaloReady = () => !!(ZALO.appId && ZALO.secret && (ENV.ZALO_REFRESH_TOKEN || db.prepare("SELECT 1 FROM meta WHERE key = 'zalo_token'").get()) && (ZALO.tplPatient || ZALO.tplFamily));
const vnPhone = p => { const d = String(p || '').replace(/[^\d+]/g, '').replace(/^\+/, ''); if (/^0\d{9}$/.test(d)) return '84' + d.slice(1); if (/^84\d{9}$/.test(d)) return d; return null; };
let zaloRefreshing = null;
async function zaloToken(force = false){
  const row = db.prepare("SELECT value FROM meta WHERE key = 'zalo_token'").get();
  const cur = row ? unseal(row.value, 'zalo_token') : null;
  if (!force && cur && cur.access && cur.exp - 5 * 60e3 > now()) return cur.access;
  if (zaloRefreshing) return zaloRefreshing;
  zaloRefreshing = (async () => {
    const refresh = (cur && cur.refresh) || ENV.ZALO_REFRESH_TOKEN;
    const r = await fetch(ZALO.oauth, {method:'POST', signal:AbortSignal.timeout(15000), headers:{'Content-Type':'application/x-www-form-urlencoded', secret_key:ZALO.secret},
      body:new URLSearchParams({app_id:ZALO.appId, grant_type:'refresh_token', refresh_token:refresh}).toString()});
    const j = await r.json().catch(() => ({}));
    if (!j.access_token) throw new Error('Zalo OAuth: ' + (j.error_description || j.message || j.error || r.status));
    // Zalo cấp refresh token MỚI mỗi lần làm mới — phải lưu lại, nếu không lần sau sẽ hỏng
    const v = {access:j.access_token, refresh:j.refresh_token || refresh, exp:now() + (+j.expires_in || 3600) * 1000};
    db.prepare("INSERT INTO meta(key, value) VALUES ('zalo_token', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(seal(v, 'zalo_token'));
    return v.access;
  })();
  try { return await zaloRefreshing; } finally { zaloRefreshing = null; }
}
async function zaloSend(uid, kind, phone, templateId, data, tz){
  const p = vnPhone(phone);
  if (!templateId) return {ok:false, err:'chưa cấu hình mẫu tin'};
  if (!p) { notifyLog(uid, 'zalo', kind, false, 'số điện thoại không hợp lệ'); return {ok:false, err:'số điện thoại không hợp lệ'}; }
  const h = Math.floor(tzParts(now(), tz).min / 60);
  if (h < 6 || h >= 22) { notifyLog(uid, 'zalo', kind, false, 'ngoài khung 06–22h'); return {ok:false, err:'Zalo chỉ cho gửi 06:00–22:00'}; }
  const today = tzParts(now(), tz).day, sent = db.prepare("SELECT COUNT(*) n FROM notify_log WHERE user_id = ? AND channel = 'zalo' AND ok = 1 AND ts > ?").get(uid, now() - 86400e3).n;
  if (sent >= ZALO.cap) { notifyLog(uid, 'zalo', kind, false, 'vượt hạn mức ngày ' + ZALO.cap); return {ok:false, err:'vượt hạn mức'}; }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const tk = await zaloToken(attempt > 0);
      const r = await fetch(ZALO.base + '/message/template', {method:'POST', signal:AbortSignal.timeout(15000), headers:{'Content-Type':'application/json', access_token:tk},
        body:JSON.stringify({phone:p, template_id:String(templateId), template_data:data, tracking_id:`bme${uid}-${kind}-${now().toString(36)}${crypto.randomBytes(2).toString('hex')}`.slice(0, 48)})});
      const j = await r.json().catch(() => ({}));
      if (j.error === 0) { notifyLog(uid, 'zalo', kind, true, p.slice(0, 4) + '***' + p.slice(-3) + ' ' + ((j.data && j.data.msg_id) || '')); return {ok:true}; }
      if (attempt === 0 && /token/i.test(String(j.message || ''))) continue; // token hết hạn/không hợp lệ → làm mới và thử lại 1 lần
      notifyLog(uid, 'zalo', kind, false, `${j.error} ${j.message || r.status}`); return {ok:false, err:j.message || 'lỗi ' + j.error};
    } catch (e) { if (attempt === 1) { notifyLog(uid, 'zalo', kind, false, e.message); return {ok:false, err:e.message}; } }
  }
  return {ok:false};
}

/* --- Nhóm liều trong ngày (kể cả liều đã uống) để quyết định nhắc / báo người nhà / báo “đã xác nhận” --- */
function groupsToday(st, t, tz){
  const {day, min} = tzParts(t, tz), map = new Map();
  for (const m of (st && st.meds) || []) {
    if (!m || m.stopped || !Array.isArray(m.slots)) continue;
    if (m.days && m.start) { const end = new Date(m.start + 'T00:00:00Z'); end.setUTCDate(end.getUTCDate() + +m.days); if (day >= end.toISOString().slice(0, 10)) continue; }
    if (m.start && day < m.start) continue;
    for (const slot of m.slots) {
      const hm = String((st.times && st.times[slot]) || PUSH_DEFAULT_TIMES[slot] || '').split(':').map(Number);
      if (hm.length < 2 || isNaN(hm[0])) continue;
      const due = hm[0] * 60 + hm[1] + (m.meal === 'trước ăn' ? -30 : m.meal === 'sau ăn' ? 20 : 0);
      const d = (st.doses || {})[day + '|' + m.id + '|' + slot] || {};
      const status = d.status === 'snooze' && Date.parse(d.until) <= t ? 'pending' : (d.status || 'pending');
      if (!map.has(due)) map.set(due, {due, slot, late:min - due, gk:day + '@' + due, items:[]});
      map.get(due).items.push({status, ts:d.ts});
    }
  }
  return [...map.values()].sort((a, b) => a.due - b.due);
}
const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const sentKinds = (uid, gk) => new Set(db.prepare('SELECT kind FROM push_sent WHERE user_id = ? AND dose_key = ?').all(uid, gk).map(r => r.kind));
const markSent = (uid, gk, kind, t) => db.prepare('INSERT OR IGNORE INTO push_sent(user_id, dose_key, kind, sent_at) VALUES (?, ?, ?, ?)').run(uid, gk, kind, t).changes > 0;
async function remindUser(u, st, t, tz){
  const name = displayName(u), famOk = consentFamily(u);
  const famMin = st.famEscalate === 0 || st.famEscalate === '0' ? 0 : Math.min(55, Math.max(10, +st.famEscalate || 20));
  const hasOwn = !!db.prepare('SELECT 1 FROM push_subs WHERE user_id = ?').get(u.id), hasFam = !!db.prepare('SELECT 1 FROM family_devices WHERE patient_id = ?').get(u.id);
  for (const g of groupsToday(st, t, tz)) {
    const pend = g.items.filter(i => i.status === 'pending' || i.status === 'snooze');
    const snoozedNow = g.items.some(i => i.status === 'snooze');
    const sent = sentKinds(u.id, g.gk), label = `${PUSH_SLOT[g.slot] || ''} ${hhmm(g.due)}`.trim();
    // (a) Báo người nhà “đã xác nhận” sau khi đã từng cảnh báo
    if (!pend.length && (sent.has('fam') || sent.has('zf')) && !sent.has('famok') && g.items.every(i => i.status === 'taken')) {
      if (markSent(u.id, g.gk, 'famok', t) && hasFam) { const last = g.items.map(i => i.ts).filter(Boolean).sort().pop(); const tt = last ? tzParts(Date.parse(last), tz).min : null;
        const r = await pushToFamily(u.id, {t:`✅ ${name} đã xác nhận uống thuốc`, b:`Liều ${label}${tt !== null ? ' — xác nhận lúc ' + hhmm(tt) : ''}.`, tag:'fam-' + g.gk, url:'./?nguoinha=1', at:t}); notifyLog(u.id, 'push-family', 'famok', r.sent > 0, r.sent + '/' + r.total); }
      continue;
    }
    if (!pend.length || g.late < 0 || g.late > 59 || snoozedNow && g.late < 10) continue;
    const n = pend.length;
    // (b) Nhắc chính người dùng: đẩy lúc 0, +5, +15 phút
    if (hasOwn && !st.pushOff) {
      const elig = PUSH_STEPS.filter(s => g.late >= s.at && !sent.has(s.kind));
      if (elig.length) { const first = !['due', 'r5', 'r15'].some(k => sent.has(k)); elig.forEach(s => markSent(u.id, g.gk, s.kind, t));
        const r = await pushToUser(u.id, {t:first ? '💊 Đến giờ uống thuốc' : '💊 Nhắc lại: chưa xác nhận uống thuốc', b:`Liều ${label} — ${n} loại thuốc. Chạm để nghe nhắc và xác nhận.`, tag:'dose-' + g.gk, url:'./?nhac=1', at:t});
        notifyLog(u.id, 'push', first ? 'due' : 'remind', r.sent > 0, r.sent + '/' + r.total); }
    }
    // (c) Zalo cho chính người dùng lúc đến giờ (nếu bật)
    if (st.zaloSelf && zaloReady() && ZALO.tplPatient && !sent.has('zp') && markSent(u.id, g.gk, 'zp', t))
      await zaloSend(u.id, 'zp', phoneOf(u), ZALO.tplPatient, {ten:name, buoi:PUSH_SLOT[g.slot] || '', gio:hhmm(g.due), so_thuoc:String(n)}, tz);
    // (d) Quá N phút chưa xác nhận → báo người nhà (máy người nhà + Zalo số người nhà)
    if (famMin && famOk && g.late >= famMin) {
      if (hasFam && !sent.has('fam') && markSent(u.id, g.gk, 'fam', t)) {
        const r = await pushToFamily(u.id, {t:`⚠️ ${name} chưa xác nhận uống thuốc`, b:`Liều ${label} (${n} loại) — đã quá ${g.late} phút. Chạm để gọi hỏi thăm.`, tag:'fam-' + g.gk,
          url:'./?nguoinha=canh-bao#' + new URLSearchParams({n:name, p:phoneOf(u) || '', g:label}).toString(), at:t});
        notifyLog(u.id, 'push-family', 'fam', r.sent > 0, r.sent + '/' + r.total);
      }
      const fp = st.family && st.family.phone;
      if (st.zaloFamily && fp && zaloReady() && ZALO.tplFamily && !sent.has('zf') && markSent(u.id, g.gk, 'zf', t))
        await zaloSend(u.id, 'zf', fp, ZALO.tplFamily, {ten_nguoi_benh:name, buoi:PUSH_SLOT[g.slot] || '', gio:hhmm(g.due), so_phut:String(g.late)}, tz);
    }
  }
}

route('POST', '/api/family/invite', (req, b) => {
  const {u} = authenticate(req, 'user'); limit(req, 'faminv', 10, 3600e3);
  if (!consentFamily(u)) throw bad('Cần đồng ý mục “Liên hệ người nhà” trước (Cài đặt → Quyền riêng tư).');
  const code = newInviteCode(), t = now();
  db.prepare('INSERT INTO family_invites(code_hash, patient_id, label, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(inviteHash(code), u.id, String((b && b.label) || '').slice(0, 40), t, t + 48 * 3600e3);
  log(req, 'family_invite', {user:u});
  return {code, expiresAt:t + 48 * 3600e3};
});
function inviteRow(code){ const r = db.prepare('SELECT * FROM family_invites WHERE code_hash = ?').get(inviteHash(code)); return r && !r.used_at && r.expires_at > now() ? r : null; }
route('GET', '/api/family/invite/:code', (req, b, q, p) => {
  limit(req, 'famlook', 30, 600e3);
  const r = inviteRow(p.code); if (!r) throw new HttpErr(404, 'Mã mời không đúng hoặc đã hết hạn (48 giờ). Xin người thân tạo mã mới.');
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(r.patient_id);
  return {name:displayName(u), label:r.label, expiresAt:r.expires_at};
});
route('POST', '/api/family/join', (req, b) => {
  limit(req, 'famjoin', 20, 600e3);
  const r = inviteRow(b && b.code); if (!r) throw new HttpErr(404, 'Mã mời không đúng hoặc đã hết hạn.');
  const s = b.sub; if (!s || typeof s.endpoint !== 'string' || !s.keys || !pushEndpointOk(s.endpoint)) throw bad('Đăng ký thông báo không hợp lệ');
  try { encryptPush('x', s.keys.p256dh, s.keys.auth); } catch (e) { throw bad('Khóa đăng ký không hợp lệ'); }
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(r.patient_id);
  if (!u || !consentFamily(u)) throw bad('Người dùng đã rút lại đồng ý liên hệ người nhà.');
  const secret = crypto.randomBytes(24).toString('base64url'); let id;
  tx(() => {
    db.prepare('INSERT INTO family_devices(patient_id, endpoint, p256dh, auth, secret_hash, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(patient_id, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, secret_hash = excluded.secret_hash, label = excluded.label, fails = 0')
      .run(u.id, s.endpoint, s.keys.p256dh, s.keys.auth, tokenHash(secret), String(b.label || r.label || 'Người nhà').slice(0, 40), now());
    id = db.prepare('SELECT id FROM family_devices WHERE patient_id = ? AND endpoint = ?').get(u.id, s.endpoint).id;
    db.prepare('UPDATE family_invites SET used_at = ? WHERE code_hash = ?').run(now(), r.code_hash);
    db.prepare('DELETE FROM family_devices WHERE patient_id = ? AND id NOT IN (SELECT id FROM family_devices WHERE patient_id = ? ORDER BY created_at DESC LIMIT 5)').run(u.id, u.id);
  });
  log(req, 'family_join', {user:u});
  return {ok:true, name:displayName(u), id, secret};
});
route('POST', '/api/family/leave', (req, b) => { limit(req, 'famleave', 20, 600e3); const r = db.prepare('DELETE FROM family_devices WHERE id = ? AND secret_hash = ?').run(+(b && b.id) || 0, tokenHash(String((b && b.secret) || ''))); return {ok:r.changes > 0}; });
route('GET', '/api/family/devices', (req) => {
  const {u} = authenticate(req, 'user');
  return {devices:db.prepare('SELECT id, label, created_at, last_ok FROM family_devices WHERE patient_id = ? ORDER BY created_at DESC').all(u.id).map(d => ({...d})),
    zalo:{ready:zaloReady(), patient:!!ZALO.tplPatient, family:!!ZALO.tplFamily},
    log:db.prepare("SELECT channel, kind, ok, detail, ts FROM notify_log WHERE user_id = ? ORDER BY id DESC LIMIT 20").all(u.id).map(x => ({...x}))};
});
route('DELETE', '/api/family/devices/:id', (req, b, q, p) => { const {u} = authenticate(req, 'user'); db.prepare('DELETE FROM family_devices WHERE id = ? AND patient_id = ?').run(+p.id, u.id); log(req, 'family_remove', {user:u}); return {ok:true}; });
route('POST', '/api/family/test', async (req) => {
  const {u} = authenticate(req, 'user'); limit(req, 'famtest', 10, 3600e3);
  const r = await pushToFamily(u.id, {t:`🔔 Thử cảnh báo từ ${displayName(u)}`, b:'Máy này sẽ nhận cảnh báo khi người thân chưa xác nhận uống thuốc.', tag:'fam-test', url:'./?nguoinha=1', at:now()});
  return {ok:r.sent > 0, ...r};
});
route('POST', '/api/zalo/test', async (req, b) => {
  const {u} = authenticate(req, 'user'); limit(req, 'zalotest', 5, 3600e3);
  if (!zaloReady()) throw bad('Máy chủ chưa cấu hình Zalo');
  const st = (stateOf(u).data) || {}, who = b && b.who === 'family' ? 'family' : 'self';
  if (who === 'family' && !consentFamily(u)) throw bad('Cần đồng ý mục “Liên hệ người nhà”');
  const r = who === 'family' ? await zaloSend(u.id, 'ztest', st.family && st.family.phone, ZALO.tplFamily, {ten_nguoi_benh:displayName(u), buoi:'thử', gio:'--:--', so_phut:'0'}, 'Asia/Ho_Chi_Minh')
    : await zaloSend(u.id, 'ztest', phoneOf(u), ZALO.tplPatient, {ten:displayName(u), buoi:'thử', gio:'--:--', so_thuoc:'0'}, 'Asia/Ho_Chi_Minh');
  return r;
});
route('GET', '/api/admin/notify/stats', (req) => {
  authenticate(req, 'admin');
  const since = now() - 30 * 86400e3;
  return {zalo:{ready:zaloReady(), cap:ZALO.cap}, byDay:db.prepare("SELECT date(ts / 1000, 'unixepoch', '+7 hours') day, channel, SUM(ok) ok, COUNT(*) total FROM notify_log WHERE ts > ? GROUP BY day, channel ORDER BY day DESC").all(since).map(x => ({...x})),
    familyDevices:db.prepare('SELECT COUNT(*) n FROM family_devices').get().n, pushSubs:db.prepare('SELECT COUNT(*) n FROM push_subs').get().n};
});
route('GET', '/api/push/key', () => { VAPID = VAPID || vapidKeys(); return {enabled:true, key:VAPID.publicKey, family:true, zalo:zaloReady()}; });
route('POST', '/api/push/subscribe', (req, b) => {
  const {u} = authenticate(req, 'user');
  const s = b && b.sub, tz = String((b && b.tz) || 'Asia/Ho_Chi_Minh').slice(0, 64);
  if (!s || typeof s.endpoint !== 'string' || !s.keys || !pushEndpointOk(s.endpoint)) throw bad('Đăng ký thông báo không hợp lệ');
  try { new Intl.DateTimeFormat('en', {timeZone:tz}); } catch (e) { throw bad('Múi giờ không hợp lệ'); }
  try { encryptPush('x', s.keys.p256dh, s.keys.auth); } catch (e) { throw bad('Khóa đăng ký không hợp lệ'); }
  db.prepare('INSERT INTO push_subs(user_id, endpoint, p256dh, auth, tz, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, tz = excluded.tz, fails = 0')
    .run(u.id, s.endpoint, s.keys.p256dh, s.keys.auth, tz, now());
  db.prepare('DELETE FROM push_subs WHERE user_id = ? AND id NOT IN (SELECT id FROM push_subs WHERE user_id = ? ORDER BY created_at DESC LIMIT 5)').run(u.id, u.id);
  log(req, 'push_subscribe', {user:u});
  return {ok:true};
});
route('POST', '/api/push/unsubscribe', (req, b) => {
  const {u} = authenticate(req, 'user');
  db.prepare('DELETE FROM push_subs WHERE user_id = ? AND endpoint = ?').run(u.id, String((b && b.endpoint) || ''));
  return {ok:true};
});
route('POST', '/api/push/test', async (req) => {
  const {u} = authenticate(req, 'user');
  const r = await pushToUser(u.id, {t:'🔔 Thử thông báo nhắc thuốc', b:'Nếu thấy thông báo này, nhắc thuốc sẽ đến cả khi đã đóng ứng dụng.', tag:'test', url:'./', at:now()});
  return {ok:r.sent > 0, ...r};
});
function publicSettings(){
  const s = getSettings();
  return {appName:s.appName, orgName:s.orgName, supportPhone:s.supportPhone, registrationOpen:!!s.registrationOpen, demoMode:!!s.demoMode,
    voiceRecognition:s.voiceRecognition, consentVersion:s.consentVersion, partners:s.partners, minPinLength:6, serverVersion:VERSION};
}

route('POST', '/api/auth/register', async (req, b) => {
  limit(req, 'register', 10, 3600e3);
  const s = getSettings();
  if (!s.registrationOpen) throw new HttpErr(403, 'Đơn vị tạm ngừng nhận đăng ký mới');
  const prof = checkProfile(b), phone = normPhone(b.phone), pin = checkPin(b.pin, phone, prof.birthYear), consent = checkConsent(b.consent);
  if (!consent.answers.base) throw bad('Cần đồng ý mục “Dùng dịch vụ và lưu dữ liệu” để đăng ký');
  const ph = phoneHash(phone);
  if (db.prepare('SELECT 1 FROM users WHERE phone_hash = ?').get(ph)) { log(req, 'register', {ok:false, detail:'trùng số ' + maskPhone(phone)}); throw new HttpErr(409, 'Số điện thoại này đã đăng ký. Xin đăng nhập, hoặc liên hệ đơn vị nếu quên mã PIN.', {code:'exists'}); }
  const secret = await hashSecret(pin);
  const u = tx(() => {
    const r = db.prepare('INSERT INTO users(role, phone_hash, phone_enc, profile_enc, secret_hash, created_at, last_login_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('user', ph, seal(phone, 'phone|' + ph), seal(prof, 'profile|' + ph), secret, now(), now(), now());
    const id = Number(r.lastInsertRowid);
    db.prepare('UPDATE users SET code = ? WHERE id = ?').run(userCode(id), id);
    insertConsent(id, consent);
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  });
  const sess = createSession(u, req, b.remember !== false);
  log(req, 'register', {user:u, detail:'đồng ý: ' + CONSENT_KEYS.filter(k => consent.answers[k]).join(',')});
  return {...sess, user:publicUser(u), state:stateOf(u), settings:publicSettings()};
});

route('POST', '/api/auth/login', async (req, b) => {
  limit(req, 'login', 30, 15 * 60e3);
  let phone; try { phone = normPhone(b.phone); } catch (e) { throw bad('Số điện thoại không hợp lệ'); }
  const u = db.prepare("SELECT * FROM users WHERE phone_hash = ? AND role = 'user'").get(phoneHash(phone));
  if (!u) { await verifySecret(String(b.pin || ''), await DUMMY_HASH_P); log(req, 'login', {ok:false, role:'user', detail:'số chưa đăng ký ' + maskPhone(phone)}); throw new HttpErr(401, 'Số điện thoại hoặc mã PIN không đúng.', {code:'wrong'}); }
  await checkLogin(req, u, String(b.pin || ''), false);
  const sess = loginSuccess(req, u, b.remember !== false);
  log(req, 'login', {user:u, detail:b.voice ? 'có dùng giọng nói' : ''});
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
  return {...sess, user:publicUser(fresh), state:stateOf(fresh), settings:publicSettings()};
});

route('POST', '/api/auth/admin-login', async (req, b) => {
  limit(req, 'admin-login', 20, 15 * 60e3);
  let phone; try { phone = normPhone(b.phone); } catch (e) { throw bad('Số điện thoại không hợp lệ'); }
  const u = db.prepare("SELECT * FROM users WHERE phone_hash = ? AND role = 'admin'").get(phoneHash(phone));
  if (!u) { await verifySecret(String(b.password || ''), await DUMMY_HASH_P); log(req, 'admin_login', {ok:false, role:'admin', detail:'sai tài khoản'}); throw new HttpErr(401, 'Số điện thoại hoặc mật khẩu không đúng.', {code:'wrong'}); }
  await checkLogin(req, u, String(b.password || ''), true);
  const sess = loginSuccess(req, u, false);
  log(req, 'admin_login', {user:u});
  return {...sess, user:publicUser(u), settings:getSettings()};
});

route('POST', '/api/auth/logout', (req) => {
  const {u, th} = authenticate(req);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(th);
  log(req, u.role === 'admin' ? 'admin_logout' : 'logout', {user:u});
  return {ok:true};
});

/* ----- Người dùng ----- */
route('GET', '/api/me', (req) => {
  const {u, session, th} = authenticate(req, 'user');
  if (now() - session.last_logged > 30 * 60e3) { db.prepare('UPDATE sessions SET last_logged = ? WHERE token_hash = ?').run(now(), th); log(req, 'open_app', {user:u}); }
  return {user:publicUser(u), state:stateOf(u), settings:publicSettings()};
});
route('PUT', '/api/me/state', (req, b) => {
  const {u} = authenticate(req, 'user');
  if (!b || typeof b.data !== 'object' || b.data === null || Array.isArray(b.data)) throw bad('Dữ liệu không hợp lệ');
  return tx(() => {
    const cur = db.prepare('SELECT version FROM user_state WHERE user_id = ?').get(u.id);
    const curV = cur ? cur.version : 0;
    if (Number.isInteger(b.baseVersion) && b.baseVersion !== curV) throw new HttpErr(409, 'Dữ liệu vừa được cập nhật từ máy khác', {code:'conflict', state:stateOf(u)});
    const v = curV + 1, data = seal(b.data, 'state|' + u.id);
    db.prepare('INSERT INTO user_state(user_id, data_enc, version, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET data_enc = excluded.data_enc, version = excluded.version, updated_at = excluded.updated_at').run(u.id, data, v, now());
    return {version:v};
  });
});
route('POST', '/api/me/records', (req, b) => {
  const {u} = authenticate(req, 'user');
  const list = Array.isArray(b.records) ? b.records : [];
  if (!list.length || list.length > 200) throw bad('Số bản ghi không hợp lệ');
  let added = 0;
  tx(() => {
    const ins = db.prepare('INSERT OR IGNORE INTO records(user_id, id, type, ts, data_enc, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    for (const r of list) {
      if (!r || !/^[0-9a-f]{16}$/.test(r.id) || !RECORD_TYPES.has(r.type)) continue;
      const ts = Date.parse(r.ts); if (isNaN(ts) || ts > now() + 86400e3) continue;
      added += Number(ins.run(u.id, r.id, r.type, ts, seal({type:r.type, data:r.data ?? null}, 'record|' + u.id + '|' + r.id), now()).changes);
    }
  });
  return {ok:true, added, accepted:list.map(r => r && r.id).filter(Boolean)};
});
function recordsOf(u, limitN = 500, type = ''){
  const rows = type
    ? db.prepare('SELECT id, type, ts, data_enc FROM records WHERE user_id = ? AND type = ? ORDER BY ts DESC LIMIT ?').all(u.id, type, limitN)
    : db.prepare('SELECT id, type, ts, data_enc FROM records WHERE user_id = ? ORDER BY ts DESC LIMIT ?').all(u.id, limitN);
  return rows.map(r => { try { return {id:r.id, type:r.type, ts:new Date(r.ts).toISOString(), data:unseal(r.data_enc, 'record|' + u.id + '|' + r.id).data}; } catch (e) { return {id:r.id, type:r.type, ts:new Date(r.ts).toISOString(), error:'không giải mã được'}; } });
}
route('GET', '/api/me/records', (req, b, q) => { const {u} = authenticate(req, 'user'); return {records:recordsOf(u, Math.min(1000, +q.get('limit') || 200), RECORD_TYPES.has(q.get('type')) ? q.get('type') : '')}; });
route('PUT', '/api/me/profile', (req, b) => {
  const {u} = authenticate(req, 'user');
  const old = profileOf(u), prof = checkProfile({...old, ...b});
  db.prepare('UPDATE users SET profile_enc = ? WHERE id = ?').run(seal(prof, 'profile|' + u.phone_hash), u.id);
  log(req, 'profile_update', {user:u});
  return {user:publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(u.id))};
});
route('POST', '/api/me/consent', (req, b) => {
  const {u} = authenticate(req, 'user');
  const c = checkConsent(b);
  if (!c.answers.base) throw bad('Muốn rút lại đồng ý dùng dịch vụ, xin chọn “Xóa tài khoản”');
  tx(() => { insertConsent(u.id, c); if (!c.answers.family) { db.prepare('DELETE FROM family_devices WHERE patient_id = ?').run(u.id); db.prepare('DELETE FROM family_invites WHERE patient_id = ?').run(u.id); } });
  log(req, 'consent_update', {user:u, detail:'đồng ý: ' + CONSENT_KEYS.filter(k => c.answers[k]).join(',')});
  return {user:publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(u.id))};
});
route('POST', '/api/me/pin', async (req, b) => {
  limit(req, 'pin', 10, 15 * 60e3);
  const {u, th} = authenticate(req, 'user');
  const prof = profileOf(u), phone = phoneOf(u);
  if (!u.must_change) await checkLogin(req, u, String(b.oldPin || ''), false);
  const pin = checkPin(b.newPin, phone, prof.birthYear);
  const h = await hashSecret(pin);
  db.prepare('UPDATE users SET secret_hash = ?, must_change = 0, failed_count = 0 WHERE id = ?').run(h, u.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(u.id, th);
  log(req, 'pin_change', {user:u});
  return {ok:true};
});
route('GET', '/api/me/export', (req) => {
  const {u} = authenticate(req, 'user');
  log(req, 'export_self', {user:u});
  const consents = db.prepare('SELECT version, answers, method, created_at FROM consents WHERE user_id = ? ORDER BY id').all(u.id).map(c => ({version:c.version, answers:JSON.parse(c.answers), method:c.method, ts:new Date(c.created_at).toISOString()}));
  const logs = db.prepare('SELECT ts, action, ok, detail, ip FROM access_log WHERE user_code = ? OR target = ? ORDER BY id DESC LIMIT 1000').all(u.code, u.code).map(l => ({...l, ts:new Date(l.ts).toISOString()}));
  return {format:'bmelder-export', version:2, exportedAt:new Date().toISOString(), user:publicUser(u), state:stateOf(u).data, records:recordsOf(u, 100000), consents, accessLog:logs};
});
route('DELETE', '/api/me', async (req, b) => {
  limit(req, 'delete', 5, 3600e3);
  const {u} = authenticate(req, 'user');
  await checkLogin(req, u, String(b.pin || ''), false);
  deleteUser(u);
  log(req, 'self_delete', {code:u.code, role:'user', detail:'người dùng tự xóa tài khoản và dữ liệu'});
  return {ok:true};
});
function deleteUser(u){
  tx(() => { for (const q of ['DELETE FROM push_subs WHERE user_id = ?', 'DELETE FROM push_sent WHERE user_id = ?', 'DELETE FROM family_devices WHERE patient_id = ?', 'DELETE FROM family_invites WHERE patient_id = ?', 'DELETE FROM notify_log WHERE user_id = ?']) db.prepare(q).run(u.id); db.prepare('DELETE FROM users WHERE id = ?').run(u.id); });
  try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) {}
}

/* ----- Quản trị ----- */
route('GET', '/api/admin/overview', (req) => {
  authenticate(req, 'admin');
  const d0 = new Date(); d0.setHours(0, 0, 0, 0); const t0 = d0.getTime();
  const c = (sql, ...a) => db.prepare(sql).get(...a).n;
  return {
    users:{total:c("SELECT COUNT(*) n FROM users WHERE role = 'user'"), active:c("SELECT COUNT(*) n FROM users WHERE role = 'user' AND status = 'active'"), locked:c("SELECT COUNT(*) n FROM users WHERE role = 'user' AND status = 'locked'"), sharing:c("SELECT COUNT(*) n FROM users WHERE role = 'user' AND share_with_org = 1")},
    today:{logins:c("SELECT COUNT(*) n FROM access_log WHERE ts >= ? AND action = 'login' AND ok = 1", t0), failed:c("SELECT COUNT(*) n FROM access_log WHERE ts >= ? AND ok = 0", t0), registers:c("SELECT COUNT(*) n FROM access_log WHERE ts >= ? AND action = 'register' AND ok = 1", t0), active:c("SELECT COUNT(*) n FROM users WHERE role = 'user' AND last_seen_at >= ?", t0)},
    serverVersion:VERSION
  };
});
route('GET', '/api/admin/users', (req) => {
  authenticate(req, 'admin');
  const counts = Object.fromEntries(db.prepare('SELECT user_id, COUNT(*) n FROM records GROUP BY user_id').all().map(r => [r.user_id, r.n]));
  const users = db.prepare("SELECT * FROM users WHERE role = 'user' ORDER BY id DESC").all().map(u => {
    let p = {}, phone = ''; try { p = profileOf(u) || {}; phone = phoneOf(u); } catch (e) { p = {name:'(không giải mã được)'}; }
    return {code:u.code, name:p.name, birthYear:p.birthYear, region:p.region, term:p.term, phone, status:u.status, lockReason:u.lock_reason, failed:u.failed_count,
      lockUntil:u.lock_until > now() ? u.lock_until : 0, mustChangePin:!!u.must_change, share:!!u.share_with_org, createdAt:u.created_at, lastLoginAt:u.last_login_at, lastSeenAt:u.last_seen_at, records:counts[u.id] || 0};
  });
  return {users};
});
const adminTarget = code => { const u = byCode(code); if (!u || u.role !== 'user') throw new HttpErr(404, 'Không tìm thấy người dùng'); return u; };
route('POST', '/api/admin/users/:code/lock', (req, b, q, p) => {
  const {u:a} = authenticate(req, 'admin'); const u = adminTarget(p.code);
  const reason = cleanText(b.reason, 200) || 'Quản trị khóa';
  db.prepare("UPDATE users SET status = 'locked', lock_reason = ? WHERE id = ?").run(reason, u.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  log(req, 'admin_lock', {user:a, target:u.code, detail:reason});
  return {ok:true};
});
route('POST', '/api/admin/users/:code/unlock', (req, b, q, p) => {
  const {u:a} = authenticate(req, 'admin'); const u = adminTarget(p.code);
  db.prepare("UPDATE users SET status = 'active', lock_reason = NULL, failed_count = 0, lock_until = 0 WHERE id = ?").run(u.id);
  log(req, 'admin_unlock', {user:a, target:u.code});
  return {ok:true};
});
route('POST', '/api/admin/users/:code/reset-pin', async (req, b, q, p) => {
  const {u:a} = authenticate(req, 'admin'); const u = adminTarget(p.code);
  let temp; do { temp = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); } while (WEAK.has(temp) || /^(\d)\1{5}$/.test(temp));
  db.prepare("UPDATE users SET secret_hash = ?, must_change = 1, failed_count = 0, lock_until = 0, status = 'active', lock_reason = NULL WHERE id = ?").run(await hashSecret(temp), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  log(req, 'admin_reset_pin', {user:a, target:u.code});
  return {tempPin:temp};
});
route('DELETE', '/api/admin/users/:code', (req, b, q, p) => {
  const {u:a} = authenticate(req, 'admin'); const u = adminTarget(p.code);
  if (b.confirm !== u.code) throw bad('Gõ đúng mã người dùng để xác nhận xóa');
  deleteUser(u);
  log(req, 'admin_delete', {user:a, target:u.code, detail:'xóa tài khoản và toàn bộ dữ liệu'});
  return {ok:true};
});
route('GET', '/api/admin/users/:code/data', (req, b, q, p) => {
  const {u:a} = authenticate(req, 'admin'); const u = adminTarget(p.code);
  if (!u.share_with_org) { log(req, 'admin_view_data', {user:a, target:u.code, ok:false, detail:'chưa đồng ý chia sẻ'}); throw new HttpErr(403, 'Người dùng chưa đồng ý chia sẻ dữ liệu sức khỏe với đơn vị', {code:'no-consent'}); }
  log(req, 'admin_view_data', {user:a, target:u.code});
  return {user:publicUser(u), state:stateOf(u).data, records:recordsOf(u, 500)};
});
function logQuery(q){
  const where = [], args = [];
  if (q.get('code')) { where.push('(user_code = ? OR target = ?)'); args.push(q.get('code').toUpperCase(), q.get('code').toUpperCase()); }
  if (q.get('action')) { where.push('action = ?'); args.push(q.get('action')); }
  if (q.get('ok') === '0') where.push('ok = 0');
  if (q.get('from')) { const t = Date.parse(q.get('from')); if (!isNaN(t)) { where.push('ts >= ?'); args.push(t); } }
  if (q.get('to')) { const t = Date.parse(q.get('to')); if (!isNaN(t)) { where.push('ts < ?'); args.push(t + 86400e3); } }
  return {sql:where.length ? ' WHERE ' + where.join(' AND ') : '', args};
}
route('GET', '/api/admin/logs', (req, b, q) => {
  authenticate(req, 'admin');
  const {sql, args} = logQuery(q), size = Math.min(200, +q.get('size') || 50), page = Math.max(1, +q.get('page') || 1);
  const total = db.prepare('SELECT COUNT(*) n FROM access_log' + sql).get(...args).n;
  const rows = db.prepare('SELECT * FROM access_log' + sql + ' ORDER BY id DESC LIMIT ? OFFSET ?').all(...args, size, (page - 1) * size);
  return {total, page, size, rows};
});
route('GET', '/api/admin/logs.csv', (req, b, q) => {
  const {u:a} = authenticate(req, 'admin');
  const {sql, args} = logQuery(q);
  const rows = db.prepare('SELECT * FROM access_log' + sql + ' ORDER BY id DESC LIMIT 50000').all(...args);
  log(req, 'admin_export_logs', {user:a, detail:rows.length + ' dòng'});
  const cell = v => { const s = String(v ?? ''); return /^[=+\-@]/.test(s) ? `"'${s.replace(/"/g, '""')}"` : `"${s.replace(/"/g, '""')}"`; };
  const csv = '\ufeffThời điểm,Tài khoản thực hiện,Vai trò,Hành động,Đối tượng,Thành công,Chi tiết,IP,Thiết bị\n' + rows.map(r => [new Date(r.ts).toISOString(), r.user_code, r.role, r.action, r.target, r.ok ? 'có' : 'không', r.detail, r.ip, r.ua].map(cell).join(',')).join('\n');
  return {__raw:csv, type:'text/csv; charset=utf-8', filename:'nhat-ky-truy-cap.csv'};
});
route('GET', '/api/admin/settings', (req) => { authenticate(req, 'admin'); return getSettings(); });
route('PUT', '/api/admin/settings', (req, b) => {
  const {u:a} = authenticate(req, 'admin');
  const cur = getSettings();
  const partners = (Array.isArray(b.partners) ? b.partners : []).slice(0, 50).map(p => ({
    id:typeof p.id === 'string' && /^[a-z0-9]{4,20}$/.test(p.id) ? p.id : crypto.randomBytes(4).toString('hex'), name:cleanText(p.name, 120), phone:cleanText(p.phone, 20).replace(/[^0-9+]/g, ''),
    license:cleanText(p.license, 60), services:(Array.isArray(p.services) ? p.services : []).filter(s => ['xn','vltl','dd'].includes(s))})).filter(p => p.name);
  const s = {...cur, appName:cleanText(b.appName, 40) || cur.appName, orgName:cleanText(b.orgName, 120), supportPhone:cleanText(b.supportPhone, 20).replace(/[^0-9+]/g, ''),
    registrationOpen:b.registrationOpen !== false, demoMode:!!b.demoMode, voiceRecognition:b.voiceRecognition === 'off' ? 'off' : 'browser',
    consentVersion:cleanText(b.consentVersion, 60) || cur.consentVersion, partners};
  saveSettings(s);
  log(req, 'admin_settings', {user:a});
  return s;
});
route('POST', '/api/admin/password', async (req, b) => {
  const {u:a, th} = authenticate(req, 'admin');
  if (!(await verifySecret(String(b.oldPassword || ''), a.secret_hash))) { log(req, 'admin_password', {user:a, ok:false}); throw new HttpErr(401, 'Mật khẩu hiện tại không đúng'); }
  if (String(b.newPassword || '').length < 12) throw bad('Mật khẩu mới cần ít nhất 12 ký tự');
  db.prepare('UPDATE users SET secret_hash = ? WHERE id = ?').run(await hashSecret(String(b.newPassword)), a.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(a.id, th);
  log(req, 'admin_password', {user:a});
  return {ok:true};
});

/* ---------------- Máy chủ HTTP ---------------- */
function clientIp(req){
  if (CFG.trustProxy) { const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(); if (xf) return xf.slice(0, 64); }
  return String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}
function shortUa(ua){
  ua = String(ua || '');
  const os = /Android [\d.]+/.exec(ua)?.[0] || (/iPhone|iPad/.test(ua) ? (/iPad/.test(ua) ? 'iPad' : 'iPhone') : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '');
  const br = /Edg\/[\d]+/.exec(ua)?.[0]?.replace('Edg', 'Edge') || /Chrome\/[\d]+/.exec(ua)?.[0] || /Firefox\/[\d]+/.exec(ua)?.[0] || (/Safari/.test(ua) ? 'Safari' : '');
  return [os, br].filter(Boolean).join(' · ').slice(0, 80) || ua.slice(0, 80);
}
function originAllowed(origin, req){
  if (!origin) return true;
  if (CFG.origins.includes(origin)) return true;
  let u; try { u = new URL(origin); } catch (e) { return false; }
  const host = u.host.toLowerCase();
  const hosts = [req.headers.host, req.headers['x-forwarded-host']].filter(Boolean).map(h => String(h).split(',')[0].trim().toLowerCase());
  if (hosts.includes(host)) return true;                                             // cùng nguồn (giao diện do chính máy chủ phục vụ)
  if (u.protocol === 'https:' && CFG.originSuffixes.some(s => u.hostname.toLowerCase().endsWith(s))) return true; // đường hầm demo
  if (cmd === 'demo' && u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)) return true;
  return false;
}
function send(res, status, body, req){
  const origin = req.headers.origin;
  const h = {'X-Content-Type-Options':'nosniff', 'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer', 'X-Frame-Options':'DENY', 'Vary':'Origin'};
  if (origin && originAllowed(origin, req)) Object.assign(h, {'Access-Control-Allow-Origin':origin, 'Access-Control-Allow-Headers':'Authorization, Content-Type, ngrok-skip-browser-warning', 'Access-Control-Allow-Methods':'GET, POST, PUT, DELETE, OPTIONS', 'Access-Control-Max-Age':'600', 'Access-Control-Expose-Headers':'Content-Disposition'});
  if (CFG.trustProxy) h['Strict-Transport-Security'] = 'max-age=31536000';
  if (body && body.__raw !== undefined) { h['Content-Type'] = body.type; h['Content-Disposition'] = `attachment; filename="${body.filename}"`; res.writeHead(status, h); return res.end(body.__raw); }
  h['Content-Type'] = 'application/json; charset=utf-8';
  res.writeHead(status, h); res.end(body === undefined ? '' : JSON.stringify(body));
}
function readBody(req){
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 1024 * 1024) { reject(new HttpErr(413, 'Dữ liệu gửi lên quá lớn')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { if (!chunks.length) return resolve({}); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(bad('JSON không hợp lệ')); } });
    req.on('error', reject);
  });
}
/* ---------------- Phục vụ giao diện (chế độ demo / cùng nguồn) ---------------- */
const MIME = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8',
  '.webmanifest':'application/manifest+json', '.svg':'image/svg+xml', '.png':'image/png', '.ico':'image/x-icon', '.txt':'text/plain; charset=utf-8'};
function serveStatic(req, res, pathname){
  const nf = () => { res.writeHead(404, {'Content-Type':'text/plain; charset=utf-8', 'X-Content-Type-Options':'nosniff'}); res.end('Không tìm thấy'); };
  let p; try { p = decodeURIComponent(pathname); } catch (e) { return nf(); }
  if (p.includes('\0') || p.includes('\\')) return nf();
  if (p.endsWith('/')) p += 'index.html';
  const segs = p.split('/').filter(Boolean);
  if (!segs.length || segs.some(x => x === '..' || x.startsWith('.')) || ['server', 'node_modules', 'data'].includes(segs[0])) return nf();
  const file = path.join(CFG.staticDir, ...segs);
  if (!file.startsWith(CFG.staticDir + path.sep)) return nf();
  const type = MIME[path.extname(file).toLowerCase()];
  fs.stat(file, (err, st) => {
    if (!err && st.isDirectory()) { res.writeHead(301, {Location:pathname.replace(/\/?$/, '/')}); return res.end(); }
    if (err || !st.isFile() || !type) return nf();
    res.writeHead(200, {'Content-Type':type, 'Content-Length':st.size, 'Cache-Control':'no-cache', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer', 'X-Frame-Options':'DENY'});
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  req.ip = clientIp(req); req.ua = shortUa(req.headers['user-agent']);
  try {
    const origin = req.headers.origin;
    if (!originAllowed(origin, req)) throw new HttpErr(403, 'Trang web này không được phép gọi API');
    if (req.method === 'OPTIONS') return send(res, 204, undefined, req);
    const url = new URL(req.url, 'http://x');
    if (CFG.serveStatic && (req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);
    const r = routes.find(x => x.method === req.method && x.re.test(url.pathname));
    if (!r) throw new HttpErr(404, 'Không có API này');
    let body = {};
    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') {
      if ((req.headers['content-length'] || req.headers['transfer-encoding']) && !/^application\/json/.test(req.headers['content-type'] || '')) throw new HttpErr(415, 'Cần Content-Type: application/json');
      body = await readBody(req);
      if (typeof body !== 'object' || body === null) throw bad('Dữ liệu không hợp lệ');
    }
    const out = await r.handler(req, body, url.searchParams, url.pathname.match(r.re).groups || {});
    send(res, 200, out, req);
  } catch (e) {
    if (!(e instanceof HttpErr)) { console.error(new Date().toISOString(), req.method, req.url, e); e = new HttpErr(500, 'Lỗi máy chủ'); }
    send(res, e.status, {error:e.message, ...(e.extra || {})}, req);
  }
});

/* ---------------- Bảo trì định kỳ ---------------- */
function housekeeping(){
  const t = now();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(t);
  db.prepare('DELETE FROM access_log WHERE ts < ?').run(t - CFG.logDays * 86400e3);
}

/* ---------------- Lệnh quản trị trên máy chủ ---------------- */
function askHidden(q){
  return new Promise(res => {
    if (ENV.ADMIN_PASSWORD) return res(ENV.ADMIN_PASSWORD);
    const rl = readline.createInterface({input:process.stdin, output:process.stdout, terminal:true});
    rl.stdoutMuted = true;
    rl._writeToOutput = function(s){ if (!this.stdoutMuted || s.includes(q)) this.output.write(s); };
    rl.question(q, a => { rl.close(); process.stdout.write('\n'); res(a); });
  });
}
function askLine(q){ return new Promise(res => { const rl = readline.createInterface({input:process.stdin, output:process.stdout}); rl.question(q, a => { rl.close(); res(a.trim()); }); }); }
async function adminCli(mode, phoneArg, keepRunning){
  const phone = normPhone(phoneArg || process.argv[3]);
  const ph = phoneHash(phone), ex = db.prepare('SELECT * FROM users WHERE phone_hash = ?').get(ph);
  if (mode === 'create' && ex) { console.error('Số điện thoại này đã có tài khoản.'); process.exit(1); }
  if (mode === 'reset' && (!ex || ex.role !== 'admin')) { console.error('Không có tài khoản quản trị với số này.'); process.exit(1); }
  const p1 = await askHidden('Mật khẩu quản trị (≥ 12 ký tự): ');
  if (p1.length < 12) { console.error('Mật khẩu quá ngắn.'); process.exit(1); }
  if (!ENV.ADMIN_PASSWORD) { const p2 = await askHidden('Nhập lại: '); if (p1 !== p2) { console.error('Hai lần nhập không khớp.'); process.exit(1); } }
  const h = await hashSecret(p1);
  if (mode === 'create') {
    const r = db.prepare("INSERT INTO users(role, phone_hash, phone_enc, profile_enc, secret_hash, created_at) VALUES ('admin', ?, ?, ?, ?, ?)").run(ph, seal(phone, 'phone|' + ph), seal({name:'Quản trị', birthYear:1980, term:'anh', region:'trung', gender:''}, 'profile|' + ph), h, now());
    db.prepare('UPDATE users SET code = ? WHERE id = ?').run('QT' + String(Number(r.lastInsertRowid)).padStart(4, '0'), Number(r.lastInsertRowid));
    log(null, 'admin_create', {role:'admin', code:'QT' + String(Number(r.lastInsertRowid)).padStart(4, '0'), detail:'tạo bằng dòng lệnh'});
    console.log('Đã tạo tài khoản quản trị cho số ' + phone + '.');
  } else {
    db.prepare("UPDATE users SET secret_hash = ?, failed_count = 0, lock_until = 0, status = 'active' WHERE id = ?").run(h, ex.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(ex.id);
    log(null, 'admin_password', {code:ex.code, role:'admin', detail:'đặt lại bằng dòng lệnh'});
    console.log('Đã đặt lại mật khẩu quản trị.');
  }
  if (!keepRunning) process.exit(0);
}

if (cmd === 'create-admin') adminCli('create');
else if (cmd === 'admin-password') adminCli('reset');
else if (cmd === 'backup') {
  const out = path.resolve(process.argv[3] || path.join(path.dirname(CFG.dbPath), 'backup-' + new Date().toISOString().slice(0, 10) + '.db'));
  if (fs.existsSync(out)) { console.error('File đã tồn tại: ' + out); process.exit(1); }
  db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`); fs.chmodSync(out, 0o600);
  console.log('Đã sao lưu: ' + out + ' (cần kèm DATA_KEY trong .env mới đọc được)');
  process.exit(0);
} else if (cmd === 'serve') {
  if (!CFG.origins.length && !CFG.serveStatic) console.warn('Cảnh báo: ALLOWED_ORIGINS trống — trình duyệt sẽ không gọi được API.');
  if (!db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) console.warn('Chưa có tài khoản quản trị. Chạy: node server.js create-admin <số điện thoại>');
  startServer(() => console.log(`BMElder Care API ${VERSION} chạy tại http://${CFG.host}:${CFG.port} — cho phép: ${CFG.origins.join(', ') || '(chưa có)'}${CFG.serveStatic ? ' · phục vụ giao diện từ ' + CFG.staticDir : ''}`));
} else if (cmd === 'demo') {
  runDemo().catch(e => { console.error(e); process.exit(1); });
} else { console.error('Lệnh không hợp lệ: ' + cmd); process.exit(1); }

function startServer(onReady){
  housekeeping(); setInterval(housekeeping, 6 * 3600e3).unref();
  try { VAPID = vapidKeys(); } catch (e) { console.error('VAPID', e.message); }
  setInterval(() => pushTick(), 30e3).unref(); setTimeout(() => pushTick(), 5e3).unref();
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Cổng ${CFG.port} đang bận (có thể demo đang chạy ở cửa sổ khác). Đóng cửa sổ đó hoặc đổi PORT trong .env.` : e.message); process.exit(1); });
  server.listen(CFG.port, CFG.host, onReady);
  const stop = () => { if (tunnelProc) { try { tunnelProc.kill(); } catch (e) {} } server.close(() => { try { db.close(); } catch (e) {} process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}

/* ---------------- Chế độ DEMO trên laptop ---------------- */
let tunnelProc = null;
function findBin(name){
  for (const f of [path.join(DIR, name + (process.platform === 'win32' ? '.exe' : '')), path.join(DIR, name)]) if (fs.existsSync(f)) return f;
  const r = require('node:child_process').spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], {encoding:'utf8'});
  return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() : null;
}
function startTunnel(kind, onUrl){
  const {spawn} = require('node:child_process');
  const want = String(ENV.TUNNEL || 'auto').toLowerCase();
  const order = want === 'auto' ? ['cloudflared', 'ngrok'] : [want];
  for (const k of order) {
    if (k === 'none') return false;
    const bin = findBin(k); if (!bin) continue;
    const args = k === 'cloudflared' ? ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${CFG.port}`] : ['http', String(CFG.port), '--log=stdout', '--log-format=logfmt'];
    const re = k === 'cloudflared' ? /https:\/\/[a-z0-9-]+\.trycloudflare\.com/ : /url=(https:\/\/[^\s"]+)/;
    console.log(`Đang mở đường hầm HTTPS bằng ${k}…`);
    tunnelProc = spawn(bin, args, {stdio:['ignore', 'pipe', 'pipe'], windowsHide:true});
    let found = false, buf = '';
    const scan = d => { if (found) return; buf = (buf + d.toString()).slice(-8000); const m = buf.match(re); if (m) { found = true; onUrl((m[1] || m[0]).replace(/\/$/, ''), k); } };
    tunnelProc.stdout.on('data', scan); tunnelProc.stderr.on('data', scan);
    tunnelProc.on('exit', code => { if (!found) console.error(`${k} dừng (mã ${code}). Kiểm tra mạng${k === 'ngrok' ? ' và đã chạy “ngrok config add-authtoken …” chưa' : ''}.`); else console.error('Đường hầm đã đóng — link công khai không còn dùng được. Chạy lại để có link mới.'); tunnelProc = null; });
    setTimeout(() => { if (!found) console.error(`Chưa lấy được link từ ${k} sau 60 giây. Kiểm tra kết nối Internet.`); }, 60000).unref();
    return k;
  }
  return null;
}
function printDemo(url, kind){
  const gh = String(ENV.GITHUB_PAGES_URL || 'https://htsolutiontech.github.io/ElderCare/');
  const local = `http://localhost:${CFG.port}/`;
  const lines = [
    '', '══════════════════════════════════════════════════════════════════════',
    `  BMElder Care ${VERSION} — DEMO ĐANG CHẠY`,
    '══════════════════════════════════════════════════════════════════════',
    ...(url ? [
      '  ① Link dùng trên mọi thiết bị (điện thoại, máy tính bảng, máy khác):',
      '     ' + url + '/',
      '  ② Hoặc qua trang GitHub Pages:',
      '     ' + gh + '?api=' + encodeURIComponent(url),
      `  (${kind === 'cloudflared' ? 'Cloudflare Quick Tunnel: link ĐỔI mỗi lần chạy lại' : 'ngrok: link cố định theo tài khoản'})`
    ] : ['  Chưa có đường hầm công khai — chỉ dùng được trên chính máy này.', '  Cài cloudflared để có link HTTPS cho điện thoại (xem README, mục Demo).']),
    '  Trên chính máy này: ' + local,
    '  Quản trị: mở link → bấm “Quản trị” → số điện thoại + mật khẩu quản trị.',
    '  Dữ liệu lưu tại: ' + CFG.dbPath,
    '  GIỮ CỬA SỔ NÀY MỞ trong lúc demo. Đóng cửa sổ = dừng demo (dữ liệu vẫn giữ).',
    '══════════════════════════════════════════════════════════════════════', ''
  ];
  console.log(lines.join('\n'));
  try { fs.writeFileSync(path.join(DIR, 'demo-links.txt'), lines.join('\n') + '\n'); } catch (e) {}
}
async function runDemo(){
  if (!fs.existsSync(path.join(CFG.staticDir, 'index.html'))) console.warn('Không thấy index.html ở ' + CFG.staticDir + ' — đặt thư mục server/ bên trong thư mục ứng dụng.');
  if (!db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) {
    console.log('\nTạo tài khoản QUẢN TRỊ cho demo (chỉ làm lần đầu).');
    let phone;
    for (;;) { try { phone = normPhone(ENV.ADMIN_PHONE || await askLine('Số điện thoại quản trị (10 số): ')); break; } catch (e) { console.log(e.message); if (ENV.ADMIN_PHONE) process.exit(1); } }
    await adminCli('create', phone, true);
  }
  startServer(() => {
    console.log(`Máy chủ chạy tại http://localhost:${CFG.port}`);
    const k = startTunnel(null, (url, kind) => printDemo(url, kind));
    if (!k) printDemo(null);
  });
}
