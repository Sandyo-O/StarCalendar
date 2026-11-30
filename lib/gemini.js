// Gemini 呼叫封裝：集中處理模型設定、安全攔截與 JSON 輸出
const { GoogleGenAI } = require('@google/genai');

const MODEL = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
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
  const response = await getClient().models.generateContent({
    model: MODEL,
    contents: toGeminiContents(messages),
    config,
  });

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

module.exports = { askGemini, MODEL };
