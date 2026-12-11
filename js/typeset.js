/* 한권 - 조판 엔진
 * 원고 표기 → 책 본문(HTML+CSS) / 표지 / 전자책(EPUB)
 */
(function (global) {
  'use strict';

  /* ---------- 판형 (가로×세로 mm) ---------- */
  const TRIMS = {
    singuk: { name: '신국판', w: 152, h: 225, note: '소설·인문·실용서에 가장 흔한 크기' },
    a5: { name: '국판 (A5)', w: 148, h: 210, note: '에세이·교양서' },
    b6: { name: '46판 (B6)', w: 128, h: 188, note: '에세이·가벼운 산문' },
    poem: { name: '시집판', w: 128, h: 205, note: '시집·짧은 글' },
    crown: { name: '크라운판', w: 176, h: 248, note: '그림·표가 많은 책' },
    b5: { name: '46배판 (B5)', w: 188, h: 257, note: '교재·문제집' },
    a6: { name: '문고판 (A6)', w: 105, h: 148, note: '작은 문고본' },
    custom: { name: '직접 입력', w: 152, h: 225, note: '' },
  };

  const FONTS = {
    'Noto Serif KR': { label: '본명조', kind: 'serif', q: 'Noto+Serif+KR:wght@400;700' },
    'Nanum Myeongjo': { label: '나눔명조', kind: 'serif', q: 'Nanum+Myeongjo:wght@400;700' },
    'Gowun Batang': { label: '고운바탕', kind: 'serif', q: 'Gowun+Batang:wght@400;700' },
    'Hahmlet': { label: '함렛', kind: 'serif', q: 'Hahmlet:wght@400;700' },
    'Noto Sans KR': { label: '본고딕', kind: 'sans', q: 'Noto+Sans+KR:wght@400;700' },
    'Nanum Gothic': { label: '나눔고딕', kind: 'sans', q: 'Nanum+Gothic:wght@400;700' },
    'Gowun Dodum': { label: '고운돋움', kind: 'sans', q: 'Gowun+Dodum' },
    'IBM Plex Sans KR': { label: 'IBM 플렉스 산스', kind: 'sans', q: 'IBM+Plex+Sans+KR:wght@400;700' },
  };
  const stack = (f) => `"${f}", ` + ((FONTS[f] || {}).kind === 'sans' ? '"Apple SD Gothic Neo", "Malgun Gothic", sans-serif' : '"AppleMyungjo", "Batang", serif');
  const fontsURL = (list) => 'https://fonts.googleapis.com/css2?' + Array.from(new Set(list)).filter((f) => FONTS[f]).map((f) => 'family=' + FONTS[f].q).join('&') + '&display=swap';

  /* ---------- 내지 디자인 템플릿 ---------- */
  const TEMPLATES = {
    essay: {
      name: '담백한 에세이', desc: '넉넉한 여백과 부드러운 명조',
      trim: 'b6', bodyFont: 'Gowun Batang', headFont: 'Gowun Batang', fontSize: 9.8, lineHeight: 1.85,
      mTop: 20, mBottom: 25, mInner: 20, mOuter: 16, indent: 1, paraGap: 0, align: 'justify',
      chapterStart: 'right', chStyle: 'left', chLabel: 'num2', sink: 28, furniture: 'bc', sep: '＊', accent: '#8a5a44',
    },
    novel: {
      name: '장편 소설', desc: '읽기 편한 정통 소설 판면',
      trim: 'singuk', bodyFont: 'Noto Serif KR', headFont: 'Noto Serif KR', fontSize: 10, lineHeight: 1.8,
      mTop: 24, mBottom: 26, mInner: 23, mOuter: 19, indent: 1, paraGap: 0, align: 'justify',
      chapterStart: 'right', chStyle: 'center', chLabel: 'num', sink: 42, furniture: 'to-title', sep: '＊ ＊ ＊', accent: '#333333',
    },
    poetry: {
      name: '시집', desc: '행과 연을 그대로 살린 여백 중심',
      trim: 'poem', bodyFont: 'Nanum Myeongjo', headFont: 'Nanum Myeongjo', fontSize: 10.5, lineHeight: 2,
      mTop: 30, mBottom: 28, mInner: 26, mOuter: 22, indent: 0, paraGap: 0, align: 'left',
      chapterStart: 'page', chStyle: 'poem', chLabel: 'none', sink: 0, furniture: 'bc', sep: '·', accent: '#444444',
    },
    practical: {
      name: '실용 · 자기계발', desc: '또렷한 고딕과 굵은 제목',
      trim: 'singuk', bodyFont: 'Noto Sans KR', headFont: 'Noto Sans KR', fontSize: 9.6, lineHeight: 1.8,
      mTop: 23, mBottom: 25, mInner: 22, mOuter: 19, indent: 0, paraGap: 0.7, align: 'justify',
      chapterStart: 'right', chStyle: 'bar', chLabel: 'chapter', sink: 30, furniture: 'bo-title', sep: '■', accent: '#1d5c8a',
    },
    humanities: {
      name: '인문 · 교양', desc: '큰 숫자 장 표제와 각주에 맞춘 판면',
      trim: 'singuk', bodyFont: 'Nanum Myeongjo', headFont: 'Noto Sans KR', fontSize: 10.2, lineHeight: 1.78,
      mTop: 25, mBottom: 26, mInner: 24, mOuter: 19, indent: 1, paraGap: 0, align: 'justify',
      chapterStart: 'right', chStyle: 'bignum', chLabel: 'num', sink: 24, furniture: 'tc-title', sep: '⁂', accent: '#7a3b2e',
    },
  };

  const DEFAULT_SETTINGS = Object.assign({}, TEMPLATES.essay, {
    template: 'essay', customW: 152, customH: 225,
    halfTitle: true, titlePage: true, copyright: 'front', toc: true, firstNoIndent: true,
    fixQuotes: true, fixEllipsis: true, fixSpaces: true, marks: false, memos: true,
  });
  delete DEFAULT_SETTINGS.name; delete DEFAULT_SETTINGS.desc;

  const trimOf = (s) => (s.trim === 'custom' ? { w: +s.customW || 152, h: +s.customH || 225 } : TRIMS[s.trim] || TRIMS.singuk);

  /* ---------- 원고 표기 읽기 ---------- */
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function cleanup(text, s) {
    let t = text;
    if (s.fixSpaces) t = t.replace(/[ \t]{2,}/g, ' ');
    if (s.fixEllipsis) t = t.replace(/\.{3}/g, '…').replace(/…\.+/g, '…').replace(/--/g, '—');
    if (s.fixQuotes) {
      t = t.replace(/(^|[\s(\[{〈《「『“‘—])"/g, '$1“').replace(/"/g, '”')
        .replace(/(^|[\s(\[{〈《「『“‘—])'/g, '$1‘').replace(/'/g, '’');
    }
    return t;
  }

  // ctx: { fn: (text) => html, xhtml: bool }
  function inline(text, s, ctx) {
    const notes = [];
    let t = text.replace(/\^\[([^\]]+)\]/g, (m, body) => { notes.push(body); return '\uE001' + (notes.length - 1) + '\uE002'; });
    t = esc(cleanup(t, s));
    t = t.replace(/&lt;br\s*\/?&gt;/gi, ctx.xhtml ? '<br/>' : '<br>');
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/`([^`]+)`/g, '<span class="code">$1</span>');
    t = t.replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\*)/g, '$1<em>$2</em>');
    t = t.replace(/\uE001(\d+)\uE002/g, (m, i) => ctx.fn(esc(cleanup(notes[+i], s))));
    return t;
  }
  const plainText = (text) => text.replace(/\^\[[^\]]+\]/g, '').replace(/<br\s*\/?>/gi, ' ').replace(/\*\*?/g, '').trim();

  function parseMarkup(src) {
    const blocks = [];
    const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
    const last = () => blocks[blocks.length - 1];
    for (const raw of lines) {
      const t = raw.replace(/^[\s\u3000]+/, '').replace(/\s+$/, '');
      let m;
      if (!t) { if (blocks.length && last().t !== 'gap') blocks.push({ t: 'gap' }); continue; }
      if ((m = /^(#{1,3})\s+(.+)$/.exec(t))) blocks.push({ t: 'h' + m[1].length, text: m[2] });
      else if (/^(\*\s?){3,}$|^-{3,}$|^⁂$|^([·•∙⋅.]\s*){3,}$/.test(t)) blocks.push({ t: 'sep' });
      else if (/^={3,}$/.test(t)) blocks.push({ t: 'pb' });
      else if ((m = /^!\[(.*?)\]\((.+?)\)$/.exec(t))) blocks.push({ t: 'img', alt: m[1], src: m[2] });
      else if ((m = /^>>\s?(.*)$/.exec(t))) { // 집필 메모 (책에는 안 들어가는 글)
        if (last() && last().t === 'memo') last().lines.push(m[1]); else blocks.push({ t: 'memo', lines: [m[1]] });
      } else if ((m = /^>\s?(.*)$/.exec(t))) {
        if (last() && last().t === 'quote') last().lines.push(m[1]); else blocks.push({ t: 'quote', lines: [m[1]] });
      } else if (/^\|.*\|$/.test(t)) {
        if (/^\|[\s:|-]+\|$/.test(t)) continue;
        const cells = t.slice(1, -1).split('|').map((c) => c.trim());
        if (last() && last().t === 'table') last().rows.push(cells); else blocks.push({ t: 'table', rows: [cells] });
      } else blocks.push({ t: 'p', text: t });
    }
    while (blocks.length && last().t === 'gap') blocks.pop();
    // 장면 전환·소제목·쪽 나눔 앞뒤의 빈 줄은 여백이 겹치므로 뺀다
    const tight = (b) => b && /^(sep|h1|h2|h3|pb)$/.test(b.t);
    return blocks.filter((b, i) => !(b.t === 'gap' && (tight(blocks[i - 1]) || tight(blocks[i + 1]))));
  }

  const PART_RE = /^(제\s*[\d일이삼사오육칠팔구십]+\s*부|\d+\s*부|part\s+[\divxlc]+)(?=$|[\s:.\-–—])\s*[:.\-–—]?\s*/i;
  const CHAP_RE = /^(제\s*[\d일이삼사오육칠팔구십]+\s*장|\d+(?:-[A-Za-z])?\s*장|chapter\s+[\divxlc]+)(?=$|[\s:.\-–—])/i;
  const UNNUMBERED = /^(일러두기|도판\s*차례|그림\s*차례|찾아보기|프롤로그|에필로그|서문|머리말|머리글|들어가며|들어가는\s*말|시작하며|여는\s*글|나가며|나오며|맺음말|맺는\s*말|닫는\s*글|마치며|작가의\s*말|저자의\s*말|지은이의\s*말|글쓴이의\s*말|후기|추천사|추천의\s*글|감사의\s*말|감사의\s*글|부록|참고\s*문헌|차례|목차|prologue|epilogue|introduction|preface|foreword|afterword|acknowledg)/i;
  const OWN_NUMBER = /^(제\s*[\d일이삼사오육칠팔구십]+\s*[장부화편권]|chapter\s+[\divxlc]+|part\s+[\divxlc]+|\d+(?:-[A-Za-z])?\s*장|\d+\s*[화부]|\d{1,3}[.)])\s*[:.\-–—]?\s*/i;
  const SLOT_RE = /^(\*\*)?[［\[]\s*(도판|그림|사진)\s*자리\s*[］\]]/;
  const CAPTION_RE = /^(\*\*)?\s*(그림|사진|도판|figure|fig\.?)\s*\d+/i;

  // 집필 메모를 빼고 조판할 때: 메모와, 그림 자리에 딸린 그림 설명을 함께 뺀다
  function dropMemos(blocks) {
    const out = [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.t === 'memo') {
        const lastLine = b.lines[b.lines.length - 1] || '';
        const next = blocks[i + 1];
        if (SLOT_RE.test(lastLine.trim()) && next && next.t === 'p' && CAPTION_RE.test(next.text)) i++;
        continue;
      }
      const prev = out[out.length - 1];
      if (prev && (b.t === 'gap' || b.t === 'sep') && (prev.t === 'gap' || prev.t === 'sep')) { if (b.t === 'sep') out[out.length - 1] = b; continue; }
      out.push(b);
    }
    return out;
  }

  // 원고에 "1부", "2부"가 있고 그 아래 "1장", "2장"이 있으면 부 > 장 구조로 짠다
  function isPartMode(blocks) {
    return blocks.filter((b) => b.t === 'h1' && PART_RE.test(plainText(b.text))).length >= 2 &&
      blocks.filter((b) => b.t === 'h2' && CHAP_RE.test(plainText(b.text))).length >= 2;
  }

  function chaptersOf(src, s) {
    let chapters = [];
    let cur = null, part = null;
    let blocks = parseMarkup(src);
    if (s.memos === false) blocks = dropMemos(blocks);
    const partMode = isPartMode(blocks);
    for (const b of blocks) {
      if (b.t === 'h1') {
        const isPart = partMode && PART_RE.test(plainText(b.text));
        cur = { kind: isPart ? 'part' : 'chapter', title: b.text, blocks: [] };
        part = isPart ? cur : null;
        chapters.push(cur);
        continue;
      }
      if (partMode && b.t === 'h2' && CHAP_RE.test(plainText(b.text))) {
        cur = { kind: 'chapter', title: b.text, blocks: [], inPart: !!part };
        chapters.push(cur);
        continue;
      }
      if (!cur) { if (b.t === 'gap') continue; cur = { kind: 'chapter', title: null, blocks: [] }; chapters.push(cur); }
      cur.blocks.push(b);
    }
    // 자동 차례를 넣을 때는 원고에 든 차례를 뺀다 (쪽번호가 맞지 않으므로)
    if (s.toc) chapters = chapters.filter((c) => !(c.title && /^(차례|목차)$/.test(plainText(c.title))));
    const edge = (b) => b && (b.t === 'gap' || b.t === 'sep');
    for (const c of chapters) {
      while (edge(c.blocks[0])) c.blocks.shift();
      while (edge(c.blocks[c.blocks.length - 1])) c.blocks.pop();
    }
    chapters.partMode = partMode;
    const anyOwn = partMode || chapters.some((c) => c.title && OWN_NUMBER.test(plainText(c.title)));
    let n = 0;
    chapters.forEach((c, i) => {
      c.id = 'ch-' + (i + 1);
      c.label = '';
      if (!c.title) return;
      const title = plainText(c.title);
      if (c.kind === 'part') {
        const pm = PART_RE.exec(title);
        const rest = title.slice(pm[0].length).trim();
        c.label = rest ? pm[1].trim() : '';
        c.titleText = rest ? c.title.replace(PART_RE, '') : c.title;
        c.plainTitle = plainText(c.titleText);
        return;
      }
      const own = OWN_NUMBER.exec(title);
      if (own && title.slice(own[0].length).trim()) {
        c.label = own[1].trim().replace(/[.)]$/, '');
        c.titleText = c.title.replace(OWN_NUMBER, '');
        n++;
      } else if (own || anyOwn || UNNUMBERED.test(title) || s.chLabel === 'none') {
        c.titleText = c.title; // 원고에 번호가 이미 있으면 나머지 장에 번호를 새로 붙이지 않는다
        // "프롤로그 — 그날 아침"처럼 쓴 제목은 앞말을 작은 표지로 올린다
        const um = /^(프롤로그|에필로그|서문|머리말|들어가며|나가며|맺음말|부록|prologue|epilogue)\s*[—–:]\s*(?=\S)/i.exec(title);
        if (um && c.title.indexOf(um[0]) === 0) { c.label = um[1]; c.titleText = c.title.slice(um[0].length); }
      } else {
        n++;
        c.titleText = c.title;
        c.label = { num: String(n), num2: String(n).padStart(2, '0'), jang: '제' + n + '장', chapter: 'CHAPTER ' + n, part: 'PART ' + n }[s.chLabel] || '';
      }
      c.plainTitle = plainText(c.titleText);
    });
    return chapters;
  }

  function blocksHTML(blocks, s, images, ctx) {
    let html = '';
    let fresh = true; // 제목·여백 바로 뒤 문단은 들여쓰지 않는다
    let h2n = 0;
    // 통째로 굵은 짧은 줄 = 작은 표제 (마침표로 끝나는 굵은 문장은 본문으로 둔다)
    const isLabel = (t) => /^\*\*[^*]+\*\*$/.test(t) && t.length <= 49 && !/[.!?…。"”’]\*\*$/.test(t);
    const CAPTION = CAPTION_RE;
    const LI = /^(•|\d{1,2}[.)])\s+\S/;
    const liCls = (t) => (LI.test(t) ? (/^\d\d/.test(t) ? 'li li-nn' : /^\d/.test(t) ? 'li li-n' : 'li') : '');
    const boxP = (l) => { const t = l.trim(); const c = isLabel(t) ? 'lb' : liCls(t); return `<p${c ? ` class="${c}"` : ''}>${inline(t, s, ctx)}</p>`; };
    const tableHTML = (rows) => '<table>' + rows.map((r, i) => '<tr>' + r.map((c) => (i === 0 ? `<th>${inline(c, s, ctx)}</th>` : `<td>${inline(c, s, ctx)}</td>`)).join('') + '</tr>').join('') + '</table>\n';
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      if (b.t === 'p') {
        if (isLabel(b.text)) { html += `<p class="lb">${inline(b.text, s, ctx)}</p>\n`; fresh = true; continue; }
        if (LI.test(b.text)) { html += `<p class="${liCls(b.text)}">${inline(b.text, s, ctx)}</p>\n`; fresh = false; continue; }
        if (CAPTION.test(b.text) && b.text.length < 300) { html += `<p class="cap">${inline(b.text, s, ctx)}</p>\n`; fresh = true; continue; }
        html += `<p${fresh && s.firstNoIndent ? ' class="ni"' : ''}>${inline(b.text, s, ctx)}</p>\n`;
        fresh = false;
        continue;
      }
      if (b.t === 'gap') html += '<div class="gap"></div>\n';
      else if (b.t === 'sep') html += `<div class="sep">${esc(s.sep || '＊')}</div>\n`;
      else if (b.t === 'pb') html += '<div class="pb"></div>\n';
      else if (b.t === 'h2') html += `<h2 id="${ctx.prefix || ''}s${++h2n}">${inline(b.text, s, ctx)}</h2>\n`;
      else if (b.t === 'h3') html += `<h3>${inline(b.text, s, ctx)}</h3>\n`;
      else if (b.t === 'quote') html += `<blockquote>${b.lines.filter((l) => l.trim()).map(boxP).join('')}</blockquote>\n`;
      else if (b.t === 'memo') {
        // 회색 상자. "［ 도판 자리 ］" 줄은 그림이 들어갈 자리로 따로 그린다
        let run = [], rows = [];
        const flushRows = () => { if (rows.length) { run.push(tableHTML(rows)); rows = []; } };
        const flush = () => { flushRows(); if (run.length) { html += `<aside class="memo">${run.join('')}</aside>\n`; run = []; } };
        for (const l of b.lines) {
          const t = l.trim();
          if (!t) continue;
          if (/^\|.*\|$/.test(t)) { if (!/^\|[\s:|-]+\|$/.test(t)) rows.push(t.slice(1, -1).split('|').map((c) => c.trim())); continue; }
          flushRows();
          if (SLOT_RE.test(t)) {
            flush();
            const next = blocks[bi + 1];
            let cap = '';
            if (l === b.lines[b.lines.length - 1] && next && next.t === 'p' && CAPTION.test(next.text) && next.text.length < 300) { cap = inline(next.text, s, ctx); bi++; }
            html += `<figure class="slot"><div class="slot-box">${inline(t, s, ctx)}</div>${cap ? `<figcaption>${cap}</figcaption>` : ''}</figure>\n`;
          } else run.push(boxP(l));
        }
        flush();
      } else if (b.t === 'table') {
        html += tableHTML(b.rows);
      } else if (b.t === 'img') {
        const m = /^img:(\d+)$/.exec(b.src);
        const src = m ? (ctx.imgSrc ? ctx.imgSrc(m[1]) : (images[m[1]] || {}).src) : b.src;
        // 그림 바로 아래의 "그림 3. …" 줄은 그림 설명으로 붙인다
        let cap = b.alt ? esc(b.alt) : '';
        const next = blocks[bi + 1];
        if (!cap && next && next.t === 'p' && CAPTION.test(next.text) && next.text.length < 300) { cap = inline(next.text, s, ctx); bi++; }
        if (src) html += `<figure><img src="${esc(src)}" alt="${esc(b.alt)}"${ctx.xhtml ? '/' : ''}>${cap ? `<figcaption>${cap}</figcaption>` : ''}</figure>\n`;
        else if (cap) html += `<p class="cap">${cap}</p>\n`;
      }
      fresh = true;
    }
    return html;
  }

  /* ---------- 본문 CSS ---------- */
  const q = (str) => '"' + String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ') + '"';

  function bookCSS(s, meta) {
    const t = trimOf(s);
    const bodyH = t.h - s.mTop - s.mBottom;
    const head = stack(s.headFont), body = stack(s.bodyFont);
    const boxFont = `font-family: ${head}; font-size: 7.6pt; color: #666; letter-spacing: 0.04em;`;
    const top = `${boxFont} vertical-align: bottom; padding-bottom: 5.5mm;`;
    const bottom = `${boxFont} vertical-align: top; padding-top: 6mm;`;
    const title = q(meta.title || ''), chap = 'string(chaptitle)', gap = '"\\2003\\2002"';
    let all = '', left = '', right = '', opener = '';
    const f = s.furniture;
    if (f === 'bc') all = `@bottom-center { content: counter(page); ${bottom} }`;
    else if (f === 'bo') {
      left = `@bottom-left { content: counter(page); ${bottom} }`;
      right = `@bottom-right { content: counter(page); ${bottom} }`;
    } else if (f === 'bo-title') {
      left = `@bottom-left { content: counter(page) ${gap} ${title}; ${bottom} }`;
      right = `@bottom-right { content: ${chap} ${gap} counter(page); ${bottom} }`;
    } else if (f === 'to-title') {
      left = `@top-left { content: counter(page) ${gap} ${title}; ${top} }`;
      right = `@top-right { content: ${chap} ${gap} counter(page); ${top} }`;
      opener = `@top-left { content: none; } @top-right { content: none; } @bottom-center { content: counter(page); ${bottom} }`;
    } else if (f === 'tc-title') {
      all = `@bottom-center { content: counter(page); ${bottom} }`;
      left = `@top-center { content: ${title}; ${top} }`;
      right = `@top-center { content: ${chap}; ${top} }`;
      opener = `@top-center { content: none; }`;
    }
    const none = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'].map((b) => `@${b} { content: none; }`).join(' ');
    const lh = s.lineHeight;
    return `
@page { size: ${t.w}mm ${t.h}mm; margin: ${s.mTop}mm ${s.mOuter}mm ${s.mBottom}mm ${s.mInner}mm; ${s.marks ? 'bleed: 3mm; marks: crop;' : ''} ${all} }
@page :left { margin-left: ${s.mOuter}mm; margin-right: ${s.mInner}mm; ${left} }
@page :right { margin-left: ${s.mInner}mm; margin-right: ${s.mOuter}mm; ${right} }
@page chapter:first { ${opener} }
@page front { ${none} }
@page part { ${none} }
@page :blank { ${none} }

html { font-size: ${s.fontSize}pt; }
body { margin: 0; font-family: ${body}; font-size: ${s.fontSize}pt; line-height: ${lh}; color: #111; text-align: ${s.align};
  word-break: normal; overflow-wrap: break-word; line-break: strict; font-kerning: normal; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
p { margin: 0; text-indent: ${s.indent}em; orphans: 2; widows: 2; }
p + p { margin-top: ${s.paraGap}em; }
p.ni { text-indent: 0; }
strong { font-weight: 700; } em { font-style: italic; }
.gap { height: ${lh}em; }
.sep { text-align: center; margin: ${lh}em 0; color: #555; letter-spacing: 0.5em; text-indent: 0.5em; break-inside: avoid; }
.pb { break-after: page; }
h2 { font-family: ${head}; font-size: 1.22em; font-weight: 700; line-height: 1.45; margin: ${lh * 1.6}em 0 ${lh * 0.7}em; text-align: left; break-after: avoid; break-inside: avoid; }
h3 { font-family: ${head}; font-size: 1.05em; font-weight: 700; line-height: 1.5; margin: ${lh * 1.2}em 0 ${lh * 0.4}em; text-align: left; break-after: avoid; break-inside: avoid; }
.ch-head + h2, .ch-head + h3, .gap + h2, .gap + h3 { margin-top: 0; }
blockquote { margin: ${lh * 0.75}em 0; padding: 0.1em 0 0.1em 1em; border-left: 1.6pt solid ${s.accent}; font-size: 0.94em; line-height: 1.68; color: #2a2a2a; text-align: left; }
blockquote p, aside.memo p { text-indent: 0; margin: 0; }
blockquote p + p, aside.memo p + p { margin-top: 0.4em; }
blockquote p.lb, aside.memo p.lb { margin: 0.7em 0 0.2em; }
blockquote p.lb:first-child, aside.memo p.lb:first-child { margin-top: 0; }
aside.memo { margin: ${lh * 0.75}em 0; padding: 0.7em 1em; background: #f3f3f0; border-left: 1.2pt solid #c3c5bf; font-family: ${head}; font-size: 0.84em; line-height: 1.6; color: #5d646b; text-align: left; }
aside.memo table { margin: 0.6em 0; font-size: 0.95em; }
figure.slot { margin: ${lh * 0.9}em 0; }
.slot-box { border: 0.5pt dashed #b9897d; background: #fbf3f1; color: #8a2e1c; font-family: ${head}; font-size: 0.82em; line-height: 1.55; padding: 1.6em 1em; text-align: center; }
p.li, blockquote p.li, aside.memo p.li { text-indent: -1em; padding-left: 1em; text-align: left; }
p.li-n, blockquote p.li-n, aside.memo p.li-n { text-indent: -1.3em; padding-left: 1.3em; }
p.li-nn, blockquote p.li-nn, aside.memo p.li-nn { text-indent: -1.9em; padding-left: 1.9em; }
p.cap { text-indent: 0; text-align: center; font-family: ${head}; font-size: 0.8em; color: #555; line-height: 1.5; margin: ${lh * 0.5}em 0 ${lh}em; }
.code { font-family: ${head}; font-size: 0.92em; letter-spacing: -0.01em; overflow-wrap: anywhere; }
p.lb { text-indent: 0; font-family: ${head}; margin-top: ${lh * 0.9}em; margin-bottom: ${lh * 0.2}em; break-after: avoid; text-align: left; }
.ch-head + p.lb, .gap + p.lb { margin-top: 0; }
figure { margin: ${lh}em 0; text-align: center; break-inside: avoid; }
figure img { max-width: 100%; max-height: ${Math.round(bodyH * 0.72)}mm; }
figcaption { font-family: ${head}; font-size: 0.8em; color: #555; margin-top: 0.5em; line-height: 1.5; }
table { width: 100%; border-collapse: collapse; margin: ${lh}em 0; font-size: 0.86em; line-height: 1.5; text-align: left; }
tr { break-inside: avoid; }
th, td { border-top: 0.4pt solid #888; border-bottom: 0.4pt solid #888; padding: 0.4em 0.5em; vertical-align: top; overflow-wrap: anywhere; word-break: break-all; }
th { font-family: ${head}; font-weight: 700; border-top: 0.9pt solid #222; }
.fn { float: footnote; font-size: 0.8em; line-height: 1.55; text-indent: 0; text-align: left; font-style: normal; font-weight: 400; }
@page { @footnote { float: bottom; border-top: 0.4pt solid #777; padding-top: 2mm; margin-top: 4mm; } }
::footnote-call { font-size: 0.65em; vertical-align: super; line-height: 0; }
::footnote-marker { font-size: 0.9em; }

/* 장 표제 */
section.chapter { page: chapter; break-before: ${s.chapterStart === 'right' ? 'right' : 'page'}; }
.ch-head { padding-top: ${s.sink}mm; margin-bottom: ${lh * 2.4}em; text-indent: 0; break-after: avoid; break-inside: avoid; }
.ch-label { font-family: ${head}; font-size: 0.86em; letter-spacing: 0.18em; color: ${s.accent}; line-height: 1.4; margin-bottom: 0.9em; }
.ch-title { font-family: ${head}; font-size: 1.7em; font-weight: 700; line-height: 1.4; margin: 0; string-set: chaptitle content(text); text-align: inherit; word-break: keep-all; }
.ch-left .ch-head { text-align: left; }
.ch-center .ch-head { text-align: center; }
.ch-center .ch-label { letter-spacing: 0.3em; text-indent: 0.3em; }
.ch-center .ch-label::after { content: ""; display: block; width: 7mm; border-bottom: 0.5pt solid ${s.accent}; margin: 1em auto 0; }
.ch-center .ch-title { font-size: 1.5em; }
.ch-bignum .ch-head { text-align: left; }
.ch-bignum .ch-label { font-size: 3.6em; font-weight: 400; letter-spacing: 0; line-height: 1; margin-bottom: 0.25em; }
.ch-bignum .ch-title { padding-top: 0.6em; border-top: 0.5pt solid #333; }
.ch-bar .ch-head { text-align: left; border-left: 2.2mm solid ${s.accent}; padding-left: 5mm; margin-top: ${s.sink}mm; padding-top: 1mm; padding-bottom: 1mm; }
.ch-bar .ch-label { font-weight: 700; letter-spacing: 0.12em; margin-bottom: 0.5em; }
.ch-bar .ch-title { font-size: 1.85em; line-height: 1.32; }
.ch-bar h2 { color: ${s.accent}; }
.ch-poem .ch-head { text-align: left; margin-bottom: ${lh * 1.6}em; }
.ch-poem .ch-title { font-size: 1.2em; }

/* 부(部) 표제 쪽 */
section.part { page: part; break-before: right; text-align: center; text-indent: 0; padding-top: ${Math.round(bodyH * 0.3)}mm; }
.part-label { font-family: ${head}; font-size: 1.05em; letter-spacing: 0.35em; text-indent: 0.35em; color: ${s.accent}; margin-bottom: 1.4em; }
.part-label::after { content: ""; display: block; width: 9mm; border-bottom: 0.5pt solid ${s.accent}; margin: 1.2em auto 0; }
.part-title { font-family: ${head}; font-size: 1.9em; font-weight: 700; line-height: 1.45; margin: 0; word-break: keep-all; string-set: chaptitle content(text); }
section.part-intro { break-before: page; }
.has-parts h3 { font-size: 1.14em; margin: ${lh * 1.5}em 0 ${lh * 0.5}em; }
.has-parts .ch-head + h3, .has-parts .gap + h3 { margin-top: 0; }
.toc li.toc-part { margin-top: 1.2em; font-weight: 700; }
.toc li.toc-sub { padding-left: 1.1em; font-size: 0.95em; margin-bottom: 0.5em; }
.toc li { break-inside: avoid; }

/* 앞붙이 */
.fm { page: front; text-indent: 0; text-align: left; }
.halftitle { break-before: right; padding-top: ${Math.round(bodyH * 0.3)}mm; text-align: center; }
.halftitle .t { font-family: ${head}; font-size: 1.25em; letter-spacing: 0.06em; }
.titlepage { break-before: right; height: ${bodyH - 3}mm; display: flex; flex-direction: column; text-align: center; }
.titlepage .tp-top { padding-top: ${Math.round(bodyH * 0.2)}mm; flex: 1; }
.titlepage .tp-title { font-family: ${head}; font-size: 2.3em; font-weight: 700; line-height: 1.35; word-break: keep-all; }
.titlepage .tp-sub { font-family: ${head}; font-size: 1.05em; margin-top: 1.1em; color: #444; word-break: keep-all; }
.titlepage .tp-author { font-size: 1.05em; margin-top: 3.2em; letter-spacing: 0.08em; }
.titlepage .tp-pub { font-family: ${head}; font-size: 0.95em; letter-spacing: 0.2em; }
.copyright { break-before: ${s.copyright === 'back' ? 'right' : 'page'}; height: ${bodyH - 3}mm; display: flex; flex-direction: column; justify-content: flex-end; font-size: 0.78em; line-height: 1.75; }
.copyright .c-title { font-family: ${head}; font-weight: 700; font-size: 1.25em; margin-bottom: 1.2em; }
.copyright dl { margin: 0 0 1.2em; display: grid; grid-template-columns: max-content 1fr; column-gap: 1.2em; }
.copyright dt { color: #555; } .copyright dd { margin: 0; }
.copyright .c-note { color: #555; word-break: keep-all; }
.dedication { break-before: right; padding-top: ${Math.round(bodyH * 0.3)}mm; text-align: center; font-size: 0.98em; line-height: 2; }
.toc { break-before: right; }
.toc .toc-h { font-family: ${head}; font-size: 1.2em; font-weight: 700; letter-spacing: 0.3em; margin: ${Math.round(s.sink * 0.5)}mm 0 ${lh * 2}em; }
.toc ol { list-style: none; margin: 0; padding: 0; }
.toc li { margin: 0 0 0.75em; line-height: 1.5; }
.toc a { display: flex; align-items: baseline; color: inherit; text-decoration: none; }
.toc .n { font-family: ${head}; font-size: 0.82em; color: ${s.accent}; min-width: 2.6em; margin-right: 0.6em; letter-spacing: 0.05em; white-space: nowrap; flex-shrink: 0; }
.toc .n:empty { margin-right: 0; }
.toc .d { flex: 1; border-bottom: 0.4pt dotted #999; margin: 0 0.6em; transform: translateY(-0.3em); }
.toc a::after { content: target-counter(attr(href url), page); font-family: ${head}; font-size: 0.85em; }
`;
  }

  /* ---------- 본문 HTML ---------- */
  function bookBody(state) {
    const s = state.settings, meta = state.meta;
    const chapters = chaptersOf(state.markup, s);
    const ctx = { fn: (h) => `<span class="fn">${h}</span>`, xhtml: false };
    const plain = { fn: () => '', xhtml: false };
    let html = '';
    const title = meta.title || '제목 없는 책';
    if (s.halfTitle) html += `<section class="fm halftitle"><div class="t">${esc(title)}</div></section>\n`;
    if (s.titlePage) {
      html += `<section class="fm titlepage"><div class="tp-top"><div class="tp-title">${esc(title)}</div>${meta.subtitle ? `<div class="tp-sub">${esc(meta.subtitle)}</div>` : ''}${meta.author ? `<div class="tp-author">${esc(meta.author)} 지음</div>` : ''}</div><div class="tp-pub">${esc(meta.publisher || '')}</div></section>\n`;
    }
    const copyright = () => {
      const row = (k, v) => (v ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : '');
      const year = (/\d{4}/.exec(meta.pubDate || '') || [new Date().getFullYear()])[0];
      return `<section class="fm copyright"><div class="c-title">${esc(title)}</div><dl>${row('초판 1쇄 발행', meta.pubDate)}${row('지은이', meta.author)}${row('펴낸이', meta.publisherName)}${row('펴낸곳', meta.publisher)}${row('출판등록', meta.regNo)}${row('주소', meta.address)}${row('이메일', meta.email)}${row('ISBN', meta.isbn)}${row('값', meta.price)}</dl><div class="c-note">ⓒ ${esc(meta.author || '')}, ${year}<br>이 책은 저작권법에 따라 보호받는 저작물이므로 무단 전재와 무단 복제를 금합니다.</div></section>\n`;
    };
    if (s.copyright === 'front') html += copyright();
    if (meta.dedication && meta.dedication.trim()) html += `<section class="fm dedication">${esc(meta.dedication.trim()).replace(/\n/g, '<br>')}</section>\n`;
    const titled = chapters.filter((c) => c.title);
    if (s.toc && titled.length >= 2) {
      html += `<nav class="fm toc"><div class="toc-h">차례</div><ol>${titled.map((c) => `<li class="${c.kind === 'part' ? 'toc-part' : c.inPart ? 'toc-sub' : ''}"><a href="#${c.id}">${titled.some((x) => x.label) ? `<span class="n">${esc(c.label)}</span>` : ''}<span class="t">${inline(c.titleText, s, plain)}</span><span class="d"></span></a></li>`).join('')}</ol></nav>\n`;
    }
    for (const c of chapters) {
      ctx.prefix = c.id + '-';
      if (c.kind === 'part') {
        html += `<section class="part" id="${c.id}">${c.label ? `<div class="part-label">${esc(c.label)}</div>` : ''}<h1 class="part-title">${inline(c.titleText, s, plain)}</h1></section>\n`;
        if (c.blocks.length) html += `<section class="chapter part-intro">${blocksHTML(c.blocks, s, state.images, ctx)}</section>\n`;
        continue;
      }
      html += `<section class="chapter" id="${c.id}">`;
      if (c.title) html += `<header class="ch-head">${c.label ? `<div class="ch-label">${esc(c.label)}</div>` : ''}<h1 class="ch-title">${inline(c.titleText, s, plain)}</h1></header>\n`;
      html += blocksHTML(c.blocks, s, state.images, ctx) + '</section>\n';
    }
    if (s.copyright === 'back') html += copyright();
    return { html, chapters };
  }

  const INTERFACE_CSS = `
/* 쪽을 넘기는 장(section)의 마지막 줄까지 양쪽 맞춤되는 것을 막는다 (쪽을 넘기는 문단만 양쪽 맞춤) */
section[data-align-last-split-element], nav[data-align-last-split-element], blockquote[data-align-last-split-element], div[data-align-last-split-element] { text-align-last: auto !important; }
@media screen {
  html { background: #e9e5db; }
  body { margin: 0 auto !important; padding: 0; }
  .pagedjs_pages { display: flex; flex-wrap: wrap; transform-origin: 0 0; }
  .pagedjs_page { background: #fff; box-shadow: 0 1px 5px rgba(60,50,30,.22); margin-bottom: 26px; flex: none; }
  body.loading > :not(.pagedjs_pages) { visibility: hidden; }
}
@media print {
  body > :not(.pagedjs_pages) { display: none !important; }
  html, body { background: none !important; width: auto !important; height: auto !important; padding: 0 !important; margin: 0 !important; }
  .pagedjs_pages { display: block !important; transform: none !important; width: auto !important; }
  .pagedjs_page { margin: 0 !important; box-shadow: none !important; }
}`;

  // 미리보기·인쇄용 전체 문서
  function bookDocument(state, opts) {
    const s = state.settings;
    const { html, chapters } = bookBody(state);
    const cls = `ch-${s.chStyle}${chapters.partMode ? ' has-parts' : ''}`;
    const driver = `
window.PagedConfig = { auto: false };
// 주의: 조판이 끝나기 전에는 확대·축소(transform)를 걸면 안 된다.
// 조판 엔진이 화면 좌표로 글의 높이를 재기 때문에, 중간에 축소하면 쪽에 글이 넘친다.
window.hwDone = false;
window.hwLayout = function (zoom, single) {
  var pages = document.querySelector('.pagedjs_pages'); if (!pages) return;
  var first = pages.querySelector('.pagedjs_page'); if (!first) return;
  if (!window.hwDone) zoom = 1;
  var pw = first.offsetWidth, cols = single ? 1 : 2;
  pages.style.width = (pw * cols + 1) + 'px';
  pages.querySelectorAll('.pagedjs_page').forEach(function (p, i) { p.style.marginLeft = (!single && i === 0) ? pw + 'px' : '0'; });
  pages.style.transform = zoom === 1 ? 'none' : 'scale(' + zoom + ')';
  document.body.style.width = Math.ceil(pw * cols * zoom) + 'px';
  document.body.style.height = Math.ceil(pages.offsetHeight * zoom) + 'px';
  document.body.style.padding = '28px 0';
};
window.hwPageWidth = function () { var f = document.querySelector('.pagedjs_page'); return f ? f.offsetWidth : 0; };
window.hwGoto = function (n) { var p = document.querySelectorAll('.pagedjs_page')[n - 1]; if (p) p.scrollIntoView({ block: 'start' }); };
window.hwCurrent = function () {
  var ps = document.querySelectorAll('.pagedjs_page');
  for (var i = 0; i < ps.length; i++) { if (ps[i].getBoundingClientRect().bottom > 60) return i + 1; }
  return 1;
};
document.addEventListener('DOMContentLoaded', async function () {
  var post = function (m) { try { parent.postMessage(Object.assign({ hw: true, token: ${JSON.stringify(opts.token || '')} }, m), '*'); } catch (e) {} };
  try {
    Paged.Chunker.prototype.loadFonts = async function () {};
    var uniq = function (str) { return Array.from(new Set(str)).join(''); };
    // 책 내용은 template 안에 들어 있다 (브라우저 확장 프로그램이 끼워 넣은 요소가 조판에 섞이지 않게)
    var root = document.querySelector('template[data-ref="pagedjs-content"]').content;
    var all = uniq(root.textContent + '0123456789' + ${JSON.stringify(state.meta.title || '')});
    var bold = uniq(Array.from(root.querySelectorAll('h1,h2,h3,strong,th,.ch-label,.tp-title,.c-title,.toc-h')).map(function (e) { return e.textContent; }).join(''));
    var headText = uniq(Array.from(root.querySelectorAll('h1,h2,h3,th,.fm,figcaption,.ch-label')).map(function (e) { return e.textContent; }).join('') + '0123456789' + ${JSON.stringify(state.meta.title || '')});
    var jobs = [], B = ${JSON.stringify(s.bodyFont)}, H = ${JSON.stringify(s.headFont)};
    jobs.push(document.fonts.load('400 12px "' + B + '"', all));
    if (bold) jobs.push(document.fonts.load('700 12px "' + B + '"', bold));
    if (H !== B) { jobs.push(document.fonts.load('400 12px "' + H + '"', headText)); jobs.push(document.fonts.load('700 12px "' + H + '"', headText)); }
    await Promise.race([Promise.allSettled(jobs), new Promise(function (r) { setTimeout(r, 20000); })]);
    var t0 = performance.now(), count = 0;
    PagedPolyfill.on('page', function () { count++; if (count === 3 || count % 10 === 0) post({ type: 'progress', pages: count }); });
    var flow = await PagedPolyfill.preview();
    window.hwDone = true;
    document.body.classList.remove('loading');
    // 검사: 쪽 밖으로 넘쳐 보이지 않게 된 내용이 있는지
    var bad = [];
    document.querySelectorAll('.pagedjs_page').forEach(function (p, i) {
      var a = p.querySelector('.pagedjs_page_content');
      if (!a || (a.scrollWidth <= a.clientWidth + 4 && a.scrollHeight <= a.clientHeight + 4)) return;
      var ar = a.getBoundingClientRect(), hit = false;
      a.querySelectorAll('p,h1,h2,h3,blockquote,figure,table,li,.sep').forEach(function (e) {
        var r = e.getBoundingClientRect();
        if (r.left > ar.right - 2 || r.bottom > ar.bottom + 4) hit = true;
      });
      if (hit) bad.push(i + 1);
    });
    post({ type: 'rendered', pages: flow.total, ms: Math.round(performance.now() - t0), bad: bad, notes: root.querySelectorAll('.fn').length });
  } catch (e) {
    document.body.classList.remove('loading');
    post({ type: 'error', message: String(e && e.message || e) });
  }
});`;
    const doc = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(state.meta.title || '책')}</title>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" data-pagedjs-ignore href="${fontsURL([s.bodyFont, s.headFont])}">
<style data-pagedjs-ignore>${INTERFACE_CSS}</style>
<style>${bookCSS(s, state.meta)}</style>
<script>${driver}<\/script>
<script defer src="${opts.pagedURL}"><\/script>
</head><body class="${cls} loading">
<template data-ref="pagedjs-content">${html}</template></body></html>`;
    return { doc, chapters };
  }

  /* ---------- 표지 ---------- */
  const PAPERS = {
    m80: { name: '미색모조 80g', t: 0.115 },
    m100: { name: '미색모조 100g', t: 0.135 },
    w80: { name: '백색모조 80g', t: 0.1 },
    w100: { name: '백색모조 100g', t: 0.12 },
  };
  const spineWidth = (pages, paper) => Math.max(2, Math.round(((pages / 2) * (PAPERS[paper] || PAPERS.m80).t + 0.6) * 10) / 10);

  const COVER_TEMPLATES = {
    typo: '큰 글자', frame: '액자', band: '색 띠', circle: '원', split: '색면 나눔', photo: '사진 가득',
  };
  const PALETTES = [
    { name: '먹과 종이', bg: '#f3efe6', fg: '#1d1b18', accent: '#a4472c' },
    { name: '깊은 숲', bg: '#23433a', fg: '#f4efe2', accent: '#d9b56a' },
    { name: '새벽 바다', bg: '#1f3350', fg: '#f2f0ea', accent: '#e8a13c' },
    { name: '테라코타', bg: '#c4623f', fg: '#fbf4e8', accent: '#2a2420' },
    { name: '살구빛', bg: '#f2d9c4', fg: '#3a2a22', accent: '#b5533c' },
    { name: '올리브', bg: '#6f7448', fg: '#f7f3e4', accent: '#f0d58a' },
    { name: '밤', bg: '#18181c', fg: '#ecebe6', accent: '#c9a45c' },
    { name: '하늘', bg: '#dbe6ee', fg: '#1e2c3a', accent: '#2f6690' },
  ];
  const DEFAULT_COVER = { template: 'typo', bg: PALETTES[0].bg, fg: PALETTES[0].fg, accent: PALETTES[0].accent, image: '', hideText: false, backCopy: '', paper: 'm80', font: 'Noto Serif KR', barcode: true };

  function coverDocument(state, pages) {
    const s = state.settings, meta = state.meta, c = Object.assign({}, DEFAULT_COVER, state.cover);
    const t = trimOf(s);
    const b = 3;
    const sp = spineWidth(pages || 100, c.paper);
    const W = t.w * 2 + sp + b * 2, H = t.h + b * 2;
    const k = t.w / 152;
    const title = meta.title || '제목 없는 책';
    const len = title.length;
    const tSize = (len <= 5 ? 40 : len <= 9 ? 32 : len <= 14 ? 26 : len <= 22 ? 21 : 17) * k;
    const font = stack(c.font), sans = stack('Noto Sans KR');
    const spineFont = Math.max(5.5, Math.min(11, sp * 1.5));
    const showSpine = sp >= 5;
    // 글자 옮기기: 표지 모양이 정한 자리에서 얼마나 옮겼는지(mm)와 크기 배율을 따로 적어 둔다
    const mv = c.move || {}, sc = c.scale || {};
    const scl = (key) => { const v = +sc[key]; return v > 0 ? Math.max(0.4, Math.min(2.5, v)) : 1; };
    const num = (v) => (Number.isFinite(+v) ? Math.round(+v * 10) / 10 : 0);
    const mvAttr = (key) => {
      const m = mv[key] || {}; const x = num(m.x), y = num(m.y), z = scl(key);
      const st = (x || y ? `transform:translate(${x}mm,${y}mm);` : '') + (z !== 1 ? `--sc:${z};` : '');
      return ` data-mv="${key}"${st ? ` style="${st}"` : ''}`;
    };
    const al = /^(left|center|right)$/.test(c.align) ? c.align : '';
    const css = `
@page { size: ${W}mm ${H}mm; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.spread { position: relative; width: ${W}mm; height: ${H}mm; background: ${c.bg}; color: ${c.fg}; font-family: ${font}; overflow: hidden; transform-origin: 0 0; }
.panel { position: absolute; top: 0; height: ${H}mm; }
.back { left: 0; width: ${t.w + b}mm; }
.spine { left: ${t.w + b}mm; width: ${sp}mm; }
.front { left: ${t.w + b + sp}mm; width: ${t.w + b}mm; }
.front .in, .back .in { position: absolute; top: ${b}mm; height: ${t.h}mm; width: ${t.w}mm; }
.front .in { left: 0; } .back .in { left: ${b}mm; }
.f-title { font-size: calc(${tSize}pt * var(--sc, 1)); font-weight: 700; line-height: 1.28; word-break: keep-all; letter-spacing: -0.01em; }
.f-sub { font-family: ${sans}; font-size: calc(${9.5 * k}pt * var(--sc, 1)); line-height: 1.6; margin-top: ${5 * k}mm; opacity: .85; word-break: keep-all; }
.f-author { font-size: calc(${11.5 * k}pt * var(--sc, 1)); letter-spacing: 0.08em; }
.f-pub { font-family: ${sans}; font-size: calc(${8 * k}pt * var(--sc, 1)); letter-spacing: 0.25em; opacity: .85; }
.abs { position: absolute; }
.spine .s-in { position: absolute; top: ${b + 14}mm; bottom: ${b + 12}mm; left: 0; right: 0; writing-mode: vertical-rl; display: flex; justify-content: space-between; align-items: center; font-size: ${spineFont}pt; white-space: nowrap; }
.spine .s-title { font-weight: 700; letter-spacing: 0.08em; }
.spine .s-author { font-size: 0.82em; margin-top: 1.5em; letter-spacing: 0.1em; }
.spine .s-pub { font-family: ${sans}; font-size: 0.72em; letter-spacing: 0.15em; }
.b-copy { position: absolute; left: ${18 * k}mm; right: ${18 * k}mm; top: ${t.h * 0.2}mm; font-size: calc(${9.6 * k}pt * var(--sc, 1)); line-height: 1.95; white-space: pre-wrap; word-break: keep-all; }
.b-foot { position: absolute; left: ${18 * k}mm; right: ${14 * k}mm; bottom: ${14 * k}mm; display: flex; justify-content: space-between; align-items: flex-end; font-family: ${sans}; font-size: ${7.6 * k}pt; letter-spacing: 0.06em; }
.barcode { width: 38mm; height: 22mm; background: #fff; color: #999; display: flex; align-items: center; justify-content: center; font-size: 6.5pt; letter-spacing: 0; }
.img { position: absolute; inset: 0; background-size: cover; background-position: center; }
.b-copy .mv-ink { display: inline-block; }
/* 큰 글자 */
.c-typo .f-subwrap { position: absolute; left: ${16 * k}mm; right: ${16 * k}mm; top: ${24 * k}mm; }
.c-typo .f-title::after { content: ""; display: block; width: ${14 * k}mm; border-bottom: ${0.9 * k}mm solid ${c.accent}; margin-top: ${7 * k}mm; }
.c-typo .f-sub { margin-top: ${6 * k}mm; }
.c-typo .f-author { position: absolute; left: ${16 * k}mm; bottom: ${18 * k}mm; }
.c-typo .f-pub { position: absolute; right: ${16 * k}mm; bottom: ${18.6 * k}mm; }
/* 액자 */
.c-frame .frame { position: absolute; inset: ${9 * k}mm; border: ${0.35 * k}mm solid ${c.fg}; opacity: .7; }
.c-frame .frame2 { position: absolute; inset: ${10.5 * k}mm; border: ${0.15 * k}mm solid ${c.fg}; opacity: .5; }
.c-frame .f-center { position: absolute; left: ${20 * k}mm; right: ${20 * k}mm; top: ${t.h * 0.24}mm; text-align: center; }
.c-frame .f-title::after { content: "✦"; display: block; font-size: ${9 * k}pt; color: ${c.accent}; margin-top: ${6 * k}mm; font-weight: 400; }
.c-frame .f-author { margin-top: ${10 * k}mm; }
.c-frame .f-pub { position: absolute; left: 0; right: 0; bottom: ${19 * k}mm; text-align: center; }
/* 색 띠 */
.c-band .bandbar { position: absolute; left: 0; width: ${W}mm; top: ${b + t.h * 0.5}mm; height: ${t.h * 0.3}mm; background: ${c.accent}; }
.c-band .f-title { position: absolute; left: ${16 * k}mm; right: ${16 * k}mm; top: ${t.h * 0.5}mm; height: ${t.h * 0.3}mm; display: flex; align-items: center; color: ${c.bg}; }
.c-band .f-subwrap { position: absolute; left: ${16 * k}mm; right: ${16 * k}mm; top: ${t.h * 0.34}mm; }
.c-band .f-author { position: absolute; left: ${16 * k}mm; top: ${22 * k}mm; }
.c-band .f-pub { position: absolute; left: ${16 * k}mm; bottom: ${16 * k}mm; }
/* 원 */
.c-circle .dot { position: absolute; width: ${t.w * 0.62}mm; height: ${t.w * 0.62}mm; border-radius: 50%; background: ${c.accent}; left: ${t.w * 0.19}mm; top: ${t.h * 0.12}mm; }
.c-circle .f-center { position: absolute; left: ${16 * k}mm; right: ${16 * k}mm; top: ${t.h * 0.12 + t.w * 0.62 + 12 * k}mm; text-align: center; }
.c-circle .f-author { margin-top: ${7 * k}mm; }
.c-circle .f-pub { position: absolute; left: 0; right: 0; bottom: ${16 * k}mm; text-align: center; }
/* 색면 나눔 */
.c-split .block { position: absolute; left: 0; right: 0; top: 0; height: ${b + t.h * 0.58}mm; background: ${c.accent}; }
.c-split .front .block { left: 0; width: ${t.w + b}mm; }
.c-split .f-title { position: absolute; left: ${16 * k}mm; right: ${16 * k}mm; top: ${t.h * 0.58 + 10 * k}mm; }
.c-split .f-subwrap { position: absolute; left: ${16 * k}mm; right: ${16 * k}mm; top: ${t.h * 0.44}mm; color: ${c.bg}; }
.c-split .f-author { position: absolute; left: ${16 * k}mm; bottom: ${16 * k}mm; }
.c-split .f-pub { position: absolute; right: ${16 * k}mm; bottom: ${16.6 * k}mm; }
/* 사진 가득 */
.c-photo .front .img { background-color: ${c.accent}; ${c.image ? '' : `background-image: linear-gradient(160deg, ${c.accent}, ${c.bg});`} }
.c-photo .shade { position: absolute; inset: 0; background: linear-gradient(to top, rgba(0,0,0,.62), rgba(0,0,0,0) 62%); }
.c-photo .f-bottom { position: absolute; left: ${16 * k}mm; right: ${16 * k}mm; bottom: ${20 * k}mm; color: #fff; }
.c-photo .f-author { margin-top: ${7 * k}mm; }
.c-photo .f-pub { position: absolute; right: ${14 * k}mm; top: ${14 * k}mm; color: #fff; }
.hide-text .front .txt { display: none; }
${al ? `/* 글자 정렬을 직접 고른 경우 */
.front .f-title, .front .f-sub, .front .f-author { text-align: ${al}; }
.c-typo .f-author, .c-band .f-author, .c-split .f-author { left: ${16 * k}mm; right: ${16 * k}mm; }
.c-band .f-title { justify-content: ${al === 'center' ? 'center' : al === 'right' ? 'flex-end' : 'flex-start'}; }
.c-typo .f-title::after { margin-left: ${al === 'left' ? '0' : 'auto'}; margin-right: ${al === 'right' ? '0' : 'auto'}; }` : ''}
/* 글자 옮기기 손잡이(화면에만) */
@media screen {
  [data-mv] { pointer-events: none; }
  [data-mv] .mv-ink { pointer-events: auto; cursor: move; touch-action: none; -webkit-user-select: none; user-select: none; }
  [data-mv] .mv-ink:hover { outline: 0.35mm dashed rgba(30,120,220,.9); outline-offset: 0.8mm; }
  [data-mv].sel .mv-ink { outline: 0.4mm solid rgba(30,120,220,.95); outline-offset: 0.8mm; }
}
/* 재단선 안내(화면에만) */
.guide { position: absolute; border: 0 dashed rgba(230,0,120,.75); pointer-events: none; }
.g-trim { left: ${b}mm; top: ${b}mm; width: ${W - b * 2}mm; height: ${H - b * 2}mm; border-width: 1px; }
.g-s1 { left: ${t.w + b}mm; top: 0; height: ${H}mm; border-left-width: 1px; }
.g-s2 { left: ${t.w + b + sp}mm; top: 0; height: ${H}mm; border-left-width: 1px; }
body:not(.guides) .guide { display: none; }
@media screen { html { background: #e9e5db; } body { overflow: hidden; } }
@media print { body > :not(#spread) { display: none !important; } .guide { display: none !important; } .spread { transform: none !important; left: 0 !important; top: 0 !important; clip-path: none !important; } .barcode span { visibility: hidden; } }
`;
    const tpl = c.template;
    const ink = (h) => `<span class="mv-ink">${h}</span>`; // 끌 때는 글자가 있는 부분만 잡힌다
    const T = `<div class="f-title txt"${mvAttr('title')}>${ink(esc(title))}</div>`;
    const S = meta.subtitle ? `<div class="f-sub txt"${mvAttr('sub')}>${ink(esc(meta.subtitle))}</div>` : '';
    const A = meta.author ? `<div class="f-author txt"${mvAttr('author')}>${ink(esc(meta.author) + (tpl === 'frame' || tpl === 'circle' ? ' 지음' : ''))}</div>` : '';
    const P = meta.publisher ? `<div class="f-pub txt"${mvAttr('pub')}>${ink(esc(meta.publisher))}</div>` : '';
    const img = c.image ? `<div class="img" style="background-image:url('${c.image}')"></div>` : '';
    let front = '';
    if (tpl === 'typo') front = `<div class="f-subwrap">${T}${S}</div>${A}${P}`;
    else if (tpl === 'frame') front = `<div class="frame"></div><div class="frame2"></div><div class="f-center">${T}${S}${A}</div>${P}`;
    else if (tpl === 'band') front = `${A}<div class="f-subwrap">${S}</div>${T}${P}`;
    else if (tpl === 'circle') front = `<div class="dot"></div><div class="f-center">${T}${S}${A}</div>${P}`;
    else if (tpl === 'split') front = `<div class="f-subwrap">${S}</div>${T}${A}${P}`;
    else if (tpl === 'photo') front = `<div class="f-bottom">${T}${S}${A}</div>${P}`;
    const bg = tpl === 'band' ? '<div class="bandbar"></div>' : '';
    const frontBg = tpl === 'split' ? '<div class="block"></div>' : tpl === 'photo' ? `<div class="img"${c.image ? ` style="background-image:url('${c.image}')"` : ''}></div><div class="shade"></div>` : (c.image && tpl !== 'photo' ? '' : '');
    const fullImg = c.image && c.hideText ? img : '';
    const doc = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)} 표지</title>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${fontsURL([c.font, 'Noto Sans KR'])}">
<style>${css}</style></head>
<body class="guides">
<div class="spread c-${tpl}${c.hideText ? ' hide-text' : ''}" id="spread">
  ${bg}
  <div class="panel back"><div class="in">
    ${c.backCopy ? `<div class="b-copy"${mvAttr('copy')}>${ink(esc(c.backCopy))}</div>` : ''}
    <div class="b-foot"><div>${esc(meta.publisher || '')}${meta.price ? `<br>값 ${esc(meta.price)}` : ''}${meta.isbn ? `<br>ISBN ${esc(meta.isbn)}` : ''}</div>${c.barcode ? '<div class="barcode"><span>바코드 자리</span></div>' : ''}</div>
  </div></div>
  <div class="panel spine">${showSpine ? `<div class="s-in"><div><span class="s-title">${esc(title)}</span><span class="s-author">${esc(meta.author || '')}</span></div><div class="s-pub">${esc(meta.publisher || '')}</div></div>` : ''}</div>
  <div class="panel front">${frontBg}${fullImg}<div class="in">${front}</div></div>
  <div class="guide g-trim"></div><div class="guide g-s1"></div><div class="guide g-s2"></div>
</div>
</body></html>`;
    return { doc, width: W, height: H, spine: sp, frontLeft: t.w + b + sp, trim: t, bleed: b, showSpine, movable: { title: true, sub: !!meta.subtitle, author: !!meta.author, pub: !!meta.publisher, copy: !!c.backCopy } };
  }

  /* ---------- 전자책(EPUB 3) ---------- */
  function dataURLBytes(url) {
    const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(url);
    if (!m) return null;
    const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return { mime: m[1], bytes: u8 };
  }
  const EXT_OF = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp' };

  async function buildEPUB(state) {
    const s = state.settings, meta = state.meta;
    const zip = new global.JSZip();
    const title = meta.title || '제목 없는 책';
    const uid = 'urn:uuid:' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(16).slice(2));
    const chapters = chaptersOf(state.markup, s);
    const manifest = [], spine = [];
    const usedImages = {};
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.file('META-INF/container.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
    const page = (t, body) => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="ko" lang="ko"><head><meta charset="UTF-8"/><title>${esc(t)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>\n${body}\n</body></html>`;
    zip.file('OEBPS/style.css', `body { line-height: 1.8; margin: 5%; word-break: normal; }
p { margin: 0; text-indent: ${s.indent}em; text-align: ${s.align}; }
p + p { margin-top: ${s.paraGap}em; }
p.ni { text-indent: 0; }
h1 { font-size: 1.5em; line-height: 1.4; margin: 2.5em 0 2em; }
h2 { font-size: 1.2em; margin: 2em 0 1em; } h3 { font-size: 1.05em; margin: 1.6em 0 0.8em; }
.ch-label { font-size: 0.85em; letter-spacing: 0.15em; color: #777; margin-top: 2.5em; }
.ch-label + h1 { margin-top: 0.4em; }
.gap { height: 1.8em; } .sep { text-align: center; margin: 1.8em 0; }
blockquote { margin: 1.5em 0; padding-left: 1em; border-left: 3px solid #999; font-size: 0.95em; } blockquote p, aside p { text-indent: 0; }
aside.memo { margin: 1.5em 0; padding: 0.8em 1em; background: #f3f3f0; color: #666; font-size: 0.85em; }
.slot-box { border: 1px dashed #b98; padding: 1.5em 1em; text-align: center; color: #8a2e1c; font-size: 0.85em; } p.cap { text-indent: 0; text-align: center; font-size: 0.8em; color: #666; }
figure { margin: 1.5em 0; text-align: center; } img { max-width: 100%; } figcaption { font-size: 0.8em; color: #666; }
table { border-collapse: collapse; width: 100%; margin: 1.5em 0; font-size: 0.9em; } th, td { border: 1px solid #999; padding: 0.4em; }
.notes { margin-top: 3em; border-top: 1px solid #999; padding-top: 1em; font-size: 0.85em; } .notes p { text-indent: 0; }
.title { text-align: center; margin-top: 30%; } .title h1 { font-size: 2em; margin: 0 0 0.6em; } .title p { text-indent: 0; text-align: center; }
.cover { text-align: center; margin: 0; } .cover img { max-height: 100%; }`);
    manifest.push('<item id="css" href="style.css" media-type="text/css"/>');

    const c = state.cover || {};
    if (c.image) {
      const d = dataURLBytes(c.image);
      if (d && EXT_OF[d.mime]) {
        const name = 'images/cover.' + EXT_OF[d.mime];
        zip.file('OEBPS/' + name, d.bytes);
        manifest.push(`<item id="cover-image" href="${name}" media-type="${d.mime}" properties="cover-image"/>`);
        zip.file('OEBPS/cover.xhtml', page(title, `<div class="cover"><img src="${name}" alt="표지"/></div>`));
        manifest.push('<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>');
        spine.push('<itemref idref="cover"/>');
      }
    }
    zip.file('OEBPS/title.xhtml', page(title, `<div class="title"><h1>${esc(title)}</h1>${meta.subtitle ? `<p>${esc(meta.subtitle)}</p>` : ''}${meta.author ? `<p>${esc(meta.author)} 지음</p>` : ''}${meta.publisher ? `<p>${esc(meta.publisher)}</p>` : ''}</div>`));
    manifest.push('<item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="title"/>');

    const nav = [];
    chapters.forEach((ch, i) => {
      const notes = [];
      const ctx = {
        xhtml: true, prefix: 'c' + (i + 1) + '-',
        fn: (h) => { notes.push(h); const n = notes.length; return `<sup><a epub:type="noteref" href="#fn${n}" id="fr${n}">${n}</a></sup>`; },
        imgSrc: (id) => {
          const im = state.images[id];
          const d = im && dataURLBytes(im.src);
          if (!d || !EXT_OF[d.mime]) return '';
          const name = `images/img${id}.${EXT_OF[d.mime]}`;
          if (!usedImages[id]) { usedImages[id] = true; zip.file('OEBPS/' + name, d.bytes); manifest.push(`<item id="img${id}" href="${name}" media-type="${d.mime}"/>`); }
          return name;
        },
      };
      const plain = { fn: () => '', xhtml: true };
      let body = '';
      if (ch.title) body += `${ch.label ? `<p class="ch-label ni">${esc(ch.label)}</p>` : ''}<h1>${inline(ch.titleText, s, plain)}</h1>\n`;
      body += blocksHTML(ch.blocks, s, state.images, ctx);
      if (notes.length) body += '<section class="notes" epub:type="footnotes">' + notes.map((n, k) => `<p id="fn${k + 1}"><a href="#fr${k + 1}">${k + 1}</a>. ${n}</p>`).join('') + '</section>';
      const file = `ch${String(i + 1).padStart(3, '0')}.xhtml`;
      zip.file('OEBPS/' + file, page(ch.plainTitle || title, body));
      manifest.push(`<item id="ch${i + 1}" href="${file}" media-type="application/xhtml+xml"/>`);
      spine.push(`<itemref idref="ch${i + 1}"/>`);
      nav.push(`<li><a href="${file}">${esc((ch.label ? ch.label + ' ' : '') + (ch.plainTitle || (i === 0 ? '본문' : '본문 ' + (i + 1))))}</a></li>`);
    });
    zip.file('OEBPS/nav.xhtml', page('차례', `<nav epub:type="toc" id="toc"><h1>차례</h1><ol>${nav.join('')}</ol></nav>`));
    manifest.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
    zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="ko">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">${meta.isbn ? 'urn:isbn:' + esc(meta.isbn.replace(/[^\dXx]/g, '')) : uid}</dc:identifier>
<dc:title>${esc(title)}</dc:title><dc:language>ko</dc:language>
${meta.author ? `<dc:creator>${esc(meta.author)}</dc:creator>` : ''}${meta.publisher ? `<dc:publisher>${esc(meta.publisher)}</dc:publisher>` : ''}
<meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
</metadata>
<manifest>${manifest.join('')}</manifest>
<spine>${spine.join('')}</spine>
</package>`);
    return zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip', compression: 'DEFLATE' });
  }

  function stats(markup) {
    const memos = (String(markup || '').match(/^>>.*\S.*$/gm) || []).length;
    const text = String(markup || '').replace(/^>>.*$/gm, '').replace(/^(#+|>)\s*/gm, '').replace(/!\[.*?\]\(.*?\)/g, '');
    const chars = text.replace(/\s/g, '').length;
    const withSpace = text.replace(/\n/g, '').length;
    const h1 = (String(markup || '').match(/^#\s+.+$/gm) || []).map((l) => l.replace(/^#\s+/, ''));
    const h2 = (String(markup || '').match(/^##\s+.+$/gm) || []).map((l) => l.replace(/^##\s+/, ''));
    const parts = h1.filter((t) => PART_RE.test(t)).length, chap2 = h2.filter((t) => CHAP_RE.test(t)).length;
    const partMode = parts >= 2 && chap2 >= 2;
    return { chars, withSpace, wongoji: Math.ceil(withSpace / 200), parts: partMode ? parts : 0, chapters: partMode ? chap2 : h1.length, memos };
  }

  global.HWTypeset = { TRIMS, FONTS, TEMPLATES, DEFAULT_SETTINGS, PAPERS, COVER_TEMPLATES, PALETTES, DEFAULT_COVER, trimOf, bookDocument, coverDocument, buildEPUB, spineWidth, stats, chaptersOf, stack };
})(window);
