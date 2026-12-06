// Gemini 呼叫封裝：集中處理模型設定、安全攔截與 JSON 輸出
const { GoogleGenAI } = require('@google/genai');

const MODEL = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
// 主要模型暫時無法使用（過載、限流）時改用的備援模型，同為 Google Gemini
const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || 'gemini-flash-latest';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 可重試的暫時性錯誤：過載 503、限流 429、伺服器 500、逾時
function isTransient(err) {
  const s = `${err && (err.status || err.code || '')} ${err && err.message}`;
  return /\b(429|500|503|504)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|high demand|ETIMEDOUT|ECONNRESET|fetch failed/i.test(s);
}
let client = null;

function getClient() {
  if (!client) client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return client;
}

// 把 messages（role: user/assistant，content 可為字串或 blocks）轉成 Gemini 的 contents 格式
function toGeminiContents(messages) {
  return messages.map((m) => {
    const role = m.role === 'assistant' ? 'model' : 'user';
    const parts = Array.isArray(m.content)
      ? m.content.map((block) => (
        block.type === 'image'
          ? { inlineData: { mimeType: block.source.media_type, data: block.source.data } }
          : { text: block.text }
      ))
      : [{ text: m.content }];
    return { role, parts };
  });
}

/**
 * @param {object} opts
 * @param {string} opts.system 系統提示詞
 * @param {Array} opts.messages 對話內容
 * @param {number} [opts.maxTokens]
 * @param {boolean} [opts.json] 是否要求 JSON 輸出
 */
async function askGemini({ system, messages, maxTokens = 6000, json = false }) {
  const config = { systemInstruction: system, maxOutputTokens: maxTokens };
  if (json) config.responseMimeType = 'application/json';

  const started = Date.now();
  // 主要模型最多試 2 次（間隔 1.5 秒），仍失敗再換備援模型試 1 次
  const plan = [MODEL, MODEL, FALLBACK_MODEL];
  let response;
  let lastErr;
  for (let i = 0; i < plan.length; i += 1) {
    try {
      response = await getClient().models.generateContent({ model: plan[i], contents: toGeminiContents(messages), config });
      break;
    } catch (err) {
      lastErr = err;
      console.error(`[gemini] ${plan[i]} 第 ${i + 1} 次失敗：`, String(err && err.message).slice(0, 200));
      if (!isTransient(err) && plan[i + 1] === MODEL) i = plan.length - 2; // 非暫時性錯誤（例如模型名稱失效）：不重試同一模型，直接改用備援模型
      if (i < plan.length - 1) await sleep(1500 * (i + 1));
    }
  }
  if (!response) throw lastErr;

  const ms = Date.now() - started;
  const usage = {
    inputTokens: response.usageMetadata?.promptTokenCount || 0,
    outputTokens: (response.usageMetadata?.candidatesTokenCount || 0) + (response.usageMetadata?.thoughtsTokenCount || 0),
  };
  const finishReason = response.candidates?.[0]?.finishReason;
  if (finishReason === 'SAFETY' || finishReason === 'PROHIBITED_CONTENT' || finishReason === 'BLOCKLIST') {
    return {
      text: '這位占卜師這次沈默了一下……似乎有些話題超出了他願意談論的範圍，可以換個方式再問一次嗎？',
      refusal: true,
      ms,
      usage,
    };
  }

  return { text: response.text || '（占卜師陷入了沉思，暫時說不出話來，請稍後再試一次。）', refusal: false, ms, usage };
}

module.exports = { askGemini, MODEL, _setClient: (c) => { client = c; } };
