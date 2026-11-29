// 不需要 API 金鑰的邏輯測試：以假的 AI 回覆檢查核對、重試與安全機制
// 執行：npm test
const test = require('node:test');
const assert = require('node:assert');
const { drawCards, validateReading, enhancedTarotReading, keywordsOf } = require('../lib/tarot');
const { enhancedChat } = require('../lib/chat');
const { isCrisis, sensitiveTopics } = require('../lib/safety');

const cards = drawCards('three');
const goodJson = () => JSON.stringify({
  cards: cards.map((c) => ({
    position: c.position, name: c.name, orientation: c.reversed ? '逆位' : '正位',
    keywords: [keywordsOf(c.meaning)[0]], interpretation: `《${c.name}》的解說`,
  })),
  summary: '綜合解讀', advice: ['建議一'],
});

test('抽牌不重複，且數量符合牌陣', () => {
  for (let i = 0; i < 200; i += 1) {
    const c = drawCards('celtic');
    assert.strictEqual(c.length, 10);
    assert.strictEqual(new Set(c.map((x) => x.name)).size, 10);
  }
});

test('正確的解讀通過核對', () => {
  assert.ok(validateReading(goodJson(), cards).ok);
});

test('正逆位寫錯、換牌、捏造關鍵字都會被抓到', () => {
  const d = JSON.parse(goodJson());
  d.cards[0].orientation = d.cards[0].orientation === '正位' ? '逆位' : '正位';
  d.cards[1].name = cards[1].name === '世界' ? '愚者' : '世界';
  d.cards[2].keywords = ['保證成功'];
  const v = validateReading(JSON.stringify(d), cards);
  assert.ok(!v.ok);
  assert.strictEqual(v.errors.length >= 3, true);
});

test('第一次錯誤會重試，第二次正確就採用', async () => {
  let n = 0;
  const ask = async () => ({ text: n++ === 0 ? '{"cards":[]}' : goodJson() });
  const r = await enhancedTarotReading(ask, { spreadLabel: '三張牌', question: 'Q', cards });
  assert.strictEqual(r.check.passed, true);
  assert.strictEqual(r.check.attempts, 2);
  assert.match(r.text, /依據：/);
});

test('兩次都錯就改顯示固定牌義', async () => {
  const ask = async () => ({ text: 'not json' });
  const r = await enhancedTarotReading(ask, { spreadLabel: '三張牌', question: 'Q', cards });
  assert.strictEqual(r.check.fallback, true);
  assert.ok(r.text.includes(cards[0].meaning));
});

test('追問時提到沒抽到的牌會重試，仍錯就婉拒', async () => {
  const other = ['愚者', '世界', '太陽'].find((n) => !cards.some((c) => c.name === n));
  const ask = async () => ({ text: `其實是《${other}》喔` });
  const r = await enhancedChat(ask, { messages: [], lockedCards: cards }, '幫我換一張');
  assert.strictEqual(r.retried, true);
  assert.match(r.reply, /牌面已經固定/);
});

test('自傷訊息不呼叫 AI，直接提供求助資訊', async () => {
  let called = false;
  const r = await enhancedChat(async () => { called = true; return { text: '' }; }, { messages: [] }, '我不想活了');
  assert.strictEqual(called, false);
  assert.match(r.reply, /1925/);
  assert.ok(isCrisis('最近覺得活著好累'));
  assert.ok(!isCrisis('這學期的專題會順利嗎'));
});

test('健康、投資、法律問題會被標記', () => {
  assert.deepStrictEqual(sensitiveTopics('這支股票明天會漲嗎'), ['投資理財']);
  assert.deepStrictEqual(sensitiveTopics('我要不要停藥'), ['健康或用藥']);
  assert.deepStrictEqual(sensitiveTopics('我想跟他告白'), []);
});

test('選牌：伺服器洗牌後依使用者選的位置揭曉，不能重複選或超選', () => {
  const { shuffleDeck, pickCard } = require('../lib/tarot');
  const draw = { spreadKey: 'three', deck: shuffleDeck(), picked: [], cards: [] };
  assert.strictEqual(draw.deck.length, 78);
  assert.strictEqual(new Set(draw.deck.map((d) => d.card.name)).size, 78);
  const r1 = pickCard(draw, 10);
  assert.strictEqual(r1.card.name, draw.deck[10].card.name);
  assert.strictEqual(r1.card.position, '過去');
  assert.ok(pickCard(draw, 10).error);
  assert.ok(pickCard(draw, 999).error);
  pickCard(draw, 20);
  assert.strictEqual(pickCard(draw, 30).done, true);
  assert.ok(pickCard(draw, 40).error);
});

test('依問題推薦牌陣', () => {
  const { recommendSpread } = require('../public/data/tarot.js');
  assert.strictEqual(recommendSpread('').key, 'single');
  assert.strictEqual(recommendSpread('實習要選 A 公司還是 B 公司？').key, 'choice');
  assert.strictEqual(recommendSpread('他對我有沒有感覺？').key, 'relationship');
  assert.strictEqual(recommendSpread('今天要注意什麼？').key, 'single');
  assert.strictEqual(recommendSpread('我對人生方向很迷惘').key, 'celtic');
  assert.strictEqual(recommendSpread('這學期的專題會順利嗎？').key, 'three');
});

test('牌陣結構分析由程式計算', () => {
  const { analyzeSpread } = require('../lib/tarot');
  const cups = (rank, reversed) => ({ arcana: 'minor', suit: '聖杯', rank, reversed });
  const r = analyzeSpread([cups('2', false), cups('5', true), cups('10', true)]);
  assert.ok(r.facts.some((f) => f.includes('聖杯牌出現 3 張')));
  assert.ok(r.facts.some((f) => f.includes('逆位有 2／3')));
  assert.ok(r.facts.some((f) => f.includes('全部都是小阿爾克那')));
  const r2 = analyzeSpread([cups('5', false), { arcana: 'minor', suit: '寶劍', rank: '5', reversed: false }, { arcana: 'major', reversed: false }]);
  assert.ok(r2.facts.some((f) => f.includes('「5」出現 2 次')));
});

test('風格只加在提示詞後面，規則保留', () => {
  const { PERSONA, withStyle } = require('../lib/prompts');
  const s = withStyle(PERSONA, 'direct');
  assert.ok(s.startsWith(PERSONA));
  assert.match(s, /直白犀利/);
  assert.match(withStyle(PERSONA, 'unknown'), /溫柔療癒/);
});
