// 帳號：消費者（user）、店家（merchant）、命理師（pro）以 Email＋密碼登入
// - 密碼以 scrypt 加鹽雜湊保存；登入憑證為隨機權杖，伺服器只保存雜湊值，30 天有效
// - 設定 DATABASE_URL 時寫入資料庫，否則只存在記憶體
const crypto = require('crypto');
const db = require('./db');

const ROLES = ['user', 'merchant', 'pro'];
const TOKEN_DAYS = 30;
const MAX_HISTORY = 100;
const MAX_SHARES = 50;
const users = new Map(); // id -> user
const byEmail = new Map(); // `${role}:${email}` -> id
const tokens = new Map(); // sha256(token) -> { userId, expiresAt }

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const persistUser = (u) => db.save('user', u.id, u);
const keyOf = (role, email) => `${role}:${email}`;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
}
function checkPassword(pw, stored) {
  const [salt, h] = String(stored).split(':');
  if (!salt || !h) return false;
  const a = Buffer.from(h, 'hex');
  const b = crypto.scryptSync(String(pw), salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const normEmail = (e) => String(e || '').trim().toLowerCase().slice(0, 120);
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

function issueToken(u) {
  const token = crypto.randomBytes(24).toString('base64url');
  const rec = { hash: sha(token), userId: u.id, expiresAt: Date.now() + TOKEN_DAYS * 86400000 };
  tokens.set(sha(token), rec);
  db.save('login', sha(token), rec);
  return token;
}

function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, role: u.role, merchantId: u.merchantId || null };
}

module.exports = {
  ROLES,
  async load() {
    for (const u of await db.loadAll('user')) { users.set(u.id, u); byEmail.set(keyOf(u.role, u.email), u.id); }
    const now = Date.now();
    for (const t of await db.loadAll('login')) if (t.expiresAt > now && t.hash) tokens.set(t.hash, t);
    return users.size;
  },
  register({ email, password, name, role }) {
    const e = normEmail(email);
    if (!ROLES.includes(role)) return { error: '帳號類型錯誤' };
    if (!validEmail(e)) return { error: '請輸入正確的 Email' };
    if (String(password || '').length < 8) return { error: '密碼至少 8 個字元' };
    if (byEmail.has(keyOf(role, e))) return { error: '這個 Email 已經註冊過，請直接登入' };
    const u = { id: crypto.randomUUID(), email: e, name: String(name || '').trim().slice(0, 30) || e.split('@')[0], role, passHash: hashPassword(String(password)), createdAt: Date.now(), history: [], shares: [] };
    users.set(u.id, u); byEmail.set(keyOf(role, e), u.id); persistUser(u);
    return { user: u, token: issueToken(u) };
  },
  login({ email, password, role }) {
    const id = byEmail.get(keyOf(role, normEmail(email)));
    const u = id && users.get(id);
    if (!u || !checkPassword(password, u.passHash)) return { error: 'Email 或密碼錯誤' };
    return { user: u, token: issueToken(u) };
  },
  logout(token) {
    const h = sha(token || '');
    tokens.delete(h); db.remove('login', h);
  },
  // 由 Authorization: Bearer 權杖取得使用者；可指定角色
  fromRequest(req, role) {
    const m = /^Bearer\s+(.+)$/.exec(req.get('authorization') || '');
    if (!m) return null;
    const rec = tokens.get(sha(m[1]));
    if (!rec || rec.expiresAt < Date.now()) return null;
    const u = users.get(rec.userId);
    if (!u || (role && u.role !== role)) return null;
    return u;
  },
  publicUser,
  setMerchant(u, merchantId) { u.merchantId = merchantId; persistUser(u); },
  addHistory(u, entry) {
    u.history = (u.history || []).filter((h) => h.sessionId !== entry.sessionId);
    u.history.unshift(entry);
    u.history = u.history.slice(0, MAX_HISTORY);
    persistUser(u);
  },
  removeHistory(u, id) {
    const before = (u.history || []).length;
    u.history = (u.history || []).filter((h) => h.id !== id);
    if (before !== u.history.length) persistUser(u);
  },
  addShare(u, share) {
    u.shares = (u.shares || []).filter((s) => s.reportId !== share.reportId);
    u.shares.unshift(share);
    u.shares = u.shares.slice(0, MAX_SHARES);
    persistUser(u);
  },
  removeShare(u, reportId) {
    u.shares = (u.shares || []).filter((s) => s.reportId !== reportId);
    persistUser(u);
  },
};
