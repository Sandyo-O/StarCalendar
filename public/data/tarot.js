// 78 張塔羅牌完整資料（大阿爾克那 22 張 + 小阿爾克那 56 張）
// 每張牌提供正位／逆位關鍵字（參考偉特塔羅常見牌義整理），AI 只能依這些關鍵字解說，程式會核對
const TAROT_DECK = [
  // ---------------- 大阿爾克那 Major Arcana ----------------
  { name: '愚者', symbol: '🃏', arcana: 'major', upright: '新開始、冒險、天真、自由', reversed: '魯莽、猶豫不決、風險失控' },
  { name: '魔術師', symbol: '🪄', arcana: 'major', upright: '創造力、行動力、資源整合', reversed: '操弄、才華未發揮、投機取巧' },
  { name: '女祭司', symbol: '🌙', arcana: 'major', upright: '直覺、內在智慧、神秘、靜觀', reversed: '忽視直覺、表裡不一、秘密曝光' },
  { name: '皇后', symbol: '👑', arcana: 'major', upright: '豐盛、母性、創造、滋養', reversed: '過度依賴、停滯、忽略自我' },
  { name: '皇帝', symbol: '🏛️', arcana: 'major', upright: '權威、秩序、穩定、掌控', reversed: '固執、專制、失去掌控' },
  { name: '教皇', symbol: '⛪', arcana: 'major', upright: '傳統、信念、指導、學習', reversed: '教條主義、叛逆、質疑體制' },
  { name: '戀人', symbol: '💞', arcana: 'major', upright: '選擇、和諧、深刻連結', reversed: '關係失衡、抉擇困難、價值衝突' },
  { name: '戰車', symbol: '🏎️', arcana: 'major', upright: '意志力、勝利、堅定前進', reversed: '失控、方向迷失、內耗' },
  { name: '力量', symbol: '🦁', arcana: 'major', upright: '溫柔堅韌、內在力量、勇氣', reversed: '自我懷疑、濫用力量、脆弱' },
  { name: '隱士', symbol: '🏮', arcana: 'major', upright: '內省、獨處、尋找答案', reversed: '孤立、逃避、封閉自己' },
  { name: '命運之輪', symbol: '🎡', arcana: 'major', upright: '轉機、循環、命運變化', reversed: '停滯、抗拒改變、時運不濟' },
  { name: '正義', symbol: '⚖️', arcana: 'major', upright: '公平、因果、理性判斷', reversed: '不公、逃避責任、偏見' },
  { name: '吊人', symbol: '🙃', arcana: 'major', upright: '換位思考、犧牲、暫停等待', reversed: '徒勞的犧牲、停滯不前' },
  { name: '死神', symbol: '🦋', arcana: 'major', upright: '結束、轉化、重生、告別舊階段', reversed: '抗拒改變、停滯、拖延結束' },
  { name: '節制', symbol: '🕊️', arcana: 'major', upright: '平衡、調和、耐心整合', reversed: '失衡、極端、缺乏耐性' },
  { name: '惡魔', symbol: '⛓️', arcana: 'major', upright: '束縛、慾望、物質誘惑', reversed: '掙脫束縛、覺察執念、解放' },
  { name: '高塔', symbol: '🌩️', arcana: 'major', upright: '劇變、崩解、突發真相', reversed: '延遲的崩壞、逃避必要的改變' },
  { name: '星星', symbol: '⭐', arcana: 'major', upright: '希望、療癒、信念、靈感', reversed: '失望、信心動搖、迷失方向' },
  { name: '月亮', symbol: '🌕', arcana: 'major', upright: '潛意識、幻象、不安、直覺考驗', reversed: '真相漸明、走出恐懼、誤解澄清' },
  { name: '太陽', symbol: '☀️', arcana: 'major', upright: '喜悅、成功、活力、清晰', reversed: '過度樂觀、短暫的陰霾、能量受阻' },
  { name: '審判', symbol: '📯', arcana: 'major', upright: '覺醒、重生、重要決定、召喚', reversed: '自我批判、猶豫不決、逃避覺醒' },
  { name: '世界', symbol: '🌍', arcana: 'major', upright: '圓滿、完成、整合、成就', reversed: '未竟之事、缺乏終點感、延宕' },
];

const SUITS = [
  { key: 'wands', name: '權杖', symbol: '🔥', theme: '熱情、事業、行動力' },
  { key: 'cups', name: '聖杯', symbol: '🌊', theme: '情感、關係、內心世界' },
  { key: 'swords', name: '寶劍', symbol: '⚔️', theme: '思想、衝突、決策' },
  { key: 'pentacles', name: '錢幣', symbol: '🪙', theme: '物質、財務、現實層面' },
];

// 小阿爾克那 56 張逐張牌義（參考偉特塔羅 Rider-Waite 常見解釋整理；關鍵字以「、」分隔，供程式核對）
const MINOR_MEANINGS = {
  權杖: [
    ['Ace／首牌', '靈感、新計畫、熱情啟動、創造力', '動力不足、計畫延遲、方向不明'],
    ['2', '規劃未來、做出決定、展望、跨出舒適圈', '害怕改變、猶豫不決、計畫受阻'],
    ['3', '擴展、遠見、等待成果、拓展視野', '延誤、準備不足、期待落空'],
    ['4', '慶祝、和諧、安定、階段性成就', '不安定、過渡期、家庭摩擦'],
    ['5', '競爭、意見分歧、衝突、摩擦', '避免衝突、衝突緩和、內耗'],
    ['6', '勝利、肯定、成功、受到讚揚', '自負、名不副實、失去信心'],
    ['7', '堅守立場、面對挑戰、捍衛、勇氣', '疲於應付、想放棄、退縮'],
    ['8', '快速進展、行動、消息到來、順勢而行', '延誤、受阻、步調混亂'],
    ['9', '堅持到底、防備、韌性、最後關頭', '精疲力盡、過度防衛、想放棄'],
    ['10', '負擔過重、責任、壓力、辛苦', '卸下重擔、學會分工、壓力過大'],
    ['侍者／侍衛', '熱忱、探索、新消息、好奇心', '三分鐘熱度、缺乏方向、消息延遲'],
    ['騎士', '冒險、衝勁、熱情行動、勇往直前', '魯莽、急躁、半途而廢'],
    ['皇后', '自信、熱情、獨立、魅力', '善妒、情緒化、缺乏自信'],
    ['國王', '領導力、遠見、魄力、開創', '專斷、急躁、期望過高'],
  ],
  聖杯: [
    ['Ace／首牌', '新的感情、情感流露、愛、直覺', '情感壓抑、心門關閉、失落'],
    ['2', '連結、互相吸引、夥伴關係、和解', '關係失衡、溝通不良、分歧'],
    ['3', '友誼、慶祝、團聚、分享喜悅', '過度放縱、小圈圈、關係疏遠'],
    ['4', '冷淡、不滿足、沉思、錯過機會', '重新振作、接受新機會、走出低潮'],
    ['5', '失落、遺憾、悲傷、只看見失去', '走出傷痛、接受、重新出發'],
    ['6', '回憶、純真、舊識、懷舊', '活在過去、無法放下、不切實際'],
    ['7', '幻想、選擇過多、不切實際、白日夢', '看清現實、做出選擇、專注目標'],
    ['8', '離開、放下、尋找更深的意義、轉身', '害怕離開、猶豫、逃避'],
    ['9', '滿足、願望實現、享受、知足', '貪心、表面滿足、願望落空'],
    ['10', '圓滿、家庭和樂、幸福、情感穩定', '家庭不和、期待落差、關係疏離'],
    ['侍者／侍衛', '新的情感訊息、敏感、創意、好奇', '情緒化、不成熟、逃避感受'],
    ['騎士', '浪漫、追求、邀約、跟隨內心', '不切實際、情緒起伏、承諾不穩'],
    ['皇后', '同理心、溫柔、直覺、照顧他人', '情緒依賴、過度犧牲、界線不清'],
    ['國王', '情緒穩定、包容、成熟、善解人意', '情緒壓抑、冷漠、操控'],
  ],
  寶劍: [
    ['Ace／首牌', '突破、清晰、真相、新想法', '思緒混亂、誤判、溝通失誤'],
    ['2', '僵局、猶豫不決、逃避選擇、兩難', '資訊過多、做出決定、情緒爆發'],
    ['3', '心碎、傷痛、失望、分離', '療傷、釋放痛苦、逐漸復原'],
    ['4', '休息、暫停、沉澱、恢復', '休息不足、重新出發、焦躁不安'],
    ['5', '爭執、勝之不武、衝突、兩敗俱傷', '和解、放下爭執、反省'],
    ['6', '過渡、離開困境、轉變、前往平靜', '困在原地、無法放下、阻礙'],
    ['7', '策略、隱瞞、取巧、獨自行動', '坦白、良心不安、計畫敗露'],
    ['8', '受困、自我設限、無力感、束縛', '掙脫束縛、看見出路、重獲自由'],
    ['9', '焦慮、失眠、擔憂、過度思考', '走出焦慮、尋求協助、恐懼減輕'],
    ['10', '谷底、結束、痛苦、最壞情況', '觸底反彈、復原、重新開始'],
    ['侍者／侍衛', '好奇、觀察、求知、新想法', '口不擇言、多疑、計畫不周'],
    ['騎士', '果斷、直接、行動迅速、追求目標', '衝動、莽撞、言語傷人'],
    ['皇后', '理性、獨立、直率、清楚界線', '冷酷、尖銳、過度批判'],
    ['國王', '理智、權威、公正、清晰判斷', '冷漠、濫用權力、操弄'],
  ],
  錢幣: [
    ['Ace／首牌', '新機會、財務起步、穩定基礎、實際收穫', '錯失機會、規劃不足、財務不穩'],
    ['2', '平衡、兼顧、靈活應變、調度', '手忙腳亂、失衡、分身乏術'],
    ['3', '合作、專業、團隊、技能精進', '缺乏合作、品質不佳、不受重視'],
    ['4', '保守、守財、安全感、控制', '過度執著、吝嗇、害怕失去'],
    ['5', '困頓、匱乏、被排擠、經濟壓力', '走出困境、獲得幫助、逐漸恢復'],
    ['6', '給予、分享、互助、慷慨', '施捨不均、附帶條件、債務'],
    ['7', '耐心等待、評估、長期投資、成長中', '缺乏耐心、成果不如預期、白費力氣'],
    ['8', '專注、精進技藝、勤奮、累積', '缺乏熱情、敷衍、重複乏味'],
    ['9', '自給自足、成果、獨立、享受收穫', '過度工作、表面富足、依賴他人'],
    ['10', '財富、家族、長久穩定、傳承', '家族紛爭、財務損失、根基動搖'],
    ['侍者／侍衛', '學習、踏實、新機會、腳踏實地', '拖延、缺乏規劃、不切實際'],
    ['騎士', '穩健、負責、按部就班、可靠', '停滯、過度保守、死板'],
    ['皇后', '務實、照顧、富足、生活經營', '過度操心、忽略自己、物質至上'],
    ['國王', '財富、穩定、成功、可靠的領導', '貪婪、固執、過度追求物質'],
  ],
};

const MINOR_ARCANA = [];
SUITS.forEach((suit) => {
  MINOR_MEANINGS[suit.name].forEach(([rank, upright, reversed]) => {
    MINOR_ARCANA.push({
      name: `${suit.name}${rank}`,
      symbol: suit.symbol,
      arcana: 'minor',
      suit: suit.name,
      rank,
      upright: `${upright}（${suit.theme}）`,
      reversed: `${reversed}（${suit.theme}）`,
    });
  });
});

const FULL_DECK = [...TAROT_DECK, ...MINOR_ARCANA];

const SPREADS = {
  single: { label: '單張牌｜今日指引', positions: ['當下的訊息'] },
  three: { label: '三張牌｜過去・現在・未來', positions: ['過去', '現在', '未來'] },
  choice: { label: '二選一｜比較兩個選項', positions: ['目前的狀況', '選擇 A 的發展', '選擇 B 的發展', '你需要注意的事'] },
  relationship: { label: '關係牌陣｜你與對方', positions: ['你的狀態', '對方的狀態', '兩人之間的關係', '接下來的發展', '給你的建議'] },
  celtic: {
    label: '凱爾特十字｜完整深度解讀',
    positions: [
      '現況核心', '當前的挑戰', '意識層面／目標', '潛意識／根源',
      '過去的影響', '即將到來', '你自己的態度', '外在環境／他人',
      '希望與恐懼', '最終結果',
    ],
  },
};

// 依問題推薦牌陣：用關鍵字規則判斷，結果可預期、可測試，也不花 API 費用
const SPREAD_RULES = [
  { key: 'choice', words: ['還是', '或是', '哪一個', '哪個好', '選哪', '二選一', '要不要', '該不該', '應不應該'], reason: '你的問題是在選項之間做決定，二選一牌陣能並排比較兩條路' },
  { key: 'relationship', words: ['感情', '曖昧', '喜歡', '對方', '另一半', '男友', '女友', '伴侶', '復合', '告白', '他對我', '她對我', '朋友關係', '同事關係', '家人'], reason: '你的問題和另一個人有關，關係牌陣會分別看你、對方與兩人之間' },
  { key: 'single', words: ['今天', '今日', '明天', '這週', '本週', '一句話'], reason: '你的問題聚焦在短時間的提醒，單張牌最直接' },
  { key: 'celtic', words: ['人生', '整體', '全面', '深入', '未來一年', '迷惘', '方向'], reason: '你的問題涵蓋層面較廣，凱爾特十字可以從多個角度完整分析' },
];

function recommendSpread(question) {
  const q = String(question || '').trim();
  if (!q) return { key: 'single', reason: '沒有特定問題時，用單張牌抽一個今日指引' };
  // 二選一、關係類的判斷優先於時間詞
  for (const rule of SPREAD_RULES) {
    if (rule.words.some((w) => q.includes(w))) return { key: rule.key, reason: rule.reason };
  }
  return { key: 'three', reason: '一般問題適合用過去・現在・未來看事情的脈絡' };
}

function drawCards(spreadKey) {
  const spread = SPREADS[spreadKey] || SPREADS.three;
  const deck = [...FULL_DECK];
  const drawn = [];
  for (const position of spread.positions) {
    const idx = Math.floor(Math.random() * deck.length);
    const card = deck.splice(idx, 1)[0];
    const reversed = Math.random() < 0.45;
    drawn.push({ position, name: card.name, symbol: card.symbol, reversed, meaning: reversed ? card.reversed : card.upright });
  }
  return drawn;
}

// 讓後端（Node.js）也能使用同一份牌資料；瀏覽器端不受影響
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { TAROT_DECK, FULL_DECK, SPREADS, SUITS, recommendSpread };
}
