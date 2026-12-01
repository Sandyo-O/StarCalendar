// 星曆 前端邏輯
(() => {
  // 帳號狀態（登入後紀錄跨裝置保存；未登入為訪客模式）
  let account = null; // { token, user }
  let myHistoryDirty = false;
  const views = {};
  document.querySelectorAll('.view').forEach((v) => { views[v.id] = v; });

  // 使用者輸入或資料放進 HTML 前先跳脫，避免被插入惡意語法
  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ---------- 占卜師風格 ----------
  let currentStyle = 'gentle';
  document.querySelectorAll('.style-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      currentStyle = btn.dataset.style;
      document.querySelectorAll('.style-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-checked', b === btn ? 'true' : 'false');
      });
    });
  });

  function showView(id) {
    Object.values(views).forEach((v) => v.classList.remove('active'));
    views[id].classList.add('active');
    if (id === 'view-me') { renderMyShares(); refreshAccount(); }
    // 選完算命方式後，把風格選擇放到該頁表單的最上方
    const firstForm = views[id].querySelector('.form-block');
    const picker = document.querySelector('.style-picker');
    if (firstForm && picker) firstForm.parentNode.insertBefore(picker, firstForm);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  document.querySelectorAll('.back-btn').forEach((btn) => {
    btn.addEventListener('click', () => showView('view-select'));
  });

  // -------------------------------------------------------------------
  // 出生地下拉選單（共用同一份縣市清單，需與 lib/calendar.js 的
  // TW_LONGITUDES 保持一致）
  // -------------------------------------------------------------------
  const TW_CITIES = [
    '台北市', '新北市', '基隆市', '桃園市', '新竹市', '新竹縣', '苗栗縣', '台中市',
    '彰化縣', '南投縣', '雲林縣', '嘉義市', '嘉義縣', '台南市', '高雄市', '屏東縣',
    '宜蘭縣', '花蓮縣', '台東縣', '澎湖縣', '金門縣', '連江縣',
  ];
  document.querySelectorAll('.city-select').forEach((sel) => {
    TW_CITIES.forEach((city) => {
      const opt = document.createElement('option');
      opt.value = city;
      opt.textContent = city;
      sel.appendChild(opt);
    });
  });

  // -------------------------------------------------------------------
  // 方式選擇
  // -------------------------------------------------------------------
  const BIRTH_TITLES = {
    ziwei: '紫微斗數解讀',
    bazi: '八字命理解讀',
    astro: '星座占星解讀',
  };
  let currentBirthMethod = null;

  document.querySelectorAll('.method-card').forEach((card) => {
    card.addEventListener('click', () => {
      const method = card.dataset.method;
      lastMethod = method;
      if (method === 'tarot') {
        resetTarot();
        showView('view-tarot');
      } else if (method === 'name') {
        showView('view-name');
      } else if (method === 'face') {
        showView('view-face');
      } else if (method === 'compat') {
        showView('view-compat');
      } else {
        currentBirthMethod = method;
        document.getElementById('birth-title').textContent = BIRTH_TITLES[method];
        document.getElementById('birth-place-group').classList.toggle('hidden', method === 'astro');
        showView('view-birth');
      }
    });
  });

  // -------------------------------------------------------------------
  // 塔羅
  // -------------------------------------------------------------------
  let drawnCards = [];
  let drawId = null;

  function resetTarot() {
    drawnCards = [];
    drawId = null;
    document.getElementById('tarot-cards').innerHTML = '';
    document.getElementById('tarot-deck').innerHTML = '';
    document.getElementById('tarot-deck').classList.remove('done');
    document.getElementById('tarot-stage').classList.add('hidden');
    document.getElementById('btn-draw').textContent = document.body.classList.contains('collab') ? '開始抽牌' : '抽牌';
    document.getElementById('btn-tarot-interpret').classList.add('hidden');
  }

  // ---------- 牌面繪製（原創設計，不使用他人牌卡圖） ----------
  // 牌面繪製改用共用元件（card-face.js），網站、工作台與 PDF 一致
  const cardFaceHtml = (c) => window.StarPathCards.faceHtml(c);

  // ---------- 抽牌流程：洗牌 → 攤牌 → 使用者選牌 → 翻牌 ----------
  let pickTotal = 0;
  let picking = false;

  // ---------- 依問題推薦牌陣 ----------
  const SPREAD_NAMES = { single: '單張牌', three: '三張牌', choice: '二選一', relationship: '關係牌陣', celtic: '凱爾特十字' };
  let adviceTimer = null;
  function updateSpreadAdvice() {
    const q = document.getElementById('tarot-question').value;
    const box = document.getElementById('spread-advice');
    if (!q.trim()) { box.innerHTML = ''; return; }
    const rec = recommendSpread(q);
    const current = document.querySelector('input[name="spread"]:checked').value;
    box.innerHTML = `<span>✨ 推薦使用<strong>「${SPREAD_NAMES[rec.key]}」</strong>：${esc(rec.reason)}</span>${
      current === rec.key ? '<span class="applied">已套用</span>' : `<button type="button" class="advice-apply" data-key="${rec.key}">套用</button>`}`;
  }
  document.getElementById('tarot-question').addEventListener('input', () => {
    clearTimeout(adviceTimer);
    adviceTimer = setTimeout(updateSpreadAdvice, 350);
  });
  document.querySelectorAll('input[name="spread"]').forEach((r) => r.addEventListener('change', updateSpreadAdvice));
  document.getElementById('spread-advice').addEventListener('click', (e) => {
    const btn = e.target.closest('.advice-apply');
    if (!btn) return;
    document.querySelector(`input[name="spread"][value="${btn.dataset.key}"]`).checked = true;
    updateSpreadAdvice();
  });

  function setHint(text) { document.getElementById('tarot-hint').textContent = text; }

  document.getElementById('btn-draw').addEventListener('click', async () => {
    const spreadKey = document.querySelector('input[name="spread"]:checked').value;
    const drawBtn = document.getElementById('btn-draw');
    drawBtn.disabled = true;
    resetTarot();
    let data;
    try {
      // 伺服器洗好整副牌，只回傳牌數；牌面要等使用者選了才揭曉
      data = await postJSON('/api/tarot/draw', { spread: spreadKey });
    } catch (e) {
      alert(e.message);
      drawBtn.disabled = false;
      return;
    }
    drawId = data.drawId;
    pickTotal = data.positions.length;

    // 牌位
    const slots = document.getElementById('tarot-cards');
    slots.innerHTML = data.positions.map((p, i) => `
      <div class="slot" data-slot="${i}">
        <div class="slot-label">${esc(p)}</div>
        <div class="flip"><div class="card-back"></div><div class="card-face"></div></div>
        <div class="slot-info"></div>
      </div>`).join('');

    // 洗牌動畫
    const stage = document.getElementById('tarot-stage');
    const shuffle = document.getElementById('tarot-shuffle');
    const deckEl = document.getElementById('tarot-deck');
    stage.classList.remove('hidden');
    deckEl.innerHTML = '';
    shuffle.innerHTML = Array.from({ length: 7 }, (_, i) => `<div class="card-back shuffling" style="--i:${i}"></div>`).join('');
    shuffle.classList.remove('hidden');
    setHint('洗牌中……請在心裡默念你的問題');
    await new Promise((r) => setTimeout(r, 1600));
    shuffle.classList.add('hidden');

    // 攤開 78 張背面朝上的牌
    deckEl.innerHTML = Array.from({ length: data.deckSize }, (_, i) =>
      `<button type="button" class="deck-card card-back" data-index="${i}" style="animation-delay:${i * 8}ms" aria-label="第 ${i + 1} 張牌"></button>`).join('');
    setHint(`憑直覺選出 ${pickTotal} 張牌（已選 0／${pickTotal}）`);
    drawBtn.disabled = false;
    drawBtn.textContent = '重新洗牌';
  });

  document.getElementById('tarot-deck').addEventListener('click', async (e) => {
    const el = e.target.closest('.deck-card');
    if (!el || picking || el.classList.contains('picked') || !drawId) return;
    picking = true;
    el.classList.add('picked');
    try {
      const data = await postJSON('/api/tarot/pick', { drawId, index: Number(el.dataset.index) });
      const c = data.card;
      drawnCards.push(c);
      const slot = document.querySelector(`.slot[data-slot="${drawnCards.length - 1}"]`);
      slot.querySelector('.card-face').innerHTML = cardFaceHtml(c);
      slot.querySelector('.card-face').classList.toggle('reversed', c.reversed);
      slot.classList.add('filled');
      setTimeout(() => slot.querySelector('.flip').classList.add('flipped'), 60);
      setTimeout(() => {
        slot.querySelector('.slot-info').innerHTML =
          `<span class="slot-name">${esc(c.name)}</span><span class="slot-orient ${c.reversed ? 'rev' : 'up'}">${c.reversed ? '逆位' : '正位'}</span>`;
      }, 700);
      setHint(data.done ? '牌已選好，牌面已鎖定' : `憑直覺選出 ${pickTotal} 張牌（已選 ${drawnCards.length}／${pickTotal}）`);
      if (data.done) {
        document.getElementById('tarot-deck').classList.add('done');
        setTimeout(() => {
          document.getElementById('tarot-stage').classList.add('hidden');
          document.getElementById('btn-tarot-interpret').classList.remove('hidden');
        }, 1100);
      }
    } catch (err) {
      el.classList.remove('picked');
      alert(err.message);
    } finally {
      picking = false;
    }
  });

  document.getElementById('btn-tarot-interpret').addEventListener('click', async () => {
    const question = document.getElementById('tarot-question').value.trim();
    if (!drawId) { alert('請先抽牌'); return; }

    showResultView('占卜師正在感應牌陣中的訊息……');
    // 解讀較久，輪流顯示目前步驟
    const steps = ['占卜師正在感應牌陣中的訊息……', '正在逐張解讀牌面……', '正在核對牌名與正逆位……', '正在確認每段解讀的依據……'];
    let step = 0;
    const timer = setInterval(() => {
      step = (step + 1) % steps.length;
      document.getElementById('loading-text').textContent = steps[step];
    }, 2500);
    try {
      const data = await postJSON('/api/reading', {
        method: 'tarot',
        drawId,
        question,
      });
      drawId = null;
      document.getElementById('btn-tarot-interpret').classList.add('hidden');
      renderResult(data, data.chart ? buildTarotChartHtml(data.chart.cards, data.check, data.chart.structure) : '');
    } catch (e) {
      renderError(e);
    } finally {
      clearInterval(timer);
    }
  });

  function buildTarotChartHtml(cards, check, chartStructure) {
    const rows = cards.map((c) => `${esc(c.position)}：${esc(c.symbol)} ${esc(c.name)}（${c.reversed ? '逆位' : '正位'}） — ${esc(c.meaning)}`);
    let badge = '';
    if (check && check.passed) {
      badge = `<div class="check-badge ok">✓ 解讀已通過牌面核對${check.attempts > 1 ? '（重新生成 1 次）' : ''}</div>`;
    } else if (check && check.fallback) {
      badge = '<div class="check-badge warn">AI 解讀未通過核對，已改為顯示基本牌義</div>';
    }
    if (check && check.items) {
      const rows = check.items.map((t) => `<div class="qc-row"><span>${esc(t)}</span><span class="${check.passed ? 'qc-ok' : 'qc-no'}">${check.passed ? '✓ 通過' : '未通過'}</span></div>`).join('');
      const rejected = (check.rejected || []).filter((e) => e.length)
        .map((errs, i) => `<p class="rejected">第 ${i + 1} 次生成被退回：${errs.map(esc).join('；')}</p>`).join('');
      badge += `<details class="check-detail" open><summary>AI 解讀品質檢查報告</summary><div class="qc-list">${rows}
        <div class="qc-row"><span>詮釋是否合理、是否符合你的情境</span><span class="qc-manual">需人工判斷</span></div></div>${rejected}
        <p class="qc-note">「通過」代表解讀與抽到的牌、牌義資料一致，不代表解讀內容一定正確。需要專業意見時，可以在下方申請命理師審閱。</p></details>`;
    }
    const structure = (chartStructure && chartStructure.facts.length)
      ? `<div class="structure-box"><strong>牌陣結構分析（程式計算）</strong><ul>${chartStructure.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>`
      : '';
    return `<strong>本次抽牌紀錄（牌面已鎖定）</strong>\n${rows.join('\n')}${badge}${structure}`;
  }

  // -------------------------------------------------------------------
  // 紫微 / 八字 / 星座（共用出生資料表單）
  // -------------------------------------------------------------------
  const timeInput = document.getElementById('birth-time');
  const timeUnknown = document.getElementById('birth-time-unknown');
  timeUnknown.addEventListener('change', () => {
    timeInput.disabled = timeUnknown.checked;
    if (timeUnknown.checked) timeInput.value = '';
  });

  document.getElementById('btn-birth-submit').addEventListener('click', async () => {
    const birthDate = document.getElementById('birth-date').value;
    if (!birthDate) { alert('請選擇出生日期'); return; }

    const payload = {
      method: currentBirthMethod,
      name: document.getElementById('birth-name').value.trim(),
      gender: document.querySelector('input[name="birth-gender"]:checked').value,
      birthDate,
      birthTime: timeUnknown.checked ? null : (timeInput.value || null),
      birthPlace: document.getElementById('birth-place').value || null,
      question: document.getElementById('birth-question').value.trim(),
    };

    const loadingTexts = {
      ziwei: '占卜師正在起紫微命盤，安十二宮諸星……',
      bazi: '占卜師正在排四柱八字，論五行生剋……',
      astro: '占卜師正在對照星軌，尋找你的太陽星座……',
    };
    showResultView(loadingTexts[currentBirthMethod] || '占卜師正在推演命盤……');

    try {
      const data = await postJSON('/api/reading', payload);
      renderResult(data, buildBirthChartHtml(currentBirthMethod, data.chart));
    } catch (e) {
      renderError(e);
    }
  });

  function buildBirthChartHtml(method, chart) {
    if (!chart) return '';
    if (method === 'bazi') return buildBaziChartHtml(chart);
    if (method === 'ziwei') return buildZiweiChartHtml(chart);
    if (method === 'astro') {
      return `<strong>太陽星座：${esc(chart.xingzuo)}　生肖：${esc(chart.shengxiao)}</strong>`;
    }
    return '';
  }

  function correctionNoteHtml(chart) {
    if (!chart.birthPlace) return '';
    const sign = chart.offsetMinutes > 0 ? '+' : '';
    return `<div class="chart-correction-note">已依出生地「${esc(chart.birthPlace)}」校正真太陽時：${sign}${chart.offsetMinutes} 分鐘</div>`;
  }

  function buildBaziChartHtml(chart) {
    const cols = [
      { label: '年柱', pillar: chart.pillars.year, wx: chart.wuxing.year, ss: null },
      { label: '月柱', pillar: chart.pillars.month, wx: chart.wuxing.month, ss: chart.shishen.month },
      { label: '日柱', pillar: chart.pillars.day, wx: chart.wuxing.day, ss: null },
      { label: '時柱', pillar: chart.pillars.time, wx: chart.wuxing.time, ss: chart.shishen.time },
    ];
    const cells = cols.map((c) => `
      <div class="bazi-col">
        <div class="bazi-col-label">${c.label}</div>
        <div class="bazi-pillar">${c.pillar || '未知'}</div>
        <div class="bazi-wx">${c.wx || ''}</div>
        ${c.ss ? `<div class="bazi-ss">十神：${c.ss}</div>` : ''}
      </div>`).join('');

    return `
      <div class="rich-chart bazi-chart">${cells}</div>
      <div class="chart-meta">生肖：${chart.shengxiao}　西洋星座：${chart.xingzuo}　農曆：${chart.lunarDate}</div>
      ${chart.timeKnown ? '' : '<div class="chart-correction-note">未提供確切出生時辰，時柱僅供參考</div>'}
      ${correctionNoteHtml(chart)}
    `;
  }

  const ZIWEI_GRID = {
    巳: [1, 1], 午: [1, 2], 未: [1, 3], 申: [1, 4],
    辰: [2, 1], 酉: [2, 4],
    卯: [3, 1], 戌: [3, 4],
    寅: [4, 1], 丑: [4, 2], 子: [4, 3], 亥: [4, 4],
  };

  function buildZiweiChartHtml(chart) {
    const cells = chart.palaces.map((p) => {
      const [row, col] = ZIWEI_GRID[p.branch] || [1, 1];
      const stars = [...p.majorStars, ...p.minorStars];
      const starsHtml = stars.length
        ? stars.map((s) => `<span class="ziwei-star">${s}</span>`).join('')
        : '<span class="ziwei-star empty">（空宮）</span>';
      const tags = [];
      if (p.name === '命宮') tags.push('<span class="ziwei-tag">命</span>');
      if (p.isBodyPalace) tags.push('<span class="ziwei-tag">身</span>');
      return `
        <div class="ziwei-cell" style="grid-row:${row};grid-column:${col};">
          <div class="ziwei-cell-head">
            <span class="ziwei-palace-name">${p.name}</span>
            ${tags.join('')}
          </div>
          <div class="ziwei-ganzhi">${p.stem}${p.branch}</div>
          <div class="ziwei-stars">${starsHtml}</div>
        </div>`;
    }).join('');

    const center = `
      <div class="ziwei-center">
        <div class="ziwei-center-title">命盤總覽</div>
        <div>命主：${chart.soul}</div>
        <div>身主：${chart.body}</div>
        <div>五行局：${chart.fiveElementsClass}</div>
        <div>生肖：${chart.zodiac}</div>
        <div>星座：${chart.sign}</div>
      </div>`;

    return `
      <div class="rich-chart ziwei-chart">${cells}${center}</div>
      ${chart.timeKnown ? '' : '<div class="chart-correction-note">未提供確切出生時辰，本盤以中午 12 點暫代排出，僅供參考</div>'}
      ${correctionNoteHtml(chart)}
    `;
  }

  // -------------------------------------------------------------------
  // 合盤配對
  // -------------------------------------------------------------------
  function wireTimeUnknown(timeId, unknownId) {
    const timeEl = document.getElementById(timeId);
    const unknownEl = document.getElementById(unknownId);
    unknownEl.addEventListener('change', () => {
      timeEl.disabled = unknownEl.checked;
      if (unknownEl.checked) timeEl.value = '';
    });
  }
  wireTimeUnknown('compat-a-time', 'compat-a-time-unknown');
  wireTimeUnknown('compat-b-time', 'compat-b-time-unknown');

  function collectCompatPerson(prefix) {
    const timeUnknown = document.getElementById(`${prefix}-time-unknown`).checked;
    return {
      name: document.getElementById(`${prefix}-name`).value.trim(),
      gender: document.querySelector(`input[name="${prefix}-gender"]:checked`).value,
      birthDate: document.getElementById(`${prefix}-date`).value,
      birthTime: timeUnknown ? null : (document.getElementById(`${prefix}-time`).value || null),
      birthPlace: document.getElementById(`${prefix}-place`).value || null,
    };
  }

  document.getElementById('btn-compat-submit').addEventListener('click', async () => {
    const system = document.querySelector('input[name="compat-system"]:checked').value;
    const relation = document.querySelector('input[name="compat-relation"]:checked').value;
    const personA = collectCompatPerson('compat-a');
    const personB = collectCompatPerson('compat-b');
    if (!personA.birthDate || !personB.birthDate) { alert('請填寫兩人的出生日期'); return; }

    const payload = {
      method: 'compat',
      system,
      relation,
      personA,
      personB,
      question: document.getElementById('compat-question').value.trim(),
    };

    showResultView('占卜師正在比對兩人的命盤，尋找緣分的軌跡……');
    try {
      const data = await postJSON('/api/reading', payload);
      renderResult(data, buildCompatChartHtml(system, data.chart));
    } catch (e) {
      renderError(e);
    }
  });

  function buildCompatChartHtml(system, chart) {
    if (!chart) return '';
    const builder = system === 'ziwei' ? buildZiweiChartHtml : buildBaziChartHtml;
    return `
      <div class="compat-person">
        <div class="compat-person-title">${esc(chart.personALabel)}</div>
        ${builder(chart.personA)}
      </div>
      <div class="compat-divider">與</div>
      <div class="compat-person">
        <div class="compat-person-title">${esc(chart.personBLabel)}</div>
        ${builder(chart.personB)}
      </div>
    `;
  }

  // -------------------------------------------------------------------
  // 姓名學
  // -------------------------------------------------------------------
  document.getElementById('btn-name-submit').addEventListener('click', async () => {
    const surname = document.getElementById('name-surname').value.trim();
    const givenName = document.getElementById('name-given').value.trim();
    if (!surname && !givenName) { alert('請至少輸入姓氏或名字'); return; }

    const payload = {
      method: 'name',
      surname,
      givenName,
      gender: document.querySelector('input[name="name-gender"]:checked').value,
      birthDate: document.getElementById('name-birthdate').value || null,
      question: document.getElementById('name-question').value.trim(),
    };

    showResultView('占卜師正在細細品味這個名字的字義與音韻……');
    try {
      const data = await postJSON('/api/reading', payload);
      renderResult(data, `<strong>解讀對象：</strong>${esc(surname)}${esc(givenName)}`);
    } catch (e) {
      renderError(e);
    }
  });

  // -------------------------------------------------------------------
  // 面相手相
  // -------------------------------------------------------------------
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`face-tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  const facePhotoInput = document.getElementById('face-photo');
  facePhotoInput.addEventListener('change', () => {
    const file = facePhotoInput.files[0];
    const preview = document.getElementById('face-preview');
    if (file) {
      preview.src = URL.createObjectURL(file);
      preview.classList.remove('hidden');
    } else {
      preview.classList.add('hidden');
    }
  });

  document.getElementById('btn-face-submit').addEventListener('click', async () => {
    const activeTab = document.querySelector('.tab-btn.active').dataset.tab;
    const gender = document.querySelector('input[name="face-gender"]:checked').value;
    const question = document.getElementById('face-question').value.trim();

    const form = new FormData();
    form.append('style', currentStyle);
    form.append('gender', gender);
    form.append('question', question);

    if (activeTab === 'photo') {
      const file = facePhotoInput.files[0];
      if (!file) { alert('請上傳一張照片，或切換到「文字描述」分頁'); return; }
      form.append('photo', file);
    } else {
      const description = document.getElementById('face-description').value.trim();
      if (!description) { alert('請描述一下五官或手相特徵，或切換到「上傳照片」分頁'); return; }
      form.append('description', description);
    }

    showResultView('占卜師正在端詳你的面容與紋路……');
    try {
      const res = await fetch('/api/face', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '解讀失敗');
      renderResult(data, '');
    } catch (e) {
      renderError(e);
    }
  });

  // -------------------------------------------------------------------
  // 結果顯示 + Markdown 簡易渲染
  // -------------------------------------------------------------------
  let sessionId = null;

  function showResultView(loadingMsg) {
    showView('view-result');
    document.getElementById('loading-text').textContent = loadingMsg;
    document.getElementById('loading').classList.remove('hidden');
    document.getElementById('chart-panel').classList.add('hidden');
    document.getElementById('reading-output').innerHTML = '';
    document.getElementById('chat-box').classList.add('hidden');
    document.getElementById('chat-log').innerHTML = '';
    sessionId = null;
  }

  function renderResult(data, chartHtml) {
    document.getElementById('loading').classList.add('hidden');
    document.getElementById('reading-output').innerHTML = renderMarkdown(data.reading);

    const chartPanel = document.getElementById('chart-panel');
    if (chartHtml) {
      chartPanel.innerHTML = chartHtml;
      chartPanel.classList.remove('hidden');
    } else {
      chartPanel.classList.add('hidden');
    }

    sessionId = data.sessionId || null;
    if (sessionId && account) postJSON('/api/me/history', { sessionId }).then(() => { myHistoryDirty = true; }).catch(() => {});
    lastReportMeta = { method: currentMethodForShare(), question: currentQuestionForShare(), cards: (data.chart && data.chart.cards) || null };
    // 塔羅才提供對照示範
    const isTarot = !!(data.chart && data.chart.cards && data.check);
    // 對照按鈕只在展示模式（網址加上 ?demo=1）顯示，一般使用者看不到
    const demoMode = new URLSearchParams(location.search).get('demo') === '1';
    document.getElementById('compare-box').classList.toggle('hidden', !(isTarot && sessionId && demoMode));
    document.getElementById('drink-box').classList.toggle('hidden', !(isTarot && sessionId));
    // 面相手相含照片相關內容，不提供分享
    const shareable = !!(sessionId && !(data.chart && data.chart.hasPhoto));
    document.getElementById('share-box').classList.toggle('hidden', !shareable);
    document.getElementById('share-output').classList.add('hidden');
    document.getElementById('share-output').innerHTML = '';
    document.getElementById('request-output').innerHTML = '';
    document.getElementById('btn-share').disabled = false;
    document.getElementById('btn-request').disabled = false;
    document.getElementById('btn-request').classList.remove('hidden');
    document.getElementById('code-share').open = false;
    trackers.forEach(clearInterval);
    trackers = [];
    lastReading = { text: data.reading, chart: data.chart, check: data.check };
    document.getElementById('drink-output').classList.add('hidden');
    document.getElementById('drink-output').innerHTML = '';
    document.getElementById('btn-drink').disabled = false;
    document.getElementById('compare-output').classList.add('hidden');
    document.getElementById('compare-output').innerHTML = '';
    document.getElementById('btn-compare').disabled = false;
    // 安全回應時不開放追問
    document.getElementById('chat-box').classList.toggle('hidden', !sessionId);
  }

  document.getElementById('btn-compare').addEventListener('click', async () => {
    const btn = document.getElementById('btn-compare');
    const out = document.getElementById('compare-output');
    btn.disabled = true;
    out.classList.remove('hidden');
    out.innerHTML = '<p class="muted">正在請沒有核對機制的 AI 解讀同一組牌……</p>';
    try {
      const data = await postJSON('/api/tarot/compare', { sessionId });
      const problems = [];
      if (data.foreign.length) problems.push(`提到沒抽到的牌：${data.foreign.map((n) => `《${esc(n)}》`).join('、')}`);
      if (data.missing.length) problems.push(`漏掉抽到的牌：${data.missing.map((n) => `《${esc(n)}》`).join('、')}`);
      const summary = problems.length
        ? `<p class="compare-summary bad">程式檢查發現：${problems.join('；')}</p>`
        : '<p class="compare-summary">程式檢查：這次沒有出現沒抽到的牌，也沒有漏牌（正逆位與牌義是否正確需自行比對）。</p>';
      let html = renderMarkdown(data.text);
      data.foreign.forEach((n) => { html = html.split(`《${esc(n)}》`).join(`<mark class="foreign">《${esc(n)}》</mark>`); });
      out.innerHTML = `<h3>對照組：直接把牌名交給 AI（無牌義、無核對）</h3>${summary}<div class="compare-text">${html}</div>`;
    } catch (e) {
      out.innerHTML = `<p style="color:#ff8a8a">${esc(e.message)}</p>`;
      btn.disabled = false;
    }
  });

  let lastMethod = null;
  function currentMethodForShare() { return lastMethod; }
  function currentQuestionForShare() {
    const ids = { tarot: 'tarot-question', bazi: 'birth-question', ziwei: 'birth-question', astro: 'birth-question', compat: 'compat-question', name: 'name-question' };
    const el = ids[lastMethod] && document.getElementById(ids[lastMethod]);
    return el ? el.value.trim() : '';
  }

  // 正式報告（消費者端）與 PDF 下載
  function finalReportHtml(review, cards) {
    return `<div class="final-report"><div class="final-head">經命理師確認的正式報告</div>${window.StarPathCards.stripHtml(cards)}${renderMarkdown(review.editedText)}${
      review.note ? `<div class="final-note"><strong>命理師備註：</strong>${esc(review.note)}</div>` : ''}${
      review.by ? `<div class="final-note">審閱命理師：${esc(review.by)}</div>` : ''}
      <div class="final-actions"><button type="button" class="advice-apply" data-act="pdf">下載 PDF</button><span class="pdf-err"></span></div></div>`;
  }
  function bindPdf(container, review, meta) {
    const btn = container.querySelector('[data-act="pdf"]');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const errEl = container.querySelector('.pdf-err');
      errEl.textContent = '';
      btn.disabled = true; btn.textContent = '產生中…';
      try {
        if (!window.StarPathPDF) throw new Error('PDF 元件還在載入，請稍候再試');
        await window.StarPathPDF.download({
          title: '命理諮詢正式報告',
          metaRows: [
            ['占卜方式', METHOD_NAME[meta && meta.method] || '解讀報告'],
            ['提問', (meta && meta.question) || '（未填寫，綜合運勢）'],
            ['確認時間', new Date(review.confirmedAt).toLocaleString('zh-TW', { hour12: false })],
          ],
          cards: meta && meta.cards,
          bodyHtml: renderMarkdown(review.editedText),
          note: review.note,
          filename: `StarPath_Report_${new Date(review.confirmedAt).toLocaleDateString('sv-SE')}.pdf`,
        });
      } catch (e) {
        errEl.textContent = e.message;
      } finally { btn.disabled = false; btn.textContent = '下載 PDF'; }
    });
  }

  // ---------- 我的分享報告（紀錄存在這台裝置的瀏覽器） ----------
  const MY_KEY = 'starpath-my-shares';
  const METHOD_NAME = { tarot: '塔羅', bazi: '八字', ziwei: '紫微斗數', astro: '星座', compat: '合盤', name: '姓名學' };
  let lastReportMeta = null;
  function loadMyShares() {
    try { return JSON.parse(localStorage.getItem(MY_KEY) || '[]'); } catch (_) { return []; }
  }
  function storeMyShares(list) {
    try { localStorage.setItem(MY_KEY, JSON.stringify(list.slice(0, 30))); } catch (_) { /* 無法保存時略過 */ }
  }
  function saveMyShare(info) {
    const list = loadMyShares().filter((x) => x.reportId !== info.reportId);
    list.unshift({ reportId: info.reportId, ownerToken: info.ownerToken, mode: info.mode, code: info.code, expiresAt: info.expiresAt, createdAt: new Date().toISOString(), ...(lastReportMeta || {}) });
    storeMyShares(list);
    if (account) postJSON('/api/me/shares', list[0]).catch(() => {});
    renderMyShares();
  }
  async function renderMyShares() {
    const list = loadMyShares();
    const box = document.getElementById('my-shares');
    document.getElementById('my-shares-count').textContent = list.length;
    const mc = document.getElementById('menu-shares-count'); if (mc) mc.textContent = list.length;
    const gs = document.getElementById('btn-guest-shares'); if (gs) { gs.textContent = `📂 我的審閱申請（${list.length}）`; gs.classList.toggle('hidden', !!account || !list.length); }
    const el = document.getElementById('my-shares-list');
    if (!list.length) { el.innerHTML = '<p class="my-shares-hint">還沒有審閱申請。在解讀結果頁按「申請命理師審閱」後，進度會顯示在這裡。</p>'; return; }
    el.innerHTML = list.map((x, i) => `<div class="my-share" data-i="${i}">
        <div class="my-share-head"><strong>${esc(METHOD_NAME[x.method] || '解讀報告')}</strong>　${esc(x.question || '（未填寫問題）')}</div>
        <div class="my-share-meta">${x.mode === 'platform' ? '平台命理師審閱' : `分享碼 ${esc(x.code)}`}・建立於 ${esc(new Date(x.createdAt).toLocaleString('zh-TW', { hour12: false }))}</div>
        <div class="my-share-status">查詢中……</div>
        <div class="my-share-actions"></div>
        <div class="my-share-final"></div>
      </div>`).join('');
    list.forEach(async (x, i) => {
      const row = el.querySelector(`.my-share[data-i="${i}"]`);
      const st = row.querySelector('.my-share-status');
      const act = row.querySelector('.my-share-actions');
      let s;
      try { s = await postJSON('/api/reports/status', { reportId: x.reportId, ownerToken: x.ownerToken }); } catch (_) { s = null; }
      const remove = '<button type="button" class="advice-apply" data-act="remove">移除紀錄</button>';
      if (!s) { st.innerHTML = '<span class="share-state off">已失效（已過期或伺服器已重新啟動）</span>'; act.innerHTML = remove; }
      else if (s.revoked) { st.innerHTML = `<span class="share-state off">${x.mode === 'platform' ? '已取消申請' : '已撤銷授權'}</span>`; act.innerHTML = remove; }
      else if (s.expired) { st.innerHTML = '<span class="share-state off">分享已過期</span>'; act.innerHTML = remove; }
      else {
        st.innerHTML = s.review ? '<span class="share-state done">✓ 命理師已完成審閱</span>'
          : (s.opened ? '<span class="share-state wait">命理師審閱中</span>' : `<span class="share-state wait">${x.mode === 'platform' ? '等待命理師接案' : '等待命理師開啟'}</span>`);
        act.innerHTML = `${s.review ? '<button type="button" class="advice-apply" data-act="view">查看正式報告</button>' : ''}${x.mode === 'platform' ? '' : '<button type="button" class="advice-apply" data-act="copy">複製分享碼</button>'}<button type="button" class="advice-apply danger" data-act="revoke">${x.mode === 'platform' ? '取消申請' : '撤銷授權'}</button>`;
      }
      act.onclick = async (e) => {
        const a = e.target.closest('button')?.dataset.act;
        if (a === 'remove') {
          storeMyShares(loadMyShares().filter((y) => y.reportId !== x.reportId));
          if (account) fetch(`/api/me/shares/${encodeURIComponent(x.reportId)}`, { method: 'DELETE', headers: authHeader() }).catch(() => {});
          renderMyShares();
        }
        if (a === 'copy') { try { await navigator.clipboard.writeText(x.code); e.target.textContent = '已複製'; } catch (_) { e.target.textContent = x.code; } }
        if (a === 'revoke') { try { await postJSON('/api/reports/revoke', { reportId: x.reportId, ownerToken: x.ownerToken }); renderMyShares(); } catch (err) { alert(err.message); } }
        if (a === 'view') {
          const box = row.querySelector('.my-share-final');
          box.innerHTML = finalReportHtml(s.review, x.cards);
          bindPdf(box, s.review, x);
        }
      };
    });
  }
  renderMyShares();

  // ---------- 帳號：訪客模式或登入（登入後紀錄跨裝置保存） ----------
  const AUTH_KEY = 'starpath-user-auth';
  try { account = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null'); } catch (_) { account = null; }
  function authHeader() { return account ? { Authorization: `Bearer ${account.token}` } : {}; }
  function setAccount(a) {
    account = a;
    try { a ? localStorage.setItem(AUTH_KEY, JSON.stringify(a)) : localStorage.removeItem(AUTH_KEY); } catch (_) { /* 略過 */ }
    const btn = document.getElementById('btn-account');
    btn.classList.toggle('hidden', !!a);
    document.getElementById('btn-login-top').classList.toggle('hidden', !!a);
    document.getElementById('account-state').classList.toggle('hidden', !!a);
    document.getElementById('avatar-wrap').classList.toggle('hidden', !a);
    document.getElementById('account-menu').classList.add('hidden');
    if (a) {
      document.getElementById('avatar-initial').textContent = (a.user.name || a.user.email || '?').trim().charAt(0).toUpperCase();
      document.getElementById('avatar-name').textContent = a.user.name;
    }
    const gs = document.getElementById('btn-guest-shares');
    if (gs) gs.classList.toggle('hidden', !!a || !loadMyShares().length);
    document.getElementById('guest-hint').classList.toggle('hidden', !!a);
    if (!a) { document.getElementById('my-history').classList.add('hidden'); }
  }
  async function refreshAccount() {
    if (!account) return;
    myHistoryDirty = false;
    let me;
    try {
      const res = await fetch('/api/auth/me', { headers: authHeader() });
      if (res.status === 401) { setAccount(null); return; }
      me = await res.json();
    } catch (_) { return; }
    // 帳號中的審閱申請合併到這台裝置
    const local = loadMyShares();
    const known = new Set(local.map((x) => x.reportId));
    const merged = [...local, ...(me.shares || []).filter((x) => !known.has(x.reportId))]
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    storeMyShares(merged);
    local.filter((x) => !(me.shares || []).some((y) => y.reportId === x.reportId)).forEach((x) => postJSON('/api/me/shares', x).catch(() => {}));
    renderMyShares();
    renderHistory(me.history || []);
  }
  function renderHistory(list) {
    document.getElementById('my-history-count').textContent = list.length;
    document.getElementById('menu-history-count').textContent = list.length;
    const el = document.getElementById('my-history-list');
    if (!list.length) { el.innerHTML = '<p class="my-shares-hint">還沒有紀錄。登入狀態下完成的占卜會自動保存在這裡。</p>'; return; }
    el.innerHTML = list.map((h) => `<div class="history-item" data-id="${esc(h.id)}">
        <div class="history-head"><div><strong>${esc(METHOD_NAME[h.method] || '解讀')}</strong>　${esc(h.question || '（未填寫問題）')}</div>
          <div class="history-meta">${esc(new Date(h.at).toLocaleString('zh-TW', { hour12: false }))}${h.spread ? `・${esc(h.spread)}` : ''}</div></div>
        ${h.cards && h.cards.length ? `<div class="history-cards">${h.cards.map((c) => `${esc(c.position ? c.position + '：' : '')}《${esc(c.name)}》${c.reversed ? '逆位' : '正位'}`).join('　')}</div>` : ''}
        <div class="my-share-actions"><button type="button" class="advice-apply" data-act="open">查看解讀</button><button type="button" class="advice-apply danger" data-act="del">刪除</button></div>
        <div class="history-body"></div>
      </div>`).join('');
  }
  document.getElementById('my-history-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const item = btn.closest('.history-item');
    const id = item.dataset.id;
    if (btn.dataset.act === 'del') {
      await fetch(`/api/me/history/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeader() }).catch(() => {});
      refreshAccount();
    } else {
      const body = item.querySelector('.history-body');
      if (body.innerHTML) { body.innerHTML = ''; btn.textContent = '查看解讀'; return; }
      try {
        const res = await fetch(`/api/me/history/${encodeURIComponent(id)}`, { headers: authHeader() });
        const h = await res.json();
        if (!res.ok) throw new Error(h.error);
        body.innerHTML = `<div class="reading-output">${h.cards && h.cards.length && window.StarPathCards ? window.StarPathCards.stripHtml(h.cards) : ''}${renderMarkdown(h.reading)}</div>`;
        btn.textContent = '收合';
      } catch (err) { body.innerHTML = `<p style="color:#ff8a8a">${esc(err.message || '讀取失敗')}</p>`; }
    }
  });
  // 登入視窗
  let authTab = 'login';
  const authModal = document.getElementById('auth-modal');
  const ENTRY_KEY = 'starpath-entry-chosen';
  function markChosen() { try { localStorage.setItem(ENTRY_KEY, '1'); } catch (_) { /* 略過 */ } }
  function openAuth(welcome = false) {
    document.getElementById('auth-welcome').classList.toggle('hidden', !welcome);
    document.getElementById('auth-guest').textContent = welcome ? '先以訪客身分使用' : '以訪客身分繼續';
    if (welcome) document.getElementById('auth-title').textContent = '歡迎來到星曆';
    document.getElementById('auth-err').textContent = '';
    authModal.classList.remove('hidden');
    document.getElementById('auth-email').focus();
  }
  function setTab(t) {
    authTab = t;
    document.querySelectorAll('.auth-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
    document.getElementById('auth-name-row').classList.toggle('hidden', t !== 'register');
    document.getElementById('auth-pw-hint').classList.toggle('hidden', t !== 'register');
    document.getElementById('auth-pw').autocomplete = t === 'register' ? 'new-password' : 'current-password';
    document.getElementById('auth-title').textContent = t === 'register' ? '註冊星曆帳號' : '登入星曆';
    document.getElementById('auth-submit').textContent = t === 'register' ? '註冊' : '登入';
  }
  document.querySelectorAll('.auth-tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  document.getElementById('auth-guest').addEventListener('click', () => { markChosen(); authModal.classList.add('hidden'); });
  authModal.addEventListener('click', (e) => { if (e.target === authModal) { markChosen(); authModal.classList.add('hidden'); } });
  document.getElementById('auth-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') document.getElementById('auth-submit').click(); });
  document.getElementById('auth-submit').addEventListener('click', async () => {
    const err = document.getElementById('auth-err');
    err.textContent = '';
    const body = { role: 'user', email: document.getElementById('auth-email').value, password: document.getElementById('auth-pw').value };
    if (authTab === 'register') body.name = document.getElementById('auth-name').value;
    try {
      const res = await fetch(`/api/auth/${authTab === 'register' ? 'register' : 'login'}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '登入失敗');
      setAccount({ token: data.token, user: data.user });
      markChosen();
      authModal.classList.add('hidden');
      document.getElementById('auth-pw').value = '';
      // 這次已完成的解讀也存進帳號
      if (sessionId) postJSON('/api/me/history', { sessionId }).catch(() => {}).finally(refreshAccount);
      else refreshAccount();
    } catch (e) { err.textContent = e.message; }
  });
  document.getElementById('btn-account').addEventListener('click', () => { setTab('register'); openAuth(); });
  // 頭像選單：我的占卜紀錄、我的審閱申請、登出
  const menu = document.getElementById('account-menu');
  document.getElementById('btn-avatar').addEventListener('click', (e) => {
    e.stopPropagation();
    menu.classList.toggle('hidden');
    document.getElementById('btn-avatar').setAttribute('aria-expanded', String(!menu.classList.contains('hidden')));
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#avatar-wrap')) menu.classList.add('hidden'); });
  function goMine(target) {
    menu.classList.add('hidden');
    document.getElementById('me-title').textContent = target === 'my-history' ? '我的占卜紀錄' : '我的審閱申請';
    document.getElementById('my-history').classList.toggle('hidden', target !== 'my-history' || !account);
    document.getElementById('my-shares').classList.toggle('hidden', target !== 'my-shares');
    showView('view-me');
  }
  menu.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => goMine(b.dataset.go)));
  document.getElementById('btn-guest-shares').addEventListener('click', () => goMine('my-shares'));
  document.getElementById('btn-logout').addEventListener('click', () => {
    fetch('/api/auth/logout', { method: 'POST', headers: authHeader() }).catch(() => {});
    setAccount(null);
    storeMyShares([]); // 審閱申請已存在帳號，登出後不留在這台裝置
    renderMyShares();
    showView('view-select');
  });
  document.getElementById('btn-login-top').addEventListener('click', () => { setTab('login'); openAuth(); });
  document.getElementById('btn-guest-login').addEventListener('click', () => { setTab('login'); openAuth(); });
  setAccount(account);
  refreshAccount();
  // 第一次進站：讓使用者選擇登入或訪客模式（店家專屬網址不打擾）
  let chosen = false;
  try { chosen = !!localStorage.getItem(ENTRY_KEY); } catch (_) { chosen = true; }
  if (!account && !chosen && !new URLSearchParams(location.search).get('shop')) { setTab('login'); openAuth(true); }

  // ---------- 雙端流程：申請命理師審閱／分享碼 ----------
  let trackers = [];
  let lastReading = null;

  // 下載 AI 解讀報告（尚未經命理師審閱）
  document.getElementById('btn-download-reading').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const errEl = document.getElementById('download-err');
    errEl.textContent = '';
    if (!lastReading) return;
    btn.disabled = true; btn.textContent = '產生中…';
    try {
      if (!window.StarPathPDF) throw new Error('PDF 元件還在載入，請稍候再試');
      const meta = lastReportMeta || {};
      const cards = lastReading.chart && lastReading.chart.cards
        ? lastReading.chart.cards.map((c) => `${c.position}：${c.name}（${c.reversed ? '逆位' : '正位'}）`).join('、') : '';
      const ck = lastReading.check;
      await window.StarPathPDF.download({
        title: 'AI 解讀報告',
        metaRows: [
          ['占卜方式', METHOD_NAME[meta.method] || '解讀報告'],
          ['提問', meta.question || '（未填寫，綜合運勢）'],
          ...(cards ? [['抽牌結果', cards]] : []),
          ['產生時間', new Date().toLocaleString('zh-TW', { hour12: false })],
        ],
        cards: lastReading.chart && lastReading.chart.cards,
        bodyHtml: renderMarkdown(lastReading.text),
        appendixHtml: ck && ck.items ? `<strong>AI 解讀品質檢查</strong>：${ck.items.map((t) => `${esc(t)}（${ck.passed ? '通過' : '未通過'}）`).join('、')}；詮釋是否合理需自行或請專業人士判斷。` : '',
        foot: '本報告由 AI 產生，尚未經命理師審閱。',
        filename: `StarPath_AI_Reading_${new Date().toLocaleDateString('sv-SE')}.pdf`,
      });
    } catch (err) {
      errEl.textContent = err.message;
    } finally { btn.disabled = false; btn.textContent = '⬇ 下載這份報告 PDF'; }
  });

  // 追蹤一份申請或分享的狀態：等待、審閱中、完成（顯示正式報告）、已取消
  function mountTracker(container, info, headHtml) {
    const isCode = info.mode === 'code';
    container.innerHTML = `<div class="share-card">${headHtml}
        <div class="share-actions">
          ${isCode ? '<button type="button" class="advice-apply" data-act="copy">複製分享碼</button>' : ''}
          <button type="button" class="advice-apply danger" data-act="revoke">${isCode ? '撤銷授權' : '取消申請'}</button>
        </div>
        <div class="share-status"></div>
        <p class="share-hint">${isCode ? '持有分享碼的命理師只能看到這一份報告；' : '命理師只能看到這一份報告；'}有效至 ${esc(new Date(info.expiresAt).toLocaleString('zh-TW', { hour12: false }))}。</p>
      </div>
      <div class="share-final"></div>`;
    const statusEl = container.querySelector('.share-status');
    const finalEl = container.querySelector('.share-final');
    const revokeBtn = container.querySelector('[data-act="revoke"]');
    let timer = null;
    async function poll() {
      let s;
      try { s = await postJSON('/api/reports/status', { reportId: info.reportId, ownerToken: info.ownerToken }); } catch (_) { return; }
      if (s.revoked || s.expired) {
        statusEl.innerHTML = `<span class="share-state off">${s.revoked ? (isCode ? '已撤銷授權，命理師無法再開啟' : '已取消申請') : '已過期'}</span>`;
        revokeBtn.disabled = true; clearInterval(timer); return;
      }
      if (s.review) {
        statusEl.innerHTML = '<span class="share-state done">✓ 命理師已完成審閱，正式報告如下</span>';
        finalEl.innerHTML = finalReportHtml(s.review, lastReportMeta && lastReportMeta.cards);
        bindPdf(finalEl, s.review, lastReportMeta);
        clearInterval(timer); return;
      }
      statusEl.innerHTML = s.opened
        ? '<span class="share-state wait">命理師已接案，審閱中……</span>'
        : `<span class="share-state wait">${isCode ? '等待命理師以分享碼開啟' : '已送出，等待命理師接案'}</span>`;
    }
    container.querySelector('.share-actions').addEventListener('click', async (e) => {
      const act = e.target.closest('button')?.dataset.act;
      if (act === 'copy') { try { await navigator.clipboard.writeText(info.code); e.target.textContent = '已複製'; } catch (_) { e.target.textContent = '請手動複製'; } }
      if (act === 'revoke') { try { await postJSON('/api/reports/revoke', { reportId: info.reportId, ownerToken: info.ownerToken }); poll(); renderMyShares(); } catch (err) { alert(err.message); } }
    });
    poll();
    timer = setInterval(poll, 4000);
    trackers.push(timer);
  }

  async function startShare(mode, btn, out, extra = {}) {
    btn.disabled = true;
    try {
      const body = { sessionId, mode, ...extra };
      if (mode === 'code') body.days = Number(document.getElementById('share-days').value);
      const info = await postJSON('/api/reports/share', body);
      saveMyShare(info);
      out.classList.remove('hidden');
      const head = mode === 'code'
        ? `<div class="share-label">把這組分享碼交給你熟識的命理師</div><div class="share-code">${esc(info.code)}</div>`
        : (info.payment ? `<div class="paid-line">✓ 已付款 ${esc(info.payment.amount ? `NT$ ${info.payment.amount}` : '')}（模擬）・${esc(info.payment.methodLabel)}・訂單 ${esc(info.payment.orderNo)}</div>` : '');
      mountTracker(out, info, head);
      if (mode === 'platform') btn.classList.add('hidden');
    } catch (e) {
      out.classList.remove('hidden');
      out.innerHTML = `<p style="color:#ff8a8a">${esc(e.message)}</p>`;
      btn.disabled = false;
    }
  }

  // ---------- 命理師審閱方案確認與模擬付款 ----------
  let plan = null;
  let payMethod = null;
  const modal = document.getElementById('pay-modal');
  function closePay() { modal.classList.add('hidden'); }
  document.getElementById('btn-request').addEventListener('click', async () => {
    document.getElementById('pay-err').textContent = '';
    try {
      if (!plan) {
        const res = await fetch('/api/review-plan');
        plan = await res.json();
      }
    } catch (_) { alert('暫時無法取得方案資訊，請稍後再試'); return; }
    payMethod = null;
    document.getElementById('pay-plan').innerHTML = `<div class="pay-name">${esc(plan.name)}</div>
      <div class="pay-price">${esc(plan.currency)} ${esc(plan.price)}<span>（示意價格）</span></div>
      <ul class="pay-includes">${plan.includes.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      <div class="pay-eta">${esc(plan.eta)}</div>`;
    document.querySelector('.pay-methods').innerHTML = Object.entries(plan.methods)
      .map(([k, v]) => `<button type="button" class="pay-method" role="radio" aria-checked="false" data-m="${esc(k)}">${esc(v)}</button>`).join('');
    const confirmBtn = document.getElementById('pay-confirm');
    confirmBtn.disabled = false; confirmBtn.textContent = '確認付款（模擬）';
    modal.classList.remove('hidden');
  });
  document.querySelector('.pay-methods').addEventListener('click', (e) => {
    const b = e.target.closest('.pay-method');
    if (!b) return;
    payMethod = b.dataset.m;
    document.querySelectorAll('.pay-method').forEach((x) => { x.classList.toggle('active', x === b); x.setAttribute('aria-checked', x === b ? 'true' : 'false'); });
    document.getElementById('pay-err').textContent = '';
  });
  document.getElementById('pay-cancel').addEventListener('click', closePay);
  modal.addEventListener('click', (e) => { if (e.target === modal) closePay(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.classList.contains('hidden')) closePay(); });
  document.getElementById('pay-confirm').addEventListener('click', async (e) => {
    if (!payMethod) { document.getElementById('pay-err').textContent = '請選擇付款方式'; return; }
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = '處理中…';
    await new Promise((r) => setTimeout(r, 900)); // 模擬付款處理
    closePay();
    await startShare('platform', document.getElementById('btn-request'), document.getElementById('request-output'), { payment: { method: payMethod } });
  });
  document.getElementById('btn-share').addEventListener('click', (e) => startShare('code', e.currentTarget, document.getElementById('share-output')));

  // 店家專屬網址（?shop=店家編號）：推薦改用該店菜單；沒有時維持「星曆茶飲」示範
  let shop = null;
  const shopId = new URLSearchParams(location.search).get('shop');
  if (shopId) {
    fetch(`/api/merchants/${encodeURIComponent(shopId)}/public`).then((r) => (r.ok ? r.json() : null)).then((info) => {
      if (!info) return;
      shop = info;
      const icon = info.type === '餐廳' ? '🍽️' : info.type === '咖啡廳' ? '☕' : info.type === '甜點店' ? '🍰' : '🧋';
      document.getElementById('btn-drink').textContent = `${icon} 推薦「${info.name}」今日幸運品項`;
      // 聯名頁：品牌色只用在聯名主視覺與推薦區，其餘維持星曆原本設計
      const color = info.color && /^#[0-9a-fA-F]{6}$/.test(info.color) ? info.color : '#b3925f';
      const n = parseInt(color.slice(1), 16);
      const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
      document.body.style.setProperty('--shop', color);
      document.body.style.setProperty('--on-shop', lum > 0.62 ? '#1a1712' : '#ffffff');
      document.body.classList.add('collab');
      const mark = info.logo ? `<img src="${esc(info.logo)}" alt="${esc(info.name)}">` : `<span class="collab-icon">${esc(icon)}</span>`;
      const hero = document.createElement('section');
      hero.className = 'collab-hero';
      hero.innerHTML = `
        <h2 class="collab-title">抽一張牌，看看今天適合點什麼</h2>
        <p class="collab-sub">占卜完，依你抽到的牌推薦一項 ${esc(info.name)} 的今日幸運${info.type === '餐廳' ? '餐點' : '品項'}。品項與價格皆經程式核對菜單。</p>
        <button type="button" class="collab-cta">開始聯名占卜</button>`;
      const sel = document.getElementById('view-select');
      sel.insertBefore(hero, sel.firstChild);
      hero.querySelector('.collab-cta').addEventListener('click', () => document.querySelector('.method-card[data-method="tarot"]').click());
      const item = info.type === '餐廳' ? '餐點' : '品項';
      const mini = info.logo ? `<img src="${esc(info.logo)}" alt="">` : `<span>${esc(icon)}</span>`;
      // 最上方標題：聯名占卜（每一頁都看得到）
      const header = document.querySelector('.site-header');
      header.classList.add('collab-header');
      const lock = document.createElement('div');
      lock.className = 'collab-lockup';
      lock.innerHTML = `<span class="collab-badge">${mark}</span><span class="collab-x">×</span><span class="collab-badge star"><span>星曆</span></span>`;
      header.insertBefore(lock, header.querySelector('.site-title'));
      header.querySelector('.site-title').textContent = '聯名占卜';
      header.querySelector('.site-subtitle').innerHTML = `<b>${esc(info.name)} × 星曆</b>｜每一句解讀都有依據的 AI 塔羅`;
      document.title = `${info.name} × 星曆 聯名占卜`;
      // 抽牌頁：聯名專屬設計
      const tv = document.getElementById('view-tarot');
      tv.classList.add('collab-tarot');
      tv.querySelector('.view-title').textContent = '聯名塔羅占卜';
      const steps = document.createElement('ol');
      steps.className = 'collab-steps';
      steps.innerHTML = `<li><b>1</b>問一個問題</li><li><b>2</b>憑直覺抽牌</li><li><b>3</b>看解讀與今日幸運${item}</li>`;
      tv.querySelector('.view-title').insertAdjacentElement('afterend', steps);
      document.querySelectorAll('#view-tarot .back-btn, #view-result .back-btn').forEach((b) => { b.textContent = '← 回聯名首頁'; });
      document.getElementById('btn-draw').textContent = '開始抽牌';
      const single = document.querySelector('input[name="spread"][value="single"]'); if (single) single.checked = true;
      document.getElementById('tarot-question').placeholder = `例如：今天適合做什麼？最近工作順利嗎？（占卜完會推薦 ${info.name} 的幸運${item}）`;
      // 結果頁：推薦區移到解讀正下方，加上店家標題
      const dbox = document.getElementById('drink-box');
      document.getElementById('reading-output').insertAdjacentElement('afterend', dbox);
      const head = document.createElement('div');
      head.className = 'collab-drink-head';
      head.innerHTML = `<span class="cs-badge lg">${mini}</span><div><div class="cdh-title">${esc(info.name)} 今日幸運${item}</div><div class="cdh-sub">依你抽到的牌，從 ${esc(info.name)} 的菜單挑一項給你；品名與價格經程式核對菜單</div></div>`;
      dbox.insertBefore(head, dbox.firstChild);
      document.getElementById('btn-drink').textContent = `看看我的今日幸運${item}`;
    }).catch(() => {});
  }

  // 品牌互動行銷：示範品牌或店家菜單
  document.getElementById('btn-drink').addEventListener('click', async () => {
    const btn = document.getElementById('btn-drink');
    const out = document.getElementById('drink-output');
    btn.disabled = true;
    out.classList.remove('hidden');
    out.innerHTML = `<p class="muted">占卜師正在為你挑選${shop ? '品項' : '飲品'}<span class="dots"><i></i><i></i><i></i></span></p>`;
    try {
      const d = await postJSON('/api/tarot/drink', shop ? { sessionId, shop: shop.id } : { sessionId });
      const badge = d.status === 'fallback'
        ? '<span class="check-badge warn">AI 推薦未通過核對，已改用品牌規則推薦</span>'
        : `<span class="check-badge ok">✓ 商品名稱與價格已核對菜單${d.status === 'fixed' ? '（重新生成 1 次）' : ''}</span>`;
      const rejected = (d.rejected || []).filter((e) => e.length)
        .map((errs, i) => `<p class="rejected">第 ${i + 1} 次推薦被退回：${errs.map(esc).join('；')}</p>`).join('');
      out.innerHTML = `<div class="drink-card">
          <div class="drink-brand">${d.merchant && shop && shop.logo ? `<img class="shop-logo sm" src="${esc(shop.logo)}" alt="">` : ''}${esc(d.brand)}・今日幸運${d.merchant ? (shop && shop.type === '餐廳' ? '餐點' : '品項') : '飲品'}</div>
          <div class="drink-name">${esc(d.product.name)}</div>
          <div class="drink-price">NT$ ${esc(d.product.price)}</div>
          <p class="drink-reason">${inlineMd(d.reason)}</p>
          <p class="basis">依據：《${esc(d.card)}》${d.product.mood ? `・品項特色「${esc(d.product.mood)}」` : ''}</p>
          ${badge}${rejected}
        </div>
        <p class="drink-note">${d.merchant ? '品項與價格來自店家後台的菜單，AI 推薦經程式核對後才顯示。' : '示範用虛構品牌，展示 AI 推薦經程式核對後才顯示，避免推薦不存在的商品或錯誤價格。'}</p>`;
    } catch (e) {
      out.innerHTML = `<p style="color:#ff8a8a">${esc(e.message)}</p>`;
      btn.disabled = false;
    }
  });

  function renderError(e) {
    document.getElementById('loading').classList.add('hidden');
    document.getElementById('reading-output').innerHTML =
      `<p style="color:#ff8a8a">${esc(e.message)}</p>`;
  }

  function renderMarkdown(text) {
    if (!text) return '';
    const lines = text.split('\n');
    let html = '';
    let inList = false;
    for (let line of lines) {
      line = line.trim();
      if (!line) { if (inList) { html += '</ul>'; inList = false; } continue; }
      const basisMatch = line.match(/^>\s*(.+)/);
      if (basisMatch) {
        if (inList) { html += '</ul>'; inList = false; }
        html += `<p class="basis">${inlineMd(basisMatch[1])}</p>`;
        continue;
      }
      const headerMatch = line.match(/^#{2,3}\s*(.+)/);
      if (headerMatch) {
        if (inList) { html += '</ul>'; inList = false; }
        html += `<h3>${inlineMd(headerMatch[1])}</h3>`;
        continue;
      }
      if (/^[-*]\s+/.test(line)) {
        if (!inList) { html += '<ul>'; inList = true; }
        html += `<li>${inlineMd(line.replace(/^[-*]\s+/, ''))}</li>`;
        continue;
      }
      if (inList) { html += '</ul>'; inList = false; }
      html += `<p>${inlineMd(line)}</p>`;
    }
    if (inList) html += '</ul>';
    return html;
  }

  function inlineMd(s) {
    return s
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  }

  // -------------------------------------------------------------------
  // 追問聊天
  // -------------------------------------------------------------------
  function appendChatBubble(role, text) {
    const log = document.getElementById('chat-log');
    const div = document.createElement('div');
    div.className = `chat-msg ${role}`;
    div.textContent = text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  // 等待 AI 回覆時的思考動畫
  function appendThinking() {
    const log = document.getElementById('chat-log');
    const div = document.createElement('div');
    div.className = 'chat-msg assistant thinking';
    div.setAttribute('aria-live', 'polite');
    div.innerHTML = '<span class="thinking-text">占卜師正在感應牌意</span><span class="dots"><i></i><i></i><i></i></span>';
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    return div;
  }

  async function sendChat() {
    const input = document.getElementById('chat-input');
    const msg = input.value.trim();
    if (!msg) return;
    input.value = '';
    appendChatBubble('user', msg);

    const sendBtn = document.getElementById('chat-send');
    sendBtn.disabled = true;
    input.disabled = true;
    const thinking = appendThinking();
    try {
      const data = await postJSON('/api/chat', { sessionId, message: msg });
      thinking.remove();
      appendChatBubble('assistant', data.reply);
    } catch (e) {
      thinking.remove();
      appendChatBubble('assistant', `（${e.message}）`);
    } finally {
      sendBtn.disabled = false;
      input.disabled = false;
      input.focus();
    }
  }

  document.getElementById('chat-send').addEventListener('click', sendChat);
  document.getElementById('chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendChat();
  });

  // -------------------------------------------------------------------
  // 共用工具
  // -------------------------------------------------------------------
  async function postJSON(url, payload) {
    const body = url === '/api/reading' ? { ...payload, style: currentStyle } : payload;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '請求失敗');
    return data;
  }
})();
