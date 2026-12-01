// 菜單照片辨識：AI 讀出品名與價格並建議能量屬性，程式整理格式後交給店家確認，確認前不會上架
const { ELEMENTS } = require('./brand');

const MAX_ITEMS = 60;

function prompt(type) {
  return `這是一張${type || '店家'}的菜單照片。請列出照片中「看得到」的每一個品項，不要自行補上照片裡沒有的品項。
每個品項請輸出：
- name：品名，照抄菜單文字（最多 30 字）；同一品項有多種尺寸時，以「品名（尺寸）」分成多筆
- price：價格整數（新台幣）；看不清楚或沒有標價時填 null
- element：依品項給人的感覺，從「火、水、風、土、星」選一個：火＝熱情行動（辣、濃烈、碳烤、果香酸甜）、水＝情感關係（溫潤、奶香、湯品、療癒）、風＝思考決斷（清爽、茶香、輕食、提神）、土＝穩定踏實（經典、主食、穀物、家常）、星＝直覺與轉變（特調、限定、甜點、驚喜）
- mood：兩個描述品項特色的詞，用頓號分隔，例如「清爽、提神」

只輸出 JSON：{"items":[{"name":"","price":0,"element":"","mood":""}]}。照片不是菜單時輸出 {"items":[]}。`;
}

function parse(text) {
  let d;
  try { d = JSON.parse(String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')); } catch { return null; }
  const list = Array.isArray(d) ? d : d && Array.isArray(d.items) ? d.items : null;
  if (!list) return null;
  const seen = new Set();
  const items = [];
  for (const it of list) {
    const name = String(it?.name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 30);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const n = Math.round(Number(String(it.price ?? '').replace(/[^\d.]/g, '')));
    const price = Number.isFinite(n) && n >= 1 && n <= 99999 ? n : null;
    const element = ELEMENTS.includes(it.element) ? it.element : '星';
    const mood = String(it.mood ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
    items.push({ name, price, element, mood });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

async function readMenuPhoto(ask, { buffer, mimetype, type }) {
  const messages = [{ role: 'user', content: [
    { type: 'image', source: { type: 'base64', media_type: mimetype, data: buffer.toString('base64') } },
    { type: 'text', text: prompt(type) },
  ] }];
  for (let i = 0; i < 2; i += 1) {
    const r = await ask({ system: '你是協助店家整理菜單的助理，只根據照片內容輸出資料。', messages, json: true, maxTokens: 4000 });
    const items = parse(r.text);
    if (items) return items;
  }
  throw new Error('菜單辨識失敗，請換一張較清楚的照片再試一次');
}

module.exports = { readMenuPhoto, parse };
