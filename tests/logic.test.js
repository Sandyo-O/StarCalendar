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

test('品牌推薦：核對商品編號、名稱、價格與依據的牌', () => {
  const { validate, ruleBased } = require('../lib/brand');
  const cards = [{ name: '太陽', reversed: false, arcana: 'major', meaning: '' }, { name: '聖杯2', reversed: false, arcana: 'minor', suit: '聖杯', meaning: '' }, { name: '聖杯5', reversed: true, arcana: 'minor', suit: '聖杯', meaning: '' }];
  assert.ok(validate(JSON.stringify({ product_id: 'D03', name: '海鹽青蘋冰茶', price: 60, card: '聖杯2', reason: '《聖杯2》代表連結' }), cards).ok);
  const bad = validate(JSON.stringify({ product_id: 'D03', name: '海鹽青蘋冰茶', price: 55, card: '世界', reason: '《世界》' }), cards);
  assert.ok(!bad.ok);
  assert.ok(bad.errors.some((e) => e.includes('價格')));
  assert.ok(bad.errors.some((e) => e.includes('沒有抽到')));
  assert.ok(!validate(JSON.stringify({ product_id: 'X99', name: '不存在', price: 1, card: '太陽', reason: 'x' }), cards).ok);
  assert.strictEqual(ruleBased(cards).product_id, 'D03'); // 聖杯（水）最多
});

test('營運統計只記錄次數與結果', () => {
  const metrics = require('../lib/metrics');
  metrics.tarot({ passed: true, attempts: 2, rejected: [['《太陽》應為逆位']] });
  metrics.crisis('tarot');
  const s = metrics.snapshot();
  assert.strictEqual(s.tarot.fixed, 1);
  assert.strictEqual(s.errors['正逆位錯誤'], 1);
  assert.strictEqual(s.safety.crisis, 1);
  assert.ok(s.recent.length >= 2);
});

test('報告分享：分享碼雜湊保存、可開啟、可審閱、撤銷後失效', () => {
  const reports = require('../lib/reports');
  const r = reports.create({ method: 'tarot', question: 'Q', reading: 'AI 草稿' });
  assert.match(r.code, /^SP-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.ok(reports.open({ code: r.code.toLowerCase().replace(/-/g, ' ') }).report); // 大小寫與分隔符號不影響
  assert.ok(reports.open({ code: 'SP-AAAA-BBBB-CCCC' }).error);
  reports.review({ code: r.code }, { editedText: '服務者版本', note: '備註' });
  const st = reports.status(r.id, r.ownerToken);
  assert.strictEqual(st.review.editedText, '服務者版本');
  assert.strictEqual(reports.open({ code: r.code }).report.snapshot.reading, 'AI 草稿'); // AI 原始版本保留
  assert.strictEqual(reports.revoke(r.id, 'wrong-token'), false);
  assert.strictEqual(reports.revoke(r.id, r.ownerToken), true);
  assert.match(reports.open({ code: r.code }).error, /取消/);
});

test('分享期限只接受 1、3、7 天', () => {
  const reports = require('../lib/reports');
  assert.strictEqual(reports.create({ reading: 'x' }, 1).days, 1);
  assert.strictEqual(reports.create({ reading: 'x' }, 3).days, 3);
  assert.strictEqual(reports.create({ reading: 'x' }, 999).days, 7);
  const r = reports.create({ reading: 'x' }, 1);
  const hours = (Date.parse(r.expiresAt) - Date.now()) / 3600000;
  assert.ok(hours > 23.9 && hours <= 24);
});

test('平台審閱：申請後出現在命理師清單，可依編號開啟與確認', () => {
  const reports = require('../lib/reports');
  const r = reports.create({ method: 'tarot', question: '平台案件', reading: 'AI 草稿' }, 7, 'platform');
  let item = reports.queue().find((c) => c.id === r.id);
  assert.strictEqual(item.status, 'pending');
  reports.open({ id: r.id });
  assert.strictEqual(reports.queue().find((c) => c.id === r.id).status, 'reviewing');
  reports.review({ id: r.id }, { editedText: '命理師版本', note: '' });
  assert.strictEqual(reports.queue().find((c) => c.id === r.id).status, 'done');
  reports.revoke(r.id, r.ownerToken);
  assert.ok(!reports.queue().some((c) => c.id === r.id));
  const codeOnly = reports.create({ reading: 'x' }, 7, 'code');
  assert.ok(!reports.queue().some((c) => c.id === codeOnly.id)); // 分享碼案件未開啟前不出現在清單
});

test('模擬付款資訊隨申請保存，並顯示在命理師清單', () => {
  const reports = require('../lib/reports');
  const pay = { mock: true, method: 'linepay', methodLabel: 'LINE Pay', amount: 299, orderNo: 'SP0000001', paidAt: new Date().toISOString() };
  const r = reports.create({ method: 'tarot', question: '付款案件', reading: 'x' }, 7, 'platform', pay);
  assert.deepStrictEqual(reports.queue().find((c) => c.id === r.id).payment, { amount: 299, mock: true });
  assert.strictEqual(reports.status(r.id, r.ownerToken).payment.orderNo, 'SP0000001');
});

// 店家方案
test('店家菜單：AI 推薦不在該店菜單上的品項會被退回，規則推薦只用該店品項', () => {
  const { validate, ruleBased } = require('../lib/brand');
  const merchants = require('../lib/merchants');
  const { id, key } = merchants.create({ name: '測試餐廳', type: '餐廳' });
  const m = merchants.auth(id, key);
  assert.ok(m);
  assert.equal(merchants.auth(id, 'wrong'), null);
  assert.ok(merchants.addProduct(m, { name: '牛肉麵', price: 180, element: '火' }).product);
  assert.ok(merchants.addProduct(m, { name: '', price: 10 }).error);
  assert.ok(merchants.addProduct(m, { name: '湯', price: -1 }).error);
  const catalog = merchants.catalog(m);
  const cards = [{ name: '權杖騎士', arcana: 'minor', suit: '權杖', reversed: false, position: '現在' }];
  const bad = validate(JSON.stringify({ product_id: 'D01', name: '烈焰紅柚綠', price: 65, card: '權杖騎士', reason: '《權杖騎士》' }), cards, catalog);
  assert.equal(bad.ok, false);
  const wrongPrice = validate(JSON.stringify({ product_id: 'P001', name: '牛肉麵', price: 150, card: '權杖騎士', reason: '《權杖騎士》' }), cards, catalog);
  assert.equal(wrongPrice.ok, false);
  const good = validate(JSON.stringify({ product_id: 'P001', name: '牛肉麵', price: 180, card: '權杖騎士', reason: '《權杖騎士》帶來行動力' }), cards, catalog);
  assert.equal(good.ok, true);
  assert.equal(ruleBased(cards, catalog).product_id, 'P001');
});

test('菜單照片辨識：整理 AI 輸出格式，價格不明填 null、屬性不合法改為星、去除重複', () => {
  const { parse } = require('../lib/menu-photo');
  const items = parse(JSON.stringify({ items: [
    { name: '珍珠奶茶（大）', price: '$60', element: '水', mood: '香濃、療癒' },
    { name: '珍珠奶茶（大）', price: 60, element: '水' },
    { name: '季節限定', price: null, element: '金', mood: '' },
    { name: '', price: 10 },
  ] }));
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], { name: '珍珠奶茶（大）', price: 60, element: '水', mood: '香濃、療癒' });
  assert.equal(items[1].price, null);
  assert.equal(items[1].element, '星');
  assert.equal(parse('not json'), null);
});

test('帳號：三種角色分開、密碼雜湊、錯誤密碼與重複註冊被拒', () => {
  const accounts = require('../lib/accounts');
  const r = accounts.register({ role: 'user', email: 'A@Example.com', password: 'password123', name: '小明' });
  assert.ok(r.token);
  assert.notEqual(r.user.passHash, 'password123');
  assert.match(accounts.register({ role: 'user', email: 'a@example.com', password: 'password123' }).error, /已經註冊/);
  assert.ok(accounts.register({ role: 'pro', email: 'a@example.com', password: 'password123' }).token, '不同角色可用同一 Email');
  assert.match(accounts.register({ role: 'user', email: 'b@example.com', password: 'short' }).error, /8/);
  assert.match(accounts.login({ role: 'user', email: 'a@example.com', password: 'wrongpass1' }).error, /錯誤/);
  const ok = accounts.login({ role: 'user', email: 'a@example.com', password: 'password123' });
  const req = { get: (h) => (h === 'authorization' ? `Bearer ${ok.token}` : undefined) };
  assert.equal(accounts.fromRequest(req).email, 'a@example.com');
  assert.equal(accounts.fromRequest(req, 'pro'), null, '消費者權杖不能當命理師');
  accounts.logout(ok.token);
  assert.equal(accounts.fromRequest(req), null);
});

test('店家品牌：Logo 與顏色格式驗證，風格描述加入推薦提示', () => {
  const merchants = require('../lib/merchants');
  const { id, key } = merchants.create({ name: '品牌測試', type: '飲料店' });
  const m = merchants.auth(id, key);
  assert.match(merchants.setBrand(m, { logo: 'javascript:alert(1)' }).error, /Logo/);
  assert.match(merchants.setBrand(m, { color: 'red' }).error, /顏色/);
  assert.ok(merchants.setBrand(m, { logo: 'data:image/png;base64,iVBORw0KGgo=', color: '#2e7d4f', styleNote: '花蓮在地、文青' }).ok);
  assert.equal(merchants.publicInfo(m).color, '#2e7d4f');
  assert.equal(merchants.catalog(m).styleNote, '花蓮在地、文青');
});

test('Gemini 暫時過載：自動重試並改用備援模型；全部失敗才拋出錯誤', async () => {
  const g = require('../lib/gemini');
  const calls = [];
  const fake = (fails) => ({ models: { generateContent: async ({ model }) => {
    calls.push(model);
    if (calls.length <= fails) throw new Error('{"error":{"code":503,"message":"high demand","status":"UNAVAILABLE"}}');
    return { text: 'ok', usageMetadata: {}, candidates: [{}] };
  } } });
  const origErr = console.error; console.error = () => {};
  try {
    g._setClient(fake(2));
    const r = await g.askGemini({ system: 's', messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(r.text, 'ok');
    assert.equal(calls.length, 3);
    assert.notEqual(calls[2], calls[0], '第三次改用備援模型');
    calls.length = 0; g._setClient(fake(9));
    await assert.rejects(() => g.askGemini({ system: 's', messages: [{ role: 'user', content: 'hi' }] }));
    assert.equal(calls.length, 3);
  } finally { console.error = origErr; g._setClient(null); }
});
