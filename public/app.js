// 星曆 前端邏輯
(() => {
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
    if (id === 'view-select') renderMyShares();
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
    document.getElementById('btn-draw').textContent = '抽牌';
    document.getElementById('btn-tarot-interpret').classList.add('hidden');
  }

  // ---------- 牌面繪製（原創設計，不使用他人牌卡圖） ----------
  const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI'];
  const SUIT_CLASS = { 權杖: 'wands', 聖杯: 'cups', 寶劍: 'swords', 錢幣: 'pentacles' };
  const COURT = { '侍者／侍衛': { label: '侍者', icon: '📜' }, 騎士: { label: '騎士', icon: '🐎' }, 皇后: { label: '皇后', icon: '👑' }, 國王: { label: '國王', icon: '🔱' } };

  function cardFaceHtml(c) {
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
      <div class="face-name">${esc(c.name.replace('／首牌', '').replace('／侍衛', ''))}</div>
    </div>`;
  }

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
        <p class="qc-note">「通過」代表解讀與抽到的牌、牌義資料一致，不代表解讀內容一定正確。需要專業意見時，可以把報告分享給命理服務者審閱。</p></details>`;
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
    lastReportMeta = { method: currentMethodForShare(), question: currentQuestionForShare() };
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
    document.getElementById('btn-share').disabled = false;
    clearInterval(shareTimer);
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
  function finalReportHtml(review) {
    return `<div class="final-report"><div class="final-head">經命理服務者確認的正式報告</div>${renderMarkdown(review.editedText)}${
      review.note ? `<div class="final-note"><strong>服務者備註：</strong>${esc(review.note)}</div>` : ''}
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
    list.unshift({ reportId: info.reportId, ownerToken: info.ownerToken, code: info.code, expiresAt: info.expiresAt, createdAt: new Date().toISOString(), ...(lastReportMeta || {}) });
    storeMyShares(list);
    renderMyShares();
  }
  async function renderMyShares() {
    const list = loadMyShares();
    const box = document.getElementById('my-shares');
    document.getElementById('my-shares-count').textContent = list.length;
    box.classList.toggle('hidden', !list.length);
    if (!list.length) return;
    const el = document.getElementById('my-shares-list');
    el.innerHTML = list.map((x, i) => `<div class="my-share" data-i="${i}">
        <div class="my-share-head"><strong>${esc(METHOD_NAME[x.method] || '解讀報告')}</strong>　${esc(x.question || '（未填寫問題）')}</div>
        <div class="my-share-meta">${esc(x.code)}・建立於 ${esc(new Date(x.createdAt).toLocaleString('zh-TW', { hour12: false }))}</div>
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
      else if (s.revoked) { st.innerHTML = '<span class="share-state off">已撤銷授權</span>'; act.innerHTML = remove; }
      else if (s.expired) { st.innerHTML = '<span class="share-state off">分享已過期</span>'; act.innerHTML = remove; }
      else {
        st.innerHTML = s.review ? '<span class="share-state done">✓ 服務者已完成審閱</span>'
          : (s.opened ? '<span class="share-state wait">服務者審閱中</span>' : '<span class="share-state wait">等待服務者開啟</span>');
        act.innerHTML = `${s.review ? '<button type="button" class="advice-apply" data-act="view">查看正式報告</button>' : ''}<button type="button" class="advice-apply" data-act="copy">複製分享碼</button><button type="button" class="advice-apply danger" data-act="revoke">撤銷授權</button>`;
      }
      act.onclick = async (e) => {
        const a = e.target.closest('button')?.dataset.act;
        if (a === 'remove') { storeMyShares(loadMyShares().filter((y) => y.reportId !== x.reportId)); renderMyShares(); }
        if (a === 'copy') { try { await navigator.clipboard.writeText(x.code); e.target.textContent = '已複製'; } catch (_) { e.target.textContent = x.code; } }
        if (a === 'revoke') { try { await postJSON('/api/reports/revoke', { reportId: x.reportId, ownerToken: x.ownerToken }); renderMyShares(); } catch (err) { alert(err.message); } }
        if (a === 'view') {
          const box = row.querySelector('.my-share-final');
          box.innerHTML = finalReportHtml(s.review);
          bindPdf(box, s.review, x);
        }
      };
    });
  }
  renderMyShares();

  // ---------- 雙端流程：分享報告給命理服務者 ----------
  let shareTimer = null;
  let shareInfo = null;
  let lastReading = null;

  // 下載 AI 解讀報告（尚未經服務者審閱）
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
        bodyHtml: renderMarkdown(lastReading.text),
        appendixHtml: ck && ck.items ? `<strong>AI 解讀品質檢查</strong>：${ck.items.map((t) => `${esc(t)}（${ck.passed ? '通過' : '未通過'}）`).join('、')}；詮釋是否合理需自行或請專業人士判斷。` : '',
        foot: '本報告由 AI 產生，尚未經命理服務者審閱。',
        filename: `StarPath_AI_Reading_${new Date().toLocaleDateString('sv-SE')}.pdf`,
      });
    } catch (err) {
      errEl.textContent = err.message;
    } finally { btn.disabled = false; btn.textContent = '⬇ 下載這份報告 PDF'; }
  });

  function renderShareStatus(s) {
    const box = document.getElementById('share-status');
    const final = document.getElementById('share-final');
    if (!box) return;
    if (s.revoked) {
      box.innerHTML = '<span class="share-state off">已撤銷授權，服務者無法再開啟這份報告</span>';
      document.getElementById('btn-revoke').disabled = true;
      clearInterval(shareTimer);
      return;
    }
    if (s.review) {
      box.innerHTML = '<span class="share-state done">✓ 命理服務者已完成審閱，正式報告如下</span>';
      final.innerHTML = finalReportHtml(s.review);
      bindPdf(final, s.review, lastReportMeta);
      clearInterval(shareTimer);
      return;
    }
    box.innerHTML = s.opened
      ? '<span class="share-state wait">服務者已開啟報告，正在審閱中……</span>'
      : '<span class="share-state wait">等待服務者以分享碼開啟</span>';
  }

  async function pollShare() {
    if (!shareInfo) return;
    try { renderShareStatus(await postJSON('/api/reports/status', { reportId: shareInfo.reportId, ownerToken: shareInfo.ownerToken })); } catch (_) { /* 忽略暫時錯誤 */ }
  }

  document.getElementById('btn-share').addEventListener('click', async () => {
    const btn = document.getElementById('btn-share');
    const out = document.getElementById('share-output');
    btn.disabled = true;
    try {
      shareInfo = await postJSON('/api/reports/share', { sessionId, days: Number(document.getElementById('share-days').value) });
      saveMyShare(shareInfo);
      out.classList.remove('hidden');
      out.innerHTML = `<div class="share-card">
          <div class="share-label">把這組分享碼交給你信任的命理服務者</div>
          <div class="share-code">${esc(shareInfo.code)}</div>
          <div class="share-actions">
            <button type="button" id="btn-copy-code" class="advice-apply">複製分享碼</button>
            <button type="button" id="btn-revoke" class="advice-apply danger">撤銷授權</button>
          </div>
          <div id="share-status" class="share-status"></div>
          <p class="share-hint">服務者只能看到這一份報告；分享期限 ${esc(shareInfo.days)} 天，至 ${new Date(shareInfo.expiresAt).toLocaleString('zh-TW', { hour12: false })}，你可以隨時撤銷。</p>
        </div>
        <div id="share-final"></div>`;
      document.getElementById('btn-copy-code').addEventListener('click', async (e) => {
        try { await navigator.clipboard.writeText(shareInfo.code); e.target.textContent = '已複製'; } catch (_) { e.target.textContent = '請手動複製'; }
      });
      document.getElementById('btn-revoke').addEventListener('click', async () => {
        try { await postJSON('/api/reports/revoke', { reportId: shareInfo.reportId, ownerToken: shareInfo.ownerToken }); pollShare(); } catch (err) { alert(err.message); }
      });
      pollShare();
      clearInterval(shareTimer);
      shareTimer = setInterval(pollShare, 4000);
    } catch (e) {
      out.classList.remove('hidden');
      out.innerHTML = `<p style="color:#ff8a8a">${esc(e.message)}</p>`;
      btn.disabled = false;
    }
  });

  // 品牌互動行銷示範
  document.getElementById('btn-drink').addEventListener('click', async () => {
    const btn = document.getElementById('btn-drink');
    const out = document.getElementById('drink-output');
    btn.disabled = true;
    out.classList.remove('hidden');
    out.innerHTML = '<p class="muted">占卜師正在為你挑選飲品<span class="dots"><i></i><i></i><i></i></span></p>';
    try {
      const d = await postJSON('/api/tarot/drink', { sessionId });
      const badge = d.status === 'fallback'
        ? '<span class="check-badge warn">AI 推薦未通過核對，已改用品牌規則推薦</span>'
        : `<span class="check-badge ok">✓ 商品名稱與價格已核對菜單${d.status === 'fixed' ? '（重新生成 1 次）' : ''}</span>`;
      const rejected = (d.rejected || []).filter((e) => e.length)
        .map((errs, i) => `<p class="rejected">第 ${i + 1} 次推薦被退回：${errs.map(esc).join('；')}</p>`).join('');
      out.innerHTML = `<div class="drink-card">
          <div class="drink-brand">${esc(d.brand)}・今日幸運飲品</div>
          <div class="drink-name">${esc(d.product.name)}</div>
          <div class="drink-price">NT$ ${esc(d.product.price)}</div>
          <p class="drink-reason">${inlineMd(d.reason)}</p>
          <p class="basis">依據：《${esc(d.card)}》・飲品特色「${esc(d.product.mood)}」</p>
          ${badge}${rejected}
        </div>
        <p class="drink-note">示範用虛構品牌，展示 AI 推薦經程式核對後才顯示，避免推薦不存在的商品或錯誤價格。</p>`;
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
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '請求失敗');
    return data;
  }
})();
