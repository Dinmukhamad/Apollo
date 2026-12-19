/* StepL · Библиотека: свои книги и аудиокниги аккаунта, одна на все курсы (страница #books, вход — с «Моих курсов»).

   Файлы лежат в базе (server/library.py). Сайт отправляет их частями (по L.chunk, 2 МБ) и умеет догрузить прерванное;
   место аккаунта ограничено квотой. Плеер и читалка берут файл по ссылке с подписью (/api/library/files/{id}/link):
   аудио начинает играть сразу и перематывается (Range), книга скачивается целиком один раз, дальше открывается
   из копии в IndexedDB — в том числе без сети.

   Книги: PDF (pdf.js из vendor/pdfjs, страницы рисуются по мере прокрутки), EPUB, FB2 и TXT — своя читалка: главы,
   оглавление, размер и вид шрифта (настройка аккаунта prefs.read), закладки. Содержимое книги проходит через белый
   список тегов и атрибутов (clean): скрипты, стили, формы и обработчики из файла на страницу не попадают.
   Аудиокниги: файлы-главы по порядку, скорость, −15/+30 с, таймер сна, закладки, управление с экрана блокировки
   (Media Session); мини-плеер остаётся внизу на всех страницах сайта, пока книга не закрыта.

   Место чтения и прослушивания — поле state книги в базе (PUT /api/library/{id}/state): правка с более поздним at
   побеждает. Копия списка и неотправленных мест — в localStorage, файлы — в IndexedDB; при выходе из аккаунта
   всё это удаляется (clear).

   Подключение (index.html): <script src="library.js"></script>; StepLibrary.init(cfg) после входа; страница —
   StepLibrary.html(), её кусок на «Моих курсах» — StepLibrary.homeHtml(); адрес #books/ID открывает книгу (route).
   cfg: {base(), token(), login(), icon(id), toast(text, icon), confirm({title, text, ok, danger}), view(), enter(view),
         rerender(), authLost()} */
(() => {
  'use strict';
  const LS = 'stepl_lib_v1';            // копия списка и неотправленных мест: {login, items, used, quota, chunk, pend}
  const LS_READ = 'stepl_lib_read';     // копия prefs.read: {fs, ff}
  const DB_NAME = 'stepl-library', STORE = 'files';
  const MB = 1048576;
  const PDFJS = 'vendor/pdfjs-4.10.38/';
  const COURSES = { python: 'Python Backend', english: 'English' };
  const BOOK_EXT = { pdf: 'application/pdf', epub: 'application/epub+zip', fb2: 'application/x-fictionbook+xml', txt: 'text/plain' };
  const AUDIO_EXT = { mp3: 'audio/mpeg', m4a: 'audio/mp4', m4b: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg',
    oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', webm: 'audio/webm' };
  const FMT = { 'application/pdf': 'PDF', 'application/epub+zip': 'EPUB', 'application/x-fictionbook+xml': 'FB2', 'text/plain': 'TXT' };
  const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5];
  const SLEEP = [0, 15, 30, 45, 60, -1];  // минуты; −1 — до конца главы
  const ACCEPT = '.pdf,.epub,.fb2,.txt,' + Object.keys(AUDIO_EXT).map(e => '.' + e).join(',') + ',application/pdf,application/epub+zip,text/plain,audio/*';

  let cfg = null;
  const L = { login: null, items: [], used: 0, quota: 0, chunk: 2 * MB, ready: false, busy: null, err: '' };
  const F = { kind: 'all', course: 'all', q: '' };   // фильтры страницы
  const ups = new Map();     // загрузки: id книги → {sent, total, err, stop}
  const local = new Set();   // файлы, у которых есть копия для чтения и прослушивания без сети
  const links = new Map();   // ссылки на файлы: id файла → {url, expires}
  let pend = {};             // места чтения, ещё не принятые сервером: id книги → state

  /* ---------- мелочи ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ico = id => cfg?.icon ? cfg.icon(id) : '';
  const svg = (d, fill = false) => `<svg class="i${fill ? ' fill' : ''}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const SVG = {
    phones: svg('<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="5" height="7" rx="2"/><rect x="16" y="14" width="5" height="7" rx="2"/>'),
    play: svg('<path d="M7 4.8v14.4a.8.8 0 0 0 1.2.7l11.3-7.2a.8.8 0 0 0 0-1.4L8.2 4.1A.8.8 0 0 0 7 4.8z"/>', true),
    pause: svg('<rect x="6" y="4.5" width="4.2" height="15" rx="1.2"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2"/>', true),
    back: svg('<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4v4.5h4.5"/>'),
    fwd: svg('<path d="M20 12a8 8 0 1 1-2.4-5.7L20 8.5"/><path d="M20 4v4.5h-4.5"/>'),
    prev: svg('<path d="M6 5v14"/><path d="M18.5 6.2v11.6a.7.7 0 0 1-1.1.6l-8.6-5.8a.7.7 0 0 1 0-1.2l8.6-5.8a.7.7 0 0 1 1.1.6z"/>'),
    next: svg('<path d="M18 5v14"/><path d="M5.5 6.2v11.6a.7.7 0 0 0 1.1.6l8.6-5.8a.7.7 0 0 0 0-1.2L6.6 5.6a.7.7 0 0 0-1.1.6z"/>'),
    mark: svg('<path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/>'),
    dots: svg('<circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/>', true),
    trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>'),
    font: svg('<path d="M3 19 8 6l5 13M4.8 15h6.4"/><path d="M14.5 19l3.5-9 3.5 9M15.6 16.3h4.8"/>'),
    sleep: svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>'),
    minus: svg('<path d="M5 12h14"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>'),
    up: svg('<path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/>'),
    expand: svg('<path d="m6 15 6-6 6 6"/>'),
  };
  const sleepMs = ms => new Promise(r => setTimeout(r, ms));
  const plural = (n, a, b, c) => { const m = Math.abs(n) % 100, k = m % 10; return m > 10 && m < 20 ? c : k > 1 && k < 5 ? b : k === 1 ? a : c; };
  const sizeText = b => !b ? '0 МБ' : b >= MB ? `${(b / MB).toFixed(b >= 10 * MB || b % MB === 0 ? 0 : 1).replace('.', ',')} МБ` : `${Math.max(1, Math.round(b / 1024))} КБ`;
  const clock = s => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
  const longTime = s => { const m = Math.round((s || 0) / 60), h = Math.floor(m / 60); return h ? `${h} ч${m % 60 ? ` ${m % 60} мин` : ''}` : `${m || 1} мин`; };
  const ext = name => (/\.([a-z0-9]+)$/i.exec(name || '')?.[1] || '').toLowerCase();
  const stem = name => String(name || '').replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  const hue = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.codePointAt(0)) % 360; return h; };
  const online = () => !!(cfg && cfg.base() && cfg.token());
  const toast = (t, i) => cfg?.toast?.(t, i);
  const byId = id => L.items.find(x => x.id === Number(id));
  const errText = (r, what) => r?.status === 0 ? 'нет связи с сервером' : typeof r?.data?.detail === 'string' ? r.data.detail.replace(/\.$/, '') : `${what} (ошибка ${r?.status})`;
  const base = () => cfg.base().replace(/\/+$/, '');
  const fileKey = f => `${L.login}:${f.id}`;
  const fmtOf = it => it.kind === 'audio' ? (ext(it.files[0]?.name) || 'аудио').toUpperCase() : FMT[it.files[0]?.mime] || 'книга';

  async function req(path, { method = 'GET', json, raw, timeout = 60000, keepalive = false } = {}) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
    try {
      const headers = { Authorization: 'Bearer ' + cfg.token() };
      if (json !== undefined) headers['Content-Type'] = 'application/json';
      if (raw) headers['Content-Type'] = 'application/octet-stream';
      const r = await fetch(base() + path, { method, headers, body: json !== undefined ? JSON.stringify(json) : raw, cache: 'no-store', signal: ctl.signal, keepalive });
      let data = null; try { data = await r.json(); } catch (e) { /* пустой ответ */ }
      if (r.status === 401) cfg.authLost?.();
      return { status: r.status, data };
    } catch (e) { return { status: 0, data: null }; } finally { clearTimeout(t); }
  }

  /* ---------- копии файлов: IndexedDB ---------- */
  let dbp = null;
  function idb() {
    if (!dbp) dbp = new Promise(res => {
      try { const r = indexedDB.open(DB_NAME, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => res(r.result); r.onerror = () => res(null); r.onblocked = () => res(null); }
      catch (e) { res(null); }
    });
    return dbp;
  }
  async function idbDo(mode, fn) {
    const d = await idb(); if (!d) return null;
    return new Promise(res => { try { const q = fn(d.transaction(STORE, mode).objectStore(STORE)); q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null); } catch (e) { res(null); } });
  }
  const idbGet = k => idbDo('readonly', s => s.get(k));
  const idbPut = (k, v) => idbDo('readwrite', s => s.put(v, k)).then(r => r !== null);
  const idbDel = k => idbDo('readwrite', s => s.delete(k));
  const idbKeys = () => idbDo('readonly', s => s.getAllKeys()).then(r => r || []);

  /* ---------- список: копия в localStorage, свежий — из API ---------- */
  function keep() {
    try { localStorage.setItem(LS, JSON.stringify({ login: L.login, items: L.items, used: L.used, quota: L.quota, chunk: L.chunk, pend })); } catch (e) { /* место кончилось — копия подождёт */ }
  }
  function adoptLogin() {
    const who = cfg?.login?.() || null;
    if (who === L.login) return;
    Object.assign(L, { login: who, items: [], used: 0, quota: 0, ready: false, err: '' }); pend = {}; local.clear(); links.clear();
    try {
      const c = JSON.parse(localStorage.getItem(LS) || 'null');
      if (c && c.login === who && Array.isArray(c.items)) { Object.assign(L, { items: c.items, used: c.used || 0, quota: c.quota || 0, chunk: c.chunk || L.chunk, ready: true }); pend = c.pend || {}; }
    } catch (e) { /* копия испорчена — возьмём из API */ }
    idbKeys().then(keys => { const pre = who + ':'; for (const k of keys) if (String(k).startsWith(pre)) local.add(Number(String(k).slice(pre.length))); paint(); });
  }
  function load() {
    if (!online()) return Promise.resolve();
    adoptLogin();
    if (L.busy) return L.busy;
    L.busy = (async () => {
      const r = await req('/api/library');
      if (r.status === 200) {
        const items = r.data.items || [];
        for (const it of items) { const p = pend[it.id]; if (p && (p.at || 0) > (it.state?.at || 0)) it.state = p; else if (p) delete pend[it.id]; }
        for (const id of Object.keys(pend)) if (!items.some(it => it.id === Number(id))) delete pend[id];
        Object.assign(L, { items, used: r.data.used, quota: r.data.quota, chunk: r.data.chunk || L.chunk, ready: true, err: '' });
        // открытая книга и играющая аудиокнига — те же объекты, что в списке
        if (R?.item) R.item = byId(R.item.id) || R.item;
        if (A.item) A.item = byId(A.item.id) || A.item;
        keep(); if (Object.keys(pend).length) flushSoon(500);
      } else if (!L.ready) L.err = errText(r, 'Библиотека не открылась');
      paint();
    })().finally(() => { L.busy = null; });
    return L.busy;
  }

  /* место чтения и прослушивания: сразу в копию, в API — через несколько секунд (или сразу при закрытии) */
  let flushT = 0, flushing = false;
  function setState(it, patch, soon = 4000) {
    it.state = { ...(it.state || {}), ...patch, at: Date.now() };
    pend[it.id] = it.state; keep(); flushSoon(soon);
  }
  function flushSoon(ms) { clearTimeout(flushT); flushT = setTimeout(flush, ms); }
  async function flush(keepalive = false) {
    if (flushing || !online()) return; flushing = true;
    try {
      for (const [id, st] of Object.entries(pend)) {
        const r = await req(`/api/library/${id}/state`, { method: 'PUT', json: { state: st }, timeout: 20000, keepalive });
        if (r.status === 200) {
          if (pend[id] === st) delete pend[id];
          // на другом устройстве место новее: берём его, если книга сейчас не открыта
          const it = byId(id);
          if (it && !r.data.saved && (r.data.state?.at || 0) > (it.state?.at || 0) && R?.item?.id !== it.id && A.item?.id !== it.id) it.state = r.data.state;
        } else if (r.status === 404 || r.status === 422 || r.status === 413) delete pend[id];
        else { flushSoon(30000); break; }
      }
      keep();
    } finally { flushing = false; }
  }
  addEventListener('pagehide', () => { if (Object.keys(pend).length) flush(true); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { saveAudio(); saveReader(); if (Object.keys(pend).length) flush(true); }
    else if (online() && L.ready && cfg?.view() === 'books' && !R) load();
  });

  /* ---------- сколько прочитано ---------- */
  function progress(it) {
    const s = it.state || {};
    if (s.done) return 1;
    if (it.kind === 'audio') {
      const total = it.seconds || 0; if (!total) return 0;
      let t = 0; for (let k = 0; k < (s.track || 0) && k < it.files.length; k++) t += it.files[k].seconds || 0;
      return Math.min(1, (t + (s.time || 0)) / total);
    }
    return Math.min(1, Math.max(0, Number(s.pct) || 0));
  }
  const lastOpened = it => it.state?.at || Date.parse(it.created_at) || 0;
  function where(it) {
    const s = it.state || {};
    if (it.kind === 'audio') return it.files.length > 1 ? `глава ${(s.track || 0) + 1} из ${it.files.length}` : clock(s.time);
    if (s.page) return `стр. ${s.page}${s.pages ? ` из ${s.pages}` : ''}`;
    if (s.chs) return `глава ${(s.ch || 0) + 1} из ${s.chs}`;
    return '';
  }

  /* ---------- страница ---------- */
  function available() { return !!cfg && !cfg.inClaude && !!cfg.base(); }
  const crumbs = () => `<nav class="crumbs" aria-label="Где ты"><a href="#courses">${ico('left')} Мои курсы</a><span aria-hidden="true">/</span><span aria-current="page">Библиотека</span></nav>`;
  function html() {
    const head = `<header class="view-head"><span class="eyebrow">${ico('book')} StepL</span><h1>Библиотека</h1><p class="lead">Свои книги и аудиокниги — одна библиотека для всех курсов. Открывай с того места, где остановился.</p></header>`;
    if (!available()) return crumbs() + head + `<div class="note">Библиотека открывается на сайте StepL после входа в аккаунт.</div>`;
    adoptLogin();
    if (!L.ready && !L.busy && !L.err) load();
    return `${crumbs()}${head}<div class="lb-page" id="lbPage">${barHtml()}<div id="lbGrid">${gridHtml()}</div></div>`;
  }
  function barHtml() {
    const n = k => L.items.filter(it => k === 'all' || it.kind === k).length;
    const seg = (k, t) => `<button type="button" data-lib="kind" data-k="${k}" aria-pressed="${F.kind === k}">${t}${L.ready ? ` <span class="lb-n">${n(k)}</span>` : ''}</button>`;
    return `<div class="lb-bar">
      <div class="seg" role="group" aria-label="Что показать">${seg('all', 'Все')}${seg('book', 'Книги')}${seg('audio', 'Аудиокниги')}</div>
      <label class="search lb-search">${ico('search')}<input type="search" id="lbQ" placeholder="Название или автор" aria-label="Поиск по библиотеке" value="${esc(F.q)}" autocomplete="off"></label>
      <select class="select" id="lbCourse" aria-label="Курс">${[['all', 'Все курсы'], ['python', COURSES.python], ['english', COURSES.english], ['none', 'Без курса']].map(([v, t]) => `<option value="${v}"${F.course === v ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <button class="btn btn-gold" type="button" data-lib="add">${SVG.plus} Добавить</button>
    </div>`;
  }
  function spaceHtml() {
    if (!L.quota) return '';
    const pct = Math.min(100, L.used / L.quota * 100);
    return `<div class="lb-space"><div class="meter${pct > 90 ? ' lb-full-m' : ''}"><span style="width:${pct.toFixed(1)}%"></span></div><span class="small muted">Занято ${sizeText(L.used)} из ${sizeText(L.quota)}</span></div>`;
  }
  function shown() {
    const q = F.q.trim().toLowerCase();
    return L.items.filter(it => (F.kind === 'all' || it.kind === F.kind)
      && (F.course === 'all' || (F.course === 'none' ? !it.course : it.course === F.course))
      && (!q || `${it.title} ${it.author}`.toLowerCase().includes(q)))
      .sort((a, b) => lastOpened(b) - lastOpened(a));
  }
  function gridHtml() {
    if (!L.ready) return L.err ? `<div class="note warn">${esc(L.err)}. <button class="btn btn-sm" type="button" data-lib="reload">Ещё раз</button></div>`
      : `<div class="lb-grid" aria-busy="true">${'<div class="lb-item lb-skel"></div>'.repeat(3)}</div>`;
    if (!L.items.length) return `<button class="lb-drop" type="button" data-lib="add">
        <span class="lb-drop-ico">${SVG.plus}</span><b>Добавь первую книгу или аудиокнигу</b>
        <span class="small muted">Книги — PDF, EPUB, FB2, TXT. Аудиокниги — MP3, M4A, M4B, AAC, OGG, OPUS, WAV, FLAC: один файл или все главы сразу. Можно перетащить файлы сюда.</span></button>`;
    const list = shown();
    return `${list.length ? `<div class="lb-grid">${list.map(tileHtml).join('')}</div>` : `<p class="muted">Ничего не нашлось. <button class="btn btn-sm" type="button" data-lib="reset">Показать всё</button></p>`}${spaceHtml()}`;
  }
  function coverHtml(it, big = false) {
    return `<span class="lb-cover${it.kind === 'audio' ? ' audio' : ''}${big ? ' big' : ''}" style="--lh:${hue(it.title + it.author)}" aria-hidden="true">
      <span class="lb-cover-ico">${it.kind === 'audio' ? SVG.phones : ico('book')}</span><span class="lb-cover-t">${esc(it.title)}</span><span class="lb-fmt">${esc(fmtOf(it))}</span></span>`;
  }
  function metaText(it) {
    const parts = [];
    if (it.kind === 'audio') { parts.push('Аудиокнига'); if (it.files.length > 1) parts.push(`${it.files.length} ${plural(it.files.length, 'глава', 'главы', 'глав')}`); if (it.seconds) parts.push(longTime(it.seconds)); }
    else { parts.push(`Книга ${fmtOf(it)}`); if (it.state?.pages) parts.push(`${it.state.pages} стр.`); }
    parts.push(sizeText(it.size));
    return parts.join(' · ');
  }
  function statusHtml(it) {
    const up = ups.get(it.id);
    if (up && !up.err) {
      const p = up.total ? up.sent / up.total : 0;
      return `<div class="lb-st"><div class="meter"><span style="width:${(p * 100).toFixed(1)}%"></span></div><span class="small">Загрузка ${Math.floor(p * 100)}% · ${sizeText(up.sent)} из ${sizeText(up.total)}</span>
        <button class="btn btn-sm" type="button" data-lib="cancel" data-id="${it.id}">Отменить</button></div>`;
    }
    if (!it.complete) {
      const got = it.files.reduce((s, f) => s + Math.min(f.size, (f.received || 0) * L.chunk), 0);
      return `<div class="lb-st"><span class="small lb-warn">${up?.err ? esc(up.err) : 'Загрузка прервалась'} · ${Math.floor(got / it.size * 100)}%</span>
        <div class="row"><button class="btn btn-sm" type="button" data-lib="resume" data-id="${it.id}">${ico('upload')} Догрузить</button><button class="btn btn-sm" type="button" data-lib="delete" data-id="${it.id}">Удалить</button></div></div>`;
    }
    const p = progress(it), off = it.files.every(f => local.has(f.id));
    const done = it.state?.done || p >= 0.999;
    const tag = it.course ? `<span class="chip lb-chip">${esc(COURSES[it.course] || it.course)}</span>` : '';
    const offline = it.kind === 'audio' && off ? `<span class="chip lb-chip" title="Можно слушать без интернета">${ico('download')} без интернета</span>` : '';
    if (!p && !done) return `<div class="lb-st"><span class="small muted">Не начата</span>${tag || offline ? `<div class="lb-tags">${tag}${offline}</div>` : ''}</div>`;
    return `<div class="lb-st"><div class="meter"><span style="width:${(p * 100).toFixed(1)}%"></span></div>
      <span class="small${done ? ' ok-text' : ' muted'}">${done ? `${ico('check')} ${it.kind === 'audio' ? 'Прослушана' : 'Прочитана'}` : `${it.kind === 'audio' ? 'Прослушано' : 'Прочитано'} ${Math.floor(p * 100)}%${where(it) ? ' · ' + where(it) : ''}`}</span>
      ${tag || offline ? `<div class="lb-tags">${tag}${offline}</div>` : ''}</div>`;
  }
  function tileHtml(it) {
    const verb = it.kind === 'audio' ? 'Слушать' : 'Читать';
    return `<article class="lb-item" id="lb-it-${it.id}" aria-label="${esc(it.title)}">
      <button class="lb-open" type="button" data-lib="open" data-id="${it.id}" aria-label="${verb} «${esc(it.title)}»"${it.complete ? '' : ' disabled'}>${coverHtml(it)}</button>
      <div class="lb-info">
        <b class="lb-title">${esc(it.title)}</b>${it.author ? `<span class="lb-author">${esc(it.author)}</span>` : ''}
        <span class="lb-meta">${esc(metaText(it))}</span>
        <div class="lb-st-box" id="lb-st-${it.id}">${statusHtml(it)}</div>
      </div>
      <button class="icon-btn lb-more" type="button" data-lib="edit" data-id="${it.id}" aria-label="Книга «${esc(it.title)}»: изменить, скачать, удалить">${SVG.dots}</button>
    </article>`;
  }
  function paintItem(id) {
    const box = $('#lb-st-' + id), it = byId(id);
    if (box && it) box.innerHTML = statusHtml(it);
    const h = $('#lb-hst-' + id); if (h && it) h.innerHTML = homeStatus(it);
  }
  function paint() {
    if (!cfg) return;
    const v = cfg.view();
    if (v === 'books') {
      const page = $('#lbPage');
      if (!page) cfg.rerender();
      else { const bar = page.querySelector('.lb-bar .seg'); if (bar) bar.outerHTML = barHtml().match(/<div class="seg"[\s\S]*?<\/div>/)[0]; $('#lbGrid').innerHTML = gridHtml(); }
    } else if (v === 'courses') { const h = $('#lbHome'); if (h) h.outerHTML = homeHtml(); else if (available()) cfg.rerender(); }
    paintMini();
  }

  /* на «Моих курсах»: последние открытые книги */
  function homeStatus(it) {
    if (ups.has(it.id) && !ups.get(it.id).err) { const up = ups.get(it.id); return `Загрузка ${Math.floor(up.total ? up.sent / up.total * 100 : 0)}%`; }
    if (!it.complete) return 'Загрузка прервалась';
    const p = progress(it);
    return it.state?.done || p >= 0.999 ? (it.kind === 'audio' ? 'Прослушана' : 'Прочитана') : p ? `${Math.floor(p * 100)}%${where(it) ? ' · ' + where(it) : ''}` : 'Не начата';
  }
  function homeHtml() {
    if (!available()) return '';
    adoptLogin();
    if (!L.ready && !L.busy && !L.err) load();
    const recent = [...L.items].sort((a, b) => lastOpened(b) - lastOpened(a)).slice(0, 4);
    const body = !L.ready ? `<div class="lb-row" aria-busy="true">${'<div class="lb-mini-tile lb-skel"></div>'.repeat(2)}</div>`
      : recent.length ? `<div class="lb-row">${recent.map(it => `<button class="lb-mini-tile" type="button" data-lib="open" data-id="${it.id}"${it.complete ? '' : ' disabled'} aria-label="${it.kind === 'audio' ? 'Слушать' : 'Читать'} «${esc(it.title)}»">${coverHtml(it)}
          <span class="lb-mt"><b>${esc(it.title)}</b>${it.author ? `<small>${esc(it.author)}</small>` : ''}<small class="lb-mt-st" id="lb-hst-${it.id}">${homeStatus(it)}</small>
          <span class="meter"><span style="width:${(progress(it) * 100).toFixed(1)}%"></span></span></span></button>`).join('')}</div>`
        : `<button class="lb-drop small-drop" type="button" data-lib="add"><span class="lb-drop-ico">${SVG.plus}</span><b>Добавь книгу или аудиокнигу</b><span class="small muted">PDF, EPUB, FB2, TXT, MP3, M4B… Читай и слушай с того места, где остановился.</span></button>`;
    return `<section class="lb-home" id="lbHome" aria-labelledby="lbHomeT">
      <div class="lb-home-head"><div class="stack" style="gap:4px"><span class="eyebrow">${ico('book')} Библиотека</span><h2 id="lbHomeT">Книги и аудиокниги</h2></div>
        <div class="row"><button class="btn" type="button" data-lib="add">${SVG.plus} Добавить</button><button class="btn" type="button" data-view="books">Вся библиотека ${ico('right')}</button></div></div>
      ${body}</section>`;
  }

  /* ---------- добавление: окно, разбор файлов, загрузка частями ---------- */
  let draft = null;
  function dialog(id, cls = 'sheet narrow') {
    let d = document.getElementById(id);
    if (!d) { d = document.createElement('dialog'); d.id = id; d.className = cls; d.setAttribute('aria-labelledby', id + 'T'); document.body.appendChild(d); }
    return d;
  }
  function openAdd(files = null) {
    if (!online()) { toast('Библиотека открывается после входа.'); return; }
    draft = { kind: null, files: [], title: '', author: '', course: cfg.view() === 'books' && COURSES[F.course] ? F.course : '', err: '', busy: false, touched: {}, reading: 0 };
    const d = dialog('lbAdd'); paintAdd(); if (!d.open) d.showModal();
    if (files?.length) take(files);
  }
  function paintAdd() {
    const d = $('#lbAdd'); if (!d || !draft) return;
    const x = draft, total = x.files.reduce((s, f) => s + f.size, 0), free = Math.max(0, L.quota - L.used);
    const files = x.files.length ? `<div class="block"><h3>${x.kind === 'audio' ? `${SVG.phones} Аудиокнига · ${x.files.length} ${plural(x.files.length, 'файл', 'файла', 'файлов')}` : `${ico('book')} Книга ${esc(FMT[x.files[0].mime] || '')}`}</h3>
        <ol class="lb-files">${x.files.map(f => `<li><span>${esc(f.name)}</span><small class="muted">${f.seconds ? clock(f.seconds) + ' · ' : ''}${sizeText(f.size)}</small></li>`).join('')}</ol>
        <p class="small muted">Всего ${sizeText(total)}${x.kind === 'audio' && x.files.some(f => f.seconds) ? ` · ${longTime(x.files.reduce((s, f) => s + (f.seconds || 0), 0))}` : ''}${L.quota ? ` · свободно ${sizeText(free)} из ${sizeText(L.quota)}` : ''}${x.reading ? ' · читаю файлы…' : ''}</p></div>` : '';
    d.innerHTML = `<div class="sheet-head"><div class="t"><span class="eyebrow">${ico('book')} Библиотека</span><h2 id="lbAddT">Добавить книгу или аудиокнигу</h2></div><button class="icon-btn" type="button" data-close="lbAdd" aria-label="Закрыть">${ico('x')}</button></div>
      <div class="sheet-body">
        <label class="lb-pick" id="lbPick"><input type="file" id="lbFiles" multiple accept="${ACCEPT}" class="lb-hide">
          <span class="lb-drop-ico">${ico('upload')}</span><b>${x.files.length ? 'Выбрать другие файлы' : 'Выбрать файлы'}</b>
          <span class="small muted">Книга — один файл PDF, EPUB, FB2 или TXT. Аудиокнига — один или несколько аудиофайлов (MP3, M4A, M4B, AAC, OGG, OPUS, WAV, FLAC): главы встанут по порядку имён.</span></label>
        ${files}
        ${x.files.length ? `<div class="grid-2 lb-form">
          <label class="field">Название<input type="text" id="lbTitle" maxlength="200" value="${esc(x.title)}" autocomplete="off"></label>
          <label class="field">Автор<input type="text" id="lbAuthor" maxlength="200" value="${esc(x.author)}" autocomplete="off"></label>
          <label class="field">Курс<select id="lbCourseNew" class="select">${[['', 'Без курса'], ['python', COURSES.python], ['english', COURSES.english]].map(([v, t]) => `<option value="${v}"${x.course === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label></div>` : ''}
        ${x.err ? `<div class="note warn" role="alert">${esc(x.err)}</div>` : ''}
      </div>
      <div class="sheet-foot"><span class="spacer"></span><button class="btn" type="button" data-close="lbAdd">Отмена</button>
        <button class="btn btn-gold" type="button" data-lib="create"${x.files.length && !x.busy && !x.reading ? '' : ' disabled'}>${x.busy ? 'Добавляю…' : 'Добавить в библиотеку'}</button></div>`;
  }
  async function take(list) {
    const x = draft; if (!x) return;
    const all = [...list], books = all.filter(f => BOOK_EXT[ext(f.name)]), audio = all.filter(f => AUDIO_EXT[ext(f.name)] || (!BOOK_EXT[ext(f.name)] && /^audio\//.test(f.type)));
    const other = all.filter(f => !books.includes(f) && !audio.includes(f));
    x.err = ''; x.files = []; x.kind = null;
    if (other.length) x.err = `Не подходит: ${other.slice(0, 3).map(f => f.name).join(', ')}${other.length > 3 ? '…' : ''}. Книга — PDF, EPUB, FB2, TXT; аудио — MP3, M4A, M4B, AAC, OGG, OPUS, WAV, FLAC.`;
    else if (books.length && (books.length > 1 || audio.length)) x.err = 'Книга — один файл. Аудиокнига — один или несколько аудиофайлов. Добавь их по отдельности.';
    else if (books.length) { const f = books[0]; x.kind = 'book'; x.files = [{ file: f, name: f.name, mime: BOOK_EXT[ext(f.name)], size: f.size, seconds: 0 }]; }
    else if (audio.length) {
      x.kind = 'audio';
      x.files = audio.sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true, sensitivity: 'base' }))
        .map(f => ({ file: f, name: f.name, mime: AUDIO_EXT[ext(f.name)] || (/^audio\/(mpeg|mp4|aac|ogg|wav|flac|webm)$/.test(f.type) ? f.type : 'audio/mpeg'), size: f.size, seconds: 0 }));
    }
    const empty = x.files.find(f => !f.size); if (empty) { x.err = `Файл «${empty.name}» пустой.`; x.files = []; }
    const total = x.files.reduce((s, f) => s + f.size, 0);
    if (!x.err && L.quota && total > L.quota - L.used) x.err = `Не хватает места: нужно ${sizeText(total)}, свободно ${sizeText(Math.max(0, L.quota - L.used))} из ${sizeText(L.quota)}. Удали ненужные книги.`;
    if (x.err) x.files = [];
    if (!x.touched.title) x.title = x.files.length ? (x.kind === 'audio' && x.files.length > 1 ? commonName(x.files.map(f => f.name)) : stem(x.files[0].name)) : '';
    if (!x.touched.author) x.author = '';
    paintAdd();
    if (!x.files.length) return;
    x.reading++; paintAdd();
    try {
      if (x.kind === 'book') { const m = await bookMeta(x.files[0]); if (draft === x) { if (m.title && !x.touched.title) x.title = m.title; if (m.author && !x.touched.author) x.author = m.author; } }
      else {
        const tags = await id3(x.files[0].file).catch(() => ({}));
        if (draft === x) { if ((tags.album || (x.files.length === 1 && tags.title)) && !x.touched.title) x.title = tags.album || tags.title; if (tags.artist && !x.touched.author) x.author = tags.artist; }
        let next = 0;
        const worker = async () => { while (next < x.files.length && draft === x) { const f = x.files[next++]; f.seconds = await duration(f.file); } };
        await Promise.all([worker(), worker(), worker()]);
      }
    } catch (e) { /* метаданные — удобство, без них название — из имени файла */ }
    x.reading--; if (draft === x) paintAdd();
  }
  function commonName(names) {
    const s = names.map(stem); let p = s[0] || '';
    for (const n of s) while (p && !n.startsWith(p)) p = p.slice(0, -1);
    p = p.replace(/[\s\-–—_.,(]*(глава|часть|chapter|part|track|cd|диск)?[\s\-–—_.]*\d*$/i, '').trim();
    return p.length >= 3 ? p : 'Аудиокнига';
  }
  function duration(file) {
    return new Promise(res => {
      const a = document.createElement('audio'), url = URL.createObjectURL(file);
      const done = v => { clearTimeout(t); a.removeAttribute('src'); a.load(); URL.revokeObjectURL(url); res(Number.isFinite(v) ? Math.round(v * 10) / 10 : 0); };
      const t = setTimeout(() => done(0), 10000);
      a.preload = 'metadata'; a.onloadedmetadata = () => done(a.duration); a.onerror = () => done(0); a.src = url;
    });
  }
  /* ID3v2 (MP3): альбом, исполнитель, название — для названия и автора аудиокниги */
  async function id3(file) {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return {};
    const ver = head[3], size = (head[6] & 127) << 21 | (head[7] & 127) << 14 | (head[8] & 127) << 7 | (head[9] & 127);
    const b = new Uint8Array(await file.slice(10, 10 + Math.min(size, 512 * 1024)).arrayBuffer());
    const out = {}, want = ver === 2 ? { TAL: 'album', TP1: 'artist', TT2: 'title' } : { TALB: 'album', TPE1: 'artist', TIT2: 'title' };
    const idLen = ver === 2 ? 3 : 4, hLen = ver === 2 ? 6 : 10;
    for (let p = 0; p + hLen < b.length;) {
      const id = String.fromCharCode(...b.subarray(p, p + idLen)); if (!/^[A-Z0-9]+$/.test(id)) break;
      const len = ver === 2 ? b[p + 3] << 16 | b[p + 4] << 8 | b[p + 5] : ver === 4 ? (b[p + 4] & 127) << 21 | (b[p + 5] & 127) << 14 | (b[p + 6] & 127) << 7 | (b[p + 7] & 127) : (b[p + 4] << 24 | b[p + 5] << 16 | b[p + 6] << 8 | b[p + 7]) >>> 0;
      if (want[id] && len > 1) out[want[id]] = id3text(b.subarray(p + hLen, p + hLen + len));
      p += hLen + len;
    }
    for (const k of Object.keys(out)) if (!out[k]) delete out[k];
    return out;
  }
  function id3text(f) {
    const enc = f[0], body = f.subarray(1);
    let s;
    try {
      if (enc === 1 || enc === 2) s = new TextDecoder(enc === 2 ? 'utf-16be' : body[0] === 0xfe ? 'utf-16be' : 'utf-16le').decode(body);
      else if (enc === 3) s = new TextDecoder().decode(body);
      else s = new TextDecoder(body.some(c => c >= 0xc0) ? 'windows-1251' : 'latin1').decode(body);  // русские теги часто в cp1251
    } catch (e) { return ''; }
    return s.replace(/^\ufeff/, '').replace(/\0+$/, '').split('\0')[0].trim().slice(0, 200);
  }
  async function bookMeta(f) {
    const kind = ext(f.name);
    if (kind === 'epub') { const z = await unzip(await f.file.arrayBuffer()); const m = await epubOpf(z); return { title: m.title, author: m.author }; }
    if (kind === 'fb2') { const d = fb2Doc(new Uint8Array(await f.file.slice(0, 256 * 1024).arrayBuffer()), true); return fb2Info(d); }
    return {};
  }

  async function create() {
    const x = draft; if (!x || x.busy || !x.files.length) return;
    x.title = ($('#lbTitle')?.value || x.title).trim(); x.author = ($('#lbAuthor')?.value || '').trim(); x.course = $('#lbCourseNew')?.value || '';
    if (!x.title) { x.err = 'Нужно название.'; paintAdd(); $('#lbTitle')?.focus(); return; }
    x.busy = true; x.err = ''; paintAdd();
    const r = await req('/api/library', { method: 'POST', json: { kind: x.kind, title: x.title, author: x.author, course: x.course || null,
      files: x.files.map(f => ({ name: f.name, mime: f.mime, size: f.size, seconds: f.seconds || 0 })) } });
    x.busy = false;
    if (r.status !== 200) { x.err = errText(r, 'Книга не добавилась'); paintAdd(); return; }
    const it = r.data.item; L.items.unshift(it); L.used = r.data.used; L.quota = r.data.quota; L.chunk = r.data.chunk || L.chunk; keep();
    $('#lbAdd')?.close(); draft = null;
    paint();
    upload(it, x.files.map(f => f.file));
  }
  async function upload(it, files, missing = null) {
    const chunk = L.chunk, jobs = [], up = { sent: 0, total: 0, err: '', stop: false };
    it.files.forEach((f, k) => {
      const list = missing ? missing[f.id] || [] : f.complete ? [] : [...Array(f.chunks).keys()];
      for (const n of list) { jobs.push([k, n]); up.total += Math.min(f.size, (n + 1) * chunk) - n * chunk; }
    });
    ups.set(it.id, up); paintItem(it.id);
    let next = 0;
    const worker = async () => {
      while (!up.stop && next < jobs.length) {
        const [k, n] = jobs[next++], f = it.files[k], part = files[k].slice(n * chunk, Math.min(f.size, (n + 1) * chunk));
        let r, tries = 0;
        for (;;) {
          r = await req(`/api/library/files/${f.id}/chunks/${n}`, { method: 'PUT', raw: part, timeout: 180000 });
          if (r.status === 200 || up.stop || (r.status && r.status < 500 && r.status !== 429) || ++tries > 6) break;
          await sleepMs(Math.min(30000, 1500 * 2 ** tries));
        }
        if (up.stop) return;
        if (r.status !== 200) { up.err = errText(r, 'Часть файла не загрузилась'); up.stop = true; return; }
        up.sent += part.size; f.received = r.data.received; f.complete = r.data.complete; paintItem(it.id);
      }
    };
    await Promise.all([worker(), worker()]);
    if (up.err) { toast(`«${it.title}» не загрузилась: ${up.err}. Нажми «Догрузить».`); }
    else if (!up.stop) { ups.delete(it.id); it.complete = it.files.every(f => f.complete); toast(`«${it.title}» в библиотеке.`, 'check'); }
    keep(); paint(); load();
  }
  function resume(it) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = it.files.length > 1; inp.accept = ACCEPT;
    inp.onchange = async () => {
      const picked = [...inp.files], files = [], missing = {};
      for (const f of it.files) {
        const m = picked.find(p => p.name === f.name && p.size === f.size);
        if (!m && !f.complete) { toast(`Выбери те же файлы, что и при добавлении: нет «${f.name}» (${sizeText(f.size)}).`); return; }
        files.push(m || null);
      }
      for (const f of it.files) if (!f.complete) {
        const r = await req(`/api/library/files/${f.id}`);
        if (r.status !== 200) { toast(errText(r, 'Не получилось узнать, что осталось')); return; }
        missing[f.id] = r.data.missing;
      }
      upload(it, files, missing);
    };
    inp.click();
  }
  addEventListener('beforeunload', e => { if ([...ups.values()].some(u => !u.err && !u.stop)) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- окно книги: название, автор, курс, скачать, без интернета, удалить ---------- */
  let editing = null;
  function openEdit(it) {
    editing = it.id; const d = dialog('lbEdit');
    const off = it.files.every(f => local.has(f.id)), job = offJobs.get(it.id);
    d.innerHTML = `<div class="sheet-head"><div class="t"><span class="eyebrow">${it.kind === 'audio' ? SVG.phones + ' Аудиокнига' : ico('book') + ' Книга'} · ${esc(fmtOf(it))} · ${sizeText(it.size)}</span><h2 id="lbEditT">${esc(it.title)}</h2></div><button class="icon-btn" type="button" data-close="lbEdit" aria-label="Закрыть">${ico('x')}</button></div>
      <div class="sheet-body">
        <div class="grid-2 lb-form"><label class="field">Название<input type="text" id="lbETitle" maxlength="200" value="${esc(it.title)}" autocomplete="off"></label>
          <label class="field">Автор<input type="text" id="lbEAuthor" maxlength="200" value="${esc(it.author)}" autocomplete="off"></label>
          <label class="field">Курс<select id="lbECourse" class="select">${[['', 'Без курса'], ['python', COURSES.python], ['english', COURSES.english]].map(([v, t]) => `<option value="${v}"${(it.course || '') === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label></div>
        ${it.complete ? `<div class="block"><h3>${ico('download')} Файлы</h3>
          ${it.kind === 'audio' ? `<p class="small muted">${job ? `Скачиваю для прослушивания без интернета: ${Math.floor(job.p * 100)}%` : off ? 'Аудиокнигу можно слушать без интернета.' : 'Скачай аудиокнигу, чтобы слушать её без интернета — в дороге и в самолёте.'}</p>
            <div class="row">${off ? `<button class="btn btn-sm" type="button" data-lib="unoffline" data-id="${it.id}">Убрать копию для прослушивания без интернета</button>` : `<button class="btn btn-sm" type="button" data-lib="offline" data-id="${it.id}"${job ? ' disabled' : ''}>${ico('download')} Слушать без интернета</button>`}</div>` : ''}
          <ul class="lb-dl">${it.files.map(f => `<li><span>${esc(f.name)}</span><button class="btn btn-sm" type="button" data-lib="download" data-file="${f.id}">${ico('download')} Скачать</button></li>`).join('')}</ul></div>` : ''}
        <div class="row"><button class="btn btn-sm lb-danger" type="button" data-lib="delete" data-id="${it.id}">${SVG.trash} Удалить из библиотеки</button></div>
        <p class="small lb-warn" id="lbEditErr" role="alert"></p>
      </div>
      <div class="sheet-foot"><span class="spacer"></span><button class="btn" type="button" data-close="lbEdit">Отмена</button><button class="btn btn-gold" type="button" data-lib="save" data-id="${it.id}">Сохранить</button></div>`;
    if (!d.open) d.showModal();
  }
  async function saveEdit(it) {
    const title = $('#lbETitle').value.trim(), author = $('#lbEAuthor').value.trim(), course = $('#lbECourse').value;
    if (!title) { $('#lbEditErr').textContent = 'Нужно название.'; return; }
    const r = await req(`/api/library/${it.id}`, { method: 'PUT', json: { title, author, course } });
    if (r.status !== 200) { $('#lbEditErr').textContent = errText(r, 'Не сохранилось'); return; }
    Object.assign(it, { title: r.data.title, author: r.data.author, course: r.data.course }); keep();
    $('#lbEdit')?.close(); paint(); if (A.item?.id === it.id) { paintPlayer(); session(); }
  }
  async function remove(it) {
    const ok = await cfg.confirm({ title: `Удалить «${it.title}»?`, text: it.complete ? 'Книга, место чтения и закладки удалятся. Вернуть их можно, только добавив файл заново.' : 'Загрузка остановится, книга удалится.', ok: 'Удалить', danger: true });
    if (!ok) return;
    const up = ups.get(it.id); if (up) up.stop = true;
    const r = await req(`/api/library/${it.id}`, { method: 'DELETE' });
    if (r.status !== 200) { toast(errText(r, 'Не удалилась')); return; }
    ups.delete(it.id); delete pend[it.id];
    if (A.item?.id === it.id) stopAudio();
    if (R?.item?.id === it.id) closeReader();
    for (const f of it.files) { idbDel(fileKey(f)); local.delete(f.id); }
    L.items = L.items.filter(x => x.id !== it.id); L.used = r.data.used; keep();
    $('#lbEdit')?.close(); paint(); toast(`«${it.title}» удалена.`);
  }
  async function link(f) {
    const c = links.get(f.id);
    if (c && c.expires * 1000 - Date.now() > 10 * 60000) return c.url;
    const r = await req(`/api/library/files/${f.id}/link`);
    if (r.status !== 200) throw Error(errText(r, 'Файл не открылся'));
    links.set(f.id, { url: base() + r.data.url, expires: r.data.expires });
    return base() + r.data.url;
  }
  async function download(fid) {
    const it = L.items.find(x => x.files.some(f => f.id === Number(fid))), f = it?.files.find(x => x.id === Number(fid));
    if (!f) return;
    try { const a = document.createElement('a'); a.href = (await link(f)) + '&dl=1'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); }
    catch (e) { toast(e.message); }
  }
  /* файл целиком: из копии, иначе скачать (с ходом загрузки) и оставить копию */
  async function getFile(f, onp) {
    const hit = await idbGet(fileKey(f));
    if (hit) return hit;
    const r = await fetch(await link(f));
    if (!r.ok) { if (r.status === 403) links.delete(f.id); throw Error(r.status === 403 ? 'ссылка устарела, открой ещё раз' : `файл не скачался (ошибка ${r.status})`); }
    const reader = r.body?.getReader?.();
    let blob;
    if (!reader) blob = await r.blob();
    else { const parts = []; let got = 0; for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onp?.(Math.min(1, got / f.size)); } blob = new Blob(parts, { type: f.mime }); }
    if (await idbPut(fileKey(f), blob)) local.add(f.id);
    return blob;
  }
  const offJobs = new Map();
  async function makeOffline(it) {
    if (offJobs.has(it.id)) return;
    const job = { p: 0 }; offJobs.set(it.id, job); if (editing === it.id && $('#lbEdit')?.open) openEdit(it);
    let done = 0;
    try {
      for (const f of it.files) {
        if (!local.has(f.id)) await getFile(f, p => { job.p = (done + p * f.size) / it.size; const e = $('#lbEdit'); if (e?.open && editing === it.id) { const s = e.querySelector('.block .small'); if (s) s.textContent = `Скачиваю для прослушивания без интернета: ${Math.floor(job.p * 100)}%`; } });
        if (!local.has(f.id)) throw Error('не хватило места для копии');
        done += f.size;
      }
      toast(`«${it.title}» можно слушать без интернета.`, 'check');
    } catch (e) { toast(`Не получилось скачать «${it.title}»: ${e.message}.`); }
    offJobs.delete(it.id); paint(); if (editing === it.id && $('#lbEdit')?.open) openEdit(it);
  }
  async function dropOffline(it) {
    for (const f of it.files) { await idbDel(fileKey(f)); local.delete(f.id); }
    paint(); if ($('#lbEdit')?.open) openEdit(it);
  }

  /* ---------- читалка ---------- */
  let R = null;          // открытая книга: {item, d, kind, pushed, ...}
  let RP = (() => { try { const p = JSON.parse(localStorage.getItem(LS_READ) || 'null'); if (p && p.fs) return p; } catch (e) { /* */ } return { fs: 19, ff: 'serif' }; })();
  let rpAsked = false, rpT = 0;
  function readPrefs() {
    if (rpAsked || !online()) return; rpAsked = true;
    req('/api/prefs').then(r => { const p = r.data?.prefs?.read; if (r.status === 200 && p && p.fs) { RP = { fs: p.fs, ff: p.ff || 'serif' }; try { localStorage.setItem(LS_READ, JSON.stringify(RP)); } catch (e) { /* */ } applyFont(); } });
  }
  function setFont(patch) {
    RP = { ...RP, ...patch }; RP.fs = Math.max(14, Math.min(30, RP.fs));
    try { localStorage.setItem(LS_READ, JSON.stringify(RP)); } catch (e) { /* */ }
    applyFont(); clearTimeout(rpT); rpT = setTimeout(() => req('/api/prefs', { method: 'PUT', json: { prefs: { read: RP } } }), 1500);
  }
  function applyFont() {
    const d = R?.d; if (!d) return;
    const f = T ? T.frac() : null;
    d.style.setProperty('--lb-fs', RP.fs + 'px'); d.classList.toggle('lb-sans', RP.ff === 'sans');
    if (T && f !== null) T.to(f);
    const p = $('#lbFontVal'); if (p) p.textContent = RP.fs;
    d.querySelectorAll('[data-lib="ff"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === RP.ff)));
  }

  function openItem(id) {
    const it = byId(id); if (!it) return;
    if (!it.complete) { toast('Книга ещё загружается.'); return; }
    if (it.kind === 'audio') { openPlayer(it); return; }
    if (location.hash !== '#books/' + it.id) location.hash = 'books/' + it.id; else openBook(it);
  }
  async function openBook(it) {
    if (R?.item?.id === it.id && R.d.open) return;
    closeReader(false);
    const d = dialog('lbReader', 'lb-full'); d.setAttribute('aria-labelledby', 'lbReaderT');
    const kind = { 'application/pdf': 'pdf', 'application/epub+zip': 'epub', 'application/x-fictionbook+xml': 'fb2', 'text/plain': 'txt' }[it.files[0].mime] || 'txt';
    R = { item: it, d, kind, pushed: location.hash === '#books/' + it.id };
    d.innerHTML = `<div class="lb-r-top">
        <button class="icon-btn" type="button" data-lib="close" aria-label="Закрыть книгу">${ico('left')}</button>
        <div class="lb-r-t"><b id="lbReaderT">${esc(it.title)}</b><small id="lbRWhere">${esc(it.author || '')}</small></div>
        <button class="icon-btn" type="button" data-lib="panel" data-p="toc" aria-label="Оглавление и закладки">${ico('list')}</button>
        <button class="icon-btn" type="button" data-lib="mark" aria-label="Добавить закладку">${SVG.mark}</button>
        ${kind === 'pdf' ? `<button class="icon-btn hide-xs" type="button" data-lib="zoom" data-z="-1" aria-label="Мельче">${SVG.minus}</button><button class="icon-btn" type="button" data-lib="zoom" data-z="1" aria-label="Крупнее">${SVG.plus}</button>`
        : `<button class="icon-btn" type="button" data-lib="panel" data-p="font" aria-label="Шрифт">${SVG.font}</button>`}
      </div>
      <div class="lb-r-main" id="lbRMain" tabindex="-1"><div class="lb-r-load" id="lbRLoad" role="status"><span class="lb-spin" aria-hidden="true"></span><span>Открываю книгу…</span></div></div>
      <div class="lb-r-bottom"><button class="icon-btn" type="button" data-lib="step" data-s="-1" aria-label="Назад">${ico('left')}</button>
        <input type="range" id="lbRSlider" min="0" max="1000" value="0" aria-label="Место в книге" disabled><span class="lb-r-pct num" id="lbRPct">0%</span>
        <button class="icon-btn" type="button" data-lib="step" data-s="1" aria-label="Дальше">${ico('right')}</button></div>
      <div class="lb-r-panel" id="lbRPanel" hidden></div>`;
    d.showModal(); applyFont(); readPrefs(); paintMini();
    document.documentElement.classList.add('lb-reading');
    try {
      const blob = await getFile(it.files[0], p => { const l = $('#lbRLoad span:last-child'); if (l) l.textContent = `Скачиваю книгу… ${Math.floor(p * 100)}%`; });
      if (R?.item !== it) return;
      if (kind === 'pdf') await openPdf(blob); else await openText(blob, kind);
      $('#lbRSlider').disabled = false;
      if (!it.state?.at) setState(it, { pct: 0 }, 8000);
    } catch (e) {
      console.error(e);
      if (R?.item === it) $('#lbRMain').innerHTML = `<div class="lb-r-load"><div class="note warn">Книга не открылась: ${esc(e.message || e)}.</div><button class="btn" type="button" data-lib="close">Закрыть</button></div>`;
    }
  }
  function saveReader() { if (R && T) T.save(true); }
  function closeReader(nav = true) {
    if (!R) return;
    saveReader(); flush();
    const d = R.d, pushed = R.pushed;
    T?.destroy?.(); T = null; R = null;
    if (d.open) d.close();
    d.innerHTML = '';
    document.documentElement.classList.remove('lb-reading');
    if (nav && location.hash.startsWith('#books/')) { if (pushed && history.length > 1) history.back(); else try { history.replaceState(null, '', '#books'); } catch (e) { /* */ } }
    paint();
  }
  /* общая часть: где мы, ползунок, закладки, панели */
  let T = null;   // движок открытой книги: {frac(), to(f), step(d), save(force), where(), mark(), goMark(m), toc, destroy()}
  let saveT = 0;
  function readerMoved() {
    if (!T || !R) return;
    const f = T.frac(), w = T.where();
    const s = $('#lbRSlider'); if (s && document.activeElement !== s) s.value = Math.round(f * 1000);
    const p = $('#lbRPct'); if (p) p.textContent = Math.floor(f * 100) + '%';
    const wh = $('#lbRWhere'); if (wh) wh.textContent = w;
    clearTimeout(saveT); saveT = setTimeout(() => T?.save(), 1200);
  }
  function panel(kind) {
    const p = $('#lbRPanel'); if (!p) return;
    if (!p.hidden && p.dataset.kind === kind) { p.hidden = true; return; }
    p.dataset.kind = kind; p.hidden = false;
    if (kind === 'font') {
      p.innerHTML = `<div class="lb-p-head"><b>Шрифт</b><button class="icon-btn" type="button" data-lib="panel" data-p="font" aria-label="Закрыть">${ico('x')}</button></div>
        <div class="lb-p-body"><div class="lb-font-row"><button class="icon-btn" type="button" data-lib="fs" data-d="-1" aria-label="Мельче">${SVG.minus}</button><span class="num" id="lbFontVal">${RP.fs}</span><button class="icon-btn" type="button" data-lib="fs" data-d="1" aria-label="Крупнее">${SVG.plus}</button></div>
        <div class="seg" role="group" aria-label="Вид шрифта"><button type="button" data-lib="ff" data-v="serif" aria-pressed="${RP.ff === 'serif'}" class="lb-serif">С засечками</button><button type="button" data-lib="ff" data-v="sans" aria-pressed="${RP.ff === 'sans'}">Без засечек</button></div></div>`;
      return;
    }
    const marks = R?.item?.state?.marks || [];
    p.innerHTML = `<div class="lb-p-head"><b>Оглавление</b><button class="icon-btn" type="button" data-lib="panel" data-p="toc" aria-label="Закрыть">${ico('x')}</button></div>
      <div class="lb-p-body">${T?.toc?.length ? `<ol class="lb-toc">${T.toc.map((x, i) => `<li style="--d:${Math.min(x.depth || 0, 3)}"><button type="button" data-lib="toc" data-i="${i}"${x.cur ? ' aria-current="true"' : ''}>${esc(x.title)}</button></li>`).join('')}</ol>` : '<p class="small muted">В книге нет оглавления.</p>'}
      <h3 class="lb-p-h">${SVG.mark} Закладки</h3>${marks.length ? `<ul class="lb-marks">${marks.map((m, i) => `<li><button type="button" data-lib="gomark" data-i="${i}"><b>${esc(m.label || 'Закладка')}</b><small>${esc(m.where || '')}</small></button><button class="icon-btn" type="button" data-lib="unmark" data-i="${i}" aria-label="Удалить закладку">${SVG.trash}</button></li>`).join('')}</ul>` : '<p class="small muted">Закладок пока нет: кнопка с флажком наверху ставит её на текущее место.</p>'}</div>`;
    p.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' });
  }
  function addMark() {
    if (!T || !R) return;
    const it = R.item, m = T.mark(); const marks = [...(it.state?.marks || [])];
    marks.unshift({ ...m, at: Date.now() }); if (marks.length > 200) marks.length = 200;
    setState(it, { marks }, 1500); toast('Закладка добавлена.', 'check');
    if (!$('#lbRPanel').hidden) { $('#lbRPanel').hidden = true; panel('toc'); }
  }

  /* ----- PDF: pdf.js, страницы рисуются, когда подходят к экрану ----- */
  let pdfjsP = null;
  function pdfjs() {
    if (!pdfjsP) pdfjsP = import(new URL(PDFJS + 'pdf.min.mjs', location.href).href).then(m => { m.GlobalWorkerOptions.workerSrc = new URL(PDFJS + 'pdf.worker.min.mjs', location.href).href; return m; });
    return pdfjsP;
  }
  async function openPdf(blob) {
    const lib = await pdfjs(), it = R.item;
    const doc = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), standardFontDataUrl: new URL(PDFJS + 'standard_fonts/', location.href).href, isEvalSupported: false }).promise;
    if (R?.item !== it) { doc.destroy(); return; }
    const n = doc.numPages, first = await doc.getPage(1), vp = first.getViewport({ scale: 1 }), main = $('#lbRMain');
    let zoom = 1;
    main.innerHTML = `<div class="lb-pdf" id="lbPdf">${Array.from({ length: n }, (_, i) => `<div class="lb-pg" data-pg="${i}" style="aspect-ratio:${vp.width}/${vp.height}"><span class="lb-pg-n">${i + 1}</span></div>`).join('')}</div>`;
    const pages = [...main.querySelectorAll('.lb-pg')], drawn = new Map(), tasks = new Map();
    let gen = 0;
    async function draw(i) {
      if (drawn.has(i) || tasks.has(i)) return;
      const g = gen, el = pages[i];
      const job = (async () => {
        const page = await doc.getPage(i + 1), v1 = page.getViewport({ scale: 1 });
        el.style.aspectRatio = `${v1.width}/${v1.height}`;
        const scale = el.clientWidth / v1.width * Math.min(2, devicePixelRatio || 1), v = page.getViewport({ scale });
        const c = document.createElement('canvas'); c.width = Math.floor(v.width); c.height = Math.floor(v.height);
        await page.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
        if (g !== gen || !R) return;
        el.querySelector('canvas')?.remove(); el.appendChild(c); drawn.set(i, c);
        // далеко от экрана — стереть, чтобы большая книга не съела память
        if (drawn.size > 14) { const cur = curPage(); for (const [k, cv] of drawn) if (Math.abs(k - cur) > 6) { cv.width = cv.height = 0; cv.remove(); drawn.delete(k); } }
      })().catch(() => {}).finally(() => tasks.delete(i));
      tasks.set(i, job);
    }
    const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) draw(Number(e.target.dataset.pg)); }, { root: main, rootMargin: '120% 0px' });
    pages.forEach(p => io.observe(p));
    const curPage = () => { const top = main.scrollTop + main.clientHeight * 0.3; let i = 0; for (; i < n - 1 && pages[i + 1].offsetTop <= top; i++); return i; };
    const pageFrac = i => Math.max(0, Math.min(1, (main.scrollTop + main.clientHeight * 0.3 - pages[i].offsetTop) / pages[i].offsetHeight));
    const goPage = (i, f = 0) => { i = Math.max(0, Math.min(n - 1, i)); main.scrollTop = pages[i].offsetTop + pages[i].offsetHeight * f - main.clientHeight * 0.3 + (f ? 0 : main.clientHeight * 0.3 - 8); };
    const redraw = () => { gen++; for (const c of drawn.values()) { c.width = c.height = 0; c.remove(); } drawn.clear(); pages.forEach(p => { io.unobserve(p); io.observe(p); }); };
    let toc = [];
    try {
      const out = await doc.getOutline(), flat = [];
      const walk = async (list, depth) => { for (const o of list || []) { let page = null; try { const dest = typeof o.dest === 'string' ? await doc.getDestination(o.dest) : o.dest; if (dest) page = typeof dest[0] === 'number' ? dest[0] : await doc.getPageIndex(dest[0]); } catch (e) { /* */ } if (page !== null) flat.push({ title: o.title || '…', page, depth }); if (flat.length < 600) await walk(o.items, depth + 1); } };
      await walk(out, 0); toc = flat;
    } catch (e) { /* без оглавления */ }
    const st = it.state || {};
    T = {
      toc,
      frac: () => { const i = curPage(); return Math.min(1, (i + pageFrac(i)) / n); },
      to: f => { const x = Math.max(0, Math.min(1, f)) * n, i = Math.min(n - 1, Math.floor(x)); goPage(i, x - i); },
      step: d => { main.scrollBy({ top: d * main.clientHeight * 0.9, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); },
      where: () => `Страница ${curPage() + 1} из ${n}`,
      save: () => { const i = curPage(), f = T.frac(); setState(it, { page: i + 1, pages: n, pf: Math.round(pageFrac(i) * 1000) / 1000, pct: f, done: i === n - 1 && f > 0.98 || !!it.state?.done && i === n - 1 }, 5000); },
      mark: () => { const i = curPage(); return { page: i + 1, pf: pageFrac(i), label: `Страница ${i + 1}`, where: `${Math.floor(T.frac() * 100)}%` }; },
      goMark: m => goPage((m.page || 1) - 1, m.pf || 0),
      goToc: x => goPage(x.page),
      zoom: dz => { const f = T.frac(); zoom = Math.max(1, Math.min(3, zoom + dz * 0.25)); const el = $('#lbPdf'); el.style.width = zoom * 100 + '%'; el.style.maxWidth = zoom > 1 ? 'none' : ''; redraw(); requestAnimationFrame(() => T.to(f)); },
      destroy: () => { io.disconnect(); gen++; doc.destroy(); },
    };
    for (const x of toc) x.cur = false;
    main.addEventListener('scroll', readerMoved, { passive: true });
    let rw = main.clientWidth;
    new ResizeObserver(() => { if (Math.abs(main.clientWidth - rw) > 20 && T) { rw = main.clientWidth; const f = T.frac(); redraw(); requestAnimationFrame(() => T?.to(f)); } }).observe(main);
    requestAnimationFrame(() => { if (st.page) goPage(st.page - 1, st.pf || 0); readerMoved(); main.focus({ preventScroll: true }); });
  }

  /* ----- EPUB, FB2, TXT: главы своей вёрсткой ----- */
  async function openText(blob, kind) {
    const it = R.item, buf = await blob.arrayBuffer();
    const book = kind === 'epub' ? await epubBook(buf) : kind === 'fb2' ? fb2Book(new Uint8Array(buf)) : txtBook(new Uint8Array(buf));
    if (R?.item !== it) { book.destroy?.(); return; }
    if (!book.chapters.length) throw Error('в книге не нашлось текста');
    const main = $('#lbRMain'), total = book.chapters.reduce((s, c) => s + c.len, 0) || 1;
    const before = []; let acc = 0; for (const c of book.chapters) { before.push(acc); acc += c.len; }
    let ch = -1, busy = 0;
    const chFrac = () => { const max = main.scrollHeight - main.clientHeight; return max > 0 ? Math.max(0, Math.min(1, main.scrollTop / max)) : 0; };
    async function show(i, f = 0, anchor = null) {
      i = Math.max(0, Math.min(book.chapters.length - 1, i));
      const t = ++busy;
      if (i !== ch) {
        const c = book.chapters[i], body = await c.html();
        if (t !== busy || R?.item !== it) return;
        main.innerHTML = `<article class="lb-text" lang="${esc(book.lang || '')}">${body}</article>
          <nav class="lb-ch-nav" aria-label="Главы">${i > 0 ? `<button class="btn" type="button" data-lib="chapter" data-c="${i - 1}">${ico('left')} ${esc(short(book.chapters[i - 1].title))}</button>` : '<span></span>'}
          ${i < book.chapters.length - 1 ? `<button class="btn btn-gold" type="button" data-lib="chapter" data-c="${i + 1}">${esc(short(book.chapters[i + 1].title))} ${ico('right')}</button>` : `<span class="small muted">Конец книги</span>`}</nav>`;
        ch = i;
      }
      requestAnimationFrame(() => {
        const a = anchor && main.querySelector('#' + CSS.escape('lbx-' + anchor));
        if (a) a.scrollIntoView({ block: 'start' }); else main.scrollTop = f * (main.scrollHeight - main.clientHeight);
        readerMoved();
      });
    }
    const short = s => (s.length > 32 ? s.slice(0, 30) + '…' : s);
    const frac = () => ch < 0 ? 0 : Math.min(1, (before[ch] + chFrac() * book.chapters[ch].len) / total);
    const firstVisible = () => { const top = main.getBoundingClientRect().top; for (const p of main.querySelectorAll('.lb-text p, .lb-text h1, .lb-text h2, .lb-text h3, .lb-text li')) { const r = p.getBoundingClientRect(); if (r.bottom > top + 10 && p.textContent.trim()) return p.textContent.trim(); } return ''; };
    const st = it.state || {};
    T = {
      toc: book.toc,
      frac,
      to: f => { f = Math.max(0, Math.min(1, f)) * total; let i = 0; while (i < book.chapters.length - 1 && before[i + 1] <= f) i++; show(i, (f - before[i]) / (book.chapters[i].len || 1)); },
      step: d => {
        const max = main.scrollHeight - main.clientHeight;
        if (d > 0 && main.scrollTop >= max - 4) { if (ch < book.chapters.length - 1) show(ch + 1, 0); return; }
        if (d < 0 && main.scrollTop <= 4) { if (ch > 0) show(ch - 1, 1); return; }
        main.scrollBy({ top: d * (main.clientHeight - 60), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      },
      where: () => ch < 0 ? '' : `${book.chapters[ch].title}${book.chapters.length > 1 ? ` · глава ${ch + 1} из ${book.chapters.length}` : ''}`,
      save: () => { if (ch < 0) return; const f = frac(); setState(it, { ch, f: Math.round(chFrac() * 10000) / 10000, chs: book.chapters.length, pct: f, done: f > 0.995 || (!!it.state?.done && f > 0.98) }, 5000); },
      mark: () => ({ ch, f: chFrac(), label: (firstVisible() || book.chapters[ch].title).slice(0, 90), where: `${book.chapters[ch].title} · ${Math.floor(frac() * 100)}%` }),
      goMark: m => show(m.ch || 0, m.f || 0),
      goToc: x => show(x.ch, 0, x.anchor || null),
      go: (i, anchor) => show(i, 0, anchor),
      chapter: i => show(i, 0),
      destroy: () => book.destroy?.(),
    };
    Object.defineProperty(T, 'toc', { get: () => book.toc.map(x => ({ ...x, cur: x.ch === ch })) });
    main.addEventListener('scroll', readerMoved, { passive: true });
    await show(st.ch && st.ch < book.chapters.length ? st.ch : 0, st.ch !== undefined ? st.f || 0 : 0);
    main.focus({ preventScroll: true });
  }

  /* белый список: из файла книги на страницу попадают только эти теги и атрибуты */
  const KEEP = new Set(['p', 'div', 'span', 'section', 'article', 'aside', 'header', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'em', 'i', 'strong', 'b', 'u', 's', 'sub', 'sup', 'small', 'br', 'hr',
    'blockquote', 'q', 'cite', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'pre', 'code', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'figure', 'figcaption', 'img', 'a', 'abbr', 'del', 'ins', 'mark', 'center', 'big', 'font']);
  const DROP = new Set(['script', 'style', 'link', 'meta', 'head', 'title', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea', 'video', 'audio', 'canvas', 'noscript', 'template', 'math']);
  /* src → адрес картинки (blob:), href → {ch, anchor} | внешняя ссылка */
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

  /* zip без библиотек: центральный каталог + DecompressionStream('deflate-raw') */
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

  /* FB2: секции первого body — главы, сноски (body name="notes") — последняя глава */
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
  /* TXT: главы по строкам «Глава…», «Часть…», «Chapter…»; если их нет — части по ~30 тысяч знаков */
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

  /* ---------- плеер аудиокниг ---------- */
  const A = { item: null, el: null, track: 0, seek: null, sleep: 0, sleepEnd: 0, sleepT: 0, savedAt: 0, retry: 0, blobUrl: null, loading: false };
  function audioEl() {
    if (A.el) return A.el;
    const a = A.el = document.createElement('audio'); a.preload = 'auto'; a.hidden = true; document.body.appendChild(a);
    a.addEventListener('loadedmetadata', () => { if (A.seek !== null) { try { a.currentTime = Math.min(A.seek, Math.max(0, (a.duration || A.seek + 1) - 1)); } catch (e) { /* */ } A.seek = null; } A.retry = 0; paintPlayer(); });
    a.addEventListener('timeupdate', () => { tick(); if (Date.now() - A.savedAt > 15000) saveAudio(false); });
    a.addEventListener('play', () => { paintPlayer(); session(); });
    a.addEventListener('pause', () => { paintPlayer(); saveAudio(true); });
    a.addEventListener('ratechange', () => paintPlayer());
    a.addEventListener('waiting', () => paintPlayer());
    a.addEventListener('playing', () => paintPlayer());
    a.addEventListener('ended', () => {
      if (A.sleep === -1) { setSleep(0); saveAudio(true); paintPlayer(); return; }
      if (A.track < A.item.files.length - 1) loadTrack(A.track + 1, 0, true);
      else { setState(A.item, { track: A.track, time: a.duration || 0, done: true }, 0); toast(`«${A.item.title}» прослушана до конца.`, 'check'); paintPlayer(); paint(); }
    });
    a.addEventListener('error', async () => {
      if (!A.item || !a.getAttribute('src')) return;
      // ссылка устарела или пропала связь: новая ссылка и продолжить с того же места
      if (A.retry++ < 2) { const f = A.item.files[A.track]; links.delete(f.id); const t = A.seek ?? a.currentTime ?? 0, play = !a.paused || A.wantPlay; await sleepMs(800); loadTrack(A.track, t, play); }
      else { A.loading = false; paintPlayer(); toast('Аудио не загрузилось. Проверь интернет и нажми «Играть» ещё раз.'); A.retry = 0; }
    });
    return a;
  }
  async function loadTrack(k, time = 0, play = true) {
    const it = A.item, a = audioEl(), f = it.files[k];
    A.track = k; A.seek = time; A.loading = true; A.wantPlay = play; paintPlayer();
    let src;
    try {
      if (local.has(f.id)) { const b = await idbGet(fileKey(f)); if (b) { if (A.blobUrl) URL.revokeObjectURL(A.blobUrl); A.blobUrl = src = URL.createObjectURL(b); } else local.delete(f.id); }
      if (!src) src = await link(f);
    } catch (e) { A.loading = false; paintPlayer(); toast(e.message); return; }
    if (A.item !== it || A.track !== k) return;
    a.defaultPlaybackRate = it.state?.rate || 1; a.src = src; a.playbackRate = it.state?.rate || 1; a.preservesPitch = true;
    A.loading = false;
    if (play) a.play().catch(() => paintPlayer());
    setState(it, { track: k, time }, 6000);
    paintPlayer(); session();
  }
  function openPlayer(it, show = true) {
    if (A.item?.id !== it.id) {
      if (A.item) { saveAudio(true); A.el?.pause(); }
      A.item = it; A.retry = 0; setSleep(0);
      const s = it.state || {}, k = Math.min(s.track || 0, it.files.length - 1), done = s.done && k === it.files.length - 1;
      loadTrack(done ? 0 : k, done ? 0 : Math.max(0, (s.time || 0) - 2), true);
      if (done) setState(it, { done: false, track: 0, time: 0 }, 6000);
    } else if (A.el?.paused) A.el.play().catch(() => {});
    if (show) { const d = dialog('lbPlayer', 'sheet narrow lb-player'); paintPlayer(true); if (!d.open) d.showModal(); }
    paintMini();
  }
  function saveAudio(force = false) {
    if (!A.item || !A.el || A.loading) return;
    A.savedAt = Date.now();
    const a = A.el, t = A.seek ?? a.currentTime ?? 0;
    setState(A.item, { track: A.track, time: Math.round(t * 10) / 10, rate: a.playbackRate || 1 }, force ? 800 : 6000);
  }
  function stopAudio() {
    if (!A.item) return;
    saveAudio(true); flush();
    A.el?.pause(); A.el?.removeAttribute('src'); A.el?.load();
    if (A.blobUrl) { URL.revokeObjectURL(A.blobUrl); A.blobUrl = null; }
    A.item = null; setSleep(0);
    $('#lbPlayer')?.close();
    try { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; } catch (e) { /* */ }
    paintMini(); paint();
  }
  const playing = () => !!(A.el && !A.el.paused);
  function toggle() { const a = A.el; if (!a || !A.item) return; if (a.paused) { if (!a.getAttribute('src')) loadTrack(A.track, A.seek ?? 0, true); else a.play().catch(() => {}); } else a.pause(); }
  function jump(sec) {
    const a = A.el; if (!a || !A.item) return;
    const t = (a.currentTime || 0) + sec, dur = a.duration || A.item.files[A.track].seconds || 0;
    if (t < 0 && A.track > 0) { loadTrack(A.track - 1, Math.max(0, (A.item.files[A.track - 1].seconds || 0) + t), playing()); return; }
    if (dur && t > dur - 0.5 && A.track < A.item.files.length - 1) { loadTrack(A.track + 1, 0, playing()); return; }
    a.currentTime = Math.max(0, dur ? Math.min(dur - 0.3, t) : t); saveAudio(false); tick();
  }
  function setRate(r) { const a = A.el; if (!a || !A.item) return; a.defaultPlaybackRate = r; a.playbackRate = r; saveAudio(false); paintPlayer(); }
  function setSleep(m) {
    clearInterval(A.sleepT); A.sleep = m; A.sleepEnd = m > 0 ? Date.now() + m * 60000 : 0;
    if (A.el) A.el.volume = 1;
    if (m > 0) A.sleepT = setInterval(() => {
      const left = A.sleepEnd - Date.now();
      if (left <= 0) { clearInterval(A.sleepT); fadeOut(); return; }
      const b = $('#lbSleepBtn small'); if (b) b.textContent = clock(left / 1000);
    }, 1000);
    paintPlayer();
  }
  function fadeOut() {
    const a = A.el; if (!a) return; let v = 1;
    const t = setInterval(() => { v -= 0.1; if (v <= 0) { clearInterval(t); a.pause(); a.volume = 1; A.sleep = 0; paintPlayer(); } else a.volume = v; }, 400);
  }
  function tick() {
    if (!A.item || !A.el) return;
    const a = A.el, t = A.seek ?? a.currentTime ?? 0, dur = a.duration || A.item.files[A.track]?.seconds || 0;
    const s = $('#lbPSeek'); if (s && document.activeElement !== s) { s.max = Math.max(1, Math.round(dur)); s.value = Math.round(t); s.style.setProperty('--p', dur ? (t / dur * 100).toFixed(2) + '%' : '0%'); }
    const c = $('#lbPCur'); if (c) c.textContent = clock(t);
    const l = $('#lbPLeft'); if (l) l.textContent = '−' + clock(Math.max(0, dur - t));
    const m = $('#lbMiniBar'); if (m) m.style.width = (dur ? t / dur * 100 : 0).toFixed(2) + '%';
    const tot = $('#lbPTotal'); if (tot && A.item.seconds) { let done = 0; for (let k = 0; k < A.track; k++) done += A.item.files[k].seconds || 0; tot.textContent = `Осталось ${longTime(Math.max(0, (A.item.seconds - done - t) / (a.playbackRate || 1)))} · ${Math.floor(Math.min(1, (done + t) / A.item.seconds) * 100)}%`; }
    try { if (dur && navigator.mediaSession?.setPositionState) navigator.mediaSession.setPositionState({ duration: dur, playbackRate: a.playbackRate || 1, position: Math.min(t, dur) }); } catch (e) { /* */ }
  }
  const trackName = (it, k) => stem(it.files[k]?.name || '') || `Глава ${k + 1}`;
  function paintPlayer(full = false) {
    paintMini();
    const d = $('#lbPlayer'), it = A.item; if (!d || !it) return;
    const a = audioEl(), rate = a.playbackRate || 1, marks = it.state?.marks || [], wait = A.loading || (a.readyState < 2 && !a.paused);
    if (!full && d.open && d.dataset.id === String(it.id)) {
      const pp = $('#lbPPlay'); if (pp) { pp.innerHTML = playing() ? SVG.pause : SVG.play; pp.setAttribute('aria-label', playing() ? 'Пауза' : 'Играть'); pp.classList.toggle('wait', wait); }
      const tr = $('#lbPTrack'); if (tr) tr.textContent = it.files.length > 1 ? `Глава ${A.track + 1} из ${it.files.length} · ${trackName(it, A.track)}` : trackName(it, A.track);
      const rb = $('#lbRateBtn'); if (rb) rb.textContent = `${String(rate).replace('.', ',')}×`;
      const sb = $('#lbSleepBtn'); if (sb) { sb.classList.toggle('on', !!A.sleep); sb.querySelector('small').textContent = A.sleep === -1 ? 'конец главы' : A.sleep ? clock((A.sleepEnd - Date.now()) / 1000) : 'сон'; }
      d.querySelectorAll('[data-lib="track"]').forEach(b => b.toggleAttribute('aria-current', Number(b.dataset.k) === A.track));
      tick(); return;
    }
    d.dataset.id = it.id;
    d.innerHTML = `<div class="sheet-head"><div class="t"><span class="eyebrow">${SVG.phones} Аудиокнига</span><h2 id="lbPlayerT">${esc(it.title)}</h2>${it.author ? `<span class="small muted">${esc(it.author)}</span>` : ''}</div>
        <button class="icon-btn" type="button" data-lib="pclose" aria-label="Свернуть плеер">${SVG.expand.replace('m6 15 6-6 6 6', 'm6 9 6 6 6-6')}</button></div>
      <div class="sheet-body lb-p">
        <div class="lb-p-top">${coverHtml(it, true)}<div class="lb-p-now"><b id="lbPTrack">${esc(it.files.length > 1 ? `Глава ${A.track + 1} из ${it.files.length} · ${trackName(it, A.track)}` : trackName(it, A.track))}</b><small class="muted" id="lbPTotal"></small></div></div>
        <div class="lb-seek"><input type="range" id="lbPSeek" min="0" max="1" value="0" step="1" aria-label="Место в главе"><div class="lb-seek-t num"><span id="lbPCur">0:00</span><span id="lbPLeft">−0:00</span></div></div>
        <div class="lb-ctl">
          <button class="icon-btn" type="button" data-lib="ptrack" data-d="-1" aria-label="Предыдущая глава"${it.files.length > 1 ? '' : ' hidden'}>${SVG.prev}</button>
          <button class="lb-jump" type="button" data-lib="jump" data-s="-15" aria-label="Назад на 15 секунд">${SVG.back}<small>15</small></button>
          <button class="lb-play${wait ? ' wait' : ''}" type="button" id="lbPPlay" data-lib="toggle" aria-label="${playing() ? 'Пауза' : 'Играть'}">${playing() ? SVG.pause : SVG.play}</button>
          <button class="lb-jump" type="button" data-lib="jump" data-s="30" aria-label="Вперёд на 30 секунд">${SVG.fwd}<small>30</small></button>
          <button class="icon-btn" type="button" data-lib="ptrack" data-d="1" aria-label="Следующая глава"${it.files.length > 1 ? '' : ' hidden'}>${SVG.next}</button>
        </div>
        <div class="lb-opts">
          <button class="btn btn-sm" type="button" id="lbRateBtn" data-lib="rate" aria-label="Скорость">${String(rate).replace('.', ',')}×</button>
          <button class="btn btn-sm${A.sleep ? ' on' : ''}" type="button" id="lbSleepBtn" data-lib="sleep" aria-label="Таймер сна">${SVG.sleep}<small>${A.sleep === -1 ? 'конец главы' : A.sleep ? clock((A.sleepEnd - Date.now()) / 1000) : 'сон'}</small></button>
          <button class="btn btn-sm" type="button" data-lib="amark" aria-label="Добавить закладку">${SVG.mark}<small>закладка</small></button>
        </div>
        ${marks.length ? `<div class="block"><h3>${SVG.mark} Закладки</h3><ul class="lb-marks">${marks.map((m, i) => `<li><button type="button" data-lib="agomark" data-i="${i}"><b>${esc(m.label || 'Закладка')}</b><small>${esc(m.where || '')}</small></button><button class="icon-btn" type="button" data-lib="aunmark" data-i="${i}" aria-label="Удалить закладку">${SVG.trash}</button></li>`).join('')}</ul></div>` : ''}
        ${it.files.length > 1 ? `<div class="block"><h3>${ico('list')} Главы</h3><ol class="lb-tracks">${it.files.map((f, k) => `<li><button type="button" data-lib="track" data-k="${k}"${k === A.track ? ' aria-current="true"' : ''}><span class="num">${k + 1}</span><span>${esc(trackName(it, k))}</span><small class="num muted">${f.seconds ? clock(f.seconds) : ''}</small></button></li>`).join('')}</ol></div>` : ''}
      </div>
      <div class="sheet-foot"><button class="btn btn-sm" type="button" data-lib="stop">${ico('x')} Закрыть аудиокнигу</button><span class="spacer"></span><button class="btn btn-sm" type="button" data-lib="edit" data-id="${it.id}">${SVG.dots} Ещё</button></div>`;
    tick();
    if (full) requestAnimationFrame(() => d.querySelector('[data-lib="track"][aria-current]')?.scrollIntoView({ block: 'nearest' }));
  }
  function paintMini() {
    let m = $('#lbMini');
    const it = A.item;
    if (!it || R) { if (m) m.hidden = true; document.body.classList.remove('lb-has-mini'); return; }
    if (!m) { m = document.createElement('div'); m.id = 'lbMini'; m.className = 'lb-mini'; m.setAttribute('role', 'region'); m.setAttribute('aria-label', 'Аудиокнига'); document.body.appendChild(m); }
    m.hidden = false; document.body.classList.add('lb-has-mini');
    const fab = $('.focus-fab'); m.classList.toggle('fab-left', !!fab?.classList.contains('left')); m.classList.toggle('no-fab', !fab || fab.hidden);
    const dock = $('.dock'); m.style.setProperty('--lb-dock', (dock && getComputedStyle(dock).display !== 'none' ? dock.getBoundingClientRect().height : 0) + 'px');
    const label = it.files.length > 1 ? `Глава ${A.track + 1} · ${trackName(it, A.track)}` : it.author || trackName(it, A.track);
    m.innerHTML = `<button class="lb-mini-main" type="button" data-lib="popen" aria-label="Открыть плеер: ${esc(it.title)}">${coverHtml(it)}<span class="lb-mini-t"><b>${esc(it.title)}</b><small>${esc(label)}</small></span></button>
      <button class="lb-mini-btn" type="button" data-lib="jump" data-s="-15" aria-label="Назад на 15 секунд">${SVG.back}</button>
      <button class="lb-mini-btn main${A.loading ? ' wait' : ''}" type="button" data-lib="toggle" aria-label="${playing() ? 'Пауза' : 'Играть'}">${playing() ? SVG.pause : SVG.play}</button>
      <button class="lb-mini-btn" type="button" data-lib="stop" aria-label="Закрыть аудиокнигу">${ico('x')}</button>
      <span class="lb-mini-p" aria-hidden="true"><span id="lbMiniBar"></span></span>`;
    tick();
  }
  function session() {
    const ms = navigator.mediaSession, it = A.item; if (!ms || !it) return;
    try {
      ms.metadata = new MediaMetadata({ title: it.files.length > 1 ? `${trackName(it, A.track)}` : it.title, artist: it.author || 'StepL', album: it.title, artwork: [{ src: new URL('icons/stepl-512.png', location.href).href, sizes: '512x512', type: 'image/png' }] });
      ms.playbackState = playing() ? 'playing' : 'paused';
      const h = { play: () => A.el?.play(), pause: () => A.el?.pause(), seekbackward: e => jump(-(e?.seekOffset || 15)), seekforward: e => jump(e?.seekOffset || 30),
        previoustrack: it.files.length > 1 ? () => A.track > 0 && loadTrack(A.track - 1, 0, true) : null, nexttrack: it.files.length > 1 ? () => A.track < it.files.length - 1 && loadTrack(A.track + 1, 0, true) : null,
        seekto: e => { if (A.el && Number.isFinite(e.seekTime)) { A.el.currentTime = e.seekTime; tick(); } } };
      for (const [k, f] of Object.entries(h)) { try { ms.setActionHandler(k, f); } catch (e) { /* не поддерживается */ } }
    } catch (e) { /* */ }
  }
  function addAudioMark() {
    const it = A.item, a = A.el; if (!it || !a) return;
    const t = A.seek ?? a.currentTime ?? 0, marks = [...(it.state?.marks || [])];
    marks.unshift({ track: A.track, time: Math.round(t * 10) / 10, label: `${it.files.length > 1 ? `Глава ${A.track + 1} · ` : ''}${clock(t)}`, where: trackName(it, A.track), at: Date.now() });
    if (marks.length > 200) marks.length = 200;
    setState(it, { marks }, 1500); toast('Закладка добавлена.', 'check'); paintPlayer(true);
  }

  /* ---------- клики, поля, клавиши, перетаскивание ---------- */
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-lib]'); if (!b || b.disabled || !cfg) return;
    const act = b.dataset.lib, it = b.dataset.id ? byId(b.dataset.id) : null;
    if (act === 'go') e.preventDefault();
    switch (act) {
      case 'add': openAdd(); break;
      case 'create': create(); break;
      case 'reload': L.err = ''; load(); paint(); break;
      case 'reset': F.kind = 'all'; F.course = 'all'; F.q = ''; cfg.rerender(); break;
      case 'kind': F.kind = b.dataset.k; paint(); break;
      case 'open': openItem(b.dataset.id); break;
      case 'edit': if (it) openEdit(it); break;
      case 'save': if (it) saveEdit(it); break;
      case 'delete': if (it) remove(it); break;
      case 'cancel': if (it) remove(it); break;
      case 'resume': if (it) resume(it); break;
      case 'download': download(b.dataset.file); break;
      case 'offline': if (it) makeOffline(it); break;
      case 'unoffline': if (it) dropOffline(it); break;
      // читалка
      case 'close': closeReader(); break;
      case 'panel': panel(b.dataset.p); break;
      case 'mark': addMark(); break;
      case 'toc': { const x = T?.toc?.[Number(b.dataset.i)]; if (x) { T.goToc(x); if (matchMedia('(max-width: 760px)').matches) $('#lbRPanel').hidden = true; } break; }
      case 'gomark': { const m = R?.item?.state?.marks?.[Number(b.dataset.i)]; if (m && T) { T.goMark(m); if (matchMedia('(max-width: 760px)').matches) $('#lbRPanel').hidden = true; } break; }
      case 'unmark': { const st = R?.item?.state; if (st?.marks) { const marks = st.marks.filter((_, i) => i !== Number(b.dataset.i)); setState(R.item, { marks }, 1500); $('#lbRPanel').hidden = true; panel('toc'); } break; }
      case 'step': T?.step(Number(b.dataset.s)); break;
      case 'chapter': T?.chapter(Number(b.dataset.c)); break;
      case 'go': T?.go?.(Number(b.dataset.c), b.dataset.a || null); break;
      case 'zoom': T?.zoom?.(Number(b.dataset.z)); break;
      case 'fs': setFont({ fs: RP.fs + Number(b.dataset.d) }); break;
      case 'ff': setFont({ ff: b.dataset.v }); break;
      // плеер
      case 'popen': if (A.item) openPlayer(A.item); break;
      case 'pclose': $('#lbPlayer')?.close(); break;
      case 'toggle': toggle(); break;
      case 'jump': jump(Number(b.dataset.s)); break;
      case 'ptrack': { const k = A.track + Number(b.dataset.d); if (A.item && k >= 0 && k < A.item.files.length) loadTrack(k, 0, true); break; }
      case 'track': if (A.item) loadTrack(Number(b.dataset.k), 0, true); break;
      case 'rate': { const r = A.el?.playbackRate || 1, i = RATES.findIndex(x => Math.abs(x - r) < 0.01); setRate(RATES[(i + 1) % RATES.length]); break; }
      case 'sleep': { const i = SLEEP.indexOf(A.sleep); setSleep(SLEEP[(i + 1) % SLEEP.length]); toast(A.sleep === -1 ? 'Остановлю в конце главы.' : A.sleep ? `Остановлю через ${A.sleep} мин.` : 'Таймер сна выключен.'); break; }
      case 'amark': addAudioMark(); break;
      case 'agomark': { const m = A.item?.state?.marks?.[Number(b.dataset.i)]; if (m) { if (m.track === A.track && A.el) { A.el.currentTime = m.time; tick(); } else loadTrack(m.track, m.time, true); } break; }
      case 'aunmark': { const st = A.item?.state; if (st?.marks) { setState(A.item, { marks: st.marks.filter((_, i) => i !== Number(b.dataset.i)) }, 1500); paintPlayer(true); } break; }
      case 'stop': stopAudio(); break;
    }
  });
  document.addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'lbQ') { F.q = t.value; const g = $('#lbGrid'); if (g) g.innerHTML = gridHtml(); }
    else if (t.id === 'lbTitle' && draft) { draft.title = t.value; draft.touched.title = true; }
    else if (t.id === 'lbAuthor' && draft) { draft.author = t.value; draft.touched.author = true; }
    else if (t.id === 'lbRSlider' && T) { const f = t.value / 1000; const p = $('#lbRPct'); if (p) p.textContent = Math.floor(f * 100) + '%'; clearTimeout(t._t); t._t = setTimeout(() => T?.to(f), 120); }
    else if (t.id === 'lbPSeek' && A.el) { t.style.setProperty('--p', (t.value / (t.max || 1) * 100).toFixed(2) + '%'); const c = $('#lbPCur'); if (c) c.textContent = clock(t.value); }
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'lbCourse') { F.course = t.value; paint(); }
    else if (t.id === 'lbCourseNew' && draft) draft.course = t.value;
    else if (t.id === 'lbFiles' && t.files?.length) take(t.files);
    else if (t.id === 'lbPSeek' && A.el) { A.el.currentTime = Number(t.value); t.blur(); saveAudio(false); tick(); }
  });
  document.addEventListener('keydown', e => {
    if (R?.d?.open && !e.target.closest?.('input,select,textarea,button,a')) {
      if (['ArrowRight', 'PageDown', ' '].includes(e.key) && !(e.key === ' ' && e.shiftKey)) { e.preventDefault(); T?.step(1); }
      else if (['ArrowLeft', 'PageUp'].includes(e.key) || (e.key === ' ' && e.shiftKey)) { e.preventDefault(); T?.step(-1); }
      return;
    }
    if ($('#lbPlayer')?.open && !e.target.closest?.('input,select,textarea,button')) {
      if (e.key === ' ') { e.preventDefault(); toggle(); } else if (e.key === 'ArrowLeft') { e.preventDefault(); jump(-15); } else if (e.key === 'ArrowRight') { e.preventDefault(); jump(30); }
    }
  });
  document.addEventListener('cancel', e => { if (e.target.id === 'lbReader') { e.preventDefault(); closeReader(); } }, true);
  document.addEventListener('close', e => { if (e.target.id === 'lbAdd') draft = null; if (e.target.id === 'lbEdit') editing = null; }, true);
  // файлы, брошенные на страницу библиотеки или в окно добавления
  const dropOk = e => cfg && online() && [...(e.dataTransfer?.types || [])].includes('Files') && (cfg.view() === 'books' || $('#lbAdd')?.open) && !R;
  document.addEventListener('dragover', e => { if (!dropOk(e)) return; e.preventDefault(); document.body.classList.add('lb-dragging'); });
  document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('lb-dragging'); });
  document.addEventListener('drop', e => { document.body.classList.remove('lb-dragging'); if (!dropOk(e)) return; e.preventDefault(); const fs = e.dataTransfer.files; if (!fs?.length) return; if ($('#lbAdd')?.open && draft) take(fs); else openAdd(fs); });
  addEventListener('resize', () => { if (A.item) paintMini(); });

  /* ---------- стили: на переменных сайта, светлая и тёмная темы ---------- */
  const CSSTEXT = `
.lb-hide{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}
.lb-page{display:grid;gap:18px}
.lb-bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.lb-search{flex:1 1 220px}
.lb-n{font:600 12px/1 var(--font-mono);opacity:.7}
.lb-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:14px}
.lb-item{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:16px;align-items:start;padding:16px;border-radius:22px;background:var(--surface);min-height:160px}
.lb-skel{background:linear-gradient(90deg,var(--surface) 0,var(--surface-2) 50%,var(--surface) 100%);background-size:200% 100%;animation:lbSkel 1.2s linear infinite}
@keyframes lbSkel{to{background-position:-200% 0}}
.lb-open{padding:0;border:0;background:none;border-radius:12px;cursor:pointer}
.lb-open:disabled{cursor:default;opacity:.55}
.lb-cover{--lh:210;position:relative;display:flex;flex-direction:column;justify-content:space-between;width:92px;height:128px;padding:10px 9px;border-radius:8px 12px 12px 8px;color:#fff;overflow:hidden;text-align:left;
  background:linear-gradient(160deg,hsl(var(--lh) 32% 38%),hsl(calc(var(--lh) + 30) 38% 20%));box-shadow:inset 4px 0 0 rgba(255,255,255,.14),0 6px 18px rgba(0,0,0,.16)}
.lb-cover.audio{width:112px;height:112px;border-radius:14px;box-shadow:0 6px 18px rgba(0,0,0,.16)}
.lb-cover.big{width:132px;height:132px}
.lb-cover:not(.audio).big{width:110px;height:152px}
.lb-cover-ico .i{width:22px;height:22px;opacity:.85}
.lb-cover-t{font:650 12px/1.25 var(--font-display);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.lb-cover.audio .lb-cover-t{-webkit-line-clamp:2}
.lb-fmt{position:absolute;right:7px;top:8px;font:700 9.5px/1 var(--font-mono);letter-spacing:.06em;padding:3px 5px;border-radius:5px;background:rgba(0,0,0,.28)}
.lb-info{display:grid;gap:5px;min-width:0;align-content:start}
.lb-title{font:650 16.5px/1.3 var(--font-display);letter-spacing:-.01em;overflow-wrap:anywhere}
.lb-author{font-size:14px;color:var(--ink-2)}
.lb-meta{font-size:12.5px;color:var(--muted)}
.lb-st-box{margin-top:6px}
.lb-st{display:grid;gap:7px;justify-items:start}
.lb-st .meter{height:6px;width:100%}
.lb-st .small{display:inline-flex;align-items:center;gap:5px}
.lb-st .small .i{width:15px;height:15px}
.lb-warn{color:var(--warn)}
.lb-tags{display:flex;flex-wrap:wrap;gap:6px}
.lb-chip{font-size:12px;padding:3px 9px}
.lb-chip .i{width:13px;height:13px}
.lb-more{width:36px;height:36px;border:0;background:transparent;color:var(--muted)}
.lb-more:hover{background:var(--btn2)}
.lb-space{display:grid;gap:6px;max-width:360px}
.lb-space .meter{height:6px}
.lb-full-m span{background:var(--warn)!important}
.lb-drop,.lb-pick{display:grid;justify-items:center;gap:8px;text-align:center;padding:34px 22px;border-radius:22px;border:1.5px dashed var(--line-2);background:transparent;color:var(--ink);cursor:pointer;width:100%;font:inherit}
.lb-drop:hover,.lb-pick:hover,.lb-dragging .lb-drop,.lb-dragging .lb-pick{border-color:var(--ink);background:var(--surface)}
.lb-drop-ico{display:grid;place-items:center;width:46px;height:46px;border-radius:50%;background:var(--btn2)}
.lb-drop .small,.lb-pick .small{max-width:52ch}
.lb-pick:focus-within{outline:2px solid var(--ink);outline-offset:2px}
.lb-files{margin:0;padding:0 0 0 22px;display:grid;gap:4px;max-height:220px;overflow:auto;font-size:14px}
.lb-files li{padding-left:4px}
.lb-files li span{overflow-wrap:anywhere}
.lb-files small{margin-left:8px}
.lb-form{gap:12px}
.lb-dl{list-style:none;margin:0;padding:0;display:grid;gap:6px;max-height:240px;overflow:auto}
.lb-dl li{display:flex;gap:10px;align-items:center;justify-content:space-between;font-size:14px}
.lb-dl li span{overflow-wrap:anywhere}
.lb-danger{color:var(--bad)}
.lb-danger .i{width:16px;height:16px}
/* на «Моих курсах» */
.lb-home{display:grid;gap:16px;margin-top:34px}
.lb-home-head{display:flex;flex-wrap:wrap;gap:12px;align-items:end;justify-content:space-between}
.lb-row{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:14px}
.lb-mini-tile{display:grid;grid-template-columns:auto minmax(0,1fr);gap:14px;align-items:center;padding:14px;border-radius:20px;border:0;background:var(--surface);text-align:left;font:inherit;color:var(--ink);cursor:pointer;min-height:104px}
.lb-mini-tile:hover{background:var(--surface-2)}
.lb-mini-tile:disabled{cursor:default}
.lb-mini-tile .lb-cover{width:58px;height:80px;padding:7px 6px}
.lb-mini-tile .lb-cover.audio{width:72px;height:72px}
.lb-mini-tile .lb-cover-t{font-size:9px;-webkit-line-clamp:2}
.lb-mini-tile .lb-fmt{font-size:8px;right:4px;top:5px}
.lb-mini-tile .lb-cover-ico .i{width:16px;height:16px}
.lb-mt{display:grid;gap:3px;min-width:0}
.lb-mt b{font-size:15px;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.lb-mt small{font-size:12.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lb-mt .meter{height:5px;margin-top:4px}
.small-drop{padding:22px}
/* читалка */
dialog.lb-full{width:100vw;height:100vh;height:100dvh;max-width:100vw;max-height:100dvh;margin:0;padding:0;border:0;border-radius:0;background:var(--bg);color:var(--ink);overflow:hidden}
dialog.lb-full[open]{display:flex;flex-direction:column}
.lb-reading body{overflow:hidden}
.lb-r-top{display:flex;align-items:center;gap:8px;padding:calc(8px + env(safe-area-inset-top,0px)) max(12px,env(safe-area-inset-right,0px)) 8px max(12px,env(safe-area-inset-left,0px));border-bottom:1px solid var(--line);background:var(--hud-bg,var(--surface));backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);flex:none}
.lb-r-top .icon-btn{border:0;background:transparent}
.lb-r-top .icon-btn:hover{background:var(--btn2)}
.lb-r-t{flex:1;min-width:0;display:grid}
.lb-r-t b{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lb-r-t small{font-size:12.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lb-r-main{position:relative;flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;outline:none;-webkit-overflow-scrolling:touch}
.lb-r-bottom{display:flex;align-items:center;gap:10px;padding:8px max(12px,env(safe-area-inset-right,0px)) calc(8px + env(safe-area-inset-bottom,0px)) max(12px,env(safe-area-inset-left,0px));border-top:1px solid var(--line);background:var(--hud-bg,var(--surface));flex:none}
.lb-r-bottom .icon-btn{border:0;background:transparent}
.lb-r-bottom input{flex:1;accent-color:var(--ink)}
.lb-r-pct{min-width:42px;text-align:right;font-size:13px;color:var(--muted)}
.lb-r-load{display:grid;place-items:center;align-content:center;gap:14px;height:100%;padding:24px;color:var(--muted);text-align:center}
.lb-spin{width:28px;height:28px;border-radius:50%;border:3px solid var(--line);border-top-color:var(--ink);animation:lbSpin .8s linear infinite}
@keyframes lbSpin{to{transform:rotate(360deg)}}
.lb-r-panel{position:absolute;z-index:2;top:calc(58px + env(safe-area-inset-top,0px));right:12px;width:min(380px,calc(100vw - 24px));max-height:calc(100dvh - 140px - env(safe-area-inset-top,0px));display:flex;flex-direction:column;border-radius:20px;background:var(--surface);box-shadow:var(--shadow-2);overflow:hidden}
.lb-r-panel[hidden]{display:none}
.lb-p-head{display:flex;align-items:center;justify-content:space-between;padding:10px 10px 10px 18px;border-bottom:1px solid var(--line)}
.lb-p-head .icon-btn{border:0;width:36px;height:36px}
.lb-p-body{overflow:auto;padding:10px 12px 16px;display:grid;gap:10px;align-content:start}
.lb-p-h{display:flex;align-items:center;gap:8px;font-size:15px;margin-top:8px}
.lb-p-h .i{width:16px;height:16px}
.lb-toc{list-style:none;margin:0;padding:0;display:grid;gap:2px}
.lb-toc button{width:100%;text-align:left;border:0;background:transparent;padding:8px 10px 8px calc(10px + var(--d,0) * 16px);border-radius:10px;font:inherit;font-size:14.5px;color:var(--ink);line-height:1.35}
.lb-toc button:hover{background:var(--btn2)}
.lb-toc button[aria-current]{background:var(--btn2);font-weight:650}
.lb-marks{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.lb-marks li{display:flex;gap:4px;align-items:center}
.lb-marks li>button:first-child{flex:1;min-width:0;display:grid;text-align:left;border:0;background:var(--surface-2);padding:8px 12px;border-radius:12px;font:inherit;color:var(--ink)}
.lb-marks li>button:first-child:hover{background:var(--btn2)}
.lb-marks b{font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lb-marks small{font-size:12px;color:var(--muted)}
.lb-marks .icon-btn{border:0;width:36px;height:36px;color:var(--muted)}
.lb-font-row{display:flex;align-items:center;justify-content:center;gap:18px}
.lb-font-row span{font-size:20px;font-weight:650;min-width:32px;text-align:center}
.lb-p-body .seg{justify-self:center}
.lb-serif{font-family:"PT Serif",Georgia,"Times New Roman",serif!important}
.lb-text{--lb-ff:"PT Serif",Georgia,"Times New Roman",serif;max-width:38em;margin:0 auto;padding:28px max(22px,env(safe-area-inset-left,0px)) 24px;font-family:var(--lb-ff);font-size:var(--lb-fs,19px);line-height:1.62;color:var(--ink);overflow-wrap:break-word;hyphens:auto}
.lb-sans .lb-text{--lb-ff:var(--font-body)}
.lb-text :is(h1,h2,h3,h4,h5,h6){font-family:var(--lb-ff);font-weight:700;letter-spacing:0;line-height:1.25;margin:1.4em 0 .7em;text-align:center;text-wrap:balance}
.lb-text h1{font-size:1.5em}.lb-text h2{font-size:1.32em}.lb-text h3{font-size:1.16em}.lb-text :is(h4,h5,h6){font-size:1.04em}
.lb-text p{margin:0 0 .35em;text-indent:1.4em}
.lb-text :is(h1,h2,h3,h4,h5,h6,hr,blockquote,.fb-subtitle)+p,.lb-text :is(li,td,th,blockquote,figure) p{text-indent:0}
.lb-text blockquote{margin:1em 0 1em 1.5em;padding:0;font-style:italic;color:var(--ink-2)}
.lb-text .fb-epigraph{margin-left:30%;font-size:.92em}
.lb-text .fb-author{text-align:right;font-style:normal;font-weight:600;text-indent:0}
.lb-text .fb-subtitle{text-align:center;font-weight:700;text-indent:0;margin:1em 0}
.lb-text .fb-poem{margin:1em 0 1em 2em}
.lb-text .fb-stanza{margin-bottom:.8em}
.lb-text .fb-v{text-indent:0;margin:0}
.lb-text img{display:block;max-width:100%;height:auto;margin:1em auto;border-radius:4px}
.lb-text .fb-cover{max-height:70vh}
.lb-text a{color:inherit}
.lb-text a[data-lib]{text-decoration:none;color:var(--now)}
.lb-text sup{line-height:0}
.lb-text table{border-collapse:collapse;margin:1em 0;font-size:.9em;max-width:100%;display:block;overflow-x:auto}
.lb-text :is(td,th){border:1px solid var(--line);padding:4px 8px}
.lb-text pre{white-space:pre-wrap;font-size:.85em;font-family:var(--font-mono)}
.lb-text hr{border:0;border-top:1px solid var(--line);margin:1.5em 20%}
.lb-ch-nav{max-width:38em;margin:0 auto;padding:10px 22px calc(48px + env(safe-area-inset-bottom,0px));display:flex;gap:10px;justify-content:space-between;align-items:center;flex-wrap:wrap}
.lb-ch-nav .btn{max-width:100%}
.lb-pdf{display:grid;gap:12px;padding:14px;width:100%;min-width:100%;box-sizing:border-box;margin:0 auto;max-width:1100px}
.lb-pg{position:relative;width:100%;background:#fff;border-radius:4px;box-shadow:0 1px 3px rgba(0,0,0,.15);overflow:hidden}
.lb-pg canvas{position:absolute;inset:0;width:100%;height:100%}
.lb-pg-n{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font:600 14px var(--font-mono);color:#999}
@media (max-width:560px){.hide-xs{display:none}.lb-pdf{padding:6px;gap:6px}}
/* плеер */
.lb-player .sheet-head h2{font-size:20px}
.lb-p{gap:18px}
.lb-p-top{display:flex;gap:16px;align-items:center}
.lb-p-now{display:grid;gap:4px;min-width:0}
.lb-p-now b{font-size:15.5px;line-height:1.35;overflow-wrap:anywhere}
.lb-seek{display:grid;gap:4px}
.lb-seek input{width:100%;accent-color:var(--ink)}
.lb-seek-t{display:flex;justify-content:space-between;font-size:12.5px;color:var(--muted)}
.lb-ctl{display:flex;align-items:center;justify-content:center;gap:clamp(6px,3vw,18px)}
.lb-ctl .icon-btn{border:0;background:transparent}
.lb-ctl .icon-btn .i{width:24px;height:24px}
.lb-jump{position:relative;display:grid;place-items:center;width:54px;height:54px;border:0;border-radius:50%;background:transparent;color:var(--ink)}
.lb-jump:hover{background:var(--btn2)}
.lb-jump .i{width:34px;height:34px;stroke-width:1.7}
.lb-jump small{position:absolute;inset:0;display:grid;place-items:center;font:700 10.5px/1 var(--font-body);padding-top:2px}
.lb-play{display:grid;place-items:center;width:72px;height:72px;border:0;border-radius:50%;background:var(--accent);color:var(--on-accent);box-shadow:0 8px 24px rgba(0,0,0,.18)}
.lb-play .i{width:30px;height:30px}
.lb-play.wait,.lb-mini-btn.wait{animation:lbPulse 1s ease-in-out infinite}
@keyframes lbPulse{50%{opacity:.55}}
.lb-opts{display:flex;justify-content:center;flex-wrap:wrap;gap:8px}
.lb-opts .btn{gap:6px;min-width:64px}
.lb-opts .btn .i{width:16px;height:16px}
.lb-opts .btn small{font-size:12.5px;font-weight:600}
.lb-opts .btn.on{background:var(--accent);color:var(--on-accent);border-color:var(--accent)}
.lb-tracks{list-style:none;margin:0;padding:0;display:grid;gap:2px;max-height:300px;overflow:auto}
.lb-tracks button{width:100%;display:grid;grid-template-columns:28px minmax(0,1fr) auto;gap:10px;align-items:center;text-align:left;border:0;background:transparent;padding:8px 10px;border-radius:10px;font:inherit;font-size:14px;color:var(--ink)}
.lb-tracks button:hover{background:var(--btn2)}
.lb-tracks button[aria-current]{background:var(--btn2);font-weight:650}
.lb-tracks .num{font-size:12.5px;color:var(--muted)}
/* мини-плеер: внизу на всех страницах, не под кружком фокус-блока */
.lb-mini{position:fixed;z-index:34;left:calc(12px + env(safe-area-inset-left,0px));right:calc(96px + env(safe-area-inset-right,0px));bottom:calc(var(--lb-dock,0px) + 18px + env(safe-area-inset-bottom,0px));max-width:560px;display:flex;align-items:center;gap:4px;padding:8px 8px 8px 8px;border-radius:20px;background:var(--hud-bg,var(--surface));backdrop-filter:saturate(180%) blur(20px);-webkit-backdrop-filter:saturate(180%) blur(20px);box-shadow:0 10px 34px rgba(0,0,0,.18);border:1px solid var(--line);overflow:hidden}
.lb-mini.fab-left{left:calc(96px + env(safe-area-inset-left,0px));right:calc(12px + env(safe-area-inset-right,0px));margin-left:auto}
.lb-mini.no-fab{right:calc(12px + env(safe-area-inset-right,0px))}
.lb-mini[hidden]{display:none}
.lb-mini-main{flex:1;min-width:0;display:flex;gap:10px;align-items:center;border:0;background:transparent;padding:0;text-align:left;font:inherit;color:var(--ink);cursor:pointer}
.lb-mini .lb-cover,.lb-mini .lb-cover.audio{width:44px;height:44px;padding:5px;border-radius:10px;flex:none;box-shadow:none}
.lb-mini .lb-cover-t,.lb-mini .lb-fmt{display:none}
.lb-mini .lb-cover-ico{display:grid;place-items:center;height:100%}
.lb-mini .lb-cover-ico .i{width:18px;height:18px}
.lb-mini-t{display:grid;min-width:0}
.lb-mini-t b{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lb-mini-t small{font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lb-mini-btn{display:grid;place-items:center;width:40px;height:40px;border:0;border-radius:50%;background:transparent;color:var(--ink);flex:none}
.lb-mini-btn:hover{background:var(--btn2)}
.lb-mini-btn.main{background:var(--accent);color:var(--on-accent)}
.lb-mini-btn .i{width:20px;height:20px}
.lb-mini-p{position:absolute;left:0;right:0;bottom:0;height:3px;background:transparent}
.lb-mini-p span{display:block;height:100%;width:0;background:var(--ink);opacity:.55}
body.lb-has-mini .page{padding-bottom:96px}
@media (max-width:480px){.lb-mini [data-s="-15"]{display:none}}
@media (max-width:560px){.lb-item{grid-template-columns:auto minmax(0,1fr);padding:14px;gap:14px}.lb-more{position:absolute;right:8px;top:8px}.lb-info{padding-right:24px}.lb-cover{width:78px;height:110px}.lb-cover.audio{width:92px;height:92px}}
`;
  function styles() { if ($('#lbStyle')) return; const s = document.createElement('style'); s.id = 'lbStyle'; s.textContent = CSSTEXT; document.head.appendChild(s); }

  /* ---------- снаружи ---------- */
  window.StepLibrary = {
    init(c) {
      cfg = c; styles(); adoptLogin();
      if (['courses', 'books'].includes(cfg.view())) cfg.rerender();  // страница нарисована до init — теперь с библиотекой
      if (online()) load();
    },
    html: () => { styles(); return html(); },
    homeHtml: () => { styles(); return homeHtml(); },
    mounted() { paintMini(); },
    /* адрес #books/ID — открыть книгу; #books при открытой книге (кнопка «Назад») — закрыть её. true — адрес наш */
    route(h) {
      const m = /^books\/(\d+)$/.exec(h || '');
      if (!m) { if (R && h === 'books') { R.pushed = false; closeReader(false); return cfg?.view() === 'books'; } return false; }
      if (!cfg) return false;
      if (cfg.view() !== 'books') cfg.enter('books');
      const open = () => { const it = byId(m[1]); if (it?.complete) openBook(it); else if (L.ready) { toast(it ? 'Книга ещё загружается.' : 'Такой книги нет в библиотеке.'); try { history.replaceState(null, '', '#books'); } catch (e) { /* */ } } };
      if (L.ready) open(); else load().then(open);
      return true;
    },
    /* выход из аккаунта: копии списка, мест и файлов удаляются, плеер и читалка закрываются */
    async clear() {
      try { A.el?.pause(); } catch (e) { /* */ }
      A.item = null; closeReader(false); paintMini();
      for (const u of ups.values()) u.stop = true;
      ups.clear(); L.items = []; L.ready = false; L.login = null; pend = {}; local.clear(); links.clear();
      try { localStorage.removeItem(LS); localStorage.removeItem(LS_READ); } catch (e) { /* */ }
      try { const d = await idb(); d?.close(); dbp = null; indexedDB.deleteDatabase(DB_NAME); } catch (e) { /* */ }
    },
    /* строка для карточки аккаунта: сколько книг и аудиокниг */
    summary() {
      if (!L.ready) return 'Книги и аудиокниги';
      const b = L.items.filter(x => x.kind === 'book').length, au = L.items.length - b;
      if (!L.items.length) return 'Пока пусто — добавь книгу или аудиокнигу';
      return [b ? `${b} ${plural(b, 'книга', 'книги', 'книг')}` : '', au ? `${au} ${plural(au, 'аудиокнига', 'аудиокниги', 'аудиокниг')}` : ''].filter(Boolean).join(', ') + (L.quota ? ` · ${sizeText(L.used)} из ${sizeText(L.quota)}` : '');
    },
    playing: () => A.item ? { id: A.item.id, title: A.item.title, track: A.track, playing: playing() } : null,
    _test: { L, A, progress, unzip, txtBook, fb2Book, epubBook, commonName, id3text },
  };
})();
