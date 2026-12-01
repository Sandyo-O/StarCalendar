require('dotenv').config();
const path = require('path');
const express = require('express');
const multer = require('multer');

const { computeBaZi } = require('./lib/bazi');
const { computeZiWei } = require('./lib/ziwei');
const crypto = require('crypto');
const metrics = require('./lib/metrics');
const askGemini = metrics.track(require('./lib/gemini').askGemini);
const { PERSONA, STYLES, withStyle } = require('./lib/prompts');
const { isCrisis, sensitiveNote, sensitiveTopics, CRISIS_MESSAGE } = require('./lib/safety');
const { analyzeSpread, shuffleDeck, pickCard, enhancedTarotReading, baselineTarotReading, foreignCards, SPREADS } = require('./lib/tarot');
const { enhancedChat } = require('./lib/chat');
const sessions = require('./lib/sessions');
const { recommendDrink, BRAND } = require('./lib/brand');
const reports = require('./lib/reports');
const merchants = require('./lib/merchants');
const accounts = require('./lib/accounts');
const { readMenuPhoto } = require('./lib/menu-photo');

const app = express();
const PORT = process.env.PORT || 3000;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

if (!process.env.GEMINI_API_KEY) {
  console.error('缺少 GEMINI_API_KEY，請在 .env 檔案中設定。');
}


app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// 簡易流量防護：公開分享時避免單一來源把 API 額度耗盡（非帳號機制，只是止血用）
const RATE_LIMIT_MAX = 20; // 每個 IP 每小時最多幾次占卜請求
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const rateBuckets = new Map();

function rateLimit(req, res, next) {
  const ip = req.ip || req.connection.remoteAddress || 'unknown';
  const now = Date.now();
  let bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.start > RATE_LIMIT_WINDOW_MS) {
    bucket = { start: now, count: 0 };
    rateBuckets.set(ip, bucket);
  }
  bucket.count += 1;
  if (bucket.count > RATE_LIMIT_MAX) {
    return res.status(429).json({ error: '這個小時的占卜次數已經用完囉，請稍後再試一次（避免服務被過度使用）。' });
  }
  next();
}

function formatOffset(offsetMinutes) {
  if (!offsetMinutes) return '0 分鐘';
  return `${offsetMinutes > 0 ? '+' : ''}${offsetMinutes} 分鐘`;
}

function baziPromptBlock(label, gender, data) {
  const genderLabel = gender === 'male' ? '男性' : '女性';
  return `【${label}】（${genderLabel}）
出生：國曆 ${data.solarDate}（農曆 ${data.lunarDate}），生肖${data.shengxiao}，星座${data.xingzuo}
${data.timeKnown ? '' : '（未提供確切時辰，時柱僅供參考）'}${data.birthPlace ? `（已依出生地「${data.birthPlace}」校正真太陽時 ${formatOffset(data.offsetMinutes)}）` : ''}
四柱：年柱 ${data.pillars.year}（五行${data.wuxing.year}，十神${data.shishen.year}）／月柱 ${data.pillars.month}（五行${data.wuxing.month}，十神${data.shishen.month}）／日柱 ${data.pillars.day}（五行${data.wuxing.day}，日主天干${data.dayMaster}）／時柱 ${data.pillars.time || '未知'}（五行${data.wuxing.time || '未知'}${data.shishen.time ? `，十神${data.shishen.time}` : ''}）`;
}

function ziweiPromptBlock(label, gender, data) {
  const genderLabel = gender === 'male' ? '男性' : '女性';
  return `【${label}】（${genderLabel}）
出生：國曆 ${data.solarDate}，農曆 ${data.lunarDate}
${data.timeKnown ? '' : '（未提供確切時辰，本盤以中午12點暫代排出，僅供參考）'}${data.birthPlace ? `（已依出生地「${data.birthPlace}」校正真太陽時 ${formatOffset(data.offsetMinutes)}）` : ''}
西洋星座：${data.sign}　生肖：${data.zodiac}　五行局：${data.fiveElementsClass}　命宮主星：${data.soul}　身宮主星：${data.body}
十二宮：
${fmtPalaces(data.palaces)}`;
}

function fmtDaYun(list) {
  if (!list || !list.length) return '（無大運資料）';
  return list
    .slice(0, 6)
    .map((d) => `${d.startAge}-${d.endAge}歲（${d.startYear}-${d.endYear}）：${d.ganZhi}`)
    .join('\n');
}

function fmtPalaces(palaces) {
  return palaces
    .map((p) => {
      const stars = [...p.majorStars, ...p.minorStars].join('、') || '（空宮，無主星）';
      const body = p.isBodyPalace ? '（身宮）' : '';
      const decadal = p.decadalRange ? `　大限：${p.decadalRange[0]}-${p.decadalRange[1]}歲` : '';
      return `${p.name}${body}〔${p.stem}${p.branch}〕：${stars}${decadal}`;
    })
    .join('\n');
}

// ---------------------------------------------------------------------------
// /api/tarot/drink — 品牌互動行銷示範：依抽到的牌推薦「星曆茶飲」商品（品牌為虛構）
// ---------------------------------------------------------------------------
app.post('/api/tarot/drink', rateLimit, async (req, res) => {
  try {
    const session = sessions.chats.get(req.body.sessionId);
    if (!session || !session.lockedCards) return res.status(400).json({ error: '這次的占卜已經過期了，請重新抽牌。' });
    // 有店家專屬網址時用該店菜單，否則用示範品牌「星曆茶飲」
    const shop = req.body.shop ? merchants.get(req.body.shop) : null;
    if (req.body.shop && !shop) return res.status(404).json({ error: '找不到這家店，可能已失效。' });
    const catalog = shop ? merchants.catalog(shop) : BRAND;
    if (!catalog.products.length) return res.status(400).json({ error: '這家店還沒有上架品項。' });
    const key = shop ? shop.id : 'demo';
    session.drinks = session.drinks || {};
    if (!session.drinks[key]) {
      const r = await recommendDrink(askGemini, { question: session.question, cards: session.lockedCards, catalog });
      metrics.drink(r.status, r.rejected.flat());
      session.drinks[key] = { brand: catalog.name, merchant: !!shop, product: r.product, card: r.card, reason: r.reason, status: r.status, rejected: r.rejected };
    }
    res.json(session.drinks[key]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '推薦暫時無法產生，請稍後再試。' });
  }
});

// ---------------------------------------------------------------------------
// 雙端流程：消費者分享報告 → 命理服務者審閱、修改、確認
// ---------------------------------------------------------------------------
// 命理師審閱方案（展示用模擬付款：不串接金流、不收集付款資料）
const REVIEW_PLAN = {
  name: '命理師審閱',
  price: Number(process.env.REVIEW_PRICE || 299),
  currency: 'NT$',
  eta: '通常 24 小時內回覆（示意）',
  includes: ['命理師檢視牌面、AI 解讀與品質檢查紀錄', '修改、補充並確認正式報告', '可下載經確認的 PDF 報告'],
  methods: { card: '信用卡', linepay: 'LINE Pay', cvs: '超商代碼' },
};
app.get('/api/review-plan', (req, res) => res.json({ ...REVIEW_PLAN, mock: true }));

app.post('/api/reports/share', (req, res) => {
  const session = sessions.chats.get(req.body.sessionId);
  if (!session || !session.report) return res.status(400).json({ error: '這次的解讀已經過期或無法分享，請重新占卜。' });
  const mode = req.body.mode === 'platform' ? 'platform' : 'code';
  session.shared = session.shared || {};
  if (session.shared[mode]) return res.json(session.shared[mode]);
  let payment = null;
  if (mode === 'platform') {
    const method = req.body.payment && req.body.payment.method;
    if (!REVIEW_PLAN.methods[method]) return res.status(400).json({ error: '請先選擇付款方式並確認付款（模擬）' });
    payment = {
      mock: true,
      method,
      methodLabel: REVIEW_PLAN.methods[method],
      amount: REVIEW_PLAN.price,
      orderNo: `SP${new Date().toISOString().slice(2, 10).replace(/-/g, '')}${crypto.randomInt(100000, 999999)}`,
      paidAt: new Date().toISOString(),
    };
  }
  const r = reports.create({ ...session.report, createdAt: new Date().toISOString() }, req.body.days, mode, payment);
  session.shared[mode] = { mode, reportId: r.id, ownerToken: r.ownerToken, days: r.days, expiresAt: r.expiresAt, ...(mode === 'code' ? { code: r.code } : { payment }) };
  metrics.share(mode === 'platform' ? '申請平台審閱' : '建立分享碼');
  if (payment) metrics.payment(payment.amount);
  res.json(session.shared[mode]);
});

app.post('/api/reports/revoke', (req, res) => {
  if (!reports.revoke(req.body.reportId, req.body.ownerToken)) return res.status(403).json({ error: '無法撤銷這份報告' });
  metrics.share('消費者撤銷授權');
  res.json({ revoked: true });
});

app.post('/api/reports/status', (req, res) => {
  const s = reports.status(req.body.reportId, req.body.ownerToken);
  if (!s) return res.status(403).json({ error: '無法查詢這份報告' });
  res.json(s);
});

// 服務者通行碼：只有持有通行碼的服務者能開啟與確認報告，避免消費者用自己的分享碼假冒服務者
// 在環境變數 PRO_ACCESS_CODE 設定；未設定時工作台無法使用
function codeMatches(given) {
  const expected = process.env.PRO_ACCESS_CODE;
  given = String(given || '');
  if (!expected || !given) return false;
  const a = crypto.createHash('sha256').update(expected).digest();
  const b = crypto.createHash('sha256').update(given).digest();
  return crypto.timingSafeEqual(a, b);
}
function proAuthorized(req) {
  const expected = process.env.PRO_ACCESS_CODE;
  const given = String(req.get('x-pro-code') || '');
  if (!expected || !given) return false;
  const a = crypto.createHash('sha256').update(expected).digest();
  const b = crypto.createHash('sha256').update(given).digest();
  return crypto.timingSafeEqual(a, b);
}
function requirePro(req, res, next) {
  // 命理師帳號登入（Bearer 權杖）；或沿用共用通行碼（X-Pro-Code）
  const u = accounts.fromRequest(req, 'pro');
  if (u) { req.pro = u; return next(); }
  if (!process.env.PRO_ACCESS_CODE) return res.status(503).json({ error: '伺服器尚未設定服務者通行碼（PRO_ACCESS_CODE）' });
  if (!proAuthorized(req)) return res.status(401).json({ error: '服務者通行碼錯誤' });
  next();
}

app.post('/api/pro/login', rateLimit, requirePro, (req, res) => res.json({ ok: true, name: req.pro ? req.pro.name : null }));

app.post('/api/pro/queue', requirePro, (req, res) => res.json({ cases: reports.queue() }));

const caseRef = (body) => (body.reportId ? { id: String(body.reportId) } : { code: body.code });

app.post('/api/pro/open', rateLimit, requirePro, (req, res) => {
  const f = reports.open(caseRef(req.body));
  if (f.error) return res.status(404).json({ error: f.error });
  metrics.share('服務者開啟報告');
  res.json({ reportId: f.report.id, mode: f.report.mode, payment: f.report.payment, report: f.report.snapshot, review: f.report.review, expiresAt: new Date(f.report.expiresAt).toISOString() });
});

app.post('/api/pro/review', requirePro, (req, res) => {
  const editedText = String(req.body.editedText || '').slice(0, 20000);
  const note = String(req.body.note || '').slice(0, 2000);
  if (!editedText.trim()) return res.status(400).json({ error: '正式報告內容不可空白' });
  const f = reports.review(caseRef(req.body), { editedText, note, by: req.pro ? req.pro.name : null });
  if (f.error) return res.status(404).json({ error: f.error });
  metrics.share('服務者確認正式報告');
  res.json({ review: f.report.review });
});

// ---------------------------------------------------------------------------
// 帳號：消費者可用訪客模式或登入；店家、命理師以帳號登入
// ---------------------------------------------------------------------------
const MERCHANT_PLAN = {
  name: '店家聯名方案（月費）',
  price: Number(process.env.MERCHANT_PRICE) || 990,
  features: ['店家後台與專屬聯名網址', '上傳菜單照片自動帶入品項', 'Logo 自動取色與品牌設定', 'AI 推薦品項並由程式核對菜單'],
  methods: [{ key: 'card', label: '信用卡' }, { key: 'linepay', label: 'LINE Pay' }, { key: 'transfer', label: '銀行轉帳' }],
};
app.get('/api/merchant-plan', (req, res) => res.json(MERCHANT_PLAN));
app.post('/api/auth/register', rateLimit, (req, res) => {
  const { role } = req.body || {};
  if (role === 'pro' && !codeMatches(req.body.inviteCode)) return res.status(403).json({ error: '命理師註冊需要平台提供的邀請碼' });
  if (role === 'merchant' && !String(req.body.shopName || '').trim()) return res.status(400).json({ error: '請輸入店名' });
  // 店家方案需付費（展示版為模擬付款，不串接金流、不收集付款資料）
  if (role === 'merchant' && !MERCHANT_PLAN.methods.some((m) => m.key === (req.body.payment && req.body.payment.method))) return res.status(402).json({ error: '請先選擇付款方式完成店家方案付款' });
  const r = accounts.register(req.body || {});
  if (r.error) return res.status(400).json({ error: r.error });
  if (role === 'merchant') {
    const shop = merchants.create({ name: req.body.shopName, type: req.body.shopType });
    if (shop.error) return res.status(400).json({ error: shop.error });
    accounts.setMerchant(r.user, shop.id);
    const m = merchants.get(shop.id);
    const now = new Date();
    merchants.setPlan(m, { name: MERCHANT_PLAN.name, amount: MERCHANT_PLAN.price, method: req.body.payment.method, orderId: `MS${now.toISOString().slice(2, 10).replace(/-/g, '')}${crypto.randomInt(100000, 999999)}`, paidAt: now.toISOString(), expiresAt: new Date(now.getTime() + 30 * 86400000).toISOString(), mock: true });
    metrics.payment(MERCHANT_PLAN.price);
    metrics.merchant('建立店家');
  }
  res.json({ token: r.token, user: accounts.publicUser(r.user) });
});
app.post('/api/auth/login', rateLimit, (req, res) => {
  const r = accounts.login(req.body || {});
  if (r.error) return res.status(401).json({ error: r.error });
  res.json({ token: r.token, user: accounts.publicUser(r.user) });
});
app.post('/api/auth/logout', (req, res) => {
  const m = /^Bearer\s+(.+)$/.exec(req.get('authorization') || '');
  if (m) accounts.logout(m[1]);
  res.json({ ok: true });
});
function requireUser(req, res, next) {
  const u = accounts.fromRequest(req, 'user');
  if (!u) return res.status(401).json({ error: '請先登入' });
  req.user = u;
  next();
}
app.get('/api/auth/me', (req, res) => {
  const u = accounts.fromRequest(req);
  if (!u) return res.status(401).json({ error: '登入已過期，請重新登入' });
  const out = { user: accounts.publicUser(u) };
  if (u.role === 'user') {
    out.history = (u.history || []).map(({ reading, ...h }) => h);
    out.shares = u.shares || [];
  }
  res.json(out);
});
// 登入的消費者：把這次解讀存進帳號（跨裝置可查看）
app.post('/api/me/history', requireUser, (req, res) => {
  const session = sessions.chats.get(req.body.sessionId);
  if (!session || !session.report) return res.status(400).json({ error: '這次的解讀已經過期' });
  const r = session.report;
  const entry = {
    id: crypto.randomUUID(), sessionId: req.body.sessionId, at: new Date().toISOString(), method: r.method, question: r.question || '', spread: r.spread || '',
    cards: (r.cards || []).map((c) => ({ ...c })), reading: String(r.reading || '').slice(0, 20000),
  };
  accounts.addHistory(req.user, entry);
  res.json({ id: entry.id });
});
app.get('/api/me/history/:id', requireUser, (req, res) => {
  const h = (req.user.history || []).find((x) => x.id === req.params.id);
  if (!h) return res.status(404).json({ error: '找不到這筆紀錄' });
  res.json(h);
});
app.delete('/api/me/history/:id', requireUser, (req, res) => { accounts.removeHistory(req.user, req.params.id); res.json({ ok: true }); });
app.post('/api/me/shares', requireUser, (req, res) => {
  const s = req.body || {};
  if (!s.reportId || !s.ownerToken) return res.status(400).json({ error: '資料不完整' });
  const pick = ({ reportId, ownerToken, mode, code, expiresAt, createdAt, method, question, cards }) => ({ reportId, ownerToken, mode, code, expiresAt, createdAt, method, question, cards });
  accounts.addShare(req.user, pick(s));
  res.json({ ok: true });
});
app.delete('/api/me/shares/:reportId', requireUser, (req, res) => { accounts.removeShare(req.user, req.params.reportId); res.json({ ok: true }); });

// ---------------------------------------------------------------------------
// 店家方案：建立店家、管理品項（需店家管理金鑰），公開資訊供專屬網址使用
// ---------------------------------------------------------------------------
function requireMerchant(req, res, next) {
  // 店家帳號登入（Bearer 權杖，只能管理自己的店）；或沿用店家管理金鑰
  const u = accounts.fromRequest(req, 'merchant');
  const m = u && u.merchantId === req.params.id ? merchants.get(req.params.id) : merchants.auth(req.params.id, req.get('x-merchant-key'));
  if (!m) return res.status(401).json({ error: '店家編號或管理金鑰錯誤' });
  req.merchant = m;
  next();
}
app.post('/api/merchants', (req, res) => res.status(410).json({ error: '請從店家後台註冊並完成店家方案付款' }));
app.get('/api/merchants/:id/public', (req, res) => {
  const m = merchants.get(req.params.id);
  if (!m) return res.status(404).json({ error: '找不到這家店' });
  res.json(merchants.publicInfo(m));
});
app.post('/api/merchants/:id/login', requireMerchant, (req, res) => res.json({ ...merchants.publicInfo(req.merchant), styleNote: req.merchant.styleNote || '', plan: req.merchant.plan || null, products: req.merchant.products, types: merchants.TYPES }));
app.put('/api/merchants/:id/brand', requireMerchant, (req, res) => {
  const r = merchants.setBrand(req.merchant, req.body || {});
  if (r.error) return res.status(400).json({ error: r.error });
  res.json({ ...merchants.publicInfo(req.merchant), styleNote: req.merchant.styleNote || '' });
});
// 上傳菜單照片：AI 辨識品項與價格並建議屬性，只回傳給店家確認，不直接上架
app.post('/api/merchants/:id/menu-photo', rateLimit, requireMerchant, upload.single('photo'), async (req, res) => {
  try {
    if (!req.file || !/^image\/(jpeg|png|webp|heic|heif)$/.test(req.file.mimetype)) return res.status(400).json({ error: '請上傳 JPG、PNG 或 WebP 格式的菜單照片' });
    const items = await readMenuPhoto(askGemini, { buffer: req.file.buffer, mimetype: req.file.mimetype, type: req.merchant.type });
    metrics.merchant('菜單照片辨識');
    res.json({ items });
  } catch (err) { console.error(err); res.status(500).json({ error: err.message.includes('菜單') ? err.message : '菜單辨識暫時無法使用，請稍後再試' }); }
});
app.post('/api/merchants/:id/products', requireMerchant, (req, res) => {
  const r = merchants.addProduct(req.merchant, req.body || {});
  if (r.error) return res.status(400).json({ error: r.error });
  res.json({ products: req.merchant.products });
});
app.put('/api/merchants/:id/products/:pid', requireMerchant, (req, res) => {
  const r = merchants.updateProduct(req.merchant, req.params.pid, req.body || {});
  if (r.error) return res.status(400).json({ error: r.error });
  res.json({ products: req.merchant.products });
});
app.delete('/api/merchants/:id/products/:pid', requireMerchant, (req, res) => {
  if (!merchants.deleteProduct(req.merchant, req.params.pid)) return res.status(404).json({ error: '找不到這個品項' });
  res.json({ products: req.merchant.products });
});

// ---------------------------------------------------------------------------
// /api/admin/stats — 業者後台統計（設定 ADMIN_TOKEN 後需以 ?token= 存取）
// ---------------------------------------------------------------------------
// 資料保存狀態：memory（未設定）、database（已連線）、error（設定了但連不上）
const dbStatus = { mode: 'memory', loaded: null };
app.get('/api/admin/stats', (req, res) => {
  if (process.env.ADMIN_TOKEN && req.query.token !== process.env.ADMIN_TOKEN) {
    return res.status(401).json({ error: '需要管理權杖' });
  }
  res.json({ ...metrics.snapshot(), merchants: merchants.count(), storage: dbStatus });
});

// ---------------------------------------------------------------------------
// /api/tarot/draw — 伺服器洗好整副牌並保存（不回傳牌面）
// /api/tarot/pick — 使用者選一張背面朝上的牌，伺服器才揭曉並鎖定
// ---------------------------------------------------------------------------
app.post('/api/tarot/draw', (req, res) => {
  const spreadKey = SPREADS[req.body.spread] ? req.body.spread : 'three';
  const deck = shuffleDeck();
  const drawId = sessions.draws.create({ spreadKey, deck, picked: [], cards: [] });
  res.json({ drawId, spread: SPREADS[spreadKey].label, positions: SPREADS[spreadKey].positions, deckSize: deck.length });
});

app.post('/api/tarot/pick', (req, res) => {
  const draw = sessions.draws.get(req.body.drawId);
  if (!draw) return res.status(400).json({ error: '這次的洗牌已經過期了，請重新抽牌。' });
  const result = pickCard(draw, Number(req.body.index));
  if (result.error) return res.status(400).json({ error: result.error });
  res.json(result);
});

// ---------------------------------------------------------------------------
// /api/tarot/compare — 對照示範：同一組牌交給「沒有核對機制」的 AI 解讀
// ---------------------------------------------------------------------------
app.post('/api/tarot/compare', rateLimit, async (req, res) => {
  try {
    const session = sessions.chats.get(req.body.sessionId);
    if (!session || !session.lockedCards) return res.status(400).json({ error: '這次的占卜已經過期了，請重新抽牌。' });
    if (!session.compare) {
      const base = await baselineTarotReading(askGemini, { spreadLabel: session.spreadLabel, question: session.question, cards: session.lockedCards });
      const drawn = session.lockedCards.map((c) => c.name);
      session.compare = {
        text: base.text,
        foreign: foreignCards(base.text, session.lockedCards),
        missing: drawn.filter((n) => !base.text.includes(n)),
      };
    }
    res.json(session.compare);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '對照解讀暫時無法產生，請稍後再試。' });
  }
});

// ---------------------------------------------------------------------------
// /api/reading — 塔羅、紫微、八字、星座、姓名學（皆為 JSON 請求）
// ---------------------------------------------------------------------------
app.post('/api/reading', rateLimit, async (req, res) => {
  try {
    const { method, question } = req.body;
    const style = STYLES[req.body.style] ? req.body.style : 'gentle';
    let userText = '';
    let chart = null;

    if (['tarot', 'bazi', 'ziwei', 'astro', 'compat', 'name'].includes(method)) metrics.reading(method);
    if (isCrisis(question, req.body.name)) {
      metrics.crisis(method);
      return res.json({ reading: CRISIS_MESSAGE, chart: null, sessionId: null, crisis: true });
    }

    if (method === 'tarot') {
      // 牌面一律採用伺服器抽出的結果，不接受前端傳來的牌
      const draw = sessions.draws.get(req.body.drawId);
      if (!draw) return res.status(400).json({ error: '找不到這次的抽牌紀錄，請重新抽牌。' });
      if (draw.cards.length !== (SPREADS[draw.spreadKey] || SPREADS.three).positions.length) {
        return res.status(400).json({ error: '還有牌沒選完喔。' });
      }
      const spreadLabel = (SPREADS[draw.spreadKey] || SPREADS.three).label;
      metrics.sensitive(sensitiveTopics(question));
      const result = await enhancedTarotReading(askGemini, { spreadLabel, question, cards: draw.cards, style });
      metrics.tarot(result.check);
      sessions.draws.delete(req.body.drawId);
      const structure = analyzeSpread(draw.cards);
      const sessionId = sessions.chats.create({
        lockedCards: draw.cards,
        spreadLabel,
        question,
        style,
        report: { method: 'tarot', question, spread: spreadLabel, cards: draw.cards, structure, check: result.check, reading: result.text },
        messages: [
          { role: 'user', content: `我用「${spreadLabel}」牌陣占卜，問題是：「${question || '近期整體運勢'}」` },
          { role: 'assistant', content: result.text },
        ],
      });
      return res.json({ reading: result.text, chart: { spread: spreadLabel, cards: draw.cards, structure }, check: result.check, sessionId });
    } else if (method === 'bazi') {
      const { name, gender, birthDate, birthTime, birthPlace } = req.body;
      const data = computeBaZi({ birthDate, birthTime, gender, birthPlace });
      chart = data;
      userText = `請幫「${name || '這位朋友'}」（${gender === 'male' ? '男性' : '女性'}）進行八字命理解讀。
出生資料：國曆 ${data.solarDate}（農曆 ${data.lunarDate}），生肖屬${data.shengxiao}，西洋星座為${data.xingzuo}。
${data.timeKnown ? '' : '（注意：使用者未提供確切出生時辰，時柱僅供參考，請在回覆中提醒此點。）'}
${data.birthPlace ? `（已依出生地「${data.birthPlace}」做真太陽時校正，時辰調整了 ${formatOffset(data.offsetMinutes)}）` : ''}

已排出的四柱（年柱/月柱/日柱/時柱）：
年柱：${data.pillars.year}（五行：${data.wuxing.year}，十神：${data.shishen.year}）
月柱：${data.pillars.month}（五行：${data.wuxing.month}，十神：${data.shishen.month}）
日柱：${data.pillars.day}（五行：${data.wuxing.day}，日主天干為 ${data.dayMaster}）
時柱：${data.pillars.time || '未知'}（五行：${data.wuxing.time || '未知'}${data.shishen.time ? `，十神：${data.shishen.time}` : ''}）

大運（每步約十年）：
${fmtDaYun(data.daYun)}

使用者想問的問題：「${question || '未特別設定問題，請綜合解讀個性、事業、感情、財運與健康'}」

請以八字命理師的身分，依照上述精確排出的四柱與十神五行資料進行分析，不要另外編造干支。`;
    } else if (method === 'ziwei') {
      const { name, gender, birthDate, birthTime, birthPlace } = req.body;
      const data = computeZiWei({ birthDate, birthTime, gender, birthPlace });
      chart = data;
      userText = `請幫「${name || '這位朋友'}」（${gender === 'male' ? '男性' : '女性'}）進行紫微斗數命盤解讀。
出生資料：國曆 ${data.solarDate}，農曆 ${data.lunarDate}，${data.timeRange || ''}${data.timeKnown ? '' : '（注意：使用者未提供確切出生時辰，本盤以中午12點暫代排出，命宮與各宮位僅供參考，請在回覆中提醒此點。）'}
${data.birthPlace ? `（已依出生地「${data.birthPlace}」做真太陽時校正，時辰調整了 ${formatOffset(data.offsetMinutes)}）` : ''}
西洋星座：${data.sign}　生肖：${data.zodiac}　五行局：${data.fiveElementsClass}
命宮主星：${data.soul}　身宮主星：${data.body}

十二宮完整排盤：
${fmtPalaces(data.palaces)}

使用者想問的問題：「${question || '未特別設定問題，請綜合解讀性格、事業、感情、財運與健康，並點出人生的大限重點'}」

請以紫微斗數命理師的身分，依照上述精確排出的宮位與星曜資料進行分析，不要另外編造星曜配置。`;
    } else if (method === 'astro') {
      const { name, gender, birthDate, birthTime } = req.body;
      const { parseBirth, s2t } = require('./lib/calendar');
      const { solar, lunar, timeKnown } = parseBirth(birthDate, birthTime);
      chart = { xingzuo: `${s2t(solar.getXingZuo())}座`, shengxiao: s2t(lunar.getYearShengXiao()), timeKnown };
      userText = `請幫「${name || '這位朋友'}」（${gender === 'male' ? '男性' : '女性'}）進行西洋占星解讀。
出生日期：${birthDate}${birthTime ? `，出生時間：${birthTime}` : '（未提供出生時間）'}
太陽星座：${chart.xingzuo}

${timeKnown ? '使用者有提供出生時間，你可以合理推測上升星座可能落在的範圍並說明這只是概略推估，並非精準星盤定位（因無出生地經緯度）。' : '使用者未提供出生時間，僅能以太陽星座進行解讀，請說明月亮／上升星座需要精確時間與地點才能定位。'}

使用者想問的問題：「${question || '未特別設定問題，請綜合解讀性格特質、感情觀、事業傾向與近期整體運勢'}」

請以西洋占星師的身分進行解讀。`;
    } else if (method === 'compat') {
      const { system, relation, personA, personB, question } = req.body;
      if (!personA || !personB || !personA.birthDate || !personB.birthDate) {
        return res.status(400).json({ error: '請填寫兩人的出生日期' });
      }
      const RELATION_LABELS = { love: '愛情／婚姻', work: '合作／事業夥伴', friend: '朋友', family: '家人' };
      const relationLabel = RELATION_LABELS[relation] || '關係';
      const labelA = personA.name || 'A';
      const labelB = personB.name || 'B';

      if (system === 'ziwei') {
        const dataA = computeZiWei(personA);
        const dataB = computeZiWei(personB);
        chart = { system: 'ziwei', personALabel: labelA, personBLabel: labelB, personA: dataA, personB: dataB };
        userText = `請幫「${labelA}」與「${labelB}」進行紫微斗數合盤分析，兩人關係為：${relationLabel}。

${ziweiPromptBlock(labelA, personA.gender, dataA)}

${ziweiPromptBlock(labelB, personB.gender, dataB)}

使用者想問的問題：「${question || `未特別設定問題，請綜合分析兩人個性契合度、相處模式、優缺點與互動建議`}」

請以紫微斗數合盤老師的身分，比較兩人命盤特質的異同、互補與磨合之處，並針對「${relationLabel}」關係給出具體、有畫面感、可行動的建議，不要另外編造星曜配置。`;
      } else {
        const dataA = computeBaZi(personA);
        const dataB = computeBaZi(personB);
        chart = { system: 'bazi', personALabel: labelA, personBLabel: labelB, personA: dataA, personB: dataB };
        userText = `請幫「${labelA}」與「${labelB}」進行八字合盤分析，兩人關係為：${relationLabel}。

${baziPromptBlock(labelA, personA.gender, dataA)}

${baziPromptBlock(labelB, personB.gender, dataB)}

使用者想問的問題：「${question || `未特別設定問題，請綜合分析兩人個性契合度、相處模式、優缺點與互動建議`}」

請以八字合盤老師的身分，比較兩人四柱五行、十神的生剋與互補之處，並針對「${relationLabel}」關係給出具體、有畫面感、可行動的建議，不要另外編造干支。`;
      }
    } else if (method === 'name') {
      const { surname, givenName, gender, birthDate } = req.body;
      chart = { surname, givenName };
      userText = `請幫「${surname || ''}${givenName || ''}」（${gender === 'male' ? '男性' : '女性'}）進行姓名學解讀。
${birthDate ? `出生日期：${birthDate}（可作為輔助參考）` : ''}

注意：系統並未提供康熙字典精確筆畫資料庫，請不要聲稱做出精確的「五格剖象」筆畫分析或編造具體筆畫數字。請改以：
1. 姓名用字本身的字義、部首意象與五行聯想
2. 字音、聲調唸起來給人的感受
3. 整體姓名給人的第一印象與可能呼應的性格特質
進行質性、趣味性的姓名學解讀，並誠實說明這是簡化版的娛樂性解讀。

使用者想問的問題：「${question || '未特別設定問題，請綜合解讀姓名給人的印象、可能呼應的個性與整體運勢建議'}」`;
    } else {
      return res.status(400).json({ error: '未知的占卜方式' });
    }

    const messages = [{ role: 'user', content: userText + sensitiveNote(question) }];
    const result = await askGemini({ system: withStyle(PERSONA, style), messages });

    messages.push({ role: 'assistant', content: result.text });
    const sessionId = sessions.chats.create({ messages, style, report: { method, question, chart, reading: result.text } });

    res.json({ reading: result.text, chart, sessionId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '占卜過程發生了一點意外，請稍後再試一次。' });
  }
});

// ---------------------------------------------------------------------------
// /api/face — 面相／手相（可選擇上傳照片，走 multipart/form-data）
// ---------------------------------------------------------------------------
app.post('/api/face', rateLimit, upload.single('photo'), async (req, res) => {
  try {
    const { gender, question, description } = req.body;
    const style = STYLES[req.body.style] ? req.body.style : 'gentle';
    metrics.reading('face');
    if (isCrisis(question, description)) {
      metrics.crisis('face');
      return res.json({ reading: CRISIS_MESSAGE, chart: null, sessionId: null, crisis: true });
    }
    const who = gender === 'male' ? '男性' : gender === 'female' ? '女性' : '這位朋友';

    const introText = `請幫這位「${who}」進行面相／手相風格的趣味解讀。
使用時請務必遵守：不做醫療診斷、不做智力或道德的武斷評價、不涉及種族或民族刻板印象，僅作為個性特質與運勢的趣味詮釋。

使用者想問的問題：「${question || '未特別設定問題，請綜合解讀給人的第一印象、個性特質與整體運勢建議'}」`;

    let content;
    if (req.file) {
      const base64 = req.file.buffer.toString('base64');
      content = [
        { type: 'image', source: { type: 'base64', media_type: req.file.mimetype, data: base64 } },
        { type: 'text', text: `${introText}\n\n請直接根據這張照片中的五官、臉型、氣色（若有手部也可一併觀察手相紋路）進行解讀。` },
      ];
    } else {
      content = `${introText}\n\n使用者自行描述的五官／手相特徵如下：\n${description || '（使用者沒有特別描述，請以一般性、鼓勵性的方式回覆，並邀請對方之後補充更多細節）'}`;
    }

    const messages = [{ role: 'user', content }];
    const result = await askGemini({ system: withStyle(PERSONA, style), messages });

    // 若是圖片訊息，之後接續聊天時改用純文字摘要，避免每次都重送整張圖片
    const seedUserText = req.file
      ? `[已於本回合分析過一張面相／手相照片，重點如下——請延續此上下文回答後續問題]\n${introText}`
      : introText;
    const seed = [
      { role: 'user', content: seedUserText },
      { role: 'assistant', content: result.text },
    ];

    const sessionId = sessions.chats.create({ messages: seed, style });
    res.json({ reading: result.text, chart: { hasPhoto: !!req.file }, sessionId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '占卜過程發生了一點意外，請稍後再試一次。' });
  }
});

// ---------------------------------------------------------------------------
// /api/chat — 針對某次解讀的延伸追問（無狀態，前端每次帶完整歷史）
// ---------------------------------------------------------------------------
app.post('/api/chat', rateLimit, async (req, res) => {
  try {
    const { sessionId, message } = req.body;
    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: '請輸入想追問的內容' });
    }
    if (message.length > 1000) return res.status(400).json({ error: '訊息太長了，請精簡到 1000 字以內' });
    const session = sessions.chats.get(sessionId);
    if (!session) return res.status(400).json({ error: '這次的對話已經過期了，請重新占卜一次。' });

    const result = await enhancedChat(askGemini, session, message.trim());
    if (result.crisis) metrics.crisis('chat'); else metrics.chat(result);
    if (!result.crisis) {
      session.messages.push({ role: 'user', content: message.trim() });
      session.messages.push({ role: 'assistant', content: result.reply });
    }
    res.json({ reply: result.reply, crisis: !!result.crisis });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '占卜師暫時斷線了，請稍後再試一次。' });
  }
});

// 有設定資料庫時，先載回店家與報告再開始服務；載入失敗仍以記憶體模式啟動
const db = require('./lib/db');
(async () => {
  if (db.enabled()) {
    try {
      const [m, r] = await Promise.all([merchants.load(), reports.load(), accounts.load()]);
      dbStatus.mode = 'database'; dbStatus.loaded = { merchants: m, reports: r };
      console.log(`資料庫已連線：載回 ${m} 家店家、${r} 份報告`);
    } catch (e) { dbStatus.mode = 'error'; console.error('資料庫連線失敗，改用記憶體模式：', e.message); }
  } else {
    console.log('未設定 DATABASE_URL：店家與報告只存在記憶體，重啟後清除');
  }
  app.listen(PORT, () => {
    console.log(`星曆算命網站已啟動： http://localhost:${PORT}`);
  });
})();
