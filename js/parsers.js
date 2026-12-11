/* 한권 - 원고 파일 읽기 엔진
 * 지원: txt, md, docx, doc, hwpx, hwp, pptx, ppt
 * 모든 형식을 "한 줄 = 한 문단"인 간단한 원고 표기로 바꾼다.
 *   # 장 제목 / ## 소제목 / ### 작은 제목
 *   빈 줄 = 한 줄 띄움, *** = 장면 전환, === = 쪽 나눔, > 인용
 *   **굵게**, *기울임*, ^[각주], ![설명](img:번호), | 표 | 칸 |
 * 파일은 서버로 보내지 않고 브라우저 안에서만 처리한다.
 */
(function (global) {
  'use strict';

  const FN = '\uE000'; // 각주 자리 표시
  const dvOf = (u8) => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const u16 = (dv, o) => dv.getUint16(o, true);
  const u32 = (dv, o) => dv.getUint32(o, true);
  const utf16 = (u8) => new TextDecoder('utf-16le').decode(u8);
  const safeFn = (s) => s.replace(/\]/g, '］').replace(/\s+/g, ' ').trim();

  async function inflateRaw(u8) {
    const chunks = [];
    let total = 0;
    try {
      const reader = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.length;
      }
    } catch (e) {
      if (!total) throw e; // 뒤에 남는 바이트 때문에 나는 오류는 무시
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }

  /* ---------- 복합 파일(CFB) 읽기: hwp, doc, ppt 공통 ---------- */
  function readCFB(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    if (u8.length < 512 || u32(dv, 0) !== 0xE011CFD0 || u32(dv, 4) !== 0xE11AB1A1) {
      throw new Error('파일 형식을 알아볼 수 없습니다.');
    }
    const ss = 1 << u16(dv, 0x1E);
    const mss = 1 << u16(dv, 0x20);
    const dirStart = u32(dv, 0x30);
    const cutoff = u32(dv, 0x38);
    const miniFatStart = u32(dv, 0x3C);
    let difatSec = u32(dv, 0x44);
    const secOff = (n) => (n + 1) * ss;
    const per = ss / 4;
    const fatSecs = [];
    for (let i = 0; i < 109; i++) {
      const s = u32(dv, 0x4C + i * 4);
      if (s < 0xFFFFFFFC) fatSecs.push(s);
    }
    let guard = 0;
    while (difatSec < 0xFFFFFFFC && guard++ < 100000) {
      const o = secOff(difatSec);
      if (o + ss > u8.length) break;
      for (let i = 0; i < per - 1; i++) {
        const s = u32(dv, o + i * 4);
        if (s < 0xFFFFFFFC) fatSecs.push(s);
      }
      difatSec = u32(dv, o + ss - 4);
    }
    const fat = new Uint32Array(fatSecs.length * per).fill(0xFFFFFFFE);
    fatSecs.forEach((s, i) => {
      const o = secOff(s);
      for (let j = 0; j < per; j++) {
        if (o + j * 4 + 4 <= u8.length) fat[i * per + j] = u32(dv, o + j * 4);
      }
    });
    const chain = (start, table) => {
      const out = [];
      let s = start, g = 0;
      while (s < 0xFFFFFFFC && s < table.length && g++ < 5000000) { out.push(s); s = table[s]; }
      return out;
    };
    const readChain = (start, size) => {
      const secs = chain(start, fat);
      const out = new Uint8Array(secs.length * ss);
      secs.forEach((s, i) => {
        const o = secOff(s);
        out.set(u8.subarray(o, Math.min(o + ss, u8.length)), i * ss);
      });
      return size != null ? out.subarray(0, Math.min(size, out.length)) : out;
    };
    const dir = readChain(dirStart);
    const ddv = dvOf(dir);
    const entries = [];
    for (let o = 0; o + 128 <= dir.length; o += 128) {
      const nameLen = u16(ddv, o + 0x40);
      entries.push({
        name: nameLen >= 2 ? utf16(dir.subarray(o, o + Math.min(nameLen - 2, 62))) : '',
        type: dir[o + 0x42],
        left: u32(ddv, o + 0x44), right: u32(ddv, o + 0x48), child: u32(ddv, o + 0x4C),
        start: u32(ddv, o + 0x74), size: u32(ddv, o + 0x78),
      });
    }
    const root = entries[0];
    const miniFatBytes = readChain(miniFatStart);
    const miniFat = new Uint32Array(miniFatBytes.length >> 2);
    const mdv = dvOf(miniFatBytes);
    for (let i = 0; i < miniFat.length; i++) miniFat[i] = u32(mdv, i * 4);
    const miniStream = root ? readChain(root.start, root.size) : new Uint8Array(0);
    const map = {};
    const seen = new Set();
    (function walk(id, prefix) {
      if (id >= entries.length || seen.has(id)) return;
      seen.add(id);
      const e = entries[id];
      walk(e.left, prefix);
      map[prefix + e.name] = e;
      if (e.type === 1) walk(e.child, prefix + e.name + '/');
      walk(e.right, prefix);
    })(root ? root.child : 0xFFFFFFFF, '');
    return {
      names: Object.keys(map),
      get(path) {
        const e = map[path];
        if (!e || e.type !== 2) return null;
        if (e.size < cutoff) {
          const secs = chain(e.start, miniFat);
          const out = new Uint8Array(secs.length * mss);
          secs.forEach((s, i) => out.set(miniStream.subarray(s * mss, s * mss + mss), i * mss));
          return out.subarray(0, e.size);
        }
        return readChain(e.start, e.size);
      },
    };
  }

  /* ---------- TXT / MD ---------- */
  function decodeText(buf) {
    const u8 = new Uint8Array(buf);
    if (u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le').decode(u8.subarray(2));
    if (u8[0] === 0xFE && u8[1] === 0xFF) return new TextDecoder('utf-16be').decode(u8.subarray(2));
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(u8);
    } catch (e) {
      return new TextDecoder('euc-kr').decode(u8); // 옛 한글 메모장 파일
    }
  }

  function parseTXT(buf) {
    const text = decodeText(buf).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const lines = text.split('\n').map((l) => l.replace(/\s+$/, ''));
    // 문단마다 빈 줄을 넣어 쓴 원고인지 살핀다
    let nonEmpty = 0, adjacent = 0;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim()) {
        nonEmpty++;
        if (i + 1 < lines.length && lines[i + 1].trim()) adjacent++;
      }
    }
    void nonEmpty; void adjacent;
    return { markup: markIsolated(lines).join('\n') };
  }

  // 문단마다 빈 줄을 넣어 쓴 원고라면, 한 줄짜리 빈 줄은 문단 구분일 뿐이므로 없앤다.
  // (두 줄 이상 띄운 곳만 여백으로 남긴다. 시처럼 줄이 붙어 있는 원고는 그대로 둔다.)
  function dropSeparatorBlanks(markup) {
    const lines = markup.replace(/\r\n?/g, '\n').split('\n');
    const body = (l) => l.trim() && !/^(#|=+$|\*+$|\||!\[)/.test(l.trim());
    let nonEmpty = 0, adjacent = 0;
    for (let i = 0; i < lines.length; i++) {
      if (!body(lines[i])) continue;
      nonEmpty++;
      if (i + 1 < lines.length && body(lines[i + 1])) adjacent++;
    }
    if (!(nonEmpty > 6 && adjacent / nonEmpty < 0.15)) return markup;
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim() === '') {
        let j = i;
        while (j < lines.length && lines[j].trim() === '') j++;
        if (j - i >= 2) out.push('');
        i = j - 1;
      } else out.push(lines[i]);
    }
    return out.join('\n');
  }

  // 앞뒤가 빈 줄인 짧은 번호 줄("1. 제목", "01 제목")을 장 제목 후보로 표시
  function markIsolated(lines) {
    const res = lines.slice();
    const cand = [];
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      const prevBlank = i === 0 || !lines[i - 1].trim();
      const nextBlank = i === lines.length - 1 || !lines[i + 1].trim();
      if (prevBlank && nextBlank && t.length <= 30 && /^\d{1,2}[.)]?\s+\S/.test(t) && !/[.!?。]$/.test(t)) cand.push(i);
    }
    if (cand.length >= 2) cand.forEach((i) => { res[i] = '# ' + lines[i].trim(); });
    return res;
  }

  /* ---------- 장 제목 자동 인식 ---------- */
  const CHAPTER_RE = /^(제\s*\d+\s*[장부화편권]|제\s*[일이삼사오육칠팔구십]+\s*[장부화편권]|\d+\s*[장부화](\s|$|[.:])|chapter\s+[\divxlc]+|part\s+[\divxlc]+|프롤로그|에필로그|서문|머리말|머리글|들어가며|들어가는\s*말|시작하며|여는\s*글|나가며|나오며|맺음말|맺는\s*말|닫는\s*글|마치며|작가의\s*말|저자의\s*말|지은이의\s*말|글쓴이의\s*말|후기|추천사|추천의\s*글|감사의\s*말|감사의\s*글|부록|참고\s*문헌|prologue|epilogue|introduction|preface|foreword|afterword|acknowledg)/i;

  function autoHeadings(markup) {
    // 문서에 제목 스타일이 이미 쓰였으면(장 제목이 둘 이상) 글쓴이가 정한 구조를 그대로 따른다.
    // 굵은 줄이나 "3장"으로 시작하는 줄을 제목으로 짐작해 올리면 본문 속 강조문이 제목이 되어 버린다.
    const styled = (markup.match(/^#{1,2}\s+\S/gm) || []).length >= 2;
    if (styled) return markup;
    return markup.split('\n').map((line) => {
      const t = line.trim();
      if (!t || /^(#|>|\||!\[|=+$|\*+$)/.test(t)) return line;
      const plain = t.replace(/\*\*/g, '');
      if (plain.length <= 40 && CHAPTER_RE.test(plain) && !/[.!?。,]$/.test(plain) && !/(다|요|죠)$/.test(plain)) return '# ' + plain;
      // 통째로 굵게 쓴 짧은 줄은 소제목으로 본다
      const m = /^\*\*([^*]+)\*\*$/.exec(t);
      if (m && m[1].length <= 40 && !/[.!?。,]$/.test(m[1])) return '## ' + m[1];
      return line;
    }).join('\n');
  }

  function postProcess(markup) {
    const lines = markup.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/^[\s\u3000]+/, '').replace(/\s+$/, ''));
    const out = [];
    for (const l of lines) {
      if (l === '' && (out.length === 0 || out[out.length - 1] === '')) continue;
      out.push(l);
    }
    // 장 제목 바로 앞의 쪽 나눔은 필요 없다(장은 원래 새 쪽에서 시작)
    for (let i = out.length - 1; i >= 0; i--) {
      if (/^={3,}$/.test(out[i])) {
        let j = i + 1;
        while (j < out.length && out[j] === '') j++;
        if (j >= out.length || /^#\s/.test(out[j]) || i === 0) out.splice(i, 1);
      }
    }
    while (out.length && out[out.length - 1] === '') out.pop();
    while (out.length && out[0] === '') out.shift();
    return out.join('\n');
  }

  /* ---------- XML 도우미 ---------- */
  const parseXML = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const attr = (el, name) => {
    if (!el || !el.attributes) return null;
    for (const a of el.attributes) if (a.localName === name) return a.value;
    return null;
  };
  const kids = (el, name) => Array.from(el ? el.children : []).filter((c) => c.localName === name);
  const kid = (el, name) => kids(el, name)[0] || null;
  const desc = (el, name) => (el ? Array.from(el.getElementsByTagNameNS('*', name)) : []);
  const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };
  const resolvePath = (base, target) => {
    if (target.startsWith('/')) return target.slice(1);
    const parts = base.split('/');
    parts.pop();
    for (const seg of target.split('/')) {
      if (seg === '..') parts.pop();
      else if (seg !== '.') parts.push(seg);
    }
    return parts.join('/');
  };
  async function zipImage(zip, path, ctx) {
    const ext = (path.split('.').pop() || '').toLowerCase();
    const f = zip.file(path);
    if (!f || !MIME[ext]) { if (f) ctx.warn('지원하지 않는 그림 형식(' + ext + ')은 건너뛰었습니다.'); return null; }
    const blob = new Blob([await f.async('uint8array')], { type: MIME[ext] });
    return ctx.addImage(blob);
  }
  async function readRels(zip, relPath) {
    const f = zip.file(relPath);
    const map = {};
    if (!f) return map;
    for (const r of desc(parseXML(await f.async('string')), 'Relationship')) map[attr(r, 'Id')] = attr(r, 'Target');
    return map;
  }

  // 서식 조각을 **굵게**, *기울임* 표기로 합친다
  function joinSegs(segs) {
    const merged = [];
    for (const s of segs) {
      if (!s.text) continue;
      const last = merged[merged.length - 1];
      if (last && last.b === s.b && last.i === s.i) last.text += s.text;
      else merged.push({ ...s });
    }
    const allBold = merged.length > 0 && merged.every((s) => s.b || !s.text.trim());
    let out = '';
    for (const s of merged) {
      if (!s.text.trim() || (!s.b && !s.i)) { out += s.text; continue; }
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s.text);
      const mark = (s.b ? '**' : '') + (s.i ? '*' : '');
      const markEnd = (s.i ? '*' : '') + (s.b ? '**' : '');
      out += m[1] + mark + m[2] + markEnd + m[3];
    }
    return { text: out, allBold, plain: merged.map((s) => s.text).join('') };
  }

  /* ---------- DOCX ---------- */
  async function parseDOCX(buf, ctx) {
    const zip = await global.JSZip.loadAsync(buf);
    const read = async (p) => (zip.file(p) ? parseXML(await zip.file(p).async('string')) : null);
    const doc = await read('word/document.xml');
    if (!doc) throw new Error('워드 문서 본문을 찾지 못했습니다.');
    const rels = await readRels(zip, 'word/_rels/document.xml.rels');

    const styles = {};
    const stylesDoc = await read('word/styles.xml');
    for (const s of desc(stylesDoc, 'style')) {
      const name = (attr(kid(s, 'name'), 'val') || '').toLowerCase();
      const ol = attr(kid(kid(s, 'pPr'), 'outlineLvl'), 'val');
      styles[attr(s, 'styleId')] = { name, outline: ol == null ? null : +ol };
    }
    const numFmt = {};
    const numDoc = await read('word/numbering.xml');
    if (numDoc) {
      const abs = {};
      for (const a of desc(numDoc, 'abstractNum')) {
        const lv = {};
        for (const l of kids(a, 'lvl')) lv[attr(l, 'ilvl')] = attr(kid(l, 'numFmt'), 'val');
        abs[attr(a, 'abstractNumId')] = lv;
      }
      for (const n of desc(numDoc, 'num')) numFmt[attr(n, 'numId')] = abs[attr(kid(n, 'abstractNumId'), 'val')] || {};
    }
    const notes = {};
    const fnDoc = await read('word/footnotes.xml');
    for (const f of desc(fnDoc, 'footnote')) notes['f' + attr(f, 'id')] = desc(f, 't').map((t) => t.textContent).join('');
    const enDoc = await read('word/endnotes.xml');
    for (const f of desc(enDoc, 'endnote')) notes['e' + attr(f, 'id')] = desc(f, 't').map((t) => t.textContent).join('');

    const on = (el) => el && !/^(0|false|off)$/.test(attr(el, 'val') || '1');
    const counters = {};
    const out = [];

    async function runInto(r, segs, state) {
      const rPr = kid(r, 'rPr');
      const b = on(kid(rPr, 'b')), i = on(kid(rPr, 'i'));
      for (const c of r.children) {
        const n = c.localName;
        if (n === 't') segs.push({ text: c.textContent, b, i });
        else if (n === 'tab') segs.push({ text: ' ', b, i });
        else if (n === 'noBreakHyphen') segs.push({ text: '-', b, i });
        else if (n === 'br' || n === 'cr') {
          if (attr(c, 'type') === 'page') state.pageBreak = true;
          else segs.push({ text: '<br>', b: false, i: false });
        } else if (n === 'footnoteReference' || n === 'endnoteReference') {
          const t = notes[(n[0] === 'f' ? 'f' : 'e') + attr(c, 'id')];
          if (t && t.trim()) segs.push({ text: '^[' + safeFn(t) + ']', b: false, i: false });
        } else if (n === 'drawing' || n === 'pict' || n === 'object') {
          for (const blip of [...desc(c, 'blip'), ...desc(c, 'imagedata')]) {
            const rid = attr(blip, 'embed') || attr(blip, 'id');
            if (rid && rels[rid]) {
              const id = await zipImage(zip, resolvePath('word/document.xml', rels[rid]), ctx);
              if (id != null) state.images.push(id);
            }
          }
        }
      }
    }
    async function inline(el, segs, state) {
      for (const c of el.children) {
        const n = c.localName;
        if (n === 'r') await runInto(c, segs, state);
        else if (n === 'hyperlink' || n === 'ins' || n === 'smartTag' || n === 'sdt' || n === 'sdtContent' || n === 'fldSimple') await inline(c, segs, state);
      }
    }
    async function para(p) {
      const pPr = kid(p, 'pPr');
      const st = styles[attr(kid(pPr, 'pStyle'), 'val')] || {};
      const state = { pageBreak: on(kid(pPr, 'pageBreakBefore')), images: [] };
      const segs = [];
      await inline(p, segs, state);
      const j = joinSegs(segs);
      let level = 0;
      const ol = attr(kid(pPr, 'outlineLvl'), 'val');
      const nm = st.name || '';
      // 워드의 Title·Subtitle 스타일은 책 표지 문구이지 장 제목이 아니다. 굵은 줄로만 둔다.
      const titleLike = nm === 'title' || nm === 'subtitle' || nm === '제목' || nm === '부제';
      if (/^(heading|제목)\s*1$/.test(nm)) level = 1;
      else if (/^(heading|제목)\s*2$/.test(nm)) level = 2;
      else if (/^(heading|제목)\s*[3-9]$/.test(nm)) level = 3;
      else if (ol != null && +ol < 9) level = Math.min(3, +ol + 1);
      else if (st.outline != null && st.outline < 9) level = Math.min(3, st.outline + 1);
      let prefix = '';
      const numPr = kid(pPr, 'numPr');
      if (numPr && !level) {
        const numId = attr(kid(numPr, 'numId'), 'val'), ilvl = attr(kid(numPr, 'ilvl'), 'val') || '0';
        if (numId && numId !== '0') {
          const fmt = (numFmt[numId] || {})[ilvl];
          if (!fmt || fmt === 'bullet') prefix = '• ';
          else { const k = numId + ':' + ilvl; counters[k] = (counters[k] || 0) + 1; prefix = counters[k] + '. '; }
        }
      }
      if (titleLike) level = 0;
      // 바탕색을 칠한 문단 = 집필 메모 상자, 왼쪽 줄을 그은 문단 = 인용
      let box = '';
      if (!level) {
        const fill = (attr(kid(pPr, 'shd'), 'fill') || '').toUpperCase();
        const left = kid(kid(pPr, 'pBdr'), 'left');
        const lv = left ? (attr(left, 'val') || '') : '';
        if (fill && fill !== 'AUTO' && fill !== 'FFFFFF') box = '>> ';
        else if (lv && lv !== 'nil' && lv !== 'none') box = '> ';
      }
      let text = j.text.trim();
      if (titleLike && text && !/^\*\*.*\*\*$/.test(text)) text = '**' + j.plain.trim() + '**';
      return { state, text, plain: j.plain.trim(), allBold: j.allBold, level, prefix, box };
    }
    async function emitPara(p) {
      const r = await para(p);
      if (r.state.pageBreak) out.push('===');
      for (const id of r.state.images) out.push('![](img:' + id + ')');
      if (r.level && r.plain) out.push('#'.repeat(r.level) + ' ' + r.plain.replace(/<br>/g, ' '));
      else if (r.text) out.push(r.box + r.prefix + r.text);
      else if (!r.state.images.length) out.push('');
    }
    async function block(el) {
      for (const c of el.children) {
        const n = c.localName;
        if (n === 'p') await emitPara(c);
        else if (n === 'tbl') {
          const rows = [];
          for (const tr of kids(c, 'tr')) {
            const cells = [];
            for (const tc of kids(tr, 'tc')) {
              const parts = [];
              for (const p of desc(tc, 'p')) {
                const r = await para(p);
                for (const id of r.state.images) out.push('![](img:' + id + ')');
                if (r.text) parts.push(r.text);
              }
              cells.push(parts);
            }
            rows.push(cells);
          }
          const cols = Math.max(0, ...rows.map((r) => r.length));
          if (cols <= 1) rows.forEach((r) => (r[0] || []).forEach((t) => out.push('> ' + t)));
          else rows.forEach((r) => out.push('| ' + r.map((c) => c.join('<br>').replace(/\|/g, '¦')).join(' | ') + ' |'));
          out.push('');
        } else if (n === 'sdt') await block(kid(c, 'sdtContent') || c);
      }
    }
    await block(desc(doc, 'body')[0]);
    return { markup: out.join('\n') };
  }

  /* ---------- DOC (워드 97~2003) ---------- */
  function parseDOC(buf) {
    const cfb = readCFB(buf);
    const wd = cfb.get('WordDocument');
    if (!wd) throw new Error('워드 문서 본문을 찾지 못했습니다.');
    const dv = dvOf(wd);
    if (u16(dv, 0) !== 0xA5EC) throw new Error('아주 오래된 워드 형식(워드 95 이전)입니다. 워드에서 docx로 다시 저장해 주세요.');
    const flags = u16(dv, 0x0A);
    if (flags & 0x0100) throw new Error('암호가 걸린 워드 문서는 열 수 없습니다. 암호를 풀고 다시 저장해 주세요.');
    const tbl = cfb.get(flags & 0x0200 ? '1Table' : '0Table');
    if (!tbl) throw new Error('워드 문서 구조를 읽지 못했습니다.');
    const tdv = dvOf(tbl);
    const ccpText = u32(dv, 0x4C);
    const fcClx = u32(dv, 0x01A2), lcbClx = u32(dv, 0x01A6);
    let text = '';
    let p = fcClx;
    const end = fcClx + lcbClx;
    const cp1252 = new TextDecoder('windows-1252');
    while (p < end && p < tbl.length) {
      const t = tbl[p];
      if (t === 1) { p += 3 + u16(tdv, p + 1); continue; }
      if (t !== 2) break;
      const lcb = u32(tdv, p + 1);
      p += 5;
      const n = Math.floor((lcb - 4) / 12);
      for (let i = 0; i < n; i++) {
        const cpStart = u32(tdv, p + i * 4), cpEnd = u32(tdv, p + (i + 1) * 4);
        const fc = u32(tdv, p + (n + 1) * 4 + i * 8 + 2);
        const len = cpEnd - cpStart;
        if (len <= 0) continue;
        if (fc & 0x40000000) {
          const off = (fc & 0x3FFFFFFF) >>> 1;
          text += cp1252.decode(wd.subarray(off, off + len));
        } else {
          const off = fc & 0x3FFFFFFF;
          text += utf16(wd.subarray(off, off + len * 2));
        }
      }
      break;
    }
    if (ccpText && text.length > ccpText) text = text.slice(0, ccpText); // 본문만(각주·머리말 제외)
    // 필드(차례, 링크 등)의 명령 부분을 걷어낸다
    let out = '';
    const stack = [];
    for (const ch of text) {
      const c = ch.charCodeAt(0);
      if (c === 0x13) { stack.push(false); continue; }
      if (c === 0x14) { if (stack.length) stack[stack.length - 1] = true; continue; }
      if (c === 0x15) { stack.pop(); continue; }
      if (stack.length && !stack.every(Boolean)) continue;
      if (c === 0x0D || c === 0x07) out += '\n';
      else if (c === 0x0B) out += '<br>';
      else if (c === 0x0C) out += '\n===\n';
      else if (c === 0x1E) out += '-';
      else if (c === 0xA0 || c === 0x09) out += ' ';
      else if (c >= 0x20) out += ch;
    }
    return { markup: out };
  }

  /* ---------- HWP (한글 5.x) ---------- */
  function hwpRecords(u8) {
    const dv = dvOf(u8);
    const recs = [];
    let p = 0;
    while (p + 4 <= u8.length) {
      const h = u32(dv, p);
      p += 4;
      let size = h >>> 20;
      if (size === 0xFFF) { if (p + 4 > u8.length) break; size = u32(dv, p); p += 4; }
      recs.push({ tag: h & 0x3FF, level: (h >>> 10) & 0x3FF, data: u8.subarray(p, Math.min(p + size, u8.length)) });
      p += size;
    }
    return recs;
  }
  function hwpParaText(data) {
    const dv = dvOf(data);
    const n = data.length >> 1;
    let s = '';
    for (let i = 0; i < n; i++) {
      const c = dv.getUint16(i * 2, true);
      if (c >= 32) { s += String.fromCharCode(c); continue; }
      if (c === 10) s += '<br>';
      else if (c === 24) s += '-';
      else if (c === 30 || c === 31) s += ' ';
      else if (c === 0 || c === 13 || (c >= 25 && c <= 29)) { /* 한 글자짜리 제어 문자 */ }
      else {
        if (c === 9) s += ' ';
        else if (c === 17) s += FN;
        i += 7; // 나머지 제어 문자는 8글자 폭을 차지한다
      }
    }
    return s;
  }
  async function parseHWP(buf, ctx) {
    const cfb = readCFB(buf);
    const fh = cfb.get('FileHeader');
    if (!fh || !/^HWP Document File/.test(String.fromCharCode(...fh.subarray(0, 17)))) {
      throw new Error('한글(hwp) 문서가 아니거나 아주 오래된 형식(한글 97 이전)입니다.');
    }
    const props = u32(dvOf(fh), 36);
    if (props & 2) throw new Error('암호가 걸린 한글 문서는 열 수 없습니다. 암호를 풀고 다시 저장해 주세요.');
    if (props & 4) throw new Error('배포용(읽기 전용) 한글 문서는 열 수 없습니다. 일반 문서로 저장해 주세요.');
    const compressed = !!(props & 1);
    const stream = async (name) => {
      const raw = cfb.get(name);
      if (!raw) return null;
      return compressed ? inflateRaw(raw) : raw;
    };
    // 문단 스타일 이름(개요 1, 제목 등)과 문서에 든 그림 목록
    const styleNames = [];
    const bins = [];
    try {
      const di = await stream('DocInfo');
      for (const r of hwpRecords(di || new Uint8Array(0))) {
        if (r.tag === 18) {
          const d = dvOf(r.data);
          const a = u16(d, 0);
          if ((a & 0xF) === 1 && r.data.length >= 6) {
            const len = u16(d, 4);
            bins.push({ id: u16(d, 2), ext: utf16(r.data.subarray(6, 6 + len * 2)).toLowerCase(), comp: (a >> 4) & 3 });
          } else bins.push(null);
          continue;
        }
        if (r.tag !== 26) continue;
        const d = dvOf(r.data);
        const l1 = u16(d, 0);
        const local = utf16(r.data.subarray(2, 2 + l1 * 2));
        const l2 = u16(d, 2 + l1 * 2);
        const eng = utf16(r.data.subarray(4 + l1 * 2, 4 + l1 * 2 + l2 * 2));
        styleNames.push(local + '|' + eng);
      }
    } catch (e) { /* 스타일 없이 진행 */ }
    const levelOf = (styleId) => {
      const nm = styleNames[styleId] || '';
      const m = /(개요|Outline)\s*(\d)/i.exec(nm);
      if (m) return Math.min(3, +m[2]);
      if (/^(제목|큰\s*제목|Title)\|/i.test(nm)) return 1;
      return 0;
    };
    const sections = cfb.names.map((n) => /^BodyText\/Section(\d+)$/.exec(n)).filter(Boolean).sort((a, b) => a[1] - b[1]);
    if (!sections.length) throw new Error('한글 문서 본문을 찾지 못했습니다.');
    const out = [];
    const imgCache = {};
    const hwpImage = async (binId) => {
      if (binId in imgCache) return imgCache[binId];
      imgCache[binId] = null;
      const b = bins[binId - 1];
      if (!b) return null;
      if (!MIME[b.ext]) { ctx.warn('지원하지 않는 그림 형식(' + b.ext + ')은 건너뛰었습니다.'); return null; }
      const name = cfb.names.find((n) => n.toLowerCase() === ('bindata/bin' + b.id.toString(16).padStart(4, '0') + '.' + b.ext));
      let raw = name && cfb.get(name);
      if (!raw) return null;
      if (b.comp === 1 || (b.comp === 0 && compressed)) { try { raw = await inflateRaw(raw); } catch (e) { /* 압축되지 않은 그림 */ } }
      return (imgCache[binId] = await ctx.addImage(new Blob([raw], { type: MIME[b.ext] })));
    };
    for (const m of sections) {
      const recs = hwpRecords(await stream(m[0]));
      const paras = [];
      const ctrl = []; // 레벨별로 열려 있는 개체(표, 각주, 머리말 등)
      const paraAt = [];
      let cur = null;
      for (const r of recs) {
        if (ctrl.length > r.level) ctrl.length = r.level;
        if (r.tag === 72) {
          const tb = ctrl[r.level - 1];
          if (tb && tb.id === 'tbl ' && tb.started && r.data.length >= 12) { // 표 정보(77) 뒤의 목록만 칸이다. 그 앞은 표 제목(캡션)
            const d = dvOf(r.data);
            tb.cell = { col: u16(d, 8), row: u16(d, 10), paras: [] };
            tb.cells.push(tb.cell);
          }
        } else if (r.tag === 66) {
          const open = ctrl.filter(Boolean);
          const inner = open[open.length - 1];
          cur = {
            cell: inner && inner.id === 'tbl ' && inner.cell ? inner.cell : null, table: inner && inner.id === 'tbl ' ? inner : null,
            text: '', level: levelOf(r.data[10]), pageBreak: !!(r.data[11] & 0x04) && r.level === 0,
            skip: open.some((c) => c.id === 'head' || c.id === 'foot'),
            fn: open.find((c) => c.id === 'fn  ' || c.id === 'en  ') || null,
            nested: r.level > 0,
          };
          paraAt[r.level] = cur;
          if (cur.cell) cur.cell.paras.push(cur);
          paras.push(cur);
        } else if (r.tag === 77) {
          const tb = ctrl[r.level - 1];
          if (tb && tb.id === 'tbl ') tb.started = true;
        } else if (r.tag === 85 && r.data.length >= 73) {
          // 그림: 이 그림을 품은 문단에 달아 둔다
          const g = ctrl.filter((c) => c && c.id === 'gso ').pop();
          const owner = (g && g.owner) || cur;
          if (owner) (owner.images = owner.images || []).push(u16(dvOf(r.data), 71));
        } else if (r.tag === 67 && cur) {
          cur.text = hwpParaText(r.data);
        } else if (r.tag === 71 && r.data.length >= 4) {
          const id = String.fromCharCode(r.data[3], r.data[2], r.data[1], r.data[0]);
          ctrl[r.level] = { id, owner: paraAt[r.level - 1] || null, texts: [], cells: [], cell: null };
        }
      }
      const fns = new Set();
      for (const p of paras) if (p.fn && p.text.trim()) { p.fn.texts.push(p.text.replace(new RegExp(FN, 'g'), '').trim()); fns.add(p.fn); }
      for (const f of fns) if (f.owner) f.owner.text = f.owner.text.replace(FN, '^[' + safeFn(f.texts.join(' ').replace(/<br>/g, ' ')) + ']');
      for (const p of paras) {
        if (p.skip || p.fn) continue;
        for (const binId of p.images || []) {
          const id = await hwpImage(binId);
          if (id != null) out.push('![](img:' + id + ')');
        }
        if (p.cell) {
          const tb = p.table;
          if (tb.done) continue;
          const cols = new Set(tb.cells.map((c) => c.col)).size;
          if (cols >= 2) {
            tb.done = true;
            if (!tb.cells.some((c) => c.paras.some((x) => x.text.trim()))) continue; // 빈 표
            const rows = {};
            for (const c of tb.cells) (rows[c.row] = rows[c.row] || []).push(c);
            out.push('');
            Object.keys(rows).sort((a, b) => a - b).forEach((k) => {
              out.push('| ' + rows[k].sort((a, b) => a.col - b.col).map((c) => c.paras.map((x) => x.text.replace(new RegExp(FN, 'g'), '').trim()).filter(Boolean).join('<br>').replace(/\|/g, '¦')).join(' | ') + ' |');
            });
            out.push('');
            continue;
          }
        }
        const t = p.text.replace(new RegExp(FN, 'g'), '').trim();
        if (p.pageBreak) out.push('===');
        if (!t) { if (!p.nested) out.push(''); continue; }
        out.push(p.level && !p.nested && t.length <= 60 ? '#'.repeat(p.level) + ' ' + t.replace(/<br>/g, ' ') : t);
      }
      out.push('');
    }
    return { markup: out.join('\n') };
  }

  /* ---------- HWPX ---------- */
  async function parseHWPX(buf, ctx) {
    const zip = await global.JSZip.loadAsync(buf);
    const styleLevel = {};
    const head = zip.file('Contents/header.xml');
    if (head) {
      for (const s of desc(parseXML(await head.async('string')), 'style')) {
        const nm = (attr(s, 'name') || '') + '|' + (attr(s, 'engName') || '');
        const m = /(개요|Outline)\s*(\d)/i.exec(nm);
        styleLevel[attr(s, 'id')] = m ? Math.min(3, +m[2]) : /^(제목|Title)\|/i.test(nm) ? 1 : 0;
      }
    }
    const files = Object.keys(zip.files).map((n) => /^Contents\/section(\d+)\.xml$/i.exec(n)).filter(Boolean).sort((a, b) => a[1] - b[1]);
    if (!files.length) throw new Error('한글(hwpx) 문서 본문을 찾지 못했습니다.');
    const binHref = {};
    const hpf = zip.file('Contents/content.hpf');
    if (hpf) for (const it of desc(parseXML(await hpf.async('string')), 'item')) binHref[attr(it, 'id')] = attr(it, 'href');
    const picCache = {};
    const hwpxImage = async (ref) => {
      if (ref in picCache) return picCache[ref];
      picCache[ref] = null;
      const href = binHref[ref] || Object.keys(zip.files).find((n) => n.startsWith('BinData/' + ref + '.'));
      if (!href) return null;
      return (picCache[ref] = await zipImage(zip, href, ctx));
    };
    const out = [];
    const ownText = (p) => {
      let s = '';
      (function walk(el) {
        for (const c of el.childNodes) {
          if (c.nodeType === 3) { if (el.localName === 't') s += c.nodeValue; continue; }
          if (c.nodeType !== 1) continue;
          const n = c.localName;
          if (n === 'p') continue; // 표·글상자 안 문단은 따로 처리
          if (n === 'lineBreak') s += '<br>';
          else if (n === 'tab' || n === 'nbSpace' || n === 'fwSpace') s += ' ';
          else if (n === 'footNote' || n === 'endNote') {
            const t = desc(c, 't').map((x) => x.textContent).join(' ');
            if (t.trim()) s += '^[' + safeFn(t) + ']';
          } else if (n === 'header' || n === 'footer' || n === 'tbl' || n === 'rect' || n === 'container' || n === 'pic' || n === 'ctrl' && false) {
            /* 건너뜀: 안쪽 문단은 문서 순서대로 따로 나온다 */
          } else walk(c);
        }
      })(p);
      return s;
    };
    const inside = (el, names) => {
      for (let a = el.parentElement; a; a = a.parentElement) if (names.includes(a.localName)) return true;
      return false;
    };
    const closest = (el, name) => { for (let a = el.parentElement; a; a = a.parentElement) if (a.localName === name) return a; return null; };
    const doneTables = new WeakSet();
    for (const f of files) {
      const doc = parseXML(await zip.file(f[0]).async('string'));
      for (const p of desc(doc, 'p')) {
        if (inside(p, ['header', 'footer', 'footNote', 'endNote'])) continue;
        const tbl = closest(p, 'tbl');
        if (tbl) {
          if (doneTables.has(tbl)) continue;
          const rows = kids(tbl, 'tr').map((tr) => kids(tr, 'tc').map((tc) => desc(tc, 'p').map((x) => ownText(x).trim()).filter(Boolean)));
          if (Math.max(0, ...rows.map((r) => r.length)) >= 2) {
            doneTables.add(tbl);
            out.push('');
            rows.forEach((r) => out.push('| ' + r.map((c) => c.join('<br>').replace(/\|/g, '¦')).join(' | ') + ' |'));
            out.push('');
            continue;
          }
        }
        const nested = inside(p, ['p']);
        for (const im of desc(p, 'img')) {
          if (closest(im, 'p') !== p) continue;
          const id = await hwpxImage(attr(im, 'binaryItemIDRef'));
          if (id != null) out.push('![](img:' + id + ')');
        }
        const t = ownText(p).trim();
        if (attr(p, 'pageBreak') === '1' && !nested) out.push('===');
        if (!t) { if (!nested) out.push(''); continue; }
        const lv = nested ? 0 : styleLevel[attr(p, 'styleIDRef')] || 0;
        out.push(lv && t.length <= 60 ? '#'.repeat(lv) + ' ' + t.replace(/<br>/g, ' ') : t);
      }
      out.push('');
    }
    return { markup: out.join('\n') };
  }

  /* ---------- PPTX ---------- */
  async function parsePPTX(buf, ctx) {
    const zip = await global.JSZip.loadAsync(buf);
    const presFile = zip.file('ppt/presentation.xml');
    if (!presFile) throw new Error('파워포인트 문서 구조를 찾지 못했습니다.');
    const pres = parseXML(await presFile.async('string'));
    const rels = await readRels(zip, 'ppt/_rels/presentation.xml.rels');
    let slides = desc(pres, 'sldId').map((s) => rels[attr(s, 'id')]).filter(Boolean).map((t) => resolvePath('ppt/presentation.xml', t));
    if (!slides.length) {
      slides = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]);
    }
    const out = [];
    const paraText = (ap) => {
      let s = '';
      for (const c of ap.children) {
        if (c.localName === 'r' || c.localName === 'fld') s += desc(c, 't').map((t) => t.textContent).join('');
        else if (c.localName === 'br') s += '<br>';
      }
      return s.trim();
    };
    for (const path of slides) {
      const f = zip.file(path);
      if (!f) continue;
      const doc = parseXML(await f.async('string'));
      const srel = await readRels(zip, path.replace(/([^/]+)$/, '_rels/$1.rels'));
      const title = [], body = [];
      const walk = async (el) => {
        for (const c of el.children) {
          const n = c.localName;
          if (n === 'sp') {
            const ph = desc(kid(c, 'nvSpPr'), 'ph')[0];
            const type = attr(ph, 'type') || '';
            if (/^(sldNum|dt|ftr|hdr)$/.test(type)) continue;
            const paras = desc(kid(c, 'txBody'), 'p').map(paraText).filter(Boolean);
            if (type === 'title' || type === 'ctrTitle') title.push(paras.join(' ').replace(/<br>/g, ' '));
            else paras.forEach((t) => body.push(t));
          } else if (n === 'pic') {
            const rid = attr(desc(c, 'blip')[0], 'embed');
            if (rid && srel[rid]) {
              const id = await zipImage(zip, resolvePath(path, srel[rid]), ctx);
              if (id != null) body.push('![](img:' + id + ')');
            }
          } else if (n === 'graphicFrame') {
            for (const tr of desc(c, 'tr')) {
              body.push('| ' + kids(tr, 'tc').map((tc) => desc(tc, 'p').map(paraText).filter(Boolean).join('<br>').replace(/\|/g, '¦')).join(' | ') + ' |');
            }
          } else if (n === 'grpSp' || n === 'spTree' || n === 'cSld' || n === 'AlternateContent' || n === 'Choice') await walk(c);
        }
      };
      await walk(doc.documentElement);
      const t = title.filter(Boolean).join(' ').trim();
      if (t) out.push('## ' + t);
      body.forEach((b) => out.push(b));
      out.push('');
    }
    return { markup: out.join('\n') };
  }

  /* ---------- PPT (파워포인트 97~2003) ---------- */
  function parsePPT(buf) {
    const cfb = readCFB(buf);
    const ds = cfb.get('PowerPoint Document');
    if (!ds) throw new Error('파워포인트 문서 본문을 찾지 못했습니다.');
    const dv = dvOf(ds);
    const latin = new TextDecoder('windows-1252');
    const rec = (p) => ({ ver: u16(dv, p) & 0xF, inst: u16(dv, p) >>> 4, type: u16(dv, p + 2), len: u32(dv, p + 4), body: p + 8 });
    const isContainer = (r) => r.ver === 0xF || r.type === 0xF00D;
    // 한 범위 안의 글상자 글을 [종류, 글] 목록으로 모은다
    const collect = (start, end, list) => {
      let p = start, type = 4;
      while (p + 8 <= end) {
        const r = rec(p);
        const stop = Math.min(r.body + r.len, end);
        if (r.type === 0x0F9F && r.len >= 4) type = u32(dv, r.body);
        else if (r.type === 0x0FA0) list.push([type, utf16(ds.subarray(r.body, stop))]);
        else if (r.type === 0x0FA8) list.push([type, latin.decode(ds.subarray(r.body, stop))]);
        else if (isContainer(r) && r.type !== 0x0FF0) collect(r.body, stop, list);
        p = r.body + r.len;
      }
      return list;
    };
    // 슬라이드 위치표(persist directory)
    const persist = {};
    let docRef = null;
    try {
      const cu = cfb.get('Current User');
      let off = cu ? u32(dvOf(cu), 16) : 0, g = 0;
      while (off && off + 36 <= ds.length && g++ < 1000) {
        const ue = rec(off);
        if (ue.type !== 0x0FF5) break;
        const last = u32(dv, ue.body + 8), pdOff = u32(dv, ue.body + 12);
        if (docRef == null) docRef = u32(dv, ue.body + 16);
        const pd = rec(pdOff);
        if (pd.type === 0x1772) {
          let q = pd.body;
          const pend = pd.body + pd.len;
          while (q + 4 <= pend) {
            const v = u32(dv, q); q += 4;
            const id = v & 0xFFFFF, cnt = v >>> 20;
            for (let i = 0; i < cnt && q + 4 <= pend; i++, q += 4) if (!(id + i in persist)) persist[id + i] = u32(dv, q);
          }
        }
        off = last;
      }
    } catch (e) { /* 위치표 없이 진행 */ }
    // 문서 컨테이너에서 슬라이드 목록을 찾는다
    const slides = [];
    const findLists = (start, end) => {
      let p = start;
      while (p + 8 <= end) {
        const r = rec(p);
        const stop = Math.min(r.body + r.len, end);
        if (r.type === 0x0FF0 && r.inst === 0) {
          let q = r.body, cur = null;
          while (q + 8 <= stop) {
            const c = rec(q);
            const cstop = Math.min(c.body + c.len, stop);
            if (c.type === 0x03F3) { cur = { ref: u32(dv, c.body), texts: [], type: 4 }; slides.push(cur); }
            else if (cur && c.type === 0x0F9F) cur.type = u32(dv, c.body);
            else if (cur && c.type === 0x0FA0) cur.texts.push([cur.type, utf16(ds.subarray(c.body, cstop))]);
            else if (cur && c.type === 0x0FA8) cur.texts.push([cur.type, latin.decode(ds.subarray(c.body, cstop))]);
            q = c.body + c.len;
          }
        } else if (r.type === 0x03E8) findLists(r.body, stop);
        p = r.body + r.len;
      }
    };
    // 여러 번 저장한 파일에는 옛 문서 정보가 남아 있으므로 지금 문서만 읽는다
    const docOff = docRef != null ? persist[docRef] : null;
    if (docOff != null && docOff + 8 <= ds.length && rec(docOff).type === 0x03E8) {
      const r = rec(docOff);
      findLists(docOff, Math.min(r.body + r.len, ds.length));
    } else {
      let p = 0, lastDoc = null;
      while (p + 8 <= ds.length) { const r = rec(p); if (r.type === 0x03E8) lastDoc = r; p = r.body + r.len; }
      if (lastDoc) findLists(lastDoc.body - 8, Math.min(lastDoc.body + lastDoc.len, ds.length));
    }
    const out = [];
    const emit = (texts) => {
      const seen = new Set();
      for (const [type, raw] of texts) {
        const t = raw.replace(/\x0B/g, '<br>').replace(/[\x00-\x08\x0E-\x1F]/g, '');
        const key = type + '|' + t;
        if (!t.trim() || seen.has(key) || type === 2) continue;
        seen.add(key);
        if (type === 0 || type === 6) out.push('## ' + t.replace(/\r/g, ' ').replace(/<br>/g, ' ').trim());
        else t.split('\r').forEach((line) => { if (line.trim()) out.push(line.trim()); });
      }
      out.push('');
    };
    if (slides.length) {
      for (const s of slides) {
        const texts = s.texts.slice();
        const off = persist[s.ref];
        if (off != null && off + 8 <= ds.length) {
          const r = rec(off);
          if (r.type === 0x03EE) collect(r.body, Math.min(r.body + r.len, ds.length), texts);
        }
        emit(texts);
      }
    } else {
      // 목록이 없으면 슬라이드 컨테이너를 파일 순서대로 읽는다
      let p = 0;
      while (p + 8 <= ds.length) {
        const r = rec(p);
        if (r.type === 0x03EE) emit(collect(r.body, Math.min(r.body + r.len, ds.length), []));
        p = r.body + r.len;
      }
    }
    return { markup: out.join('\n') };
  }

  /* ---------- 진입점 ---------- */
  const EXT = ['txt', 'md', 'markdown', 'docx', 'doc', 'hwp', 'hwpx', 'pptx', 'ppt'];
  async function parseFile(file, ctx) {
    const name = file.name || '원고';
    const ext = (name.split('.').pop() || '').toLowerCase();
    const buf = await file.arrayBuffer();
    const u8 = new Uint8Array(buf);
    const isZip = u8[0] === 0x50 && u8[1] === 0x4B;
    const isCFB = u8[0] === 0xD0 && u8[1] === 0xCF;
    let res;
    if (ext === 'md' || ext === 'markdown') res = { markup: decodeText(buf).replace(/^\uFEFF/, '') };
    else if (ext === 'docx' || (ext === 'doc' && isZip)) res = await parseDOCX(buf, ctx);
    else if (ext === 'hwpx' || (ext === 'hwp' && isZip)) res = await parseHWPX(buf, ctx);
    else if (ext === 'pptx' || (ext === 'ppt' && isZip)) res = await parsePPTX(buf, ctx);
    else if (ext === 'hwp') res = await parseHWP(buf, ctx);
    else if (ext === 'doc' && isCFB) res = parseDOC(buf);
    else if (ext === 'ppt' && isCFB) res = parsePPT(buf);
    else if (ext === 'doc') res = parseTXT(buf); // 확장자만 doc인 글 파일
    else if (ext === 'txt' || !isZip && !isCFB) res = parseTXT(buf);
    else throw new Error('지원하지 않는 파일 형식입니다 (' + ext + ').');
    let markup = postProcess(dropSeparatorBlanks(res.markup));
    markup = postProcess(autoHeadings(markup));
    if (!markup.trim()) throw new Error('파일에서 글을 찾지 못했습니다. 그림으로만 된 문서일 수 있습니다.');
    return { markup, title: name.replace(/\.[^.]+$/, '') };
  }

  global.HWParsers = { parseFile, postProcess, autoHeadings, EXT, CHAPTER_RE, _readCFB: readCFB };
})(window);
