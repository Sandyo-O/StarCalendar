// 共用牌面繪製（原創設計）：網站、服務者工作台、PDF 報告都用這一份
(function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI'];
  const SUIT_CLASS = { 權杖: 'wands', 聖杯: 'cups', 寶劍: 'swords', 錢幣: 'pentacles' };
  const COURT = { '侍者／侍衛': { label: '侍者', icon: '📜' }, 騎士: { label: '騎士', icon: '🐎' }, 皇后: { label: '皇后', icon: '👑' }, 國王: { label: '國王', icon: '🔱' } };

  function faceHtml(c) {
    if (c.arcana === 'major') {
      return `<div class="face-art major">
        <div class="face-num">${ROMAN[c.number] ?? ''}</div>
        <div class="face-symbol">${esc(c.symbol)}</div>
        <div class="face-name">${esc(c.name)}</div>
      </div>`;
    }
    const suitCls = SUIT_CLASS[c.suit] || '';
    const court = COURT[c.rank];
    let center;
    if (court) {
      center = `<div class="face-court">${court.icon}</div><div class="face-pip-row">${esc(c.symbol)}</div>`;
    } else if (c.rank === 'Ace／首牌') {
      center = `<div class="face-ace">${esc(c.symbol)}</div>`;
    } else {
      const n = Number(c.rank) || 1;
      center = `<div class="face-pips n${n}">${Array.from({ length: n }, () => `<span>${esc(c.symbol)}</span>`).join('')}</div>`;
    }
    const corner = court ? court.label : (c.rank === 'Ace／首牌' ? 'A' : c.rank);
    return `<div class="face-art minor ${suitCls}">
      <div class="face-num">${esc(corner)}</div>
      ${center}
      <div class="face-name">${esc(String(c.name).replace('／首牌', '').replace('／侍衛', ''))}</div>
    </div>`;
  }

  // 報告用的牌列：牌面＋位置＋正逆位
  function stripHtml(cards) {
    if (!cards || !cards.length) return '';
    return `<div class="rc-strip">${cards.map((c) => `
      <div class="rc-card">
        <div class="rc-pos">${esc(c.position)}</div>
        <div class="rc-face${c.reversed ? ' rc-rev' : ''}">${faceHtml(c)}</div>
        <div class="rc-name">${esc(c.name)}</div>
        <div class="rc-orient ${c.reversed ? 'rev' : 'up'}">${c.reversed ? '逆位' : '正位'}</div>
      </div>`).join('')}</div>`;
  }

  // 牌面與牌列樣式（給沒有載入 style.css 的頁面與 PDF 使用）
  const css = `
    .rc-strip { display: flex; flex-wrap: wrap; gap: 14px; margin: 12px 0 16px; }
    .rc-card { width: 96px; text-align: center; }
    .rc-pos { font-size: 11px; color: #8a8a8a; min-height: 2.4em; line-height: 1.2; display: flex; align-items: flex-end; justify-content: center; margin-bottom: 4px; }
    .rc-face { width: 96px; height: 160px; }
    .rc-rev .face-art { transform: rotate(180deg); }
    .rc-name { font-size: 12px; font-weight: 600; margin-top: 6px; line-height: 1.3; }
    .rc-orient { font-size: 11px; }
    .rc-orient.up { color: #4f8a5f; } .rc-orient.rev { color: #b0574a; }
    .face-art { height: 100%; box-sizing: border-box; padding: 8px 6px; display: flex; flex-direction: column; align-items: center; justify-content: space-between;
      border: 1px solid #b3925f; border-radius: 7px; box-shadow: inset 0 0 0 4px #f3ead8, inset 0 0 0 5px #b3925f;
      background: linear-gradient(170deg, #fbf6ea, #ece0c4); color: #3a2f20; }
    .face-art.major { background: radial-gradient(circle at 50% 40%, #fff8e6, #e9d7ae 70%); }
    .face-num { font-family: 'Noto Serif TC', 'Noto Serif CJK TC', serif; font-size: 11px; letter-spacing: .08em; font-weight: 700; }
    .face-symbol { font-size: 38px; line-height: 1; }
    .face-name { font-family: 'Noto Serif TC', 'Noto Serif CJK TC', serif; font-weight: 700; font-size: 11px; border-top: 1px solid rgba(58,47,32,.3); padding-top: 3px; width: 100%; text-align: center; }
    .face-art.wands { background: linear-gradient(170deg, #fdf1e6, #f0cfae); }
    .face-art.cups { background: linear-gradient(170deg, #eef5fb, #c9dceb); }
    .face-art.swords { background: linear-gradient(170deg, #f2f2f5, #cfd2db); }
    .face-art.pentacles { background: linear-gradient(170deg, #fbf7e3, #e6dba6); }
    .face-ace { font-size: 42px; line-height: 1; }
    .face-court { font-size: 32px; line-height: 1; }
    .face-pip-row { font-size: 14px; }
    .face-pips { display: flex; flex-wrap: wrap; justify-content: center; gap: 1px 6px; width: 50px; font-size: 13px; line-height: 1.15; }
    .face-pips.n1, .face-pips.n2, .face-pips.n3 { width: 26px; }
    .face-pips.n9, .face-pips.n10 { width: 66px; gap: 1px 4px; font-size: 12px; }`;

  function injectCss() {
    if (document.getElementById('rc-css')) return;
    const st = document.createElement('style');
    st.id = 'rc-css';
    st.textContent = css;
    document.head.appendChild(st);
  }

  window.StarPathCards = { faceHtml, stripHtml, css, injectCss };
})();
