// 品牌互動行銷：依抽到的牌從店家菜單推薦品項，程式核對品項與價格，不符重寫，仍失敗改用規則推薦
// catalog = { name, products: [{ id, name, price, element, mood }] }，預設為虛構示範品牌「星曆茶飲」
const { BRAND } = require('../public/data/brand.js');
const { PERSONA } = require('./prompts');
const { foreignCards } = require('./tarot');

const SUIT_ELEMENT = { 權杖: '火', 聖杯: '水', 寶劍: '風', 錢幣: '土' };
const ELEMENTS = ['火', '水', '風', '土', '星'];

function catalogLines(catalog) {
  return catalog.products.map((p) => `- ${p.id}｜${p.name}｜NT$${p.price}｜${p.element}｜${p.mood}`).join('\n');
}

function prompt(catalog, question, cards) {
  return `你是「${catalog.name}」的品牌占卜師。請依照使用者抽到的牌，從菜單中推薦一項「今日幸運品項」。
使用者的問題：「${question || '近期整體運勢'}」
抽到的牌：
${cards.map((c) => `- ${c.position}：《${c.name}》（${c.reversed ? '逆位' : '正位'}）牌義：${c.meaning}`).join('\n')}

${catalog.styleNote ? `店家希望的風格：「${catalog.styleNote}」。推薦理由的語氣請貼近這個風格，但仍以牌義為依據。\n\n` : ''}菜單（只能從這裡選，編號、品名、價格必須完全一致；第四欄是品項的能量屬性：火＝熱情行動、水＝情感關係、風＝思考決斷、土＝穩定踏實、星＝直覺與轉變）：
${catalogLines(catalog)}

請只輸出 JSON：{"product_id":"編號","name":"品名","price":價格數字,"card":"作為依據的牌名（不含書名號）","reason":"60 到 100 字，說明這張牌和這個品項的連結，牌名用《》標示"}`;
}

function validate(text, cards, catalog = BRAND) {
  const byId = new Map(catalog.products.map((p) => [p.id, p]));
  let d;
  try { d = JSON.parse(String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')); } catch { return { ok: false, errors: ['輸出不是合法的 JSON'] }; }
  const errors = [];
  const p = byId.get(d.product_id);
  if (!p) errors.push(`商品編號「${d.product_id}」不存在`);
  else {
    if (d.name !== p.name) errors.push(`商品名稱應為「${p.name}」，卻寫成「${d.name}」`);
    if (Number(d.price) !== p.price) errors.push(`${p.name}的價格應為 NT$${p.price}，卻寫成「${d.price}」`);
  }
  const card = String(d.card || '').replace(/[《》]/g, '');
  if (!cards.some((c) => c.name === card)) errors.push(`依據的牌「${card}」沒有抽到`);
  if (!String(d.reason || '').trim()) errors.push('缺少推薦理由');
  foreignCards(d.reason || '', cards).forEach((n) => errors.push(`理由提到了沒有抽到的《${n}》`));
  return { ok: !errors.length, errors, data: d };
}

// 規則推薦：依花色元素最多者選品項；全為大牌時選「星」；店家沒有該屬性的品項時選第一項
function ruleBased(cards, catalog = BRAND) {
  const count = {};
  cards.forEach((c) => { const e = c.arcana === 'minor' ? SUIT_ELEMENT[c.suit] : '星'; count[e] = (count[e] || 0) + 1; });
  const order = Object.entries(count).sort((a, b) => b[1] - a[1]).map(([e]) => e);
  const element = order.find((e) => catalog.products.some((x) => x.element === e)) || order[0];
  const card = cards.find((c) => (c.arcana === 'minor' ? SUIT_ELEMENT[c.suit] : '星') === element) || cards[0];
  const p = catalog.products.find((x) => x.element === element) || catalog.products[0];
  return { product_id: p.id, name: p.name, price: p.price, card: card.name, reason: `這次的牌以「${element}」的能量為主，依店家規則推薦${p.name}${p.mood ? `（${p.mood}）` : ''}。` };
}

async function recommendDrink(ask, { question, cards, catalog = BRAND }) {
  if (!catalog.products.length) throw new Error('這家店還沒有上架品項');
  const byId = new Map(catalog.products.map((p) => [p.id, p]));
  const messages = [{ role: 'user', content: prompt(catalog, question, cards) }];
  const rejected = [];
  for (let i = 0; i < 2; i += 1) {
    const r = await ask({ system: PERSONA, messages, json: true, maxTokens: 800 });
    const v = validate(r.text, cards, catalog);
    if (v.ok) return { ...v.data, product: byId.get(v.data.product_id), status: i === 0 ? 'firstPass' : 'fixed', rejected };
    rejected.push(v.errors);
    messages.push({ role: 'assistant', content: r.text }, { role: 'user', content: `上一份推薦沒有通過核對：${v.errors.join('；')}。請只從菜單中選擇，重新輸出 JSON。` });
  }
  const fb = ruleBased(cards, catalog);
  return { ...fb, product: byId.get(fb.product_id), status: 'fallback', rejected };
}

module.exports = { recommendDrink, validate, ruleBased, BRAND, ELEMENTS };
