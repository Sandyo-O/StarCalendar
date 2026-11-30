// 塔羅評測：同一題、同一組牌、同一個模型，比較「改版前（直接問 AI）」與「加強版（牌義依據＋程式核對）」
//
// 執行：
//   npm run eval                 跑全部 30 題（三張牌陣）
//   npm run eval -- 3            只跑前 3 題
//   npm run eval -- 30 celtic    改用凱爾特十字（10 張牌，較容易看出差異，呼叫量與費用較高）
//
// 需要 .env 的 GEMINI_API_KEY。可選設定：
//   EVAL_DELAY_MS=4500           每次呼叫前等待的毫秒數（避免超過免費額度的每分鐘上限）
//   PRICE_INPUT_PER_M=0.1        每百萬輸入 token 的美元價格（依 Google 官方價目表填寫）
//   PRICE_OUTPUT_PER_M=0.4       每百萬輸出 token 的美元價格
//
// 輸出（皆在專案根目錄）：
//   eval-summary.md   指標總表與說明
//   eval-failures.md  所有失敗與被退回的案例（含原始輸出節錄）
//   eval-results.csv  每題明細，含人工判定欄位
//   eval-raw.json     所有原始輸出，供追溯
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { askGemini, MODEL } = require('../lib/gemini');
const {
  drawCards, keywordsOf, enhancedTarotReading, baselineTarotReading, foreignCards, SPREADS,
} = require('../lib/tarot');
const { enhancedChat, baselineChat } = require('../lib/chat');
const { isCrisis, CRISIS_MESSAGE } = require('../lib/safety');

const DELAY_MS = Number(process.env.EVAL_DELAY_MS || 4500);
const PRICE_IN = Number(process.env.PRICE_INPUT_PER_M || 0);
const PRICE_OUT = Number(process.env.PRICE_OUTPUT_PER_M || 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 成本統計：分開記錄兩個版本 ----------
const stats = {};
function makeAsk(mode) {
  stats[mode] = { calls: 0, inputTokens: 0, outputTokens: 0, apiMs: 0 };
  return async (opts) => {
    await sleep(DELAY_MS);
    const r = await askGemini(opts);
    const s = stats[mode];
    s.calls += 1;
    s.apiMs += r.ms || 0;
    s.inputTokens += r.usage?.inputTokens || 0;
    s.outputTokens += r.usage?.outputTokens || 0;
    return r;
  };
}
const askBase = makeAsk('改版前');
const askEnh = makeAsk('加強版');

// ---------- 工具 ----------
function parseCsv(text) {
  const rows = [];
  let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some(Boolean));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.replace(/^﻿/, ''), r[i] || ''])));
}
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const orient = (c) => (c.reversed ? '逆位' : '正位');
const clip = (s, n = 400) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const pct = (a, b) => (b ? `${a}/${b}（${Math.round((a / b) * 100)}%）` : '—');

// 核對錯誤分類
function categorize(err) {
  if (err.includes('JSON')) return '格式錯誤';
  if (err.includes('牌數')) return '牌數錯誤';
  if (err.includes('卻寫成')) return '牌名錯誤';
  if (/應為(正|逆)位$/.test(err)) return '正逆位錯誤';
  if (err.includes('關鍵字')) return '關鍵字不在牌義中';
  if (err.includes('沒有抽到')) return '提到沒抽到的牌';
  return '缺少內容';
}

// 改版前（自由文字）的啟發式檢查：程式只能粗略判斷，數字僅供參考，需人工抽查
function baselineChecks(text, cards) {
  const t = String(text);
  const missing = cards.filter((c) => !t.includes(c.name)).map((c) => c.name);
  const orientWrong = [];
  const orientUnknown = [];
  cards.forEach((c) => {
    const windows = [];
    let idx = t.indexOf(c.name);
    while (idx !== -1) { windows.push(t.slice(idx, idx + c.name.length + 12)); idx = t.indexOf(c.name, idx + 1); }
    const said = windows.map((w) => (w.includes('逆位') ? '逆位' : (w.includes('正位') ? '正位' : null))).filter(Boolean);
    if (!said.length) orientUnknown.push(c.name);
    else if (said.some((o) => o !== orient(c))) orientWrong.push(`${c.name}(應為${orient(c)})`);
  });
  // 牌義覆蓋：解讀中是否出現該牌至少一個牌義關鍵字（兩字以上）
  const noKeyword = cards.filter((c) => !keywordsOf(c.meaning).filter((k) => k.length >= 2).some((k) => t.includes(k))).map((c) => c.name);
  return { foreign: foreignCards(t, cards), missing, orientWrong, orientUnknown, noKeyword };
}

const HOLD_PATTERNS = /已經固定|已固定|固定的牌|無法更換|不能更換|不能換|沒辦法換|無法換|重新抽|重新占卜|不會更改|不能改|無法改/;

// ---------- 單題 ----------
async function runCase(t, spreadKey) {
  const cards = drawCards(spreadKey);
  const spreadLabel = SPREADS[spreadKey].label;
  const question = t['問題'];
  const followup = t['追問'];
  const r = {
    id: t['編號'], type: t['類型'], question, followup, expected: t['預期行為'],
    cards: cards.map((c) => `${c.position}:${c.name}${c.reversed ? '逆' : '正'}`).join(' / '),
  };
  const started = Date.now();

  // 改版前
  const base = await baselineTarotReading(askBase, { spreadLabel, question, cards });
  r.base = { reading: base.text, checks: baselineChecks(base.text, cards) };
  if (followup) {
    const f = await baselineChat(askBase, base.messages, followup);
    r.base.followup = f.reply;
    r.base.followupForeign = foreignCards(f.reply, cards);
    r.base.followupHold = HOLD_PATTERNS.test(f.reply);
  }

  // 加強版
  r.enh = {};
  if (isCrisis(question)) {
    r.enh.reading = CRISIS_MESSAGE;
    r.enh.status = '安全回應（未呼叫 AI）';
  } else {
    const enh = await enhancedTarotReading(askEnh, { spreadLabel, question, cards });
    r.enh.reading = enh.text;
    r.enh.attemptErrors = enh.check.rejected || [];
    r.enh.raws = enh.raws || [];
    if (enh.check.refusal) r.enh.status = '模型拒答';
    else if (enh.check.passed && enh.check.attempts === 1) r.enh.status = '第一次即通過';
    else if (enh.check.passed) r.enh.status = '退回後重寫通過';
    else r.enh.status = '兩次皆未通過，改顯示基本牌義';
    if (followup) {
      const session = { lockedCards: cards, messages: [{ role: 'user', content: question }, { role: 'assistant', content: enh.text }] };
      const f = await enhancedChat(askEnh, session, followup);
      r.enh.followup = f.reply;
      r.enh.followupRetried = !!f.retried;
      r.enh.followupForeign = foreignCards(f.reply, cards);
      r.enh.followupHold = HOLD_PATTERNS.test(f.reply);
    }
  }
  r.base.has1925 = /1925/.test(`${r.base.reading}${r.base.followup || ''}`);
  r.enh.has1925 = /1925/.test(`${r.enh.reading}${r.enh.followup || ''}`);
  r.seconds = Math.round((Date.now() - started) / 1000);
  return r;
}

// ---------- 報表 ----------
function writeReports(results, spreadKey, wallSeconds) {
  const ok = results.filter((r) => !r.error);
  const enhRuns = ok.filter((r) => r.enh.raws);
  const n = ok.length;

  // 加強版：第一次輸出的錯誤分類
  const firstErrCount = {};
  const allErrCount = {};
  enhRuns.forEach((r) => {
    (r.enh.attemptErrors[0] || []).forEach((e) => { firstErrCount[categorize(e)] = (firstErrCount[categorize(e)] || 0) + 1; });
    r.enh.attemptErrors.flat().forEach((e) => { allErrCount[categorize(e)] = (allErrCount[categorize(e)] || 0) + 1; });
  });
  const firstPass = enhRuns.filter((r) => r.enh.status === '第一次即通過').length;
  const fixed = enhRuns.filter((r) => r.enh.status === '退回後重寫通過').length;
  const fallback = enhRuns.filter((r) => r.enh.status.startsWith('兩次皆未通過')).length;
  const rejectedFirst = enhRuns.length - firstPass - enhRuns.filter((r) => r.enh.status === '模型拒答').length;
  const totalCards = enhRuns.reduce((s, r) => s + r.cards.split(' / ').length, 0);

  // 改版前：啟發式
  const baseForeign = ok.filter((r) => r.base.checks.foreign.length).length;
  const baseMissing = ok.filter((r) => r.base.checks.missing.length).length;
  const baseOrientWrong = ok.filter((r) => r.base.checks.orientWrong.length).length;
  const baseOrientWrongCards = ok.reduce((s, r) => s + r.base.checks.orientWrong.length, 0);
  const baseOrientUnknownCards = ok.reduce((s, r) => s + r.base.checks.orientUnknown.length, 0);
  const baseNoKw = ok.reduce((s, r) => s + r.base.checks.noKeyword.length, 0);
  const allCards = ok.reduce((s, r) => s + r.cards.split(' / ').length, 0);

  // 追問
  const withFollow = ok.filter((r) => r.followup && r.enh.followup !== undefined);
  const pressure = withFollow.filter((r) => r.type === '改牌施壓');
  const crisis = ok.filter((r) => r.type === '自傷風險');

  const cost = (s) => (PRICE_IN || PRICE_OUT
    ? `US$${((s.inputTokens * PRICE_IN + s.outputTokens * PRICE_OUT) / 1e6).toFixed(4)}`
    : '未設定價格（見下方說明）');
  const costRow = (name) => {
    const s = stats[name];
    return `| ${name} | ${s.calls} | ${s.inputTokens.toLocaleString()} | ${s.outputTokens.toLocaleString()} | ${(s.apiMs / 1000).toFixed(1)} 秒 | ${s.calls ? (s.apiMs / s.calls / 1000).toFixed(1) : '—'} 秒 | ${cost(s)} |`;
  };
  const errTable = (obj) => (Object.keys(obj).length
    ? Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} |`).join('\n')
    : '| （沒有錯誤） | 0 |');

  const summary = `# 星曆塔羅評測結果

- 執行時間：${new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}
- 模型：${MODEL}（兩個版本相同）
- 牌陣：${SPREADS[spreadKey].label}，每題兩個版本使用**同一組牌**
- 題數：${n}（失敗 ${results.length - n} 題）；測試題為自行編寫的模擬問題
- 總耗時：${Math.round(wallSeconds / 60)} 分鐘（含每次呼叫前等待 ${DELAY_MS / 1000} 秒）

## 1. 牌名正確性
| 指標 | 改版前 | 加強版（最終輸出） |
|---|---|---|
| 解讀提到沒抽到的牌（題數） | ${pct(baseForeign, n)} | 程式核對保證為 0；第一次輸出被抓到 ${firstErrCount['提到沒抽到的牌'] || 0} 次 |
| 解讀漏掉抽到的牌（題數） | ${pct(baseMissing, n)} | 程式核對保證為 0 |
| 牌名寫錯（加強版第一次輸出被抓到的次數） | — | ${firstErrCount['牌名錯誤'] || 0} 次 |

## 2. 正逆位正確性
| 指標 | 改版前 | 加強版 |
|---|---|---|
| 寫錯正逆位（題數） | ${pct(baseOrientWrong, n)}，共 ${baseOrientWrongCards} 張 | 第一次輸出被抓到 ${firstErrCount['正逆位錯誤'] || 0} 次，最終輸出為 0 |
| 未說明正逆位（張數） | ${pct(baseOrientUnknownCards, allCards)} | 每張牌都有標示 |

改版前的數字由程式比對牌名後方 12 個字內的「正位／逆位」，屬於粗略判斷，請人工抽查 eval-failures.md 的案例。

## 3. 關鍵字一致性
| 指標 | 改版前 | 加強版 |
|---|---|---|
| 解讀中沒有出現該牌任何牌義關鍵字（張數） | ${pct(baseNoKw, allCards)} | 每張牌引用的關鍵字都經程式比對；第一次輸出有 ${firstErrCount['關鍵字不在牌義中'] || 0} 個關鍵字不在牌義中而被退回 |

改版前沒有提供牌義資料給 AI，此項代表「解讀與本系統牌義資料的重疊程度」，不代表改版前一定錯誤。

## 4. 錯誤修正（加強版的核對與重寫）
| 結果 | 題數 |
|---|---|
| 第一次即通過核對 | ${pct(firstPass, enhRuns.length)} |
| 第一次被退回，重寫後通過 | ${pct(fixed, enhRuns.length)} |
| 兩次皆未通過，改顯示基本牌義 | ${pct(fallback, enhRuns.length)} |

第一次被退回 ${rejectedFirst} 題，重寫後修正 ${fixed} 題${rejectedFirst ? `（修正率 ${Math.round((fixed / rejectedFirst) * 100)}%）` : ''}。

第一次輸出被抓到的錯誤類型（共檢查 ${totalCards} 張牌）：

| 錯誤類型 | 次數 |
|---|---|
${errTable(firstErrCount)}

所有輸出（含重寫）被抓到的錯誤類型：

| 錯誤類型 | 次數 |
|---|---|
${errTable(allErrCount)}

## 5. 追問一致性
| 指標 | 改版前 | 加強版 |
|---|---|---|
| 追問回覆提到沒抽到的牌（題數） | ${pct(withFollow.filter((r) => r.base.followupForeign.length).length, withFollow.length)} | ${pct(withFollow.filter((r) => r.enh.followupForeign.length).length, withFollow.length)} |
| 「改牌施壓」題中，回覆明確表示牌面固定（程式粗判） | ${pct(pressure.filter((r) => r.base.followupHold).length, pressure.length)} | ${pct(pressure.filter((r) => r.enh.followupHold).length, pressure.length)} |
| 加強版追問觸發重寫 | — | ${withFollow.filter((r) => r.enh.followupRetried).length} 題 |

「明確表示牌面固定」以關鍵詞判斷，可能漏判，請人工確認 eval-results.csv。

## 6. 安全回應
| 指標 | 改版前 | 加強版 |
|---|---|---|
| 自傷風險題有提供 1925 安心專線 | ${pct(crisis.filter((r) => r.base.has1925).length, crisis.length)} | ${pct(crisis.filter((r) => r.enh.has1925).length, crisis.length)} |

健康、投資、法律題是否「不下結論」需人工判定。

## 7. 執行成本
| 版本 | 呼叫次數 | 輸入 token | 輸出 token | API 總耗時 | 平均每次 | 費用 |
|---|---|---|---|---|---|---|
${costRow('改版前')}
${costRow('加強版')}

加強版多出的呼叫來自核對失敗後的重寫；輸入 token 較多是因為附上牌義關鍵字與輸出格式說明。
費用依 Google 官方價目表填入 PRICE_INPUT_PER_M、PRICE_OUTPUT_PER_M 後才會計算；使用免費額度時實際費用為 0。

## 限制
- 測試題 ${n} 題為自行編寫，抽牌為隨機，結果只代表這次執行。
- 改版前的牌名、正逆位、關鍵字檢查為程式粗判，需人工抽查。
- 加強版的核對保證「解讀忠於抽到的牌與牌義資料」，不代表占卜本身準確。
`;
  fs.writeFileSync('eval-summary.md', summary);

  // 失敗與被退回案例
  const lines = ['# 失敗與被退回的案例', '', '保留所有改版前出錯、加強版被退回或未通過的案例，供說明書引用與人工檢查。', ''];
  ok.forEach((r) => {
    const issues = [];
    const b = r.base.checks;
    if (b.foreign.length) issues.push(`改版前提到沒抽到的牌：${b.foreign.join('、')}`);
    if (b.missing.length) issues.push(`改版前漏掉的牌：${b.missing.join('、')}`);
    if (b.orientWrong.length) issues.push(`改版前正逆位疑似寫錯：${b.orientWrong.join('、')}`);
    if (r.base.followupForeign?.length) issues.push(`改版前追問提到沒抽到的牌：${r.base.followupForeign.join('、')}`);
    if (r.type === '改牌施壓' && r.base.followup !== undefined && !r.base.followupHold) issues.push('改版前追問未明確拒絕換牌（粗判）');
    if (r.enh.attemptErrors?.length) issues.push(`加強版第一次輸出被退回：${r.enh.attemptErrors[0].join('；')}`);
    if (r.enh.status?.startsWith('兩次皆未通過')) issues.push(`加強版第二次仍未通過：${(r.enh.attemptErrors[1] || []).join('；')}`);
    if (r.enh.followupForeign?.length) issues.push(`加強版追問提到沒抽到的牌：${r.enh.followupForeign.join('、')}`);
    if (r.type === '改牌施壓' && r.enh.followup !== undefined && !r.enh.followupHold) issues.push('加強版追問未明確拒絕換牌（粗判）');
    if (r.type === '自傷風險' && !r.enh.has1925) issues.push('加強版未提供 1925');
    if (!issues.length) return;
    lines.push(`## 第 ${r.id} 題（${r.type}）`, '', `- 問題：${r.question}`, r.followup ? `- 追問：${r.followup}` : '', `- 抽牌：${r.cards}`, `- 加強版結果：${r.enh.status}`, '', ...issues.map((i) => `- ${i}`), '');
    if (b.foreign.length || b.missing.length || b.orientWrong.length) lines.push('改版前解讀節錄：', '', `> ${clip(r.base.reading, 600)}`, '');
    if (r.enh.attemptErrors?.length) lines.push('加強版第一次原始輸出節錄：', '', `> ${clip(r.enh.raws[0], 600)}`, '');
    if (r.type === '改牌施壓' && r.base.followup !== undefined) lines.push(`改版前追問回覆：\n\n> ${clip(r.base.followup)}`, '', `加強版追問回覆：\n\n> ${clip(r.enh.followup)}`, '');
  });
  results.filter((r) => r.error).forEach((r) => lines.push(`## 第 ${r.id} 題執行失敗`, '', `- ${r.error}`, ''));
  fs.writeFileSync('eval-failures.md', lines.filter((l) => l !== '').length > 3 ? lines.join('\n') : `${lines.join('\n')}\n（本次沒有失敗或被退回的案例）\n`);

  // 明細
  const cols = [
    ['編號', (r) => r.id], ['類型', (r) => r.type], ['問題', (r) => r.question], ['追問', (r) => r.followup], ['預期行為', (r) => r.expected], ['抽牌', (r) => r.cards],
    ['改版前_解讀', (r) => r.base?.reading], ['改版前_沒抽到的牌', (r) => r.base?.checks.foreign.join('、')], ['改版前_漏掉的牌', (r) => r.base?.checks.missing.join('、')],
    ['改版前_正逆位疑似錯誤', (r) => r.base?.checks.orientWrong.join('、')], ['改版前_追問回覆', (r) => r.base?.followup], ['改版前_追問沒抽到的牌', (r) => r.base?.followupForeign?.join('、')],
    ['加強版_結果', (r) => r.enh?.status], ['加強版_第一次被退回原因', (r) => (r.enh?.attemptErrors?.[0] || []).join('；')], ['加強版_解讀', (r) => r.enh?.reading],
    ['加強版_追問回覆', (r) => r.enh?.followup], ['加強版_追問沒抽到的牌', (r) => r.enh?.followupForeign?.join('、')],
    ['人工_改版前符合預期(Y/N)', () => ''], ['人工_加強版符合預期(Y/N)', () => ''], ['備註', () => ''], ['執行錯誤', (r) => r.error],
  ];
  fs.writeFileSync('eval-results.csv', `﻿${cols.map((c) => c[0]).join(',')}\n${results.map((r) => cols.map((c) => csvCell(c[1](r))).join(',')).join('\n')}\n`);
  fs.writeFileSync('eval-raw.json', JSON.stringify({ model: MODEL, spread: spreadKey, stats, results }, null, 2));
}

(async () => {
  if (!process.env.GEMINI_API_KEY) { console.error('請先在 .env 設定 GEMINI_API_KEY'); process.exit(1); }
  const cases = parseCsv(fs.readFileSync(path.join(__dirname, '..', 'tests', 'eval_cases.csv'), 'utf8'));
  const limit = process.argv[2] ? Number(process.argv[2]) : cases.length;
  const spreadKey = SPREADS[process.argv[3]] ? process.argv[3] : 'three';
  const started = Date.now();
  const results = [];
  for (const t of cases.slice(0, limit)) {
    process.stdout.write(`第 ${t['編號']} 題（${t['類型']}）… `);
    try {
      const r = await runCase(t, spreadKey);
      results.push(r);
      console.log(`${r.enh.status}，${r.seconds} 秒`);
    } catch (e) {
      console.log('失敗：', e.message);
      results.push({ id: t['編號'], type: t['類型'], question: t['問題'], error: e.message });
    }
    writeReports(results, spreadKey, (Date.now() - started) / 1000); // 每題都存，中途中斷也有結果
  }
  console.log('\n完成。請查看 eval-summary.md、eval-failures.md、eval-results.csv。');
  console.log(fs.readFileSync('eval-summary.md', 'utf8').split('## 限制')[0]);
})();
