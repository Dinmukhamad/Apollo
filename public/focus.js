/* Apollo · фокус-блоки: один блок на весь сайт — Python-курс (index.html) и английский (english.html).

   Кружок (по умолчанию в правом нижнем углу, его можно перетащить — прилипает к левому или правому краю, место хранится в
   настройках аккаунта, /api/prefs: fab) виден на всех экранах: нажал — пошёл блок на MIN минут, нажал во время блока — панель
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

   Кружок — ещё и ИИ-наставник (public/tutor.js, если он подключён до focus.js): нажатие открывает окно наставника,
   таймер в нём — полоской сверху («Начать», «Остановить»). Пока блок идёт, кружок показывает время, как без наставника.
   Без tutor.js нажатие сразу запускает блок, а окно — только таймер.

   Подключение: <script src="tutor.js"></script><script src="focus.js"></script> до кода страницы, потом
   StepFocus.init({...}) — см. init. */
(() => {
  'use strict';
  const MIN = 25, REST = 5, GRACE = 60, ALLOW = 10, SKIP = 5, HEART = 30, STALE = 3, KEEP_DAYS = 400;
  const END = { stop: 1, broken: 2, done: 3 };
  const KNOWN = ['run', 'stop', 'broken', 'done'];
  let cfg = null, user = null, key = '', doc = { days: {}, dirty: {} };
  let here = false, lastTick = 0, restWas = false, panel = false, asking = false;
  let el = null, pushTimer = 0, busy = false, again = false, painted = '', tutor = null, unread = false;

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
  /* видео урока (iframe с data-study) забирает фокус окна себе — это учёба на странице, а не уход */
  const inStudyFrame = () => !!document.activeElement?.matches?.('iframe[data-study]') && present();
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
    doc.dirty[d] = true; here = true; lastTick = now; asking = false; if (!tutor) panel = false;  // с наставником окно остаётся
    write(); later(); paint(true); changed();
    say(`Фокус-блок: ${MIN} минут. Уход с сайта больше чем на минуту сорвёт его.`, 'clock');
  }
  function stop() {
    const e = edit((b, now) => { if (here && !b.w) bank(b, now); b.r = 'stop'; });
    asking = false; if (!tutor) panel = false; paint(true); changed();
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
    if (!tutor) panel = false; asking = false; paint(true); changed();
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
    key = 'apollo_focus_v1:' + (user || 'local');
    doc = read(); here = false; panel = false; asking = false; unread = false;
    readPos(); syncPos();  // место кружка: копия сразу, база — следом
    try { tutor?.user(user); } catch (e) { /* чат — своё дело */ }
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
.focus-fab{position:fixed;z-index:35;right:calc(16px + env(safe-area-inset-right,0px));bottom:calc(20px + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column-reverse;align-items:flex-end;gap:12px;pointer-events:none}
.focus-fab.left{right:auto;left:calc(16px + env(safe-area-inset-left,0px));align-items:flex-start}
.focus-fab.up{flex-direction:column}
.focus-fab[hidden]{display:none}
.focus-space{height:96px}
html:not(.focus-on) .focus-space,html.focus-up .focus-space{display:none}
.focus-fab>*{pointer-events:auto}
.focus-btn{--fc:var(--accent);position:relative;display:grid;place-items:center;width:64px;height:64px;padding:0;border:0;border-radius:50%;
  background:color-mix(in srgb,var(--surface) 86%,transparent);-webkit-backdrop-filter:saturate(1.6) blur(14px);backdrop-filter:saturate(1.6) blur(14px);
  color:var(--ink);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 9%,transparent),0 10px 30px rgba(0,0,0,.16),0 2px 6px rgba(0,0,0,.08);
  cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;font:inherit}
.focus-fab.rest .focus-btn{--fc:var(--ok)}
.focus-fab.away .focus-btn{--fc:var(--warn,var(--muted))}
.focus-btn:hover{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 14%,transparent),0 14px 36px rgba(0,0,0,.2),0 2px 6px rgba(0,0,0,.08)}
.focus-btn:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.focus-fab.run .focus-btn,.focus-fab.rest .focus-btn{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--fc) 30%,transparent),0 0 0 6px color-mix(in srgb,var(--fc) 10%,transparent),0 12px 32px rgba(0,0,0,.18)}
.focus-ring{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg);overflow:visible}
.focus-ring circle{fill:none;stroke-width:4.5}
.focus-ring .tr{stroke:color-mix(in srgb,var(--fc) 16%,var(--track))}
.focus-ring .arc{stroke:var(--fc);stroke-linecap:round;filter:drop-shadow(0 0 3px color-mix(in srgb,var(--fc) 55%,transparent))}
.focus-fab.idle .focus-ring{display:none}
.focus-fab.away .focus-ring .arc{animation:focusAway 1.6s ease-in-out infinite}
@keyframes focusAway{50%{opacity:.35}}
.focus-txt{position:relative;display:grid;justify-items:center;gap:2px;line-height:1}
.focus-num{font-size:15px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.focus-sub{font-size:8.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--fc)}
.focus-ico{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.focus-fab.idle .focus-txt{position:absolute;bottom:9px}
.focus-fab.idle .focus-ico{margin-top:-10px}
.focus-fab.idle .focus-num{display:none}
.focus-fab.idle .focus-sub{color:var(--muted)}
.focus-fab:not(.idle) .focus-ico{display:none}
.focus-fab.drag .focus-btn{cursor:grabbing;transform:scale(1.08);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--fc) 40%,transparent),0 22px 50px rgba(0,0,0,.28)}
.focus-panel{width:min(300px,calc(100vw - 32px));box-sizing:border-box;padding:16px 18px 18px;border-radius:22px;
  background:color-mix(in srgb,var(--surface) 94%,transparent);-webkit-backdrop-filter:saturate(1.6) blur(18px);backdrop-filter:saturate(1.6) blur(18px);
  color:var(--ink);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 9%,transparent),0 22px 60px rgba(0,0,0,.22);display:grid;gap:10px;text-align:left}
.focus-panel[hidden]{display:none}
.focus-head{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:15px;font-weight:600}
.focus-tag{display:inline-flex;align-items:center;gap:6px}
.focus-tag i{width:8px;height:8px;border-radius:50%;background:var(--accent)}
.focus-fab.rest .focus-tag i{background:var(--ok)}
.focus-fab.away .focus-tag i{background:var(--warn,var(--muted))}
.focus-x{display:grid;place-items:center;width:30px;height:30px;margin:-4px -6px -4px 0;padding:0;border:0;border-radius:50%;background:var(--btn2);color:var(--ink);cursor:pointer;font:inherit}
.focus-x svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round}
.focus-big{font-size:44px;font-weight:700;line-height:1;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.focus-bar{height:6px;border-radius:99px;background:var(--track);overflow:hidden}
.focus-bar span{display:block;height:100%;border-radius:inherit;background:var(--accent)}
.focus-fab.rest .focus-bar span{background:var(--ok)}
.focus-panel p{margin:0;font-size:13.5px;line-height:1.45;color:var(--muted)}
.focus-panel p b{color:var(--ink);font-weight:600}
.focus-acts{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:2px}
.focus-acts button{min-height:38px;padding:0 16px;border:0;border-radius:980px;background:var(--btn2);color:var(--ink);font:inherit;font-size:14px;font-weight:600;cursor:pointer}
.focus-acts button.main{background:var(--accent);color:var(--on-accent)}
.focus-acts button.link{min-height:30px;padding:0 4px;background:none;color:var(--muted);font-size:12.5px;font-weight:500}
.focus-acts button:focus-visible,.focus-x:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
@media (hover:hover){.focus-acts button:hover{filter:brightness(.96)}.focus-acts button.link:hover{color:var(--ink)}}
@media (prefers-reduced-motion:no-preference){.focus-btn{transition:transform .15s ease,box-shadow .2s ease}.focus-btn:active{transform:scale(.95)}.focus-ring .arc{transition:stroke-dashoffset .9s linear}.focus-bar span{transition:width .9s linear}
  .focus-panel{animation:focusIn .18s ease both}@keyframes focusIn{from{opacity:0;transform:translateY(6px) scale(.98)}}}
@media (max-width:640px){html.focus-on:not(.focus-up) .toasts{bottom:calc(var(--focus-top,140px) + 10px)}}
html.focus-open:not(.focus-up) .toasts{bottom:calc(var(--focus-top,140px) + 10px)}
/* с наставником (public/tutor.js): кружок без блока — значок наставника, окно — голова, полоска таймера и чат */
.focus-spark{display:none;width:26px;height:26px}
.focus-fab.chat .focus-ico{display:none}
.focus-fab.chat.idle .focus-spark,.fp-ava .focus-spark{display:block}
.focus-fab.chat.idle .focus-txt{display:none}
.focus-fab.chat.idle .focus-btn{background:var(--accent);color:var(--on-accent);-webkit-backdrop-filter:none;backdrop-filter:none;box-shadow:0 10px 30px rgba(0,0,0,.22),0 2px 6px rgba(0,0,0,.1)}
.focus-fab.unread .focus-btn::after{content:'';position:absolute;top:2px;right:2px;width:13px;height:13px;border-radius:50%;background:var(--bad,#e5484d);box-shadow:0 0 0 2.5px var(--surface)}
.focus-fab.chat .focus-panel{width:min(384px,calc(100vw - 24px));height:min(600px,var(--fp-max,600px));padding:0;gap:0;display:flex;flex-direction:column;overflow:hidden}
.focus-fab.chat .focus-panel[hidden]{display:none}
.fp-head{flex:none;display:flex;align-items:center;gap:10px;padding:12px 10px 10px 14px}
.fp-ava{flex:none;display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:var(--accent);color:var(--on-accent)}
.fp-ava svg{width:18px;height:18px}
.fp-name{flex:1;min-width:0;display:grid;gap:1px;line-height:1.25}
.fp-name b{font-size:15px;font-weight:650;letter-spacing:-.01em}
.fp-name small{font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fp-tools{flex:none;display:flex;align-items:center;gap:2px}
.fp-tools .focus-x{margin:0}
.fp-ib{display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:none;color:var(--muted);cursor:pointer;font:inherit}
.fp-ib svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.fp-ib:focus-visible{outline:3px solid var(--accent);outline-offset:1px}
@media (hover:hover){.fp-ib:hover{background:var(--btn2);color:var(--ink)}}
.fp-timer{--fc:var(--accent);flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;margin:0 12px 6px;padding:9px 9px 9px 12px;border-radius:16px;background:var(--surface-2,var(--btn2))}
.fp-timer.rest{--fc:var(--ok)}
.fp-timer.away{--fc:var(--warn,var(--muted))}
.fp-timer .focus-ico{display:block;width:20px;height:20px;flex:none;color:var(--muted)}
.fp-dot{flex:none;width:9px;height:9px;border-radius:50%;background:var(--fc);box-shadow:0 0 0 4px color-mix(in srgb,var(--fc) 18%,transparent)}
.fp-timer.away .fp-dot{animation:focusAway 1.6s ease-in-out infinite}
.fp-tt{flex:1;min-width:0;display:grid;gap:5px}
.fp-tt b{font-size:13.5px;font-weight:600;font-variant-numeric:tabular-nums}
.fp-tt small{font-size:12px;line-height:1.35;color:var(--muted)}
.fp-timer .focus-bar{height:4px}
.fp-timer .focus-bar span{background:var(--fc)}
.fp-timer.ask .fp-tt{flex-basis:100%}
.fp-timer button{flex:none;min-height:32px;padding:0 13px;border:0;border-radius:980px;background:var(--btn2);color:var(--ink);font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.fp-timer button.main{background:var(--accent);color:var(--on-accent)}
.fp-timer button:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.fp-chat{flex:1;min-height:0;display:flex;flex-direction:column}
@media print{.focus-fab{display:none}}`;
  const ICON = '<svg class="focus-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 1.5M10 2.5h4M18.5 6.5l1.5-1.5"/></svg>';
  const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  /* наставник: искра — как у ИИ-подсказок сайта */
  const SPARK = '<svg class="focus-spark" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.5c.4 0 .7.3.8.7l.9 3.6a6 6 0 0 0 4.4 4.4l3.6.9a.8.8 0 0 1 0 1.6l-3.6.9a6 6 0 0 0-4.4 4.4l-.9 3.6a.8.8 0 0 1-1.6 0l-.9-3.6a6 6 0 0 0-4.4-4.4l-3.6-.9a.8.8 0 0 1 0-1.6l3.6-.9a6 6 0 0 0 4.4-4.4l.9-3.6c.1-.4.4-.7.8-.7Z"/><path fill="currentColor" d="M19 2.2c.2 0 .4.1.4.3l.3 1.1c.1.6.6 1 1.2 1.2l1.1.3a.4.4 0 0 1 0 .8l-1.1.3c-.6.1-1 .6-1.2 1.2l-.3 1.1a.4.4 0 0 1-.8 0l-.3-1.1c-.1-.6-.6-1-1.2-1.2l-1.1-.3a.4.4 0 0 1 0-.8l1.1-.3c.6-.1 1-.6 1.2-1.2l.3-1.1c0-.2.2-.3.4-.3Z" opacity=".7"/></svg>';
  const HOME_I = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 9v8H9"/></svg>';
  const btnEl = () => el.querySelector('.focus-btn');
  function build() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    tutor = window.StepTutor || null;
    el = document.createElement('div');
    el.className = `focus-fab idle${tutor ? ' chat' : ''}`; el.id = 'focusFab'; el.hidden = true;
    el.innerHTML = `<button class="focus-btn" type="button" aria-controls="focusPanel" aria-expanded="false">
        <svg class="focus-ring" viewBox="0 0 64 64" aria-hidden="true"><circle class="tr" cx="32" cy="32" r="28"/><circle class="arc" cx="32" cy="32" r="28" pathLength="100" stroke-dasharray="100" stroke-dashoffset="0"/></svg>
        ${ICON}${SPARK}<span class="focus-txt" aria-hidden="true"><span class="focus-num"></span><span class="focus-sub"></span></span></button>
      <div class="focus-panel" id="focusPanel" role="dialog" aria-label="${tutor ? 'ИИ-наставник и фокус-блок' : 'Фокус-блок'}" hidden>${tutor ? `
        <div class="fp-head"><span class="fp-ava" aria-hidden="true">${SPARK}</span><div class="fp-name"><b>ИИ-наставник</b><small data-fp-where></small></div>
          <div class="fp-tools"><span data-fp-home></span><span data-fp-tools></span><button class="fp-ib focus-x" type="button" data-focus="close" aria-label="Закрыть" title="Закрыть (Esc)">${X}</button></div></div>
        <div class="fp-timer" data-fp-timer></div><div class="fp-chat"></div>` : ''}</div>`;
    /* место в конце страницы: её последние кнопки прокручиваются выше кружка, он их не закрывает (кружок внизу) */
    const space = document.createElement('div');
    space.className = 'focus-space'; space.setAttribute('aria-hidden', 'true');
    document.body.append(space, el);
    /* нижняя панель разделов появилась или пропала (другой экран, поворот) — кружок сразу над ней */
    const dock = document.querySelector('.dock');
    if (dock && window.ResizeObserver) new ResizeObserver(() => paint()).observe(dock);
    const btn = btnEl();
    if (tutor) {
      try {
        tutor.mount(el.querySelector('.fp-chat'), {
          cfg: () => cfg, tools: el.querySelector('[data-fp-tools]'), where: el.querySelector('[data-fp-where]'),
          open: () => panel, badge: on => { unread = !!on && !panel; paint(); }
        });
      } catch (e) { console.error(e); }
    }
    btn.addEventListener('click', () => {
      if (dragged) { dragged = false; return; }  // это было перетаскивание, а не нажатие
      if (tutor) setPanel(!panel);  // с наставником кружок открывает его окно, блок начинается там
      else if (current() || restLeft(Date.now()) > 0) setPanel(!panel);
      else start();
    });
    btn.addEventListener('pointerdown', dragStart);
    btn.addEventListener('pointermove', dragMove);
    btn.addEventListener('pointerup', dragEnd);
    btn.addEventListener('pointercancel', dragEnd);
    el.querySelector('.focus-panel').addEventListener('click', e => {
      const a = e.target.closest('[data-focus]')?.dataset.focus;
      if (a === 'close') { setPanel(false); btn.focus(); }
      else if (a === 'stop') { asking = true; paint(true); el.querySelector('[data-focus="keep"]')?.focus(); }
      else if (a === 'keep') { asking = false; paint(true); }
      else if (a === 'stop-yes') stop();
      else if (a === 'start') start();
      else if (a === 'home') { movePos(HOME); paint(true); btn.focus(); }
    });
  }
  /* окно открыть или закрыть; наставнику — знать об этом (загрузить переписку, поставить курсор в поле) */
  function setPanel(on) {
    panel = !!on; asking = false;
    if (panel) unread = false;
    paint(true);
    try { panel ? tutor?.open() : tutor?.close(); } catch (e) { console.error(e); }
  }

  /* ---------- место кружка: перетаскивается и прилипает к левому или правому краю ----------
     Хранится в настройках аккаунта (/api/prefs, ключ fab: {side: 'left' | 'right', y: доля высоты окна для центра кружка}),
     в localStorage — только копия для мгновенной отрисовки и пометка «ещё не отправлено». По умолчанию — справа внизу. */
  const HOME = { side: 'right', y: 1 };
  let pos = HOME, posDirty = false, drag = null, dragged = false;
  const posKey = () => 'apollo_focus_ui:' + (user || 'local');
  const cleanPos = v => (obj(v) && (v.side === 'left' || v.side === 'right') && typeof v.y === 'number' && v.y >= 0 && v.y <= 1
    ? { side: v.side, y: Math.round(v.y * 1000) / 1000 } : null);
  const samePos = (a, b) => a.side === b.side && a.y === b.y;
  function readPos() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(posKey())); } catch (e) { /* копии нет — место по умолчанию */ }
    pos = cleanPos(raw?.fab) || HOME; posDirty = !!(raw?.dirty && cleanPos(raw?.fab));
  }
  function writePos() { try { localStorage.setItem(posKey(), JSON.stringify({ fab: pos, dirty: posDirty })); } catch (e) { /* копия не записалась — место уйдёт в базу */ } }
  function movePos(p) { pos = p; posDirty = true; writePos(); syncPos(); }
  let posBusy = false;
  async function syncPos() {
    if (!cfg?.online() || posBusy) return;
    posBusy = true;
    try {
      if (posDirty) {
        const sent = pos, r = await cfg.api('/api/prefs', { method: 'PUT', body: { prefs: { fab: sent } } });
        if (r?.status === 200 && samePos(pos, sent)) { posDirty = false; writePos(); }
      } else {
        const r = await cfg.api('/api/prefs'), got = r?.status === 200 ? cleanPos(r.data?.prefs?.fab) : null;
        if (got && !posDirty && !samePos(got, pos)) { pos = got; writePos(); paint(); }
      }
    } catch (e) { /* нет связи — в следующий раз */ } finally { posBusy = false; }
  }
  function dragStart(e) {
    if (e.button !== 0 || !e.isPrimary) return;
    const b = btnEl().getBoundingClientRect();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, l: b.left, t: b.top, on: false };
  }
  function dragMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.on) {
      if (Math.hypot(dx, dy) < 6) return;  // меньше — это нажатие, а не перетаскивание
      drag.on = true; if (panel) setPanel(false);
      try { btnEl().setPointerCapture(e.pointerId); } catch (err) { /* без захвата — по событиям на кнопке */ }
      el.classList.add('drag');
    }
    e.preventDefault();
    const size = btnEl().offsetWidth;
    const l = Math.min(innerWidth - size - 4, Math.max(4, drag.l + dx)), t = Math.min(innerHeight - size - 4, Math.max(4, drag.t + dy));
    Object.assign(el.style, { left: `${l}px`, top: `${t}px`, right: 'auto', bottom: 'auto' });
  }
  function dragEnd(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const on = drag.on;
    drag = null;
    if (!on) return;
    dragged = true; setTimeout(() => { dragged = false; }, 400);  // после перетаскивания нажатие не считается
    const before = btnEl().getBoundingClientRect(), cx = before.left + before.width / 2, cy = before.top + before.height / 2;
    el.classList.remove('drag');
    movePos({ side: cx < innerWidth / 2 ? 'left' : 'right', y: Math.round(Math.min(1, Math.max(0, cy / innerHeight)) * 1000) / 1000 });
    paint();
    /* к краю — плавно: кружок сдвигается с места, где его отпустили */
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const after = btnEl().getBoundingClientRect();
      el.style.transition = 'none'; el.style.transform = `translate(${before.left - after.left}px,${before.top - after.top}px)`;
      el.getBoundingClientRect();
      el.style.transition = 'transform .3s cubic-bezier(.2,.8,.2,1)'; el.style.transform = '';
      setTimeout(() => { el.style.transition = ''; }, 320);
    }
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
  const homeBtn = () => (samePos(pos, HOME) ? '' : '<button class="link" type="button" data-focus="home">Кружок — в правый нижний угол</button>');
  const homeIco = () => (samePos(pos, HOME) ? '' : `<button class="fp-ib" type="button" data-focus="home" aria-label="Кружок — в правый нижний угол" title="Кружок — в правый нижний угол">${HOME_I}</button>`);
  /* полоска таймера в окне наставника: без блока — «Начать», во время блока — остаток и «Остановить», на отдыхе — отдых */
  function stripHtml(cur, rest, now, away) {
    if (cur) {
      const b = cur[1], m = Math.round(studied(b, now) / 60);
      if (asking) return `<div class="fp-tt"><b>Остановить блок?</b><small>Он не засчитается${m ? `, а изученные ${m} мин останутся во времени на сайте` : ''}.</small></div>
        <button class="main" type="button" data-focus="keep">Продолжить</button><button type="button" data-focus="stop-yes">Остановить</button>`;
      return `<span class="fp-dot" aria-hidden="true"></span><div class="fp-tt"><b><span data-focus-left>${mmss(b.m * 60 - studied(b, now))}</span> · ${away ? 'пауза — ты не на сайте' : 'фокус'}</b>
        <div class="focus-bar" aria-hidden="true"><span data-focus-bar style="width:${(100 * studied(b, now) / (b.m * 60)).toFixed(1)}%"></span></div></div>
        <button type="button" data-focus="stop">Остановить</button>`;
    }
    if (rest) return `<span class="fp-dot" aria-hidden="true"></span><div class="fp-tt"><b><span data-focus-left>${mmss(rest)}</span> · отдых</b>
        <div class="focus-bar" aria-hidden="true"><span data-focus-bar style="width:${(100 * (1 - rest / (REST * 60))).toFixed(1)}%"></span></div></div>
        <button class="main" type="button" data-focus="start">Начать блок</button>`;
    const s = stats(today());
    return `${ICON}<div class="fp-tt"><b>Фокус-блок · ${MIN} мин</b><small>${s.done || s.broken ? `Сегодня ${s.done} ${plural(s.done, 'блок', 'блока', 'блоков')}${s.done ? ` · ${hm(s.minutes)}` : ''}${s.broken ? ` · сорвано ${s.broken}` : ''}` : `${MIN} минут учёбы, потом ${REST} отдыха`}</small></div>
      <button class="main" type="button" data-focus="start">Начать</button>`;
  }
  function panelHtml(cur, rest, now) {
    const head = t => `<div class="focus-head"><span class="focus-tag"><i aria-hidden="true"></i>${t}</span><button class="focus-x" type="button" data-focus="close" aria-label="Закрыть">${X}</button></div>`;
    if (cur) {
      const b = cur[1], m = Math.round(studied(b, now) / 60);
      if (asking) return `${head('Остановить блок?')}<p>Блок не засчитается${m ? `, а изученные <b>${m} мин</b> останутся во времени на сайте` : ''}.</p>
        <div class="focus-acts"><button class="main" type="button" data-focus="keep">Продолжить</button><button type="button" data-focus="stop-yes">Остановить</button></div>`;
      return `${head('Фокус-блок')}<div class="focus-big" data-focus-left>${mmss(b.m * 60 - studied(b, now))}</div>
        <div class="focus-bar" aria-hidden="true"><span data-focus-bar style="width:${(100 * studied(b, now) / (b.m * 60)).toFixed(1)}%"></span></div>
        <p>Осталось из ${b.m} мин. Уход с сайта больше чем на минуту сорвёт блок; Stepik и материалы по ссылкам сайта — можно.</p>${todayLine()}
        <div class="focus-acts"><button type="button" data-focus="stop">Остановить</button>${homeBtn()}</div>`;
    }
    if (rest) return `${head('Отдых')}<div class="focus-big" data-focus-left>${mmss(rest)}</div>
      <div class="focus-bar" aria-hidden="true"><span data-focus-bar style="width:${(100 * (1 - rest / (REST * 60))).toFixed(1)}%"></span></div>
      <p>Блок засчитан — отойди от экрана.</p>${todayLine()}
      <div class="focus-acts"><button class="main" type="button" data-focus="start">Начать блок сейчас</button>${homeBtn()}</div>`;
    return '';
  }
  /* Где кружок: у своего края, на своей высоте, но не на шапке (.hud) и не на нижней панели разделов (.dock).
     В верхней половине окна панель открывается под ним, а сообщения страницы не поднимаются (html.focus-up);
     в нижней — над ним, и сообщения поднимаются над кружком (--focus-top: от низа окна до верха кружка с панелью). */
  function place() {
    const root = document.documentElement, btn = btnEl(), size = btn.offsetHeight || 64;
    if (drag?.on) return;  // пока тянут — кружок там, где палец
    const dock = document.querySelector('.dock'), css = dock && getComputedStyle(dock);
    const dockH = css && css.display !== 'none' && css.position === 'fixed' ? dock.getBoundingClientRect().height : 0;
    const hud = document.querySelector('.hud'), hudB = hud ? hud.getBoundingClientRect().bottom : 0;
    const maxTop = innerHeight - (dockH ? dockH + 14 : 20) - size, minTop = Math.min(Math.max(12, hudB + 10), maxTop);
    const top = Math.round(Math.min(maxTop, Math.max(minTop, pos.y * innerHeight - size / 2)));
    const up = top + size / 2 < innerHeight / 2;
    /* окно наставника — во всю свободную высоту: над кружком до шапки или под ним до нижней панели */
    const room = Math.max(260, Math.round(up ? innerHeight - top - size - 12 - (dockH ? dockH + 14 : 16) : top - 12 - Math.max(12, hudB + 8)));
    if (el.style.getPropertyValue('--fp-max') !== `${room}px`) el.style.setProperty('--fp-max', `${room}px`);
    el.classList.toggle('left', pos.side === 'left');
    el.classList.toggle('up', up);
    el.style.left = ''; el.style.right = '';
    if (up) { el.style.top = `${top}px`; el.style.bottom = 'auto'; } else { el.style.top = 'auto'; el.style.bottom = `${Math.round(innerHeight - top - size)}px`; }
    if (root.classList.contains('focus-up') !== up) root.classList.toggle('focus-up', up);
    const ftop = `${Math.round(innerHeight - el.getBoundingClientRect().top)}px`;
    if (root.style.getPropertyValue('--focus-top') !== ftop) root.style.setProperty('--focus-top', ftop);
    if (root.classList.contains('focus-open') !== panel) root.classList.toggle('focus-open', panel);
  }
  function paint(full = false) {
    if (!el || !cfg) return;
    const on = !!cfg.active();
    if (el.hidden === on) { el.hidden = !on; document.documentElement.classList.toggle('focus-on', on); }
    if (!on) { document.documentElement.classList.remove('focus-open', 'focus-up'); return; }
    const now = Date.now(), cur = current(), rest = cur ? 0 : restLeft(now);
    if (!cur && !rest && panel && !tutor) { panel = false; asking = false; full = true; }  // окно одного таймера — не нужно
    const state = cur ? 'run' : rest ? 'rest' : 'idle', away = !!(cur && (cur[1].w || !here));
    const left = cur ? cur[1].m * 60 - studied(cur[1], now) : rest;
    const remain = cur ? left / (cur[1].m * 60) : rest ? rest / (REST * 60) : 0;  // кольцо — сколько осталось: тает к нулю
    const cls = `focus-fab ${state}${away ? ' away' : ''}${tutor ? ' chat' : ''}${unread && !panel ? ' unread' : ''}${pos.side === 'left' ? ' left' : ''}${el.classList.contains('up') ? ' up' : ''}${el.classList.contains('drag') ? ' drag' : ''}`;
    if (el.className !== cls) el.className = cls;
    el.querySelector('.focus-num').textContent = state === 'idle' ? '' : mmss(left);
    el.querySelector('.focus-sub').textContent = state === 'idle' ? `${MIN} мин` : state === 'rest' ? 'отдых' : away ? 'пауза' : 'фокус';
    el.querySelector('.arc').setAttribute('stroke-dashoffset', String(Math.round((1 - remain) * 1000) / 10));
    const btn = btnEl();
    const label = tutor ? `ИИ-наставник${cur ? ` · фокус-блок: осталось ${mmss(left)}` : rest ? ` · отдых: осталось ${mmss(rest)}` : ''}${unread && !panel ? ' · новый ответ' : ''}`
      : cur ? `Фокус-блок: осталось ${mmss(left)}` : rest ? `Отдых: осталось ${mmss(rest)}` : `Начать фокус-блок на ${MIN} минут`;
    if (btn.getAttribute('aria-label') !== label) {
      btn.setAttribute('aria-label', label);
      btn.title = `${tutor ? `ИИ-наставник и фокус-блок${cur || rest ? ` · ${mmss(left)}` : ''}` : cur || rest ? label : `Фокус-блок · ${MIN} мин`}. Кружок можно перетащить`;
    }
    btn.setAttribute('aria-expanded', String(panel));
    const box = el.querySelector('.focus-panel'), key2 = `${panel}|${state}|${away}|${asking}|${cur?.[1].s || ''}|${stats(today()).done}|${stats(today()).broken}|${pos.side}${pos.y}`;
    if (tutor) {  // окно наставника: перерисовывается только полоска таймера, чат — свой (tutor.js)
      if (box.hidden === panel) box.hidden = !panel;
      if (panel && (full || key2 !== painted)) {
        painted = key2;
        const strip = el.querySelector('[data-fp-timer]');
        strip.className = `fp-timer ${state}${away ? ' away' : ''}${asking ? ' ask' : ''}`;
        strip.title = cur ? 'Уход с сайта больше чем на минуту сорвёт блок; Stepik и материалы по ссылкам сайта — можно.' : '';
        strip.innerHTML = stripHtml(cur, rest, now, away);
        el.querySelector('[data-fp-home]').innerHTML = homeIco();
      } else if (panel) {
        const big = box.querySelector('[data-focus-left]'), bar = box.querySelector('[data-focus-bar]');
        if (big) big.textContent = mmss(left);
        if (bar) bar.style.width = `${(100 * (1 - remain)).toFixed(1)}%`;
      } else painted = '';
    } else if (full || key2 !== painted) {
      painted = key2; box.hidden = !panel;
      box.innerHTML = panel ? panelHtml(cur, rest, now) : '';
    } else if (panel) {
      const big = box.querySelector('[data-focus-left]'), bar = box.querySelector('[data-focus-bar]');
      if (big) big.textContent = mmss(left);
      if (bar) bar.style.width = `${(100 * (1 - remain)).toFixed(1)}%`;
    }
    place();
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
      if (visible()) { if (document.hasFocus()) back(); pull(); syncPos(); } else leave();
    });
    window.addEventListener('blur', () => {
      if (!cfg?.active()) return;
      if (!document.querySelector('iframe[data-study]')) return leave();
      setTimeout(() => { if (!inStudyFrame()) leave(); }, 0); // куда ушёл фокус, видно только после события
    });
    window.addEventListener('focus', () => { if (cfg?.active() && visible()) back(); });
    window.addEventListener('pagehide', () => { if (cfg?.active()) leave(); });
    window.addEventListener('online', () => { push(); syncPos(); });
    window.addEventListener('storage', e => {
      if (e.key !== key || !cfg) return;
      const before = JSON.stringify(current()?.[1].r || '') + JSON.stringify(stats(today()));
      refresh(); paint(true);
      if (JSON.stringify(current()?.[1].r || '') + JSON.stringify(stats(today())) !== before) changed();
    });
    document.addEventListener('click', e => { if (cfg?.active()) linkClick(e); }, true);
    /* окно таймера закрывается нажатием мимо; окно наставника — нет: с ним читают урок и кликают по странице */
    document.addEventListener('click', e => { if (panel && el && !tutor && !e.composedPath().includes(el)) setPanel(false); });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || !panel || (tutor && !el.contains(document.activeElement))) return;
      setPanel(false); el.querySelector('.focus-btn').focus();
    });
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
    open: () => { if (cfg?.active() && !panel) setPanel(true); },  // окно наставника (или таймера) — например, со страницы
    isOpen: () => panel,
    MIN, REST, ALLOW, GRACE,
    _merge: mergeDay  // для тестов
  };
})();
