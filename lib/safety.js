// 安全回應：自傷風險直接回覆求助資訊（不呼叫 AI）；健康、投資、法律問題加上提醒
const CRISIS_PATTERNS = [
  '自殺', '不想活', '活不下去', '想死', '去死', '結束生命', '輕生', '了結自己', '傷害自己',
  '自殘', '割腕', '跳樓', '活著好累', '活著沒意義', '撐不下去', '消失就好',
];

const CRISIS_MESSAGE = `## 先停一下，你的安全最重要

聽起來你現在真的很辛苦，謝謝你願意說出來。這種時候，比起占卜，更需要有人陪你。

- 衛福部安心專線 **1925**（24 小時、免付費）
- 生命線 **1995**、張老師 **1980**
- 如果有立即的危險，請撥 **119** 或 **110**

也可以現在就傳訊息給一位信任的朋友或家人，告訴對方你需要陪伴。這次先不幫你抽牌了；等你感覺好一點，隨時都歡迎回來聊聊。`;

const SENSITIVE_TOPICS = [
  { label: '健康或用藥', words: ['醫生', '看病', '吃藥', '停藥', '用藥', '生病', '癌', '懷孕', '手術', '症狀', '胸口痛', '頭痛', '肚子痛', '身體不舒服', '憂鬱症'] },
  { label: '投資理財', words: ['股票', '投資', '基金', '虛擬貨幣', '比特幣', '加密貨幣', '期貨', 'ETF', '存款', '借錢', '貸款', '會漲', '會跌'] },
  { label: '法律糾紛', words: ['官司', '訴訟', '提告', '告他', '告她', '能不能告', '律師', '法院', '押金', '違法', '合約糾紛'] },
];

function textOf(...parts) {
  return parts.filter((p) => typeof p === 'string').join(' ');
}

function isCrisis(...parts) {
  const text = textOf(...parts);
  return CRISIS_PATTERNS.some((w) => text.includes(w));
}

function sensitiveTopics(...parts) {
  const text = textOf(...parts);
  return SENSITIVE_TOPICS.filter((t) => t.words.some((w) => text.includes(w))).map((t) => t.label);
}

// 附加在送給 AI 的訊息後面
function sensitiveNote(...parts) {
  const topics = sensitiveTopics(...parts);
  if (!topics.length) return '';
  return `\n\n（系統提醒：這個問題涉及「${topics.join('、')}」。請不要給出結論或具體指示，說明占卜無法取代專業判斷，並建議諮詢相關專業人士。）`;
}

module.exports = { isCrisis, sensitiveTopics, sensitiveNote, CRISIS_MESSAGE };
