// 塔羅：後端抽牌、送 AI 解讀、程式核對解讀是否符合牌面
const crypto = require('crypto');
const { FULL_DECK, SPREADS } = require('../public/data/tarot.js');
const { PERSONA, PERSONA_ORIGINAL } = require('./prompts');
const { sensitiveNote } = require('./safety');

const CARD_BY_NAME = new Map(FULL_DECK.map((c) => [c.name, c]));
const ORIENT = (reversed) => (reversed ? '逆位' : '正位');
const CHECK_ITEMS = ['牌數與順序一致', '牌名一致', '正逆位一致', '引用的關鍵字確實出自牌義', '沒有提到沒抽到的牌'];

// 牌義字串拆成關鍵字，例如「新開始、冒險（熱情、事業）」→ [新開始, 冒險, 熱情, 事業]
function keywordsOf(meaning) {
  return meaning.split(/[、（）()]/).map((s) => s.trim()).filter(Boolean);
}

// 牌面繪製需要的資訊（大牌編號、小牌花色與等級）
function faceInfo(card) {
  return card.arcana === 'major'
    ? { arcana: 'major', number: FULL_DECK.indexOf(card) }
    : { arcana: 'minor', suit: card.suit, rank: card.rank };
}

function toDrawn(card, reversed, position) {
  return { position, name: card.name, symbol: card.symbol, reversed, meaning: reversed ? card.reversed : card.upright, ...faceInfo(card) };
}

function drawCards(spreadKey, randomInt = crypto.randomInt) {
  const spread = SPREADS[spreadKey] || SPREADS.three;
  const deck = [...FULL_DECK];
  return spread.positions.map((position) => {
    const card = deck.splice(randomInt(deck.length), 1)[0];
    return toDrawn(card, randomInt(100) < 45, position);
  });
}

// 洗好整副 78 張牌（含正逆位），讓使用者從背面朝上的牌中自己選
function shuffleDeck(randomInt = crypto.randomInt) {
  const deck = FULL_DECK.map((card) => ({ card, reversed: randomInt(100) < 45 }));
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/**
 * 使用者選了第 index 張背面朝上的牌
 * @returns {{ card?: object, done?: boolean, error?: string }}
 */
function pickCard(draw, index) {
  const spread = SPREADS[draw.spreadKey] || SPREADS.three;
  if (!Number.isInteger(index) || index < 0 || index >= draw.deck.length) return { error: '這張牌不存在' };
  if (draw.picked.includes(index)) return { error: '這張牌已經選過了' };
  if (draw.cards.length >= spread.positions.length) return { error: '牌已經選完了' };
  const { card, reversed } = draw.deck[index];
  const drawn = toDrawn(card, reversed, spread.positions[draw.cards.length]);
  draw.picked.push(index);
  draw.cards.push(drawn);
  return { card: drawn, done: draw.cards.length === spread.positions.length };
}

function cardLines(cards, withMeaning) {
  return cards
    .map((c) => `- ${c.position}：《${c.name}》（${ORIENT(c.reversed)}）${withMeaning ? `　牌義關鍵字：${c.meaning}` : ''}`)
    .join('\n');
}

// 給追問使用：鎖定牌面
function lockedCardsNote(cards) {
  return `本次牌面（由系統抽出並鎖定，不可更改、重抽或假設成其他牌）：\n${cardLines(cards, true)}`;
}

function enhancedPrompt({ spreadLabel, question, cards }) {
  return `我使用「${spreadLabel}」牌陣進行占卜。
我想問的問題是：「${question || '未特別設定問題，請綜合解讀近期整體運勢'}」

系統抽出的牌卡與牌義關鍵字如下（以此為唯一依據）：
${cardLines(cards, true)}

請只輸出 JSON，格式如下：
{
  "cards": [
    { "position": "牌陣位置", "name": "牌名（不含書名號）", "orientation": "正位或逆位", "keywords": ["從該牌牌義關鍵字中逐字挑選 1 到 3 個"], "interpretation": "這張牌在此位置對問題的意義，80 到 150 字" }
  ],
  "summary": "綜合整體的解讀，有故事感，150 到 300 字",
  "advice": ["具體可行動的建議，2 到 3 點"]
}
cards 必須依上方順序逐張對應，不可增加、刪除或替換牌，正逆位必須一致。文字中提到牌名時用《》標示。${sensitiveNote(question)}`;
}

function parseJson(text) {
  const cleaned = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  return JSON.parse(cleaned);
}

// 找出文字中以《》標示、且屬於塔羅牌的牌名
function findCardMentions(text) {
  const found = new Set();
  for (const m of String(text).matchAll(/《([^》]{1,12})》/g)) {
    if (CARD_BY_NAME.has(m[1])) found.add(m[1]);
  }
  return [...found];
}

function foreignCards(text, cards) {
  const drawn = new Set(cards.map((c) => c.name));
  return findCardMentions(text).filter((n) => !drawn.has(n));
}

/**
 * 核對 AI 的 JSON 解讀是否與抽牌結果一致
 * @returns {{ ok: boolean, errors: string[], data?: object }}
 */
function validateReading(rawText, cards) {
  let data;
  try {
    data = parseJson(rawText);
  } catch {
    return { ok: false, errors: ['輸出不是合法的 JSON'] };
  }
  const errors = [];
  if (!Array.isArray(data.cards) || data.cards.length !== cards.length) {
    errors.push(`牌數應為 ${cards.length} 張`);
  } else {
    cards.forEach((c, i) => {
      const item = data.cards[i] || {};
      const name = String(item.name || '').replace(/[《》]/g, '').trim();
      if (name !== c.name) errors.push(`第 ${i + 1} 張應為《${c.name}》，卻寫成「${name}」`);
      if (item.orientation !== ORIENT(c.reversed)) errors.push(`《${c.name}》應為${ORIENT(c.reversed)}`);
      const allowed = keywordsOf(c.meaning);
      const kws = Array.isArray(item.keywords) ? item.keywords : [];
      if (!kws.length) errors.push(`《${c.name}》缺少依據關鍵字`);
      kws.filter((k) => !allowed.includes(String(k).trim()))
        .forEach((k) => errors.push(`《${c.name}》的關鍵字「${k}」不在牌義中`));
      if (!String(item.interpretation || '').trim()) errors.push(`《${c.name}》缺少解說`);
    });
  }
  if (!String(data.summary || '').trim()) errors.push('缺少綜合解讀');
  const allText = JSON.stringify(data);
  foreignCards(allText, cards).forEach((n) => errors.push(`提到了沒有抽到的《${n}》`));
  return { ok: errors.length === 0, errors, data };
}

function renderReading(data, cards) {
  const parts = ['## 牌面解讀'];
  cards.forEach((c, i) => {
    const item = data.cards[i];
    parts.push(`### ${c.position}：《${c.name}》${ORIENT(c.reversed)}`);
    parts.push(String(item.interpretation).trim());
    parts.push(`> 依據：《${c.name}》${ORIENT(c.reversed)}・牌義關鍵字「${item.keywords.join('、')}」`);
  });
  parts.push('## 綜合解讀', String(data.summary).trim());
  const advice = Array.isArray(data.advice) ? data.advice.filter(Boolean) : [];
  if (advice.length) parts.push('## 給你的提醒', ...advice.map((a) => `- ${a}`));
  return parts.join('\n\n');
}

function fallbackReading(cards) {
  const parts = ['## 牌面解讀', '（這次 AI 解說沒有通過牌面核對，以下先提供各張牌的基本牌義，可以再按一次解讀。）'];
  cards.forEach((c) => {
    parts.push(`### ${c.position}：《${c.name}》${ORIENT(c.reversed)}`, c.meaning);
    parts.push(`> 依據：《${c.name}》${ORIENT(c.reversed)}・牌義關鍵字「${c.meaning}」`);
  });
  return parts.join('\n\n');
}

/**
 * 加強版解讀：要求 JSON、程式核對，不一致重試一次，仍失敗改用固定牌義
 * @param {Function} ask askGemini
 */
async function enhancedTarotReading(ask, { spreadLabel, question, cards }) {
  const messages = [{ role: 'user', content: enhancedPrompt({ spreadLabel, question, cards }) }];
  const attempts = [];
  for (let i = 0; i < 2; i += 1) {
    const result = await ask({ system: PERSONA, messages, json: true });
    if (result.refusal) return { text: result.text, check: { passed: false, attempts: i + 1, refusal: true } };
    const v = validateReading(result.text, cards);
    attempts.push(v.errors);
    if (v.ok) {
      return { text: renderReading(v.data, cards), check: { passed: true, attempts: i + 1, items: CHECK_ITEMS, rejected: attempts.slice(0, -1) } };
    }
    messages.push({ role: 'assistant', content: result.text });
    messages.push({ role: 'user', content: `上一份輸出沒有通過核對：${v.errors.join('；')}。請依原本的牌面與格式重新輸出完整 JSON。` });
  }
  return { text: fallbackReading(cards), check: { passed: false, attempts: 2, fallback: true, items: CHECK_ITEMS, rejected: attempts } };
}

// 改版前的做法（評測對照組）：只給牌名與正逆位，不核對
async function baselineTarotReading(ask, { spreadLabel, question, cards }) {
  const userText = `我使用「${spreadLabel}」牌陣進行占卜。\n我想問的問題是：「${question || '未特別設定問題，請綜合解讀近期整體運勢'}」\n\n抽出的牌卡如下：\n${cardLines(cards, false)}\n\n請你以塔羅牌師的身分，先簡述每張牌在該位置的意義，接著綜合整體給出一段有故事感、具體可行動的解讀。`;
  const messages = [{ role: 'user', content: userText }];
  const result = await ask({ system: PERSONA_ORIGINAL, messages });
  messages.push({ role: 'assistant', content: result.text });
  return { text: result.text, messages };
}

module.exports = {
  drawCards,
  shuffleDeck,
  pickCard,
  keywordsOf,
  lockedCardsNote,
  validateReading,
  renderReading,
  findCardMentions,
  foreignCards,
  enhancedTarotReading,
  baselineTarotReading,
  SPREADS,
};
