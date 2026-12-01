// 店家方案：飲料店或餐廳自行建立店家、管理品項與價格，取得專屬網址
// 管理金鑰只保存雜湊值；設定 DATABASE_URL 時寫入資料庫，否則只存在記憶體
const crypto = require('crypto');
const db = require('./db');
const { ELEMENTS } = require('./brand');

const MAX_MERCHANTS = 200;
const MAX_PRODUCTS = 60;
const TYPES = ['飲料店', '餐廳', '咖啡廳', '甜點店', '其他'];
const merchants = new Map();
const persist = (m) => db.save('merchant', m.id, m);
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function clean(str, max) { return String(str ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max); }

function sanitizeProduct(input) {
  const name = clean(input.name, 30);
  const price = Math.round(Number(input.price));
  const element = ELEMENTS.includes(input.element) ? input.element : '星';
  const mood = clean(input.mood, 40);
  if (!name) return { error: '請輸入品項名稱' };
  if (!Number.isFinite(price) || price < 1 || price > 99999) return { error: '價格需為 1 到 99999 的整數' };
  return { product: { name, price, element, mood } };
}

module.exports = {
  TYPES,
  async load() {
    for (const m of await db.loadAll('merchant')) merchants.set(m.id, m);
    return merchants.size;
  },
  create({ name, type }) {
    const n = clean(name, 30);
    if (!n) return { error: '請輸入店名' };
    if (merchants.size >= MAX_MERCHANTS) return { error: '展示版店家數量已達上限' };
    const id = crypto.randomBytes(6).toString('base64url');
    const key = crypto.randomBytes(18).toString('base64url');
    const m = { id, name: n, type: TYPES.includes(type) ? type : '其他', keyHash: hash(key), products: [], seq: 0, createdAt: Date.now() };
    merchants.set(id, m);
    persist(m);
    return { id, key };
  },
  auth(id, key) {
    const m = merchants.get(String(id || ''));
    if (!m || !key) return null;
    const a = Buffer.from(m.keyHash, 'hex');
    const b = Buffer.from(hash(key), 'hex');
    return crypto.timingSafeEqual(a, b) ? m : null;
  },
  count() { return merchants.size; },
  setPlan(m, plan) { m.plan = plan; persist(m); },
  get(id) { return merchants.get(String(id || '')) || null; },
  publicInfo(m) { return { id: m.id, name: m.name, type: m.type, productCount: m.products.length, logo: m.logo || null, color: m.color || null }; },
  catalog(m) { return { name: m.name, products: m.products, styleNote: m.styleNote || '' }; },
  // 店家品牌：Logo（圖片 data URL，上限約 300KB）、主色、風格描述（選填）
  setBrand(m, { logo, color, styleNote }) {
    if (logo !== undefined) {
      if (logo && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(String(logo))) return { error: 'Logo 請使用 PNG、JPG 或 WebP 圖片' };
      if (logo && String(logo).length > 400000) return { error: 'Logo 檔案太大，請換一張較小的圖片' };
      m.logo = logo || null;
    }
    if (color !== undefined) {
      if (color && !/^#[0-9a-fA-F]{6}$/.test(String(color))) return { error: '顏色格式錯誤' };
      m.color = color || null;
    }
    if (styleNote !== undefined) m.styleNote = clean(styleNote, 60);
    persist(m);
    return { ok: true };
  },
  addProduct(m, input) {
    if (m.products.length >= MAX_PRODUCTS) return { error: `品項最多 ${MAX_PRODUCTS} 項` };
    const s = sanitizeProduct(input);
    if (s.error) return s;
    m.seq += 1;
    const product = { id: `P${String(m.seq).padStart(3, '0')}`, ...s.product };
    m.products.push(product);
    persist(m);
    return { product };
  },
  updateProduct(m, pid, input) {
    const i = m.products.findIndex((p) => p.id === pid);
    if (i < 0) return { error: '找不到這個品項' };
    const s = sanitizeProduct(input);
    if (s.error) return s;
    m.products[i] = { id: pid, ...s.product };
    persist(m);
    return { product: m.products[i] };
  },
  deleteProduct(m, pid) {
    const before = m.products.length;
    m.products = m.products.filter((p) => p.id !== pid);
    if (before !== m.products.length) persist(m);
    return before !== m.products.length;
  },
};
