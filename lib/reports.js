// 報告分享與服務者審閱（雙端流程）
// - 消費者把一次解讀存成報告，產生分享碼；伺服器只保存分享碼的雜湊值
// - 消費者可隨時撤銷；分享碼 7 天後失效
// - 服務者以分享碼開啟報告，修改後確認；AI 原始報告與服務者版本分開保存
// 設定 DATABASE_URL 時寫入資料庫，伺服器重啟後載回；否則只存在記憶體（展示用）
const crypto = require('crypto');
const db = require('./db');

const DAY_MS = 24 * 60 * 60 * 1000;
const ALLOWED_DAYS = [1, 3, 7];
const MAX_REPORTS = 500;
const reports = new Map(); // reportId -> report
const byHash = new Map(); // sha256(code) -> reportId

const persist = (r) => db.save('report', r.id, r);
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉容易混淆的 0/O、1/I
function newCode() {
  const pick = () => Array.from({ length: 4 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
  return `SP-${pick()}-${pick()}-${pick()}`;
}
const normalize = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^SP/, '');

function prune() {
  const now = Date.now();
  for (const [id, r] of reports) {
    if (now > r.expiresAt) { reports.delete(id); byHash.delete(r.codeHash); db.remove('report', id); }
  }
  while (reports.size > MAX_REPORTS) {
    const [id, r] = reports.entries().next().value;
    reports.delete(id); byHash.delete(r.codeHash); db.remove('report', id);
  }
}

/** 建立報告與分享碼；回傳的 code 與 ownerToken 只會出現這一次 */
/**
 * @param {'platform'|'code'} mode platform：送到平台待審清單，由命理師接案；code：產生分享碼給消費者指定的命理師
 */
function create(snapshot, days = 7, mode = 'code', payment = null) {
  prune();
  const validDays = ALLOWED_DAYS.includes(Number(days)) ? Number(days) : 7;
  const expiresAt = Date.now() + validDays * DAY_MS;
  const id = crypto.randomUUID();
  const code = newCode();
  const ownerToken = crypto.randomBytes(24).toString('base64url');
  const codeHash = hash(normalize(code));
  reports.set(id, { id, snapshot, mode: mode === 'platform' ? 'platform' : 'code', codeHash, ownerHash: hash(ownerToken), createdAt: Date.now(), expiresAt, revokedAt: null, review: null, openedAt: null, payment });
  byHash.set(codeHash, id);
  persist(reports.get(id));
  return { id, code, ownerToken, days: validDays, expiresAt: new Date(expiresAt).toISOString() };
}

// 以分享碼或報告編號（平台待審清單）找報告
function find({ code, id }) {
  const rid = id || byHash.get(hash(normalize(code)));
  const r = rid && reports.get(rid);
  if (!r) return { error: id ? '找不到這份案件。' : '找不到這個分享碼，請確認是否輸入正確。' };
  if (r.revokedAt) return { error: '消費者已取消這份報告的審閱申請。' };
  if (Date.now() > r.expiresAt) return { error: '這個分享碼已經過期。' };
  return { report: r };
}

function owned(id, ownerToken) {
  const r = reports.get(id);
  if (!r || typeof ownerToken !== 'string' || r.ownerHash !== hash(ownerToken)) return null;
  return r;
}

module.exports = {
  create,
  async load() {
    const rows = (await db.loadAll('report')).sort((a, b) => a.createdAt - b.createdAt);
    for (const r of rows) { reports.set(r.id, r); byHash.set(r.codeHash, r.id); }
    prune();
    return reports.size;
  },
  open(ref) {
    const f = find(ref);
    if (f.report && !f.report.openedAt) { f.report.openedAt = Date.now(); persist(f.report); }
    return f;
  },
  review(ref, { editedText, note, by = null }) {
    const f = find(ref);
    if (f.error) return f;
    f.report.review = { editedText, note, by, confirmedAt: Date.now() };
    persist(f.report);
    return f;
  },
  revoke(id, ownerToken) {
    const r = owned(id, ownerToken);
    if (!r) return false;
    r.revokedAt = Date.now();
    persist(r);
    return true;
  },
  status(id, ownerToken) {
    const r = owned(id, ownerToken);
    if (!r) return null;
    return { mode: r.mode, payment: r.payment, revoked: !!r.revokedAt, expired: Date.now() > r.expiresAt, opened: !!r.openedAt, review: r.review, expiresAt: new Date(r.expiresAt).toISOString() };
  },
  // 命理師的案件清單：平台申請的案件，加上已用分享碼開啟過的案件
  queue() {
    prune();
    const now = Date.now();
    return [...reports.values()]
      .filter((r) => !r.revokedAt && now <= r.expiresAt && (r.mode === 'platform' || r.openedAt))
      .map((r) => ({
        id: r.id,
        mode: r.mode,
        method: r.snapshot.method,
        question: r.snapshot.question || '',
        spread: r.snapshot.spread || '',
        createdAt: new Date(r.createdAt).toISOString(),
        payment: r.payment ? { amount: r.payment.amount, mock: r.payment.mock } : null,
        status: r.review ? 'done' : (r.openedAt ? 'reviewing' : 'pending'),
      }))
      .sort((a, b) => ({ pending: 0, reviewing: 1, done: 2 }[a.status] - { pending: 0, reviewing: 1, done: 2 }[b.status]) || b.createdAt.localeCompare(a.createdAt));
  },
};
