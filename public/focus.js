/* StepL · фокус-блоки: один блок на весь сайт — Python-курс (index.html) и английский (english.html).

   Кружок в правом нижнем углу виден на всех экранах: нажал — пошёл блок на MIN минут, нажал во время блока — панель
   с остатком и «Остановить». Уход с сайта (страница скрыта или окно без фокуса) дольше GRACE секунд срывает блок;
   короткий уход только сдвигает конец. Ссылка сайта на Stepik или на материал даёт одну отлучку до ALLOW минут, она
   считается учёбой. Переход между страницами сайта (Python ↔ английский) блок не прерывает.

   Время блока — это время на сайте: пока блок идёт, страницы не считают минуты своим счётчиком, а минуты блока
   (и сорванного, и остановленного — сколько успел) уходят курсу той страницы, на которой прошли: host.credit(минуты, дата).

   Записи — в базе (GET/PUT /api/focus, server/focus.py): дата → блоки. Блок: s — начало (мс, он же номер),
   m — длина (мин), f — секунды учёбы, a — секунды вне сайта, n — уходы, r — run | done | broken | stop,
   t — до какого момента учёба посчитана (мс), w — с какого момента никого нет на сайте (мс, 0 — кто-то здесь),
   ok — до какого момента отлучка по ссылке считается учёбой (мс), c — секунды учёбы по курсам, k — минуты,
   уже начисленные курсам. Копия — в localStorage, общая для вкладок и страниц сайта; две копии одного блока
   объединяются (у чисел — большее, законченный блок остаётся законченным), так же объединяет и сервер.

   Подключение: <script src="focus.js"></script> до кода страницы, потом StepFocus.init({...}) — см. init. */
(() => {
  'use strict';
  const MIN = 25, REST = 5, GRACE = 60, ALLOW = 10, SKIP = 5, HEART = 30, STALE = 3, KEEP_DAYS = 400;
  const END = { stop: 1, broken: 2, done: 3 };
  const KNOWN = ['run', 'stop', 'broken', 'done'];
  let cfg = null, user = null, key = '', doc = { days: {}, dirty: {} };
  let here = false, lastTick = 0, restWas = false, panel = false, asking = false;
  let el = null, pushTimer = 0, busy = false, again = false, painted = '';

  /* ---------- мелочи ---------- */
  const num = v => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : 0);
  const obj = v => v && typeof v === 'object' && !Array.isArray(v);
  const prevDay = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };
  const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c; };
  const mmss = x => { x = Math.max(0, Math.ceil(x)); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
  const secs = x => (x < 60 ? `${x} с` : `${Math.floor(x / 60)} мин${x % 60 ? ` ${x % 60} с` : ''}`);
  const hm = m => (m < 60 ? `${m} мин` : m % 60 ? `${Math.floor(m / 60)} ч ${m % 60} мин` : `${m / 60} ч`);
  const visible = () => document.visibilityState === 'visible';
  const present = () => visible() && document.hasFocus();  // ученик на этой странице: она видна и её окно в фокусе
  const today = () => cfg.today();

  /* ---------- записи: объединение двух копий ---------- */
  function cleanBlock(b) {
    if (!obj(b) || !Number.isInteger(b.s) || b.s <= 0 || !KNOWN.includes(b.r)) return null;
    const m = Number.isInteger(b.m) && b.m > 0 && b.m <= 180 ? b.m : MIN;
    const per = v => Object.fromEntries(Object.entries(obj(v) ? v : {}).filter(([x, s]) => /^[a-z]{2}$/.test(x) && num(s) === s));
    return { s: b.s, m, f: Math.min(m * 60, num(b.f)), a: num(b.a), n: Math.floor(num(b.n)), r: b.r, t: num(b.t) || b.s,
      w: num(b.w), ok: num(b.ok), ...(obj(b.c) ? { c: per(b.c) } : {}), ...(obj(b.k) ? { k: per(b.k) } : {}) };
  }
  /* две копии одного блока: законченный — законченным, потом более поздняя, у чисел — большее */
  function mergeBlock(a, b) {
    const ea = END[a.r] || 0, eb = END[b.r] || 0;
    const aWins = !!ea !== !!eb ? ea > eb : a.t !== b.t ? a.t > b.t : ea >= eb;
    const out = { ...(aWins ? a : b) };
    for (const x of ['f', 'a', 'n', 't']) out[x] = Math.max(a[x], b[x]);
    for (const x of ['c', 'k']) {
      if (!a[x] && !b[x]) continue;
      const m = { ...(a[x] || {}) };
      for (const [course, v] of Object.entries(b[x] || {})) m[course] = Math.max(m[course] || 0, v);
      out[x] = m;
    }
    return out;
  }
  function mergeDay(x = [], y = []) {
    const by = new Map();
    for (const b of [...x, ...y]) by.set(b.s, by.has(b.s) ? mergeBlock(by.get(b.s), b) : b);
    return [...by.values()].sort((p, q) => p.s - q.s);
  }
  const cleanDay = l => (Array.isArray(l) ? mergeDay([], l.map(cleanBlock).filter(Boolean)) : []);
  const same = (x, y) => JSON.stringify(x || []) === JSON.stringify(y || []);

  /* ---------- копия в localStorage: общая для вкладок и обеих страниц ---------- */
  function read() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(key)); } catch (e) { /* копии нет — начнём с пустой */ }
    const out = { days: {}, dirty: {} };
    if (!obj(raw)) return out;
    const from = (() => { const d = new Date(Date.now() - KEEP_DAYS * 864e5); return d.toISOString().slice(0, 10); })();
    for (const [d, l] of Object.entries(obj(raw.days) ? raw.days : {})) if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d >= from) { const c = cleanDay(l); if (c.length) out.days[d] = c; }
    for (const d of Object.keys(obj(raw.dirty) ? raw.dirty : {})) if (out.days[d]) out.dirty[d] = true;
    return out;
  }
  /* то, что записала другая вкладка, — к своей копии */
  function refresh() {
    const disk = read();
    for (const [d, l] of Object.entries(disk.days)) doc.days[d] = mergeDay(doc.days[d], l);
    Object.assign(doc.dirty, disk.dirty);
  }
  function write() { try { localStorage.setItem(key, JSON.stringify(doc)); } catch (e) { /* копия не записалась: блок всё равно уходит на сервер */ } }

  /* ---------- блок ---------- */
  function current() {  // идущий блок: последний сегодня или вчера (блок, начатый до полуночи)
    for (const d of [today(), prevDay(today())]) { const l = doc.days[d] || [], b = l[l.length - 1]; if (b?.r === 'run') return [d, b]; }
    return null;
  }
  const studied = (b, now) => Math.min(b.m * 60, b.f + (b.w ? 0 : Math.max(0, (now - b.t) / 1000)));
  function last() {  // последний блок — для отдыха после него
    for (const d of [today(), prevDay(today())]) { const l = doc.days[d] || []; if (l.length) return l[l.length - 1]; }
    return null;
  }
  function restLeft(now) { const b = last(); return b?.r === 'done' ? Math.max(0, (b.t + REST * 60000 - now) / 1000) : 0; }
  /* учёба с прошлого раза до at: ученик был здесь, на этой странице — секунды идут её курсу */
  function bank(b, at) {
    const add = Math.max(0, Math.min(b.m * 60 - b.f, (at - b.t) / 1000));
    b.f += add; b.t = Math.max(b.t, at);
    if (add) { const c = (b.c ||= {}); c[cfg.course] = (c[cfg.course] || 0) + add; }
  }
  /* ученик снова здесь: отлучка по ссылке — учёба, короткий переход между страницами сайта — тоже,
     остальное — время вне сайта; дольше GRACE секунд — блок сорван. Возвращает секунды вне сайта. */
  function arrive(b, now) {
    const from = b.w || b.t, gap = Math.max(0, (now - from) / 1000);
    if (!b.w && gap <= HEART + 15) { bank(b, now); return 0; }  // здесь была другая вкладка сайта и считала своё время
    const okTill = Math.min(now, Math.max(from, b.ok || 0));
    b.t = from; bank(b, okTill);
    let gone = Math.round((now - okTill) / 1000);
    if (gone <= SKIP) { bank(b, now); gone = 0; } else { b.a += gone; b.n += 1; }
    b.w = 0; b.ok = 0; b.t = now;
    if (gone > GRACE) b.r = 'broken';
    return gone;
  }
  /* минуты блоков — курсу этой страницы: идущий блок — целыми минутами, законченный — с округлением */
  function settle() {
    const from = prevDay(prevDay(today())), course = cfg.course;
    for (const [d, l] of Object.entries(doc.days)) {
      if (d < from) continue;
      for (const b of l) {
        if (!b.c) continue;  // блоки до учёта минут: их время уже посчитал счётчик страницы
        const sec = b.c[course] || 0, have = b.k?.[course] || 0, want = b.r === 'run' ? Math.floor(sec / 60) : Math.round(sec / 60);
        if (want > have) { (b.k ||= {})[course] = want; try { cfg.credit(want - have, d); } catch (e) { /* записи страницы — её дело */ } }
      }
    }
  }
  /* изменение идущего блока: свежая копия → fn → начисление минут → запись → на сервер */
  function edit(fn) {
    refresh();
    const cur = current();
    if (!cur) return null;
    const [d, b] = cur, now = Date.now(), res = fn(b, now);
    doc.dirty[d] = true; settle(); write(); later();
    return { b, res, now };
  }

  /* ---------- действия ---------- */
  function start() {
    refresh();
    if (current()) return;
    const now = Date.now(), d = today();
    (doc.days[d] ||= []).push({ s: now, m: MIN, f: 0, a: 0, n: 0, r: 'run', t: now, w: 0, ok: 0, c: {}, k: {} });
    doc.dirty[d] = true; here = true; lastTick = now; asking = false; panel = false;
    write(); later(); paint(true); changed();
    say(`Фокус-блок: ${MIN} минут. Уход с сайта больше чем на минуту сорвёт его.`, 'clock');
  }
  function stop() {
    const e = edit((b, now) => { if (here && !b.w) bank(b, now); b.r = 'stop'; });
    asking = false; panel = false; paint(true); changed();
    if (e) { const m = Math.round(e.b.f / 60); say(`Блок остановлен.${m ? ` Изученные ${m} мин — во времени на сайте.` : ''}`); }
  }
  function leave(at = Date.now()) {
    if (!here) return;
    here = false;
    edit(b => { if (!b.w) { bank(b, at); b.w = at; } });
    paint();
  }
  function back() {
    if (here) return;
    here = true; lastTick = Date.now();
    const e = edit(arrive);
    after(e);
  }
  /* что сказать после возвращения */
  function after(e) {
    paint(true);
    if (!e) return;
    const gone = e.res;
    if (e.b.r === 'broken') {
      changed(); const m = Math.round(e.b.f / 60);
      say(`Блок сорван: тебя не было на сайте ${secs(gone)}.${m ? ` Изученные ${m} мин остались во времени на сайте.` : ''}`);
    } else if (gone >= SKIP) say(`Ты уходил на ${secs(gone)} — блок продлён на это время.`);
  }
  function complete() {
    const e = edit((b, now) => { bank(b, now); b.f = b.m * 60; b.r = 'done'; b.t = now; });
    if (!e) return;
    panel = false; asking = false; paint(true); changed();
    try { cfg.sfx?.('level'); } catch (err) { /* звук — не главное */ }
    say(`Блок засчитан: ${e.b.m} минут. Отдых ${REST} минут.`, 'check');
  }
  const say = (text, icon) => { try { cfg.toast(text, icon); } catch (e) { /* без сообщения */ } };
  const changed = () => { try { cfg.onChange?.(); } catch (e) { /* перерисовка страницы — её дело */ } };

  /* ---------- раз в секунду ---------- */
  function tick() {
    if (!cfg) return;
    if (cfg.user() !== user) switchUser();
    const now = Date.now();
    if (!cfg.active()) { lastTick = now; paint(); return; }
    /* страница стояла (сон компьютера): ученика не было с прошлой секунды */
    if (here && lastTick && now - lastTick > GRACE * 1000) leave(lastTick);
    lastTick = now;
    /* события ухода и возвращения — быстрый путь; раз в секунду страница сверяется сама (событие могло не прийти) */
    if (present() !== here) { if (here) leave(); else back(); }
    const cur = current();
    if (here && cur) {
      const b = cur[1];
      if (b.w) after(edit(arrive));  // другая вкладка записала «ушёл» уже после того, как ученик пришёл сюда
      else if (studied(b, now) >= b.m * 60) complete();
      else if (now - b.t >= HEART * 1000) edit(bank);
    }
    const rest = restLeft(now) > 0;
    if (restWas && !rest && here && !current()) { try { cfg.sfx?.('coin'); } catch (e) { /* звук — не главное */ } say('Отдых окончен — можно начать следующий блок.', 'clock'); }
    restWas = rest;
    paint();
  }

  /* ---------- сервер ---------- */
  function later(ms = 1500) { clearTimeout(pushTimer); pushTimer = setTimeout(push, ms); }
  async function push() {
    if (!cfg?.online()) return;
    if (busy) { again = true; return; }
    const days = Object.keys(doc.dirty).filter(d => doc.days[d]);
    if (!days.length) return;
    busy = true;
    try {
      const sent = Object.fromEntries(days.map(d => [d, doc.days[d]]));
      const snap = JSON.parse(JSON.stringify(sent));
      const r = await cfg.api('/api/focus', { method: 'PUT', body: { days: sent } });
      if (r?.status === 200 && obj(r.data?.days)) {
        refresh();
        for (const d of days) {
          const untouched = same(doc.days[d], snap[d]);
          doc.days[d] = mergeDay(doc.days[d], cleanDay(r.data.days[d]));
          if (untouched) delete doc.dirty[d];
        }
        settle(); write(); paint();
      }
    } catch (e) { /* нет связи — отправим со следующим изменением */ } finally {
      busy = false;
      if (again) { again = false; later(300); }
    }
  }
  async function pull() {
    if (!cfg?.online()) return;
    try {
      const r = await cfg.api('/api/focus');
      if (r?.status !== 200 || !obj(r.data?.days)) return;
      refresh();
      let moved = false;
      for (const [d, l] of Object.entries(r.data.days)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
        const m = mergeDay(doc.days[d], cleanDay(l));
        if (!same(m, doc.days[d])) { doc.days[d] = m; moved = true; }
      }
      if (moved) { settle(); write(); paint(true); changed(); }
    } catch (e) { /* нет связи — останется копия */ }
    push();
  }

  /* ---------- аккаунт ---------- */
  function switchUser() {
    user = cfg.user();
    key = 'stepl_focus_v1:' + (user || 'local');
    doc = read(); here = false; panel = false; asking = false;
    /* блоки, записанные до общего кружка (Python-курс хранил их в своих записях), — сюда */
    const old = cfg.legacy?.();
    if (obj(old)) for (const [d, l] of Object.entries(old)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
      const m = mergeDay(doc.days[d], cleanDay(l).map(b => { const x = { ...b }; delete x.c; delete x.k; return x; }));
      if (m.length && !same(m, doc.days[d])) { doc.days[d] = m; doc.dirty[d] = true; }
    }
    const now = Date.now(), cur = current();
    for (const [d, l] of Object.entries(doc.days)) for (const b of l)
      if (b.r === 'run' && (b !== cur?.[1] || now - (b.w || b.t) > STALE * 3600000)) { b.r = 'stop'; doc.dirty[d] = true; }
    settle(); write();
    restWas = restLeft(now) > 0;
    if (cfg.active() && present()) back();  // перезагрузка или переход с другой страницы сайта: ученик здесь
    paint(true);
    pull();
  }

  /* ---------- кружок и панель ---------- */
  const CSS = `
.focus-fab{position:fixed;z-index:35;right:calc(20px + env(safe-area-inset-right,0px));bottom:calc(20px + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column-reverse;align-items:flex-end;gap:12px;pointer-events:none}
.focus-fab[hidden]{display:none}
.focus-space{height:88px}
html:not(.focus-on) .focus-space{display:none}
.focus-fab>*{pointer-events:auto}
.focus-btn{position:relative;display:grid;place-items:center;width:56px;height:56px;padding:0;border:0;border-radius:50%;background:var(--surface);color:var(--ink);box-shadow:0 0 0 1px var(--line),0 8px 24px rgba(0,0,0,.12),0 1px 3px rgba(0,0,0,.08);cursor:pointer;-webkit-tap-highlight-color:transparent;font:inherit}
.focus-btn:hover{box-shadow:0 0 0 1px var(--line-2,var(--line)),0 10px 28px rgba(0,0,0,.16),0 1px 3px rgba(0,0,0,.08)}
.focus-btn:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.focus-ring{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg);overflow:visible}
.focus-ring circle{fill:none;stroke-width:3.5}
.focus-ring .tr{stroke:var(--track)}
.focus-ring .arc{stroke:var(--accent);stroke-linecap:round}
.focus-fab.rest .focus-ring .arc{stroke:var(--ok)}
.focus-fab.idle .focus-ring{display:none}
.focus-fab.away .focus-ring .arc{opacity:.45}
.focus-num{position:relative;font-size:13px;font-weight:600;line-height:1;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.focus-ico{width:26px;height:26px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.focus-fab:not(.idle) .focus-ico,.focus-fab.idle .focus-num{display:none}
.focus-panel{width:min(300px,calc(100vw - 32px));box-sizing:border-box;padding:16px 18px 18px;border-radius:20px;background:var(--surface);color:var(--ink);box-shadow:0 0 0 1px var(--line),0 18px 50px rgba(0,0,0,.2);display:grid;gap:10px;text-align:left}
.focus-panel[hidden]{display:none}
.focus-head{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:15px;font-weight:600}
.focus-x{display:grid;place-items:center;width:30px;height:30px;margin:-4px -6px -4px 0;padding:0;border:0;border-radius:50%;background:var(--btn2);color:var(--ink);cursor:pointer;font:inherit}
.focus-x svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round}
.focus-big{font-size:40px;font-weight:600;line-height:1;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.focus-panel p{margin:0;font-size:13.5px;line-height:1.45;color:var(--muted)}
.focus-panel p b{color:var(--ink);font-weight:600}
.focus-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:2px}
.focus-acts button{min-height:38px;padding:0 16px;border:0;border-radius:980px;background:var(--btn2);color:var(--ink);font:inherit;font-size:14px;font-weight:600;cursor:pointer}
.focus-acts button.main{background:var(--accent);color:var(--on-accent)}
.focus-acts button:focus-visible,.focus-x:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
@media (hover:hover){.focus-acts button:hover{filter:brightness(.96)}}
@media (prefers-reduced-motion:no-preference){.focus-btn{transition:transform .15s ease,box-shadow .2s ease}.focus-btn:active{transform:scale(.94)}.focus-ring .arc{transition:stroke-dashoffset .9s linear}.focus-panel{animation:focusIn .18s ease both}@keyframes focusIn{from{opacity:0;transform:translateY(6px) scale(.98)}}}
@media (max-width:640px){html.focus-on .toasts{bottom:calc(var(--focus-top,140px) + 10px)}}
html.focus-open .toasts{bottom:calc(var(--focus-top,140px) + 10px)}
@media print{.focus-fab{display:none}}`;
  const ICON = '<svg class="focus-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 1.5M10 2.5h4M18.5 6.5l1.5-1.5"/></svg>';
  const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  function build() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    el = document.createElement('div');
    el.className = 'focus-fab idle'; el.id = 'focusFab'; el.hidden = true;
    el.innerHTML = `<button class="focus-btn" type="button" aria-controls="focusPanel" aria-expanded="false">
        <svg class="focus-ring" viewBox="0 0 56 56" aria-hidden="true"><circle class="tr" cx="28" cy="28" r="25"/><circle class="arc" cx="28" cy="28" r="25" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/></svg>
        ${ICON}<span class="focus-num" aria-hidden="true"></span></button>
      <div class="focus-panel" id="focusPanel" role="dialog" aria-label="Фокус-блок" hidden></div>`;
    /* место в конце страницы: её последние кнопки прокручиваются выше кружка, он их не закрывает */
    const space = document.createElement('div');
    space.className = 'focus-space'; space.setAttribute('aria-hidden', 'true');
    document.body.append(space, el);
    /* нижняя панель разделов появилась или пропала (другой экран, поворот) — кружок сразу над ней */
    const dock = document.querySelector('.dock');
    if (dock && window.ResizeObserver) new ResizeObserver(() => paint()).observe(dock);
    el.querySelector('.focus-btn').addEventListener('click', () => {
      if (current() || restLeft(Date.now()) > 0) { panel = !panel; asking = false; paint(true); }
      else start();
    });
    el.querySelector('.focus-panel').addEventListener('click', e => {
      const a = e.target.closest('[data-focus]')?.dataset.focus;
      if (a === 'close') { panel = false; asking = false; paint(true); el.querySelector('.focus-btn').focus(); }
      else if (a === 'stop') { asking = true; paint(true); el.querySelector('[data-focus="keep"]')?.focus(); }
      else if (a === 'keep') { asking = false; paint(true); }
      else if (a === 'stop-yes') stop();
      else if (a === 'start') start();
    });
  }
  /* сегодня: блоки, минуты, сорванные */
  function stats(d) {
    const l = doc.days[d] || [], done = l.filter(b => b.r === 'done');
    return { done: done.length, minutes: done.reduce((s, b) => s + b.m, 0), broken: l.filter(b => b.r === 'broken').length, stopped: l.filter(b => b.r === 'stop').length };
  }
  function todayLine() {
    const s = stats(today());
    if (!s.done && !s.broken) return '';
    return `<p>Сегодня ${s.done} ${plural(s.done, 'блок', 'блока', 'блоков')}${s.done ? ` · ${hm(s.minutes)}` : ''}${s.broken ? ` · сорвано ${s.broken}` : ''}</p>`;
  }
  function panelHtml(cur, rest, now) {
    const head = t => `<div class="focus-head"><span>${t}</span><button class="focus-x" type="button" data-focus="close" aria-label="Закрыть">${X}</button></div>`;
    if (cur) {
      const b = cur[1], m = Math.round(studied(b, now) / 60);
      if (asking) return `${head('Остановить блок?')}<p>Блок не засчитается${m ? `, а изученные <b>${m} мин</b> останутся во времени на сайте` : ''}.</p>
        <div class="focus-acts"><button class="main" type="button" data-focus="keep">Продолжить</button><button type="button" data-focus="stop-yes">Остановить</button></div>`;
      return `${head('Фокус-блок')}<div class="focus-big" data-focus-left>${mmss(b.m * 60 - studied(b, now))}</div>
        <p>Осталось из ${b.m} мин. Уход с сайта больше чем на минуту сорвёт блок; Stepik и материалы по ссылкам сайта — можно.</p>${todayLine()}
        <div class="focus-acts"><button type="button" data-focus="stop">Остановить</button></div>`;
    }
    if (rest) return `${head('Отдых')}<div class="focus-big" data-focus-left>${mmss(rest)}</div><p>Блок засчитан — отойди от экрана.</p>${todayLine()}
      <div class="focus-acts"><button class="main" type="button" data-focus="start">Начать блок сейчас</button></div>`;
    return '';
  }
  /* над нижней панелью разделов (телефон), если она видна; сообщения страницы — над кружком на узком экране
     и над открытой панелью на любом (--focus-top: от низа окна до верха кружка с панелью) */
  function lift() {
    const dock = document.querySelector('.dock'), css = dock && getComputedStyle(dock);
    const h = css && css.display !== 'none' && css.position === 'fixed' ? dock.getBoundingClientRect().height : 0;
    const bottom = h ? `${Math.round(h + 14)}px` : '';
    if (el.style.bottom !== bottom) el.style.bottom = bottom;
    const top = `${Math.round(innerHeight - el.getBoundingClientRect().top)}px`;
    const root = document.documentElement;
    if (root.style.getPropertyValue('--focus-top') !== top) root.style.setProperty('--focus-top', top);
    if (root.classList.contains('focus-open') !== panel) root.classList.toggle('focus-open', panel);
  }
  function paint(full = false) {
    if (!el || !cfg) return;
    const on = !!cfg.active();
    if (el.hidden === on) { el.hidden = !on; document.documentElement.classList.toggle('focus-on', on); }
    if (!on) { document.documentElement.classList.remove('focus-open'); return; }
    const now = Date.now(), cur = current(), rest = cur ? 0 : restLeft(now);
    if (!cur && !rest && panel) { panel = false; asking = false; full = true; }
    const state = cur ? 'run' : rest ? 'rest' : 'idle';
    const left = cur ? cur[1].m * 60 - studied(cur[1], now) : rest;
    const share = cur ? studied(cur[1], now) / (cur[1].m * 60) : rest ? rest / (REST * 60) : 0;
    const cls = `focus-fab ${state}${cur && (cur[1].w || !here) ? ' away' : ''}`;
    if (el.className !== cls) el.className = cls;
    el.querySelector('.focus-num').textContent = state === 'idle' ? '' : mmss(left);
    el.querySelector('.arc').setAttribute('stroke-dashoffset', String(Math.round((1 - share) * 1000) / 10));
    const btn = el.querySelector('.focus-btn');
    const label = cur ? `Фокус-блок: осталось ${mmss(left)}` : rest ? `Отдых: осталось ${mmss(rest)}` : `Начать фокус-блок на ${MIN} минут`;
    if (btn.getAttribute('aria-label') !== label) { btn.setAttribute('aria-label', label); btn.title = cur || rest ? label : `Фокус-блок · ${MIN} мин`; }
    btn.setAttribute('aria-expanded', String(panel));
    const box = el.querySelector('.focus-panel'), key2 = `${panel}|${state}|${asking}|${cur?.[1].s || ''}|${stats(today()).done}|${stats(today()).broken}`;
    if (full || key2 !== painted) {
      painted = key2; box.hidden = !panel;
      box.innerHTML = panel ? panelHtml(cur, rest, now) : '';
    } else if (panel) {
      const big = box.querySelector('[data-focus-left]');
      if (big) big.textContent = mmss(left);
    }
    lift();
  }

  /* ---------- события ---------- */
  function linkClick(e) {
    const a = e.target.closest?.('a[href]');
    if (!a || !current()) return;
    let h = '';
    try { h = new URL(a.href, location.href).hostname; } catch (err) { return; }
    if (!(cfg.hosts || []).includes(h)) return;
    edit((b, now) => { if (here && !b.w) bank(b, now); b.ok = now + ALLOW * 60000; });
  }
  function listen() {
    document.addEventListener('visibilitychange', () => {
      if (!cfg?.active()) return;
      if (visible()) { if (document.hasFocus()) back(); pull(); } else leave();
    });
    window.addEventListener('blur', () => { if (cfg?.active()) leave(); });
    window.addEventListener('focus', () => { if (cfg?.active() && visible()) back(); });
    window.addEventListener('pagehide', () => { if (cfg?.active()) leave(); });
    window.addEventListener('online', () => push());
    window.addEventListener('storage', e => {
      if (e.key !== key || !cfg) return;
      const before = JSON.stringify(current()?.[1].r || '') + JSON.stringify(stats(today()));
      refresh(); paint(true);
      if (JSON.stringify(current()?.[1].r || '') + JSON.stringify(stats(today())) !== before) changed();
    });
    document.addEventListener('click', e => { if (cfg?.active()) linkClick(e); }, true);
    document.addEventListener('click', e => { if (panel && el && !e.composedPath().includes(el)) { panel = false; asking = false; paint(true); } });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel) { panel = false; asking = false; paint(true); el.querySelector('.focus-btn').focus(); } });
    addEventListener('resize', () => paint());
  }

  /* ---------- для страниц ---------- */
  /* opts: course — 'py' | 'en' (чей курс получает минуты); today() — дата 'YYYY-MM-DD' (как у страницы);
     user() — логин; active() — показывать ли кружок (вошёл ли ученик); online() — можно ли к серверу;
     api(path, {method, body}) → {status, data}; credit(minutes, date) — минуты блока во время на сайте;
     toast(text, icon), sfx(kind) — сообщения и звуки страницы; onChange() — блок начался, закончился, изменился;
     hosts — адреса, отлучка на которые по ссылке сайта считается учёбой; legacy() — блоки из прежних записей. */
  function init(opts) {
    const first = !cfg;
    cfg = { hosts: ['stepik.org'], active: () => true, online: () => false, sfx: null, onChange: null, legacy: null, ...opts };
    if (first) { build(); listen(); setInterval(tick, 1000); }
    lastTick = Date.now();
    switchUser();
  }
  window.StepFocus = {
    init,
    running: () => !!(cfg && current()),
    day: d => (cfg ? (doc.days[d] || []).map(b => ({ ...b })) : []),
    stats: d => (cfg ? stats(d) : { done: 0, minutes: 0, broken: 0, stopped: 0 }),
    start: () => { if (cfg?.active()) start(); },
    MIN, REST, ALLOW, GRACE,
    _merge: mergeDay  // для тестов
  };
})();
