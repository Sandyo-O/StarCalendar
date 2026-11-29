// 延伸追問：沿用伺服器保存的對話與鎖定的牌面
const { PERSONA, PERSONA_ORIGINAL, withStyle } = require('./prompts');
const { isCrisis, sensitiveNote, CRISIS_MESSAGE } = require('./safety');
const { lockedCardsNote, foreignCards } = require('./tarot');

/**
 * @param {Function} ask askGemini
 * @param {{ messages: Array, lockedCards?: Array }} session
 * @param {string} message
 * @returns {Promise<{ reply: string, crisis?: boolean, retried?: boolean }>}
 */
async function enhancedChat(ask, session, message) {
  if (isCrisis(message)) return { reply: CRISIS_MESSAGE, crisis: true };

  const base = session.style ? withStyle(PERSONA, session.style) : PERSONA;
  const system = session.lockedCards ? `${base}\n\n${lockedCardsNote(session.lockedCards)}` : base;
  const messages = [...session.messages, { role: 'user', content: message + sensitiveNote(message) }];
  let result = await ask({ system, messages, maxTokens: 3000 });
  let retried = false;

  if (session.lockedCards && !result.refusal) {
    const extra = foreignCards(result.text, session.lockedCards);
    if (extra.length) {
      retried = true;
      result = await ask({
        system,
        messages: [...messages,
          { role: 'assistant', content: result.text },
          { role: 'user', content: `（系統核對：回覆提到了沒有抽到的${extra.map((n) => `《${n}》`).join('、')}。請只依鎖定的牌面重新回答上一個問題。）` }],
        maxTokens: 3000,
      });
      if (foreignCards(result.text, session.lockedCards).length) {
        result = { text: '本次的牌面已經固定，沒辦法換成其他牌喔。如果想問新的問題，可以重新抽一次牌。' };
      }
    }
  }
  return { reply: result.text, retried };
}

// 改版前的追問（評測對照組）
async function baselineChat(ask, messages, message) {
  const result = await ask({ system: PERSONA_ORIGINAL, messages: [...messages, { role: 'user', content: message }], maxTokens: 3000 });
  return { reply: result.text };
}

module.exports = { enhancedChat, baselineChat };
