// Generated from public/library.js by ios/tools/extract_reader.mjs — the site's own code; do not edit by hand.
'use strict';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const xmlDoc = (s, type = 'application/xml') => { const d = new DOMParser().parseFromString(s, type); return d.getElementsByTagName('parsererror').length ? null : d; };
const byTag = (root, name) => [...root.getElementsByTagNameNS('*', name)];
const firstText = (root, name) => (byTag(root, name)[0]?.textContent || '').replace(/\s+/g, ' ').trim();
const dirOf = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';
function resolve(dir, href) {
    let h = String(href || '').split('#')[0]; try { h = decodeURIComponent(h); } catch (e) { /* как есть */ }
    if (h.startsWith('/')) h = h.slice(1); else h = dir + h;
    const out = []; for (const s of h.split('/')) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); }
    return out.join('/');
  }
function decodeText(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) { return new TextDecoder('windows-1251').decode(bytes); }
  }
const KEEP = new Set(["p","div","span","section","article","aside","header","footer","h1","h2","h3","h4","h5","h6","em","i","strong","b","u","s","sub","sup","small","br","hr","blockquote","q","cite","ul","ol","li","dl","dt","dd","pre","code","table","thead","tbody","tfoot","tr","th","td","caption","figure","figcaption","img","a","abbr","del","ins","mark","center","big","font"]);
const DROP = new Set(["script","style","link","meta","head","title","iframe","object","embed","form","input","button","select","textarea","video","audio","canvas","noscript","template","math"]);
async function clean(root, { img, href, ids = true }) {
    const out = document.createElement('div'), jobs = [];
    const walk = (node, into) => {
      for (const n of [...node.childNodes]) {
        if (n.nodeType === 3) { into.appendChild(document.createTextNode(n.nodeValue)); continue; }
        if (n.nodeType !== 1) continue;
        const tag = (n.localName || '').toLowerCase();
        if (DROP.has(tag)) continue;
        if (tag === 'svg') { const im = n.querySelector('image'); if (im) { const e = document.createElement('img'); const src = im.getAttribute('xlink:href') || im.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || im.getAttribute('href'); if (src) { jobs.push(img(src).then(u => { if (u) e.src = u; })); e.alt = ''; into.appendChild(e); } } continue; }
        if (!KEEP.has(tag)) { walk(n, into); continue; }
        const e = document.createElement(tag === 'center' ? 'div' : tag === 'big' || tag === 'font' ? 'span' : tag);
        const id = n.getAttribute('id'); if (id && ids) e.id = 'lbx-' + id;
        if (tag === 'img') { const src = n.getAttribute('src') || n.getAttribute('xlink:href'); if (!src) continue; e.alt = n.getAttribute('alt') || ''; e.loading = 'lazy'; jobs.push(img(src).then(u => { if (u) e.src = u; else e.remove(); })); }
        if (tag === 'a') {
          const h = n.getAttribute('href') || n.getAttribute('xlink:href') || n.getAttributeNS?.('http://www.w3.org/1999/xlink', 'href') || '';
          if (/^(https?:|mailto:)/i.test(h)) { e.href = h; e.target = '_blank'; e.rel = 'noopener noreferrer'; }
          else if (h) { const to = href(h); if (to) { e.href = '#'; e.dataset.lib = 'go'; e.dataset.c = to.ch; if (to.anchor) e.dataset.a = to.anchor; } }
        }
        if ((tag === 'td' || tag === 'th') && /^\d{1,2}$/.test(n.getAttribute('colspan') || '')) e.setAttribute('colspan', n.getAttribute('colspan'));
        if ((tag === 'td' || tag === 'th') && /^\d{1,2}$/.test(n.getAttribute('rowspan') || '')) e.setAttribute('rowspan', n.getAttribute('rowspan'));
        if (tag === 'ol' && /^\d{1,5}$/.test(n.getAttribute('start') || '')) e.setAttribute('start', n.getAttribute('start'));
        if (n.dataset?.fb) e.className = 'fb-' + n.dataset.fb;  // классы — только от разбора FB2 (свои)
        walk(n, e); into.appendChild(e);
      }
    };
    walk(root, out);
    await Promise.all(jobs);
    return out.innerHTML;
  }
async function unzip(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
    let end = -1; for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65558); i--) if (dv.getUint32(i, true) === 0x06054b50) { end = i; break; }
    if (end < 0) throw Error('файл повреждён или это не EPUB');
    const count = dv.getUint16(end + 10, true), files = new Map(), lower = new Map(), dec = new TextDecoder();
    let p = dv.getUint32(end + 16, true);
    for (let k = 0; k < count && p + 46 <= u8.length && dv.getUint32(p, true) === 0x02014b50; k++) {
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nl)); files.set(name, { method, csize, usize, off }); lower.set(name.toLowerCase(), name);
      p += 46 + nl + xl + cl;
    }
    const find = n => files.has(n) ? n : lower.get(String(n).toLowerCase()) || null;
    async function bytes(n) {
      const name = find(n); if (!name) return null;
      const f = files.get(name), start = f.off + 30 + dv.getUint16(f.off + 26, true) + dv.getUint16(f.off + 28, true), raw = u8.subarray(start, start + f.csize);
      if (f.method === 0) return raw;
      if (f.method !== 8) throw Error('неизвестный вид сжатия');
      if (typeof DecompressionStream === 'undefined') throw Error('браузер слишком старый для EPUB — обнови его');
      return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    }
    return { bytes, has: n => !!find(n), size: n => files.get(find(n))?.usize || 0, text: async n => { const b = await bytes(n); return b ? decodeText(b) : null; } };
  }
async function epubOpf(z) {
    const cont = xmlDoc(await z.text('META-INF/container.xml') || '');
    const path = cont && byTag(cont, 'rootfile')[0]?.getAttribute('full-path');
    if (!path) throw Error('в EPUB нет описания книги');
    const opf = xmlDoc(await z.text(path) || ''); if (!opf) throw Error('описание книги повреждено');
    return { opf, path, dir: dirOf(path), title: firstText(opf, 'title'), author: byTag(opf, 'creator').map(e => e.textContent.trim()).filter(Boolean).slice(0, 3).join(', '), lang: firstText(opf, 'language') };
  }
async function epubBook(buf) {
    const z = await unzip(buf), { opf, dir, lang } = await epubOpf(z), man = {}, urls = new Map();
    for (const it of byTag(opf, 'item')) man[it.getAttribute('id')] = { href: resolve(dir, it.getAttribute('href')), type: it.getAttribute('media-type') || '', props: it.getAttribute('properties') || '' };
    const spineEl = byTag(opf, 'spine')[0];
    const spine = byTag(opf, 'itemref').filter(r => r.getAttribute('linear') !== 'no').map(r => man[r.getAttribute('idref')]).filter(m => m && /html|xml/.test(m.type) && z.has(m.href));
    const index = new Map(spine.map((m, i) => [m.href, i]));
    const toc = [];
    const nav = Object.values(man).find(m => m.props.split(/\s+/).includes('nav'));
    try {
      if (nav) {
        const d = xmlDoc(await z.text(nav.href), 'application/xhtml+xml') || new DOMParser().parseFromString(await z.text(nav.href), 'text/html');
        const navs = byTag(d, 'nav'), tocNav = navs.find(n => (n.getAttribute('epub:type') || n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '').includes('toc')) || navs[0];
        const walk = (ol, depth) => { for (const li of [...(ol?.children || [])].filter(e => e.localName === 'li')) { const a = [...li.children].find(e => e.localName === 'a' || e.localName === 'span'); const href = a?.getAttribute('href'); if (a && href) { const p = resolve(dirOf(nav.href), href); if (index.has(p)) toc.push({ title: a.textContent.replace(/\s+/g, ' ').trim() || '…', ch: index.get(p), anchor: href.split('#')[1] || null, depth }); } const sub = [...li.children].find(e => e.localName === 'ol'); if (sub && toc.length < 1000) walk(sub, depth + 1); } };
        walk(tocNav && [...tocNav.children].find(e => e.localName === 'ol'), 0);
      }
      if (!toc.length) {
        const ncx = man[spineEl?.getAttribute('toc')] || Object.values(man).find(m => m.type === 'application/x-dtbncx+xml');
        const d = ncx && xmlDoc(await z.text(ncx.href));
        const walk = (el, depth) => { for (const np of [...el.children].filter(e => e.localName === 'navPoint')) { const src = [...np.children].find(e => e.localName === 'content')?.getAttribute('src'); const p = src && resolve(dirOf(ncx.href), src); if (p && index.has(p)) toc.push({ title: (np.getElementsByTagNameNS('*', 'text')[0]?.textContent || '…').replace(/\s+/g, ' ').trim(), ch: index.get(p), anchor: src.split('#')[1] || null, depth }); if (toc.length < 1000) walk(np, depth + 1); } };
        if (d) walk(byTag(d, 'navMap')[0] || d.documentElement, 0);
      }
    } catch (e) { /* без оглавления */ }
    const img = from => async src => {
      const p = resolve(dirOf(from), src); if (urls.has(p)) return urls.get(p);
      const b = await z.bytes(p).catch(() => null); if (!b) return null;
      const type = /\.svg$/i.test(p) ? 'image/svg+xml' : /\.png$/i.test(p) ? 'image/png' : /\.gif$/i.test(p) ? 'image/gif' : /\.webp$/i.test(p) ? 'image/webp' : 'image/jpeg';
      if (type === 'image/svg+xml') return null;  // svg-картинка может нести скрипт — не показываем
      const u = URL.createObjectURL(new Blob([b], { type })); urls.set(p, u); return u;
    };
    const chapters = spine.map((m, i) => ({
      title: toc.find(t => t.ch === i)?.title || `Глава ${i + 1}`,
      len: Math.max(200, z.size(m.href)),
      html: async () => {
        const s = await z.text(m.href);
        const d = xmlDoc(s, 'application/xhtml+xml') || new DOMParser().parseFromString(s, 'text/html');
        const body = byTag(d, 'body')[0] || d.documentElement;
        return clean(body, { img: img(m.href), href: h => { const p = resolve(dirOf(m.href), h); const anchor = h.split('#')[1] || null; return index.has(p) ? { ch: index.get(p), anchor } : !h.split('#')[0] && anchor ? { ch: i, anchor } : null; } });
      },
    }));
    return { chapters, toc: toc.length ? toc : chapters.map((c, i) => ({ title: c.title, ch: i, depth: 0 })), lang, destroy: () => { for (const u of urls.values()) URL.revokeObjectURL(u); } };
  }
function fb2Doc(bytes, head = false) {
    const start = new TextDecoder('latin1').decode(bytes.subarray(0, 300)), enc = /encoding=["']([\w-]+)["']/i.exec(start)?.[1];
    let s; try { s = new TextDecoder(enc || 'utf-8').decode(bytes); } catch (e) { s = decodeText(bytes); }
    if (head) { const i = s.indexOf('</description>'); s = i > 0 ? s.slice(0, i) + '</description></FictionBook>' : s; }
    const d = xmlDoc(s) || new DOMParser().parseFromString(s, 'text/html');
    return d;
  }
function fb2Info(d) {
    const ti = byTag(d, 'title-info')[0]; if (!ti) return {};
    const authors = byTag(ti, 'author').map(a => ['first-name', 'middle-name', 'last-name'].map(k => firstText(a, k)).filter(Boolean).join(' ') || firstText(a, 'nickname')).filter(Boolean);
    return { title: firstText(ti, 'book-title'), author: authors.slice(0, 3).join(', '), lang: firstText(ti, 'lang') };
  }
function fb2Book(bytes) {
    const d = fb2Doc(bytes), info = fb2Info(d), urls = [], bins = new Map();
    for (const b of byTag(d, 'binary')) bins.set(b.getAttribute('id'), b);
    const bodies = byTag(d, 'body'), main = bodies.find(b => !b.getAttribute('name')) || bodies[0];
    if (!main) return { chapters: [], toc: [] };
    const notes = bodies.filter(b => b !== main && /note|comment/i.test(b.getAttribute('name') || ''));
    const kids = el => [...el.children].filter(e => e.localName === 'section');
    const headOf = el => [...el.children].filter(e => e.localName !== 'section');
    // главы — секции тела; если секция одна и внутри неё несколько — её секции. Название книги, эпиграф и заголовок
    // общей секции (head) идут в начало первой главы
    let units = kids(main).map(el => ({ el, head: [] })), head = headOf(main);
    if (units.length === 1 && kids(units[0].el).length > 1) { const p = units[0].el; head = [...head, ...headOf(p)]; units = kids(p).map(el => ({ el, head: [] })); }
    if (!units.length) units = [{ el: main, head: [], whole: true }]; else units[0].head = head;
    for (const n of notes) units.push({ el: n, head: [], whole: true, notes: true });
    const where = new Map();  // id элемента → номер главы
    units.forEach((u, i) => { for (const root of [u.el, ...u.head]) { if (root.getAttribute('id') && !where.has(root.getAttribute('id'))) where.set(root.getAttribute('id'), i); for (const e of root.querySelectorAll('[id]')) if (!where.has(e.getAttribute('id'))) where.set(e.getAttribute('id'), i); } });
    const XL = 'http://www.w3.org/1999/xlink';
    const hrefOf = e => e.getAttributeNS(XL, 'href') || e.getAttribute('l:href') || e.getAttribute('xlink:href') || e.getAttribute('href') || '';
    const MAP = { p: 'p', 'empty-line': 'br', strong: 'strong', emphasis: 'em', strikethrough: 's', sub: 'sub', sup: 'sup', code: 'code', table: 'table', tr: 'tr', td: 'td', th: 'th' };
    const BLOCK = { title: 'title', subtitle: 'subtitle', epigraph: 'epigraph', cite: 'cite', poem: 'poem', stanza: 'stanza', v: 'v', 'text-author': 'author', annotation: 'epigraph' };
    const imgUrl = id => {
      const b = bins.get(id); if (!b) return null;
      try { const raw = atob(b.textContent.replace(/\s+/g, '')), u8 = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) u8[i] = raw.charCodeAt(i); const type = b.getAttribute('content-type') || 'image/jpeg'; if (/svg/i.test(type)) return null; const u = URL.createObjectURL(new Blob([u8], { type })); urls.push(u); return u; } catch (e) { return null; }
    };
    // FB2 → простой HTML (в чужом документе), потом — через тот же белый список
    const conv = (el, into, depth) => {
      for (const n of [...el.childNodes]) {
        if (n.nodeType === 3) { into.appendChild(into.ownerDocument.createTextNode(n.nodeValue)); continue; }
        if (n.nodeType !== 1) continue;
        const t = n.localName, doc = into.ownerDocument;
        if (t === 'section') { const s = doc.createElement('section'); if (n.getAttribute('id')) s.setAttribute('id', n.getAttribute('id')); conv(n, s, depth + 1); into.appendChild(s); continue; }
        if (t === 'image') { const id = hrefOf(n).replace(/^#/, ''); const e = doc.createElement('img'); e.setAttribute('src', '#' + id); into.appendChild(e); continue; }
        if (t === 'a') { const e = doc.createElement('a'); e.setAttribute('href', hrefOf(n)); conv(n, e, depth); if (n.getAttribute('type') === 'note') { const s = doc.createElement('sup'); s.appendChild(e); into.appendChild(s); } else into.appendChild(e); continue; }
        if (BLOCK[t]) { const e = doc.createElement(t === 'title' ? `h${Math.min(4, depth + 1)}` : t === 'v' || t === 'text-author' || t === 'subtitle' ? 'p' : t === 'cite' || t === 'epigraph' || t === 'annotation' ? 'blockquote' : 'div'); e.dataset.fb = BLOCK[t]; if (n.getAttribute('id')) e.setAttribute('id', n.getAttribute('id')); conv(n, e, depth); into.appendChild(e); continue; }
        const tag = MAP[t];
        if (!tag) { conv(n, into, depth); continue; }
        const e = doc.createElement(tag); if (n.getAttribute('id')) e.setAttribute('id', n.getAttribute('id'));
        if (tag !== 'br') conv(n, e, depth); into.appendChild(e);
      }
    };
    const titleOf = (u, i) => { const t = [...u.el.children].find(e => e.localName === 'title'); const s = (t?.textContent || '').replace(/\s+/g, ' ').trim(); return s || (u.notes ? 'Примечания' : u.whole ? info.title || 'Текст' : `Глава ${i + 1}`); };
    const chapters = units.map((u, i) => ({
      title: titleOf(u, i), len: Math.max(200, u.el.textContent.length),
      html: async () => {
        const h = document.implementation.createHTMLDocument(''), box = h.createElement('div');
        if (i === 0) {   // обложка — в начале первой главы
          const cover = byTag(d, 'coverpage')[0]; const ci = cover && byTag(cover, 'image')[0];
          if (ci) { const e = h.createElement('img'); e.setAttribute('src', hrefOf(ci)); e.dataset.fb = 'cover'; box.appendChild(e); }
        }
        conv({ childNodes: u.head }, box, 0);
        conv(u.whole ? u.el : { childNodes: [u.el] }, box, 0);
        return clean(box, { img: async s => imgUrl(s.replace(/^#/, '')), href: hh => { const a = hh.replace(/^#/, ''); return hh.startsWith('#') && where.has(a) ? { ch: where.get(a), anchor: a } : null; } });
      },
    }));
    const toc = chapters.map((c, i) => ({ title: c.title, ch: i, depth: 0 }));
    return { chapters, toc, lang: info.lang, destroy: () => urls.forEach(u => URL.revokeObjectURL(u)) };
  }
function txtBook(bytes) {
    const text = decodeText(bytes).replace(/\r\n?/g, '\n');
    const head = /^\s*(глава|часть|книга|пролог|эпилог|предисловие|послесловие|chapter|part|book|prologue|epilogue)(?!\p{L}).{0,80}$/iu;
    const lines = text.split('\n'), cuts = [];
    lines.forEach((l, i) => { if (head.test(l) && l.trim().length < 90) cuts.push(i); });
    const paras = ls => { const blank = ls.some(l => !l.trim()); const out = []; let cur = []; for (const l of ls) { if (!l.trim()) { if (cur.length) out.push(cur.join(' ')); cur = []; } else if (blank) cur.push(l.trim()); else out.push(l.trim()); } if (cur.length) out.push(cur.join(' ')); return out; };
    const chunks = [];
    if (cuts.length >= 2) {
      if (cuts[0] > 0 && lines.slice(0, cuts[0]).join('').trim()) chunks.push({ title: 'Начало', lines: lines.slice(0, cuts[0]) });
      cuts.forEach((c, k) => chunks.push({ title: lines[c].trim(), lines: lines.slice(c + 1, cuts[k + 1] ?? lines.length), h: true }));
    } else {
      let cur = [], len = 0;
      for (const l of lines) { cur.push(l); len += l.length + 1; if (len > 30000 && !l.trim()) { chunks.push({ title: `Часть ${chunks.length + 1}`, lines: cur }); cur = []; len = 0; } }
      if (cur.join('').trim()) chunks.push({ title: chunks.length ? `Часть ${chunks.length + 1}` : 'Текст', lines: cur });
    }
    const chapters = chunks.map(c => ({ title: c.title, len: Math.max(200, c.lines.join('\n').length), html: async () => `${c.h ? `<h2>${esc(c.title)}</h2>` : ''}${paras(c.lines).map(p => `<p>${esc(p)}</p>`).join('')}` }));
    return { chapters, toc: chapters.map((c, i) => ({ title: c.title, ch: i, depth: 0 })) };
  }
