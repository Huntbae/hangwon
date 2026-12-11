/* 한권 - 화면 동작 */
(function () {
  'use strict';
  const T = window.HWTypeset, P = window.HWParsers;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const KEY = 'hangwon:v1';
  const PAGED_URL = new URL('vendor/paged.polyfill.js', location.href).href;
  const MM = 3.7795275591;

  const today = () => { const d = new Date(); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`; };
  const blank = () => ({
    markup: '', images: {}, nextImg: 1,
    meta: { title: '', subtitle: '', author: '', publisher: '', pubDate: today(), isbn: '', price: '', publisherName: '', email: '', dedication: '' },
    settings: Object.assign({}, T.DEFAULT_SETTINGS),
    cover: Object.assign({}, T.DEFAULT_COVER, { move: {}, scale: {}, align: '' }),
  });
  let state = blank();
  let step = 1, pages = 0, token = 0, view = 'spread', zoom = null, coverView = 'spread', coverInfo = null;
  let coverZoom = 1, selMv = 'title';
  let lastMs = 0, badPages = [], lastNotes = 0;
  let rendering = false, restorePage = 1, bookTimer = 0, coverTimer = 0, saveTimer = 0, toastTimer = 0;

  const bookFrame = $('#book-frame'), coverFrame = $('#cover-frame'), editor = $('#editor');

  /* ---------- 알림 ---------- */
  function toast(msg, isErr, ms) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('err', !!isErr);
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms || (isErr ? 7000 : 3500));
  }
  function busy(on, text) {
    rendering = on;
    $('#busy').hidden = !on;
    if (text) $('#busy-text').textContent = text;
  }

  /* ---------- 저장 ---------- */
  // 브라우저 안 저장소(IndexedDB)에 둔다. 그림이 많은 긴 원고도 통째로 들어간다.
  // 글과 설정은 'current', 그림은 'images'에 따로 두어 글자를 칠 때마다 그림까지 다시 쓰지 않는다.
  let dbp = null, imgSig = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open('hangwon', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  const dbGet = async (k) => { const d = await db(); return new Promise((res, rej) => { const r = d.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); };
  const dbPut = async (k, v) => { const d = await db(); return new Promise((res, rej) => { const tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); }); };
  const dbDel = async (k) => { const d = await db(); return new Promise((res, rej) => { const tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').delete(k); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); };
  const imagesSig = () => Object.keys(state.images).map((k) => k + ':' + ((state.images[k] || {}).src || '').length).join(',');

  async function saveNow() {
    let note = '자동 저장됨';
    try {
      const sig = imagesSig();
      if (sig !== imgSig) { await dbPut('images', state.images); imgSig = sig; }
      await dbPut('current', Object.assign({}, state, { images: {}, savedAt: Date.now() }));
    } catch (e) {
      console.error(e);
      note = '자동 저장 실패 (내보내기에서 작업 파일로 저장하세요)';
    }
    $('#saved').textContent = note;
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 700);
  }
  async function loadSaved() {
    try {
      let d = await dbGet('current');
      if (d && typeof d.markup === 'string') {
        if (!Object.keys(d.images || {}).length) d.images = (await dbGet('images')) || {};
        return d;
      }
      // 예전 방식(localStorage)으로 저장해 둔 작업이 있으면 이어받는다
      const raw = localStorage.getItem(KEY);
      d = raw ? JSON.parse(raw) : null;
      return d && typeof d.markup === 'string' ? d : null;
    } catch (e) { console.error(e); return null; }
  }
  async function clearSaved() {
    imgSig = null;
    try { localStorage.removeItem(KEY); } catch (e) { /* 무시 */ }
    try { await dbDel('current'); await dbDel('images'); } catch (e) { /* 무시 */ }
  }
  function adopt(d) {
    const b = blank();
    state = {
      markup: d.markup || '', images: d.images || {}, nextImg: d.nextImg || 1,
      meta: Object.assign(b.meta, d.meta), settings: Object.assign(b.settings, d.settings), cover: Object.assign(b.cover, d.cover),
    };
  }

  /* ---------- 그림 ---------- */
  const blobURL = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
  const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  async function shrink(blob, max) {
    let url = await blobURL(blob);
    try {
      const img = await loadImg(url);
      const big = Math.max(img.naturalWidth, img.naturalHeight);
      if ((big > max || blob.type === 'image/bmp') && blob.type !== 'image/svg+xml') {
        const k = Math.min(1, max / big);
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        url = blob.type === 'image/jpeg' ? c.toDataURL('image/jpeg', 0.92) : c.toDataURL('image/png');
      }
    } catch (e) { /* 원본 그대로 */ }
    return url;
  }
  async function addImage(blob) {
    const src = await shrink(blob, 2400);
    const id = state.nextImg++;
    state.images[id] = { src };
    return id;
  }

  /* ---------- 원고 넣기 ---------- */
  async function importFiles(fileList) {
    const files = Array.from(fileList || []).sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
    if (!files.length) return;
    toast('원고를 읽는 중입니다…', false, 60000);
    const results = [], errors = [], warns = new Set();
    const ctx = { addImage, warn: (m) => warns.add(m) };
    for (const f of files) {
      const ext = (f.name.split('.').pop() || '').toLowerCase();
      try {
        if (ext === 'pdf') throw new Error('PDF는 아직 넣을 수 없습니다. 원본 문서(한글·워드)를 올려 주세요.');
        if (/^(png|jpe?g|gif|webp|bmp)$/.test(ext)) { results.push({ markup: '![](img:' + (await addImage(f)) + ')', title: '', image: true }); continue; }
        results.push(await P.parseFile(f, ctx));
      } catch (e) {
        console.error(e);
        errors.push(f.name + ': ' + (e && e.message ? e.message : '읽지 못했습니다.'));
      }
    }
    if (results.length) {
      const docs = results.filter((r) => !r.image);
      const multi = docs.length > 1 || !!state.markup.trim();
      const parts = results.map((r) => (!r.image && multi && !/^#\s/m.test(r.markup) ? '# ' + r.title + '\n' + r.markup : r.markup));
      state.markup = (state.markup.trim() ? state.markup.replace(/\s+$/, '') + '\n\n' : '') + parts.join('\n\n');
      if (!state.meta.title && docs[0]) state.meta.title = docs[0].title;
      openWork(1);
      const st = T.stats(state.markup);
      let msg = `원고를 읽었습니다. ${st.chars.toLocaleString()}자, ${st.parts ? `부 ${st.parts}개 · ` : ''}장 ${st.chapters}개`;
      if (!st.chapters) msg += '\n장 제목을 찾지 못했습니다. 줄 앞에 "# "를 붙이면 장이 나뉩니다.';
      if (warns.size) msg += '\n' + Array.from(warns).join('\n');
      if (errors.length) msg += '\n읽지 못한 파일: ' + errors.join(' / ');
      toast(msg, errors.length > 0, 6000);
    } else {
      toast(errors.join('\n') || '읽을 수 있는 파일이 없습니다.', true);
    }
  }

  /* ---------- 화면 전환 ---------- */
  function openWork(n) {
    $('#start').hidden = true;
    $('#work').hidden = false;
    $('#steps').hidden = false;
    $('#btn-new').hidden = false;
    editor.value = state.markup;
    buildForms();
    setStep(n || 1);
    updateStats();
    renderBook(true);
    renderCover();
    save();
  }
  function showStart() {
    $('#start').hidden = false;
    $('#work').hidden = true;
    $('#steps').hidden = true;
    $('#btn-new').hidden = true;
    const r = $('#btn-resume');
    r.hidden = true;
    loadSaved().then((d) => {
      if ($('#start').hidden) return;
      r.hidden = !(d && d.markup.trim());
      if (!r.hidden) r.textContent = `이어서 작업하기: 《${(d.meta && d.meta.title) || '제목 없는 책'}》`;
    });
  }
  function setStep(n) {
    step = n;
    $$('#steps button').forEach((b) => b.classList.toggle('on', +b.dataset.step === n));
    $$('#panel section').forEach((s) => { s.hidden = +s.dataset.panel !== n; });
    $('#work').classList.toggle('wide', n === 1);
    const cover = n === 4;
    bookFrame.classList.toggle('off', cover);
    coverFrame.classList.toggle('off', !cover);
    $('#book-tools').hidden = cover;
    $('#cover-tools').hidden = !cover;
    $('#busy').hidden = cover || !rendering;
    updateStatus();
    if (n === 5) updateSummary();
    requestAnimationFrame(() => { layoutBook(); layoutCover(); });
  }

  /* ---------- 내지 조판 ---------- */
  function scheduleBook(delay) {
    clearTimeout(bookTimer);
    bookTimer = setTimeout(() => renderBook(), delay == null ? 450 : delay);
  }
  function renderBook(reset) {
    clearTimeout(bookTimer);
    try {
      const w = bookFrame.contentWindow;
      restorePage = !reset && !rendering && w && w.hwCurrent ? w.hwCurrent() : (reset ? 1 : restorePage);
    } catch (e) { restorePage = 1; }
    token++;
    const { doc } = T.bookDocument(state, { pagedURL: PAGED_URL, token });
    busy(true, '조판하는 중');
    if (step === 4) $('#busy').hidden = true;
    bookFrame.srcdoc = doc;
    updateStatus();
  }
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || !d.hw || d.token !== token) return;
    if (d.type === 'progress') {
      // 긴 원고는 앞쪽부터 먼저 보여 준다
      layoutBook();
      $('#busy-text').textContent = `조판하는 중 · ${d.pages}쪽`;
      return;
    }
    busy(false);
    if (d.type === 'rendered') {
      pages = d.pages;
      lastMs = d.ms || 0;
      badPages = d.bad || [];
      lastNotes = d.notes || 0;
      layoutBook();
      try { if (restorePage > 1) bookFrame.contentWindow.hwGoto(Math.min(restorePage, pages)); } catch (err) { /* 무시 */ }
      $('#goto').max = pages;
      updateStatus();
      updateSummary();
      scheduleCover(0);
    } else {
      $('#status').textContent = '조판 중 문제가 생겼습니다: ' + d.message;
    }
  });
  function fitZoom() {
    const w = bookFrame.contentWindow;
    const pw = w && w.hwPageWidth ? w.hwPageWidth() : 0;
    if (!pw) return 1;
    const cols = view === 'single' ? 1 : 2;
    return Math.max(0.2, Math.min(view === 'single' ? 1.25 : 1.5, (bookFrame.clientWidth - 64) / (pw * cols)));
  }
  function layoutBook() {
    try {
      const w = bookFrame.contentWindow;
      if (w && w.hwLayout && !bookFrame.classList.contains('off')) w.hwLayout(zoom || fitZoom(), view === 'single');
    } catch (e) { /* 아직 준비 전 */ }
  }
  function updateStatus() {
    const t = T.trimOf(state.settings);
    const name = T.TRIMS[state.settings.trim] ? T.TRIMS[state.settings.trim].name : '직접 입력';
    if (step === 4) {
      const sp = coverInfo ? coverInfo.spine : 0;
      $('#status').innerHTML = `표지 펼침면 <b>${coverInfo ? Math.round(coverInfo.width * 10) / 10 : '-'} × ${coverInfo ? coverInfo.height : '-'}mm</b> · 책등 ${sp}mm`;
    } else if (rendering) {
      $('#status').textContent = '조판하는 중…';
    } else {
      $('#status').innerHTML = `<b>${pages}쪽</b> · ${name} ${t.w}×${t.h}mm` +
        (badPages.length ? ` · <span class="warn">${badPages.slice(0, 5).join(', ')}쪽에서 내용이 넘쳤습니다 (큰 표·그림을 줄여 보세요)</span>` : '');
    }
  }

  /* ---------- 표지 ---------- */
  function scheduleCover(delay) {
    clearTimeout(coverTimer);
    coverTimer = setTimeout(renderCover, delay == null ? 200 : delay);
  }
  function renderCover() {
    const before = coverInfo ? JSON.stringify(coverInfo.movable) : '';
    coverInfo = T.coverDocument(state, pages || 120);
    if (before !== JSON.stringify(coverInfo.movable)) buildMoveForm(); // 부제·펴낸곳을 새로 적으면 옮길 글자 목록에 넣는다
    coverFrame.onload = () => { layoutCover(); bindCoverMove(); };
    coverFrame.srcdoc = coverInfo.doc;
    const n = $('#spine-note');
    n.innerHTML = `책등 두께 <b>${coverInfo.spine}mm</b> (${pages || '약 120'}쪽, ${T.PAPERS[state.cover.paper].name} 기준 어림값)` +
      (coverInfo.showSpine ? '' : '<br>책등이 5mm보다 얇아 책등 글자는 넣지 않았습니다.') +
      '<br>정확한 책등 값은 인쇄소가 알려 주는 수치를 따르세요.';
    updateStatus();
  }
  function layoutCover() {
    try {
      const d = coverFrame.contentDocument;
      const sp = d && d.getElementById('spread');
      if (!sp || !coverInfo) return;
      const fw = coverFrame.clientWidth, fh = coverFrame.clientHeight;
      const front = coverView === 'front';
      const W = (front ? coverInfo.trim.w + coverInfo.bleed : coverInfo.width) * MM, H = coverInfo.height * MM;
      const z = Math.max(0.1, Math.min((fw - 70) / W, (fh - 70) / H));
      coverZoom = z;
      sp.style.transform = `scale(${z})`;
      sp.style.left = ((fw - W * z) / 2 - (front ? coverInfo.frontLeft * MM * z : 0)) + 'px';
      sp.style.top = ((fh - H * z) / 2) + 'px';
      sp.style.clipPath = front ? `inset(0 0 0 ${coverInfo.frontLeft}mm)` : 'none';
      d.body.classList.toggle('guides', $('#guides').checked);
    } catch (e) { /* 아직 준비 전 */ }
  }

  /* ---------- 표지 글자 옮기기 ---------- */
  const MV_NAMES = { title: '제목', sub: '부제', author: '지은이', pub: '펴낸곳', copy: '뒷표지 문구' };
  const r1 = (v) => Math.round(v * 10) / 10;
  const moveOf = (key) => { const m = (state.cover.move || {})[key] || {}; return { x: +m.x || 0, y: +m.y || 0 }; };
  const hasMoves = () => Object.values(state.cover.move || {}).some((m) => m && (m.x || m.y));
  function coverDoc() { try { return coverFrame.contentDocument; } catch (e) { return null; } }
  function markSel() {
    const d = coverDoc(); if (!d) return;
    d.querySelectorAll('[data-mv]').forEach((e) => e.classList.toggle('sel', e.dataset.mv === selMv));
  }
  // 값을 적고, 미리보기에는 다시 그리지 않고 바로 반영한다
  function setMove(key, x, y) {
    const c = state.cover;
    if (!c.move) c.move = {};
    x = r1(x); y = r1(y);
    if (x || y) c.move[key] = { x, y }; else delete c.move[key];
    const d = coverDoc();
    const e = d && d.querySelector(`[data-mv="${key}"]`);
    if (e) e.style.transform = x || y ? `translate(${x}mm,${y}mm)` : '';
  }
  function bindCoverMove() {
    const d = coverDoc();
    if (!d || !d.body) return;
    if (!d.querySelector(`[data-mv="${selMv}"]`)) selMv = 'title';
    markSel();
    const inkRect = (e) => { const r = d.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return b.width ? b : e.getBoundingClientRect(); };
    let drag = null;
    d.addEventListener('pointerdown', (e) => {
      const t = e.target.closest ? e.target.closest('[data-mv]') : null;
      if (!t || e.button > 0) return;
      e.preventDefault();
      try { coverFrame.contentWindow.focus(); } catch (err) { /* 무시 */ }
      const key = t.dataset.mv;
      if (selMv !== key) { selMv = key; markSel(); buildMoveForm(); }
      const m = moveOf(key), ink = inkRect(t), box = t.closest('.in').getBoundingClientRect();
      // 글자가 그 면(앞표지·뒷표지) 밖으로 나가지 않게 움직일 수 있는 범위(화면 px)
      drag = { t, key, sx: e.clientX, sy: e.clientY, x0: m.x, y0: m.y, moved: false,
        minX: Math.min(0, box.left - ink.left), maxX: Math.max(0, box.right - ink.right),
        minY: Math.min(0, box.top - ink.top), maxY: Math.max(0, box.bottom - ink.bottom) };
      try { t.setPointerCapture(e.pointerId); } catch (err) { /* 무시 */ }
    });
    d.addEventListener('pointermove', (e) => {
      if (!drag) return;
      let dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (e.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; } // Shift: 한 방향으로만
      dx = Math.max(drag.minX, Math.min(drag.maxX, dx));
      dy = Math.max(drag.minY, Math.min(drag.maxY, dy));
      const k = coverZoom * MM;
      drag.moved = true;
      setMove(drag.key, drag.x0 + dx / k, drag.y0 + dy / k);
    });
    const end = () => { if (!drag) return; const moved = drag.moved; drag = null; if (moved) { buildMoveForm(); save(); } };
    d.addEventListener('pointerup', end);
    d.addEventListener('pointercancel', end);
    d.addEventListener('keydown', (e) => {
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!dir || !d.querySelector(`[data-mv="${selMv}"]`)) return;
      e.preventDefault();
      const stepMm = e.shiftKey ? 2 : 0.5, m = moveOf(selMv);
      setMove(selMv, m.x + dir[0] * stepMm, m.y + dir[1] * stepMm);
      buildMoveForm(); save();
    });
  }
  function buildMoveForm() {
    const box = $('#form-move');
    if (!box) return;
    const c = state.cover;
    if (!c.move) c.move = {};
    if (!c.scale) c.scale = {};
    const t = T.trimOf(state.settings);
    const can = (coverInfo && coverInfo.movable) || { title: true };
    const keys = Object.keys(MV_NAMES).filter((k) => can[k]);
    if (!keys.includes(selMv)) selMv = keys[0] || 'title';
    const m = moveOf(selMv);
    const cur = { which: selMv, x: m.x, y: m.y, size: +(c.scale[selMv]) || 1, align: c.align || '' };
    const sign = (v) => (v > 0 ? '+' : '') + v + 'mm';
    fill('#form-move', [
      { key: 'which', label: '옮길 글자', type: 'select', options: keys.map((k) => [k, MV_NAMES[k]]) },
      { key: 'x', label: '가로 위치', type: 'range', min: -t.w, max: t.w, step: 0.1, fmt: (v) => (v ? sign(v) : '제자리') },
      { key: 'y', label: '세로 위치', type: 'range', min: -t.h, max: t.h, step: 0.1, fmt: (v) => (v ? sign(v) : '제자리') },
      { key: 'size', label: '글자 크기', type: 'range', min: 0.5, max: 2, step: 0.05, fmt: (v) => Math.round(v * 100) + '%' },
      { key: 'align', label: '글자 정렬', type: 'select', options: [['', '표지 모양 그대로'], ['left', '왼쪽'], ['center', '가운데'], ['right', '오른쪽']] },
    ], cur, (def) => {
      if (def.key === 'which') { selMv = cur.which; markSel(); buildMoveForm(); return; }
      if (def.key === 'x' || def.key === 'y') setMove(selMv, cur.x, cur.y);
      else if (def.key === 'size') {
        const one = Math.abs(cur.size - 1) < 0.001;
        if (one) delete c.scale[selMv]; else c.scale[selMv] = cur.size;
        const d = coverDoc(), e = d && d.querySelector(`[data-mv="${selMv}"]`);
        if (e) { if (one) e.style.removeProperty('--sc'); else e.style.setProperty('--sc', cur.size); }
      }
      else if (def.key === 'align') { c.align = cur.align; scheduleCover(0); }
      save();
    });
    const row = el('div', 'field');
    row.append(el('label', '', '되돌리기'));
    const pair = el('div', 'pair');
    const one = el('button', 'line small', '이 글자 제자리로');
    one.addEventListener('click', () => { setMove(selMv, 0, 0); delete c.scale[selMv]; buildMoveForm(); scheduleCover(0); save(); });
    const all = el('button', 'ghost small', '모두 제자리로');
    all.addEventListener('click', () => { c.move = {}; c.scale = {}; c.align = ''; buildMoveForm(); scheduleCover(0); save(); });
    pair.append(one, all);
    row.append(pair);
    box.append(row);
  }

  /* ---------- 입력 양식 ---------- */
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  function field(def, obj, onChange) {
    const id = 'f-' + def.key + '-' + Math.random().toString(36).slice(2, 7);
    if (def.type === 'check') {
      const l = el('label', 'check');
      const i = el('input'); i.type = 'checkbox'; i.checked = !!obj[def.key];
      i.addEventListener('change', () => { obj[def.key] = i.checked; onChange(def); });
      l.append(i, document.createTextNode(' ' + def.label));
      return l;
    }
    const wrap = el('div', 'field' + (def.type === 'textarea' ? ' ftop' : ''));
    const lab = el('label', '', def.label); lab.htmlFor = id;
    wrap.append(lab);
    let input;
    if (def.type === 'select') {
      input = el('select');
      for (const [v, text] of def.options) { const o = el('option', '', text); o.value = v; input.append(o); }
      input.value = obj[def.key];
      input.addEventListener('change', () => { obj[def.key] = input.value; onChange(def); });
      wrap.append(input);
    } else if (def.type === 'range') {
      const box = el('div', 'rng');
      input = el('input'); input.type = 'range'; input.min = def.min; input.max = def.max; input.step = def.step; input.value = obj[def.key];
      const out = el('output');
      const fmt = () => { out.textContent = def.fmt ? def.fmt(+input.value) : input.value + (def.unit || ''); };
      fmt();
      input.addEventListener('input', () => { obj[def.key] = +input.value; fmt(); onChange(def); });
      box.append(input, out);
      wrap.append(box);
    } else if (def.type === 'textarea') {
      input = el('textarea'); input.value = obj[def.key] || ''; input.placeholder = def.placeholder || '';
      input.addEventListener('input', () => { obj[def.key] = input.value; onChange(def); });
      wrap.append(input);
    } else if (def.type === 'color') {
      input = el('input'); input.type = 'color'; input.value = obj[def.key];
      input.addEventListener('input', () => { obj[def.key] = input.value; onChange(def); });
      wrap.append(input);
    } else {
      input = el('input'); input.type = def.type === 'number' ? 'number' : 'text'; input.value = obj[def.key] == null ? '' : obj[def.key]; input.placeholder = def.placeholder || '';
      input.addEventListener('input', () => { obj[def.key] = def.type === 'number' ? +input.value : input.value; onChange(def); });
      wrap.append(input);
    }
    input.id = id;
    return wrap;
  }
  function fill(sel, defs, obj, onChange) {
    const box = $(sel);
    box.innerHTML = '';
    defs.forEach((d) => { if (!d.when || d.when()) box.append(field(d, obj, onChange)); });
  }

  const fontOpts = () => Object.entries(T.FONTS).map(([k, v]) => [k, `${v.label} (${v.kind === 'serif' ? '명조' : '고딕'})`]);
  const mmFmt = (v) => v + 'mm';

  function buildForms() {
    const s = state.settings;
    const bookChange = (d) => { if (d && d.rebuild) buildForms(); scheduleBook(); save(); };
    // 템플릿 카드
    const cards = $('#tpl-cards');
    cards.innerHTML = '';
    Object.entries(T.TEMPLATES).forEach(([id, t]) => {
      const b = el('button', s.template === id ? 'on' : '', `<b>${t.name}</b><span>${t.desc}</span>`);
      b.addEventListener('click', () => {
        const copy = Object.assign({}, t); delete copy.name; delete copy.desc;
        Object.assign(s, copy, { template: id });
        buildForms(); renderBook(true); save();
      });
      cards.append(b);
    });
    fill('#form-layout', [
      { key: 'trim', label: '판형', type: 'select', rebuild: true, options: Object.entries(T.TRIMS).map(([k, v]) => [k, k === 'custom' ? v.name : `${v.name} ${v.w}×${v.h}mm`]) },
      { key: 'customW', label: '가로 (mm)', type: 'number', when: () => s.trim === 'custom' },
      { key: 'customH', label: '세로 (mm)', type: 'number', when: () => s.trim === 'custom' },
      { key: 'bodyFont', label: '본문 글꼴', type: 'select', options: fontOpts() },
      { key: 'headFont', label: '제목 글꼴', type: 'select', options: fontOpts() },
      { key: 'fontSize', label: '글자 크기', type: 'range', min: 8, max: 12.5, step: 0.1, fmt: (v) => v.toFixed(1) + 'pt' },
      { key: 'lineHeight', label: '줄 간격', type: 'range', min: 1.4, max: 2.4, step: 0.01, fmt: (v) => Math.round(v * 100) + '%' },
      { key: 'furniture', label: '쪽번호 · 면주', type: 'select', options: [['bc', '아래 가운데 쪽번호'], ['bo', '아래 바깥쪽 쪽번호'], ['bo-title', '아래 바깥쪽 쪽번호 + 면주'], ['to-title', '위 바깥쪽 쪽번호 + 면주'], ['tc-title', '위 가운데 면주 + 아래 쪽번호'], ['none', '넣지 않음']] },
    ], s, bookChange);
    fill('#form-adv', [
      { key: 'mTop', label: '위 여백', type: 'range', min: 8, max: 45, step: 0.5, fmt: mmFmt },
      { key: 'mBottom', label: '아래 여백', type: 'range', min: 8, max: 45, step: 0.5, fmt: mmFmt },
      { key: 'mInner', label: '안쪽 여백', type: 'range', min: 8, max: 40, step: 0.5, fmt: mmFmt },
      { key: 'mOuter', label: '바깥 여백', type: 'range', min: 8, max: 40, step: 0.5, fmt: mmFmt },
      { key: 'indent', label: '들여쓰기', type: 'range', min: 0, max: 2, step: 0.5, fmt: (v) => v + '글자' },
      { key: 'paraGap', label: '문단 사이', type: 'range', min: 0, max: 1.5, step: 0.1, fmt: (v) => v.toFixed(1) + '줄' },
      { key: 'align', label: '문단 정렬', type: 'select', options: [['justify', '양쪽 맞춤'], ['left', '왼쪽 맞춤']] },
      { key: 'chapterStart', label: '장 시작 쪽', type: 'select', options: [['right', '항상 오른쪽(홀수) 쪽'], ['page', '바로 다음 쪽']] },
      { key: 'chStyle', label: '장 표제 모양', type: 'select', options: [['left', '왼쪽 정렬'], ['center', '가운데 정렬'], ['bignum', '큰 숫자'], ['bar', '색 막대'], ['poem', '작은 제목 (시)']] },
      { key: 'chLabel', label: '장 번호', type: 'select', options: [['none', '붙이지 않음'], ['num', '1'], ['num2', '01'], ['jang', '제1장'], ['chapter', 'CHAPTER 1'], ['part', 'PART 1']] },
      { key: 'sink', label: '장 제목 위 여백', type: 'range', min: 0, max: 80, step: 1, fmt: mmFmt },
      { key: 'sep', label: '장면 전환 표시', type: 'text' },
      { key: 'accent', label: '강조색', type: 'color' },
      { key: 'firstNoIndent', label: '제목 바로 뒤 첫 문단은 들여쓰지 않기', type: 'check' },
      { key: 'fixQuotes', label: '곧은 따옴표를 둥근 따옴표로 다듬기', type: 'check' },
      { key: 'fixEllipsis', label: '마침표 세 개를 말줄임표(…)로 다듬기', type: 'check' },
      { key: 'fixSpaces', label: '겹친 띄어쓰기 정리', type: 'check' },
      { key: 'memos', label: '집필 메모와 그림 자리 상자 보이기 (끄면 책에서 빠집니다)', type: 'check' },
    ], s, bookChange);

    const metaChange = () => { scheduleBook(); scheduleCover(); save(); };
    fill('#form-meta', [
      { key: 'title', label: '제목', type: 'text', placeholder: '책 제목' },
      { key: 'subtitle', label: '부제', type: 'text' },
      { key: 'author', label: '지은이', type: 'text' },
      { key: 'publisher', label: '펴낸곳', type: 'text', placeholder: '출판사 이름' },
      { key: 'publisherName', label: '펴낸이', type: 'text' },
      { key: 'pubDate', label: '발행일', type: 'text' },
      { key: 'isbn', label: 'ISBN', type: 'text', placeholder: '979-11-…' },
      { key: 'price', label: '값', type: 'text', placeholder: '15,000원' },
      { key: 'email', label: '이메일', type: 'text' },
      { key: 'dedication', label: '헌사', type: 'textarea', placeholder: '책 앞에 넣을 짧은 글 (비워 두면 넣지 않습니다)' },
    ], state.meta, metaChange);
    fill('#form-front', [
      { key: 'halfTitle', label: '반표제지 (제목만 있는 첫 쪽)', type: 'check' },
      { key: 'titlePage', label: '표제지 (제목 · 지은이 · 펴낸곳)', type: 'check' },
      { key: 'toc', label: '차례 (장이 둘 이상일 때)', type: 'check' },
      { key: 'copyright', label: '판권지', type: 'select', options: [['front', '표제지 뒷면'], ['back', '책 맨 뒤'], ['none', '넣지 않음']] },
    ], s, bookChange);

    // 표지
    const c = state.cover;
    const coverChange = () => { scheduleCover(); save(); };
    const cc = $('#cover-cards');
    cc.innerHTML = '';
    Object.entries(T.COVER_TEMPLATES).forEach(([id, name]) => {
      const b = el('button', c.template === id ? 'on' : '', `<b>${name}</b>`);
      b.addEventListener('click', () => {
        if (c.template === id) return;
        c.template = id;
        // 옮긴 거리는 표지 모양의 기본 자리를 기준으로 하므로, 모양이 바뀌면 기본 자리로 돌린다 (크기·정렬은 둔다)
        if (hasMoves()) { c.move = {}; toast('표지 모양을 바꿔서 글자 위치를 그 모양의 기본 자리로 되돌렸습니다.'); }
        $$('#cover-cards button').forEach((x) => x.classList.remove('on')); b.classList.add('on');
        buildMoveForm(); coverChange();
      });
      cc.append(b);
    });
    const pal = $('#palettes');
    pal.innerHTML = '';
    T.PALETTES.forEach((p) => {
      const b = el('button', c.bg === p.bg && c.accent === p.accent ? 'on' : '', `<i style="background:${p.accent}"></i>`);
      b.style.background = p.bg; b.title = p.name;
      b.addEventListener('click', () => { Object.assign(c, { bg: p.bg, fg: p.fg, accent: p.accent }); buildForms(); coverChange(); });
      pal.append(b);
    });
    fill('#form-cover', [
      { key: 'bg', label: '바탕색', type: 'color' },
      { key: 'fg', label: '글자색', type: 'color' },
      { key: 'accent', label: '포인트색', type: 'color' },
      { key: 'font', label: '표지 글꼴', type: 'select', options: fontOpts() },
      { key: 'backCopy', label: '뒷표지 문구', type: 'textarea', placeholder: '책을 소개하는 몇 줄' },
      { key: 'paper', label: '내지 종이', type: 'select', options: Object.entries(T.PAPERS).map(([k, v]) => [k, v.name]) },
      { key: 'barcode', label: '뒷표지에 바코드 자리 남기기', type: 'check' },
      { key: 'hideText', label: '올린 그림을 앞표지로 그대로 쓰기 (글자 숨김)', type: 'check' },
    ], c, coverChange);
    const row = el('div', 'field');
    row.append(el('label', '', '표지 그림'));
    const pair = el('div', 'pair');
    const up = el('button', 'line small', c.image ? '그림 바꾸기' : '그림 올리기');
    up.addEventListener('click', () => $('#file-cover').click());
    pair.append(up);
    if (c.image) {
      const rm = el('button', 'ghost small', '지우기');
      rm.addEventListener('click', () => { c.image = ''; c.hideText = false; buildForms(); coverChange(); });
      pair.append(rm);
    }
    row.append(pair);
    $('#form-cover').insertBefore(row, $('#form-cover').children[4]);
    buildMoveForm();

    fill('#form-export', [
      { key: 'marks', label: '내지 PDF에 재단선과 도련(3mm) 넣기', type: 'check' },
    ], s, bookChange);
  }

  /* ---------- 원고 편집기 ---------- */
  function updateStats() {
    const st = T.stats(state.markup);
    $('#stats').innerHTML = `글자 <b>${st.chars.toLocaleString()}</b>자 (공백 포함 ${st.withSpace.toLocaleString()}자) · 200자 원고지 <b>${st.wongoji.toLocaleString()}</b>매 · ${st.parts ? `부 <b>${st.parts}</b>개 · ` : ''}장 <b>${st.chapters}</b>개${st.memos ? ` · 집필 메모 <b>${st.memos}</b>줄` : ''}`;
  }
  function editorChanged() {
    state.markup = editor.value;
    updateStats();
    scheduleBook(Math.max(700, Math.min(4000, lastMs * 0.3))); // 긴 원고일수록 조금 더 기다렸다가 다시 조판
    save();
  }
  function lineStart(pos) { return editor.value.lastIndexOf('\n', pos - 1) + 1; }
  function replaceRange(a, b, text, selA, selB) {
    editor.focus();
    editor.setRangeText(text, a, b, 'end');
    if (selA != null) editor.setSelectionRange(selA, selB == null ? selA : selB);
    editorChanged();
  }
  function insertLine(text) {
    const pos = editor.selectionStart, v = editor.value;
    let end = v.indexOf('\n', pos);
    if (end < 0) end = v.length;
    const atEmpty = v.slice(lineStart(pos), end).trim() === '';
    if (atEmpty) replaceRange(lineStart(pos), end, text);
    else replaceRange(end, end, '\n' + text);
  }
  $('#edbar').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const a = editor.selectionStart, z = editor.selectionEnd, v = editor.value;
    if (b.dataset.ins) {
      const ls = lineStart(a);
      const cur = /^#{1,3}\s+/.exec(v.slice(ls)) || [''];
      replaceRange(ls, ls + cur[0].length, b.dataset.ins);
    } else if (b.dataset.line) insertLine(b.dataset.line);
    else if (b.dataset.wrap) {
      const m = b.dataset.wrap, sel = v.slice(a, z) || '굵은 글';
      replaceRange(a, z, m + sel + m, a + m.length, a + m.length + sel.length);
    } else if (b.dataset.fn) {
      replaceRange(z, z, '^[각주 내용]', z + 2, z + 7);
    } else if (b.dataset.img) $('#file-img').click();
  });
  editor.addEventListener('input', editorChanged);
  $('#file-img').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const id = await addImage(f);
    insertLine('![](img:' + id + ')');
  });
  $('#file-cover').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    state.cover.image = await shrink(f, 3600);
    if (state.cover.template !== 'photo' && !state.cover.hideText) state.cover.template = 'photo';
    buildForms(); scheduleCover(0); save();
  });

  /* ---------- 내보내기 ---------- */
  const fileBase = () => (state.meta.title || '책').replace(/[\\/:*?"<>|]/g, ' ').trim() || '책';
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  function printFrame(frame, name) {
    const old = document.title;
    document.title = name;
    const w = frame.contentWindow;
    w.focus();
    w.print();
    setTimeout(() => { document.title = old; }, 2000);
  }
  function updateSummary() {
    const t = T.trimOf(state.settings), st = T.stats(state.markup);
    const name = T.TRIMS[state.settings.trim] ? T.TRIMS[state.settings.trim].name : '';
    $('#summary').innerHTML = [
      ['제목', state.meta.title || '(제목 없음)'],
      ['판형', `${name} ${t.w}×${t.h}mm`],
      ['내지 쪽수', rendering ? '조판 중…' : pages + '쪽'],
      ['책등 두께', (coverInfo ? coverInfo.spine : '-') + 'mm'],
      ['글자 수', st.chars.toLocaleString() + '자'],
    ].map(([k, v]) => `<div><span>${k}</span><b>${String(v).replace(/</g, '&lt;')}</b></div>`).join('');
  }
  $('#ex-book').addEventListener('click', () => {
    if (rendering || !pages) return toast('조판이 끝난 뒤에 다시 눌러 주세요.');
    printFrame(bookFrame, fileBase() + '_내지');
  });
  $('#ex-cover').addEventListener('click', () => {
    if (rendering) return toast('조판이 끝난 뒤에 다시 눌러 주세요. 책등 두께가 쪽수에 따라 달라집니다.');
    printFrame(coverFrame, fileBase() + '_표지');
  });
  $('#ex-epub').addEventListener('click', async () => {
    try { download(await T.buildEPUB(state), fileBase() + '.epub'); toast('전자책 파일을 저장했습니다.'); } catch (e) { console.error(e); toast('전자책을 만들지 못했습니다: ' + e.message, true); }
  });
  $('#ex-txt').addEventListener('click', () => download(new Blob([state.markup], { type: 'text/plain;charset=utf-8' }), fileBase() + '_원고.txt'));
  $('#ex-project').addEventListener('click', () => download(new Blob([JSON.stringify(state)], { type: 'application/json' }), fileBase() + '.hangwon.json'));
  $('#im-project').addEventListener('click', () => $('#file-project').click());
  $('#file-project').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try { adopt(JSON.parse(await f.text())); openWork(1); toast('작업 파일을 불러왔습니다.'); } catch (err) { toast('작업 파일을 읽지 못했습니다.', true); }
  });

  /* ---------- 단추 · 끌어다 놓기 ---------- */
  $('#steps').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setStep(+b.dataset.step); });
  $('#btn-pick').addEventListener('click', () => $('#file').click());
  $('#btn-add').addEventListener('click', () => $('#file').click());
  $('#file').addEventListener('change', (e) => { const f = Array.from(e.target.files); e.target.value = ''; importFiles(f); });
  $('#btn-paste').addEventListener('click', () => { openWork(1); editor.focus(); });
  $('#btn-sample').addEventListener('click', () => {
    state = blank();
    Object.assign(state.meta, window.HWSample.meta);
    state.markup = window.HWSample.markup;
    state.cover.backCopy = window.HWSample.backCopy;
    openWork(1);
  });
  $('#btn-resume').addEventListener('click', async () => { const d = await loadSaved(); if (d) { adopt(d); imgSig = imagesSig(); openWork(1); } });
  $('#btn-new').addEventListener('click', () => {
    if (!confirm('지금 작업을 지우고 새 책을 시작할까요? 필요하면 먼저 내보내기에서 작업 파일을 저장하세요.')) return;
    state = blank(); pages = 0;
    clearTimeout(saveTimer);
    clearSaved();
    $('#saved').textContent = '';
    showStart();
  });
  $('#logo').addEventListener('click', (e) => { e.preventDefault(); if (!$('#work').hidden) { save(); setTimeout(showStart, 750); } });

  $('#view-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    view = b.dataset.view; zoom = null;
    $$('#view-seg button').forEach((x) => x.classList.toggle('on', x === b));
    layoutBook();
  });
  $('#zoom-in').addEventListener('click', () => { zoom = Math.min(3, (zoom || fitZoom()) * 1.15); layoutBook(); });
  $('#zoom-out').addEventListener('click', () => { zoom = Math.max(0.2, (zoom || fitZoom()) / 1.15); layoutBook(); });
  $('#zoom-fit').addEventListener('click', () => { zoom = null; layoutBook(); });
  $('#goto').addEventListener('change', (e) => { try { bookFrame.contentWindow.hwGoto(Math.max(1, Math.min(pages, +e.target.value || 1))); } catch (err) { /* 무시 */ } });
  $('#cover-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    coverView = b.dataset.cview;
    $$('#cover-seg button').forEach((x) => x.classList.toggle('on', x === b));
    layoutCover();
  });
  $('#guides').addEventListener('change', layoutCover);
  new ResizeObserver(() => { layoutBook(); layoutCover(); }).observe($('#frames'));

  const drop = $('#drop');
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth++;
    if ($('#work').hidden) drop.classList.add('over'); else $('#dragveil').hidden = false;
  });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    if (--dragDepth <= 0) { dragDepth = 0; drop.classList.remove('over'); $('#dragveil').hidden = true; }
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth = 0;
    drop.classList.remove('over'); $('#dragveil').hidden = true;
    importFiles(e.dataTransfer.files);
  });

  // 시험·자동화용 창구
  window.HW = {
    get state() { return state; },
    importFiles, setStep, renderBook, saveNow,
    refresh: () => { editor.value = state.markup; buildForms(); updateStats(); renderBook(true); renderCover(); save(); },
    bookHTML: () => T.bookDocument(state, { pagedURL: PAGED_URL, token: 'x' }).doc,
    coverHTML: () => T.coverDocument(state, pages || 120).doc,
    get pages() { return pages; }, get rendering() { return rendering; }, get bad() { return badPages; },
  };

  showStart();
})();
