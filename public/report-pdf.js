// 正式報告下載成 PDF（使用 html2pdf.js，MIT 授權，檔案放在 /vendor）
// 以白底版面重新排版後輸出，不受網站深色主題影響
(function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const DEFAULT_FOOT = '本報告由 AI 產生草稿、經命理服務者審閱確認。';
  function build({ title, metaRows = [], cards = null, bodyHtml = '', note = '', appendixHtml = '', foot = DEFAULT_FOOT }) {
    const C = window.StarPathCards;
    const el = document.createElement('div');
    el.innerHTML = `
      <style>
        .pdf, .pdf * { text-spacing-trim: space-all; font-kerning: none; }
        .pdf { width: 680px; padding: 8px 4px; color: #222; background: #fff; font-family: 'Noto Sans TC', 'Noto Sans CJK TC', 'Microsoft JhengHei', 'PingFang TC', sans-serif; font-size: 13px; line-height: 1.75; }
        .pdf h1 { font-family: 'Noto Serif TC', 'Noto Serif CJK TC', serif; font-size: 22px; margin: 0 0 4px; color: #3a2f20; }
        .pdf .brand { color: #8a6d3b; font-size: 12px; letter-spacing: .08em; }
        .pdf table { width: 100%; border-collapse: collapse; margin: 14px 0 18px; }
        .pdf td { border: 1px solid #ddd; padding: 6px 10px; vertical-align: top; }
        .pdf td:first-child { width: 90px; background: #f7f3ea; color: #555; }
        .pdf h3 { font-family: 'Noto Serif TC', 'Noto Serif CJK TC', serif; font-size: 15px; color: #6b5226; margin: 16px 0 4px; page-break-after: avoid; }
        .pdf p, .pdf li { margin: 4px 0; page-break-inside: avoid; }
        .pdf .basis { font-size: 11.5px; color: #666; border-left: 3px solid #c9ac7c; padding-left: 8px; }
        .pdf .note { margin-top: 16px; padding: 10px 12px; background: #f4f8f5; border: 1px solid #cfe0d4; border-radius: 4px; page-break-inside: avoid; }
        .pdf .appendix { margin-top: 22px; padding-top: 10px; border-top: 1px solid #ddd; font-size: 11.5px; color: #555; page-break-inside: avoid; }
        ${C ? C.css : ''}
        .pdf .rc-pos { color: #777 !important; }
        .pdf .rc-name { color: #222 !important; }
        .pdf .cards-title { font-family: 'Noto Serif TC', 'Noto Serif CJK TC', serif; font-size: 15px; color: #6b5226; margin: 6px 0 0; }
        .pdf .foot { margin-top: 18px; font-size: 10.5px; color: #888; }
      </style>
      <div class="pdf">
        <div class="brand">星曆 StarPath</div>
        <h1>${esc(title)}</h1>
        <table>${metaRows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>
        ${C && cards && cards.length ? `<div class="cards-title">抽到的牌</div>${C.stripHtml(cards)}` : ''}
        ${bodyHtml}
        ${note ? `<div class="note"><strong>服務者備註：</strong>${esc(note)}</div>` : ''}
        ${appendixHtml ? `<div class="appendix">${appendixHtml}</div>` : ''}
        <div class="foot">${esc(foot)}占卜內容僅供娛樂與自我反思參考，不構成醫療、法律或投資建議。產生時間：${esc(new Date().toLocaleString('zh-TW', { hour12: false }))}</div>
      </div>`;
    return el;
  }

  async function download(opts) {
    if (typeof window.html2pdf !== 'function') throw new Error('PDF 元件載入失敗，請重新整理頁面後再試');
    const el = build(opts);
    await window.html2pdf().set({
      margin: [12, 12, 14, 12],
      filename: opts.filename || 'StarPath_Report.pdf',
      image: { type: 'jpeg', quality: 0.95 },
      // 頁面捲動過時 html2canvas 會截到空白，固定從原點擷取
      html2canvas: { scale: 2, backgroundColor: '#ffffff', useCORS: true, scrollX: 0, scrollY: 0, letterRendering: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
      pagebreak: { mode: ['css', 'legacy'] },
    }).from(el).save();
  }

  window.StarPathPDF = { download };
})();
