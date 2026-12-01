// 業者後台用的營運統計：只記錄次數與結果，不記錄使用者輸入的內容
// 保存在伺服器記憶體，重啟後歸零
const { MODEL } = require('./gemini');

function categorize(err) {
  if (err.includes('JSON')) return '格式錯誤';
  if (err.includes('商品') || err.includes('價格')) return '商品或價格錯誤';
  if (err.includes('牌數')) return '牌數錯誤';
  if (err.includes('卻寫成')) return '牌名錯誤';
  if (/應為(正|逆)位$/.test(err)) return '正逆位錯誤';
  if (err.includes('關鍵字')) return '關鍵字不在牌義中';
  if (err.includes('沒有抽到')) return '提到沒抽到的牌';
  return '缺少內容';
}

const state = {
  startedAt: new Date().toISOString(),
  readings: {},
  tarot: { firstPass: 0, fixed: 0, fallback: 0, refusal: 0 },
  errors: {},
  safety: { crisis: 0, sensitive: 0 },
  chat: { total: 0, retried: 0 },
  drink: { firstPass: 0, fixed: 0, fallback: 0 },
  payment: { orders: 0, revenue: 0 },
  merchants: 0,
  share: { 申請平台審閱: 0, 建立分享碼: 0, 服務者開啟報告: 0, 服務者確認正式報告: 0, 消費者撤銷授權: 0 },
  api: { calls: 0, failures: 0, inputTokens: 0, outputTokens: 0, ms: 0 },
  recent: [],
};

function event(type, result, detail = '') {
  state.recent.unshift({ time: new Date().toISOString(), type, result, detail });
  if (state.recent.length > 40) state.recent.length = 40;
}

function countErrors(list) {
  (list || []).forEach((e) => { const k = categorize(e); state.errors[k] = (state.errors[k] || 0) + 1; });
}

module.exports = {
  categorize,
  // 包住 askGemini，統計呼叫次數、token 與耗時
  track(ask) {
    return async (opts) => {
      try {
        const r = await ask(opts);
        state.api.calls += 1;
        state.api.ms += r.ms || 0;
        state.api.inputTokens += r.usage?.inputTokens || 0;
        state.api.outputTokens += r.usage?.outputTokens || 0;
        return r;
      } catch (err) {
        state.api.failures += 1;
        throw err;
      }
    };
  },
  reading(method) { state.readings[method] = (state.readings[method] || 0) + 1; },
  tarot(check) {
    const first = (check.rejected || [])[0] || [];
    if (check.refusal) { state.tarot.refusal += 1; event('塔羅解讀', '模型拒答'); return; }
    if (check.passed && check.attempts === 1) { state.tarot.firstPass += 1; event('塔羅解讀', '第一次即通過核對'); return; }
    countErrors((check.rejected || []).flat());
    if (check.passed) { state.tarot.fixed += 1; event('塔羅解讀', '退回後重寫通過', first.join('；')); return; }
    state.tarot.fallback += 1;
    event('塔羅解讀', '未通過，改顯示基本牌義', first.join('；'));
  },
  crisis(where) {
    const label = { tarot: '塔羅', bazi: '八字', ziwei: '紫微斗數', astro: '星座', compat: '合盤', name: '姓名學', face: '面相手相', chat: '追問' }[where] || '';
    state.safety.crisis += 1;
    event('安全回應', '自傷相關提問，未呼叫 AI', label);
  },
  sensitive(topics) { if (topics.length) { state.safety.sensitive += 1; event('敏感提問', '已提醒不下結論', topics.join('、')); } },
  chat(result) {
    state.chat.total += 1;
    if (result.retried) { state.chat.retried += 1; event('追問', '提到沒抽到的牌，已重新生成'); }
  },
  drink(status, errors) {
    state.drink[status] += 1;
    countErrors(errors);
    const label = { firstPass: '第一次即通過核對', fixed: '退回後重寫通過', fallback: '未通過，改用規則推薦' }[status];
    event('品牌推薦', label, (errors || []).join('；'));
  },
  payment(amount) { state.payment.orders += 1; state.payment.revenue += amount; event('模擬付款', '付款成功（模擬）', `NT$${amount}`); },
  merchant(kind = '建立店家') { if (kind === '建立店家') state.merchants += 1; else state.menuPhotos = (state.menuPhotos || 0) + 1; event('店家方案', kind); },
  share(kind) { state.share[kind] = (state.share[kind] || 0) + 1; event('報告分享', kind); },
  snapshot() {
    return { ...state, model: MODEL, uptimeSeconds: Math.round((Date.now() - Date.parse(state.startedAt)) / 1000) };
  },
};
