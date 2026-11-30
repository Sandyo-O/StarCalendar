// 報告分享與服務者審閱（雙端流程）
// - 消費者把一次解讀存成報告，產生分享碼；伺服器只保存分享碼的雜湊值
// - 消費者可隨時撤銷；分享碼 7 天後失效
// - 服務者以分享碼開啟報告，修改後確認；AI 原始報告與服務者版本分開保存
// 資料保存在記憶體，伺服器重啟後清除（展示用）
const crypto = require('crypto');

const DAY_MS = 24 * 60 * 60 * 1000;
const ALLOWED_DAYS = [1, 3, 7];
const MAX_REPORTS = 500;
const reports = new Map(); // reportId -> report
const byHash = new Map(); // sha256(code) -> reportId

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
    if (now > r.expiresAt) { reports.delete(id); byHash.delete(r.codeHash); }
  }
  while (reports.size > MAX_REPORTS) {
    const [id, r] = reports.entries().next().value;
    reports.delete(id); byHash.delete(r.codeHash);
  }
}

/** 建立報告與分享碼；回傳的 code 與 ownerToken 只會出現這一次 */
function create(snapshot, days = 7) {
  prune();
  const validDays = ALLOWED_DAYS.includes(Number(days)) ? Number(days) : 7;
  const expiresAt = Date.now() + validDays * DAY_MS;
  const id = crypto.randomUUID();
  const code = newCode();
  const ownerToken = crypto.randomBytes(24).toString('base64url');
  const codeHash = hash(normalize(code));
  reports.set(id, { id, snapshot, codeHash, ownerHash: hash(ownerToken), createdAt: Date.now(), expiresAt, revokedAt: null, review: null, openedAt: null });
  byHash.set(codeHash, id);
  return { id, code, ownerToken, days: validDays, expiresAt: new Date(expiresAt).toISOString() };
}

function findByCode(code) {
  const id = byHash.get(hash(normalize(code)));
  const r = id && reports.get(id);
  if (!r) return { error: '找不到這個分享碼，請確認是否輸入正確。' };
  if (r.revokedAt) return { error: '這份報告的分享已被消費者撤銷。' };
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
  open(code) {
    const f = findByCode(code);
    if (f.report && !f.report.openedAt) f.report.openedAt = Date.now();
    return f;
  },
  review(code, { editedText, note }) {
    const f = findByCode(code);
    if (f.error) return f;
    f.report.review = { editedText, note, confirmedAt: Date.now() };
    return f;
  },
  revoke(id, ownerToken) {
    const r = owned(id, ownerToken);
    if (!r) return false;
    r.revokedAt = Date.now();
    return true;
  },
  status(id, ownerToken) {
    const r = owned(id, ownerToken);
    if (!r) return null;
    return { revoked: !!r.revokedAt, expired: Date.now() > r.expiresAt, opened: !!r.openedAt, review: r.review, expiresAt: new Date(r.expiresAt).toISOString() };
  },
};
