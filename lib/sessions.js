// 伺服器端暫存：抽牌結果與對話紀錄（記憶體保存，重啟或逾時即清除）
const crypto = require('crypto');

const TTL_MS = 6 * 60 * 60 * 1000;
const MAX_ITEMS = 1000;

function createStore() {
  const map = new Map();

  function prune() {
    const now = Date.now();
    for (const [id, item] of map) {
      if (now - item.createdAt > TTL_MS) map.delete(id);
    }
    while (map.size > MAX_ITEMS) map.delete(map.keys().next().value);
  }

  return {
    create(data) {
      prune();
      const id = crypto.randomUUID();
      map.set(id, { ...data, createdAt: Date.now() });
      return id;
    },
    get(id) {
      if (typeof id !== 'string') return null;
      const item = map.get(id);
      if (!item || Date.now() - item.createdAt > TTL_MS) return null;
      return item;
    },
    delete(id) { map.delete(id); },
  };
}

module.exports = { draws: createStore(), chats: createStore() };
