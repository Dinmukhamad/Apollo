/* Apollo · книга, которую листают: страницы и загиб листа для читалки библиотеки (public/library.js).

   СТРАНИЦЫ. Глава раскладывается CSS-колонками шириной в набор страницы (column-width), высота колонки — высота
   набора. Страница N — та же глава, сдвинутая на N колонок (transform), поэтому ход внутри главы ничего не
   перекладывает. Число страниц главы — ширина всех колонок, делённая на шаг колонки. У PDF страница — свой холст.
   На телефоне и в узком окне видна одна страница во весь экран, на широком экране — разворот. На развороте глава
   начинается с левой страницы: если она кончилась на левой, правая остаётся чистой, как в печатной книге.

   ЛИСТ. Четыре страницы-вида (Leaf) лежат друг над другом. Ход не переносит их в DOM, а меняет места, слои,
   clip-path и transform. Загиб — плоская геометрия: палец тянет угол листа C в точку P, линия сгиба — серединный
   перпендикуляр к отрезку CP. Часть листа со стороны угла поднимается и ложится зеркально поверх (отражение через
   линию сгиба — CSS matrix с определителем −1), под ней открывается следующая страница. На развороте на обороте
   листа видна следующая левая страница (ещё одно зеркало внутри отражения, чтобы текст читался), на одной
   странице — бумага, сквозь которую чуть просвечивает текст. Корешок неподвижен: угол не уходит от корешка дальше,
   чем позволяет целый лист, поэтому быстрый свайп не «отрывает» сгиб.

   ЖЕСТЫ. Палец: свайп тянет лист за угол, касание правой части страницы — вперёд, левой — назад. Мышь: лист тянут
   за внешний край, щелчок по полю страницы или по столу вокруг книги листает, щелчок по тексту оставляет выделение.
   Колесо и трекпад: один жест — одна страница. Клавиши и кнопки — в library.js (step → flip).

   Номера страниц — настоящие для этого экрана: в фоне считается вёрстка всех глав, и номер внизу страницы идёт
   по всей книге. Место читателя — глава и доля главы, поэтому после смены шрифта или размера окна книга остаётся
   на том же месте. */
(() => {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const idle = () => new Promise(r => (window.requestIdleCallback ? requestIdleCallback(() => r(), { timeout: 150 }) : setTimeout(r, 16)));

  /* ---------- геометрия загиба: лист W×H, корешок — левая кромка (x = 0) ---------- */
  function onSheet(pt, corner, W, H) {
    let p = { x: pt.x, y: pt.y };
    const pull = (o, max) => { const d = Math.hypot(p.x - o.x, p.y - o.y); if (d > max) p = { x: o.x + (p.x - o.x) * max / d, y: o.y + (p.y - o.y) * max / d }; };
    pull({ x: 0, y: corner.y }, W);                      // угол на ширину листа от своей точки корешка
    pull({ x: 0, y: H - corner.y }, Math.hypot(W, H));   // и на диагональ — от противоположной
    return p;
  }
  /* часть многоугольника, где keep(q) >= 0 (отсечение полуплоскостью, Сазерленд — Ходжман) */
  function cut(poly, keep) {
    const out = [];
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length], ka = keep(a), kb = keep(b);
      if (ka >= 0) out.push(a);
      if ((ka >= 0) !== (kb >= 0)) { const t = ka / (ka - kb); out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); }
    });
    return out;
  }
  /* один кадр загиба: kept — лежащая часть листа, lifted — поднятая, m — отражение через линию сгиба
     (CSS matrix), depth — насколько поднятая часть уходит от сгиба, ang/g0 — ось и начало CSS-градиента
     (от сгиба в поднятую часть), done — 0 лист лежит, 1 лист перевёрнут. null — лист лежит плоско. */
  function fold(pt, corner, W, H) {
    const p = onSheet(pt, corner, W, H), dx = p.x - corner.x, dy = p.y - corner.y, len = Math.hypot(dx, dy);
    if (len < 0.5) return null;
    const nx = dx / len, ny = dy / len, mx = (p.x + corner.x) / 2, my = (p.y + corner.y) / 2;
    const side = q => (q.x - mx) * nx + (q.y - my) * ny;     // < 0 — сторона угла
    const sheet = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
    const lifted = cut(sheet, q => -side(q));
    if (lifted.length < 3) return null;
    const kept = cut(sheet, side), k = mx * nx + my * ny;
    const m = [1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * ny, 1 - 2 * ny * ny, 2 * k * nx, 2 * k * ny];
    const depth = Math.max(1, ...lifted.map(q => -side(q)));
    const ang = Math.atan2(-nx, ny), glen = Math.abs(W * Math.sin(ang)) + Math.abs(H * Math.cos(ang));
    const g0 = (mx - W / 2) * -nx + (my - H / 2) * -ny + glen / 2;
    return { p, kept, lifted, m, depth, ang: ang * 180 / Math.PI, g0, done: clamp((corner.x - p.x) / (2 * W), 0, 1) };
  }
  const poly = pts => pts.length < 3 ? 'polygon(0px 0px, 0px 0px, 0px 0px)' : `polygon(${pts.map(q => `${q.x.toFixed(1)}px ${q.y.toFixed(1)}px`).join(', ')})`;
  const mat = m => `matrix(${m.map(v => (Math.abs(v) < 1e-6 ? 0 : +v.toFixed(6))).join(', ')})`;
  const clip = (el, v) => { el.style.clipPath = v; el.style.webkitClipPath = v; };
  /* путь угла при ходе без пальца: через середину листа к корешку, с подъёмом посередине — лист загибается по диагонали */
  const arc = (t, c, W, H) => ({ x: c.x - t * (2 * W + 2), y: c.y + (c.y < H / 2 ? 1 : -1) * H * 0.07 * Math.sin(Math.PI * t) });
  const easeIO = t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  const easeOut = t => 1 - (1 - t) ** 3;

  /* ---------- размер книги на столе ----------
     narrow — телефон и узкое окно: одна страница во весь стол. Иначе разворот, если влезают две страницы по 380+
     точек, или одна страница посередине стола. aspect — форма страницы (PDF), иначе страница от размера стола.
     Поля — доля ширины страницы; у корешка (inner) уже, чем снаружи (outer). */
  function desk(w, h, aspect, text) {
    if (w < 640) {
      let W = w, H = h, x = 0, y = 0;
      if (aspect) { if (w / h > aspect) { W = Math.round(h * aspect); x = Math.round((w - W) / 2); } else { H = Math.round(w / aspect); y = Math.round((h - H) / 2); } }
      return { mode: 'single', narrow: true, W, H, x, y, pad: text ? { t: 38, b: 36, i: 22, o: 22 } : { t: 0, b: 0, i: 0, o: 0 } };
    }
    if (aspect) {
      let H = Math.max(240, h - 40), W = Math.round(H * aspect);
      if (2 * W + 80 <= w) return { mode: 'spread', narrow: false, W, H, x: Math.round(w / 2 - W), y: Math.round((h - H) / 2), pad: { t: 0, b: 0, i: 0, o: 0 } };
      if (W + 48 > w) { W = w - 48; H = Math.round(W / aspect); }
      return { mode: 'single', narrow: false, W, H, x: Math.round((w - W) / 2), y: Math.round((h - H) / 2), pad: { t: 0, b: 0, i: 0, o: 0 } };
    }
    const H = Math.max(320, h - 44), v = clamp(Math.round(H * 0.07), 34, 56);
    const two = Math.min(600, Math.floor((w - 96) / 2), Math.max(400, Math.round(H * 0.7)));
    if (two >= 380) {
      return { mode: 'spread', narrow: false, W: two, H, x: Math.round(w / 2 - two), y: Math.round((h - H) / 2),
        pad: { t: v, b: v, i: clamp(Math.round(two * 0.08), 24, 46), o: clamp(Math.round(two * 0.1), 28, 56) } };
    }
    const W = Math.max(300, Math.min(w - 64, 660, Math.max(Math.round(H * 0.72), 440))), side = clamp(Math.round(W * 0.1), 28, 52);
    return { mode: 'single', narrow: false, W, H, x: Math.round((w - W) / 2), y: Math.round((h - H) / 2), pad: { t: v, b: v, i: side, o: side } };
  }

  /* ---------- страница: бумага, колонтитул, набор, номер ---------- */
  class Leaf {
    constructor(extra = '') {
      const el = this.el = document.createElement('div');
      el.className = 'pv' + extra;
      el.innerHTML = '<div class="pv-head" aria-hidden="true"></div><div class="pv-box"></div><div class="pv-num" aria-hidden="true"></div>';
      [this.head, this.box, this.num] = el.children;
      this.box.addEventListener('scroll', () => { if (!this.pan) { this.box.scrollLeft = 0; this.box.scrollTop = 0; } });
      this.s = -1; this.p = 0; this.n = 1; this.gen = -1; this.blank = false; this.side = 'single'; this.q = Promise.resolve();
    }
    size(m, side) {
      const { W, H, pad } = m, w = W - pad.i - pad.o, h = H - pad.t - pad.b, off = side === 'right' ? pad.i : pad.o;
      this.side = side; this.w = w; this.h = h; this.gap = pad.i + pad.o;
      this.el.style.width = W + 'px'; this.el.style.height = H + 'px';
      Object.assign(this.box.style, { left: off + 'px', top: pad.t + 'px', width: w + 'px', height: h + 'px' });
      Object.assign(this.head.style, { left: off + 'px', width: w + 'px', top: Math.round(pad.t * 0.42) + 'px' });
      Object.assign(this.num.style, { left: off + 'px', width: w + 'px', bottom: Math.round(pad.b * 0.36) + 'px' });
      this.el.classList.toggle('left', side === 'left'); this.el.classList.toggle('right', side === 'right');
    }
  }

  /* ---------- книга ----------
     src — откуда страницы: {kind: 'text'|'pdf', count — глав, furniture — колонтитул и номер, load(leaf, s) → число
     страниц главы, show(leaf, p) — показать страницу (может вернуть Promise), head(s, side), anchor(leaf, id)}.
     on — {moved(kind), end(), pages()}. Место — {s, p}: глава и страница; на развороте p — левая страница. */
  class Book {
    constructor({ stage, src, aspect = null, reduced = false, on = {} }) {
      Object.assign(this, { stage, src, aspect, reduced, on });
      this.leaves = [0, 1, 2, 3].map(() => new Leaf());
      this.meas = new Leaf(' pv-meas'); this.bg = new Leaf(' pv-meas');
      stage.classList.add('bk-desk', 'bk-' + src.kind);
      stage.innerHTML = '<div class="bk"><div class="bk-clip"><div class="bk-shade"></div><div class="bk-flapw"><div class="bk-flap"></div></div><div class="bk-gloss"></div></div></div><div class="bk-off" aria-hidden="true"></div>';
      this.bk = stage.firstChild; this.clip = this.bk.firstChild; [this.shade, this.flapW, this.gloss] = this.clip.children; this.flap = this.flapW.firstChild;
      this.leaves.forEach(l => this.clip.insertBefore(l.el, this.shade));
      stage.lastChild.append(this.meas.el, this.bg.el);
      this.roles = {}; this.pos = null; this.turn = null; this.counts = new Map(); this.gen = 0; this.tok = 0; this.run = 0; this.starts = null; this.pan = false;
      this.bind();
    }
    get spread() { return this.m?.mode === 'spread'; }
    get step() { return this.spread ? 2 : 1; }

    /* размер стола → размер книги; вёрстка глав после этого заново */
    layout() {
      const w = this.stage.clientWidth, h = this.stage.clientHeight;
      this.sw = w; this.sh = h;
      const m = this.m = desk(w, h, this.aspect, this.src.kind === 'text');
      Object.assign(this.bk.style, { left: m.x + 'px', top: m.y + 'px', width: (m.mode === 'spread' ? 2 * m.W : m.W) + 'px', height: m.H + 'px' });
      this.stage.classList.toggle('bk-narrow', m.narrow); this.stage.classList.toggle('bk-spread', m.mode === 'spread');
      this.gen++; this.counts.clear(); this.starts = null;
      for (const l of [...this.leaves, this.meas, this.bg]) { l.size(m, this.spread ? (l.side === 'right' ? 'right' : 'left') : 'single'); l.gen = -1; }
    }
    /* положить в страницу главу s и открыть её страницу p (p за концом главы — чистая страница) */
    put(l, s, p) {
      const job = l.q.then(async () => {
        if (this.dead) return;
        if (l.s !== s || l.gen !== this.gen) {
          const g = this.gen; l.s = -1;
          const n = await this.src.load(l, s);
          if (g !== this.gen || this.dead) return;
          l.s = s; l.gen = g; l.n = n; this.counts.set(s, n);
        }
        l.blank = p >= l.n; l.p = Math.min(p, l.n - 1);
        l.box.style.visibility = l.blank ? 'hidden' : '';
        await this.src.show(l, l.p);
        this.furnish(l);
      });
      l.q = job.catch(e => console.error(e));
      return job;
    }
    async pages(s) { if (!this.counts.has(s)) await this.put(this.meas, s, 0); return this.counts.get(s) || 1; }
    norm(pos) { return this.spread ? { s: pos.s, p: pos.p - (pos.p % 2) } : pos; }
    async next(pos) {
      const n = await this.pages(pos.s);
      if (pos.p + this.step < n) return { s: pos.s, p: pos.p + this.step };
      return pos.s + 1 < this.src.count ? { s: pos.s + 1, p: 0 } : null;
    }
    async prev(pos) {
      if (pos.p > 0) return { s: pos.s, p: Math.max(0, pos.p - this.step) };
      if (pos.s === 0) return null;
      return this.norm({ s: pos.s - 1, p: (await this.pages(pos.s - 1)) - 1 });
    }
    /* место из {s, p} | {s, f — доля главы} | {s, anchor} */
    async resolve(at) {
      const s = clamp(at.s | 0, 0, this.src.count - 1);
      if (at.anchor && this.src.anchor) { await this.put(this.meas, s, 0); return this.norm({ s, p: this.src.anchor(this.meas, at.anchor) }); }
      const n = await this.pages(s);
      return this.norm({ s, p: clamp(at.p != null ? at.p : Math.floor((at.f || 0) * n + 0.02), 0, n - 1) });   // 0.02 — округление сохранённой доли
    }
    /* свободная страница: лучше та, где уже лежит нужная глава */
    pick(s, used) {
      const free = this.leaves.filter(l => !used.has(l)), l = free.find(x => x.s === s && x.gen === this.gen) || free.find(x => x.s < 0) || free[0];
      used.add(l); return l;
    }
    furnish(l) {
      if (!this.src.furniture) { l.head.textContent = ''; l.num.textContent = ''; return; }
      const blank = l.blank || l.s < 0;
      l.head.textContent = blank || l.p === 0 ? '' : this.src.head(l.s, l.side);
      l.num.textContent = blank || !this.starts ? '' : String(this.starts[l.s] + l.p + 1);
    }
    /* страницы — на свои места, без загиба */
    arrange() {
      const r = this.roles, vis = new Set(Object.values(r));
      for (const l of this.leaves) {
        const on = vis.has(l);
        l.el.classList.toggle('on', on); l.el.style.visibility = on ? 'visible' : 'hidden';
        l.el.style.zIndex = on ? '1' : '0'; l.el.style.transform = ''; l.el.style.opacity = ''; clip(l.el, '');
        l.el.removeAttribute('aria-hidden'); if (!on) l.el.setAttribute('aria-hidden', 'true');
      }
      if (this.spread) { r.L.size(this.m, 'left'); r.L.el.style.left = '0px'; r.R.size(this.m, 'right'); r.R.el.style.left = this.m.W + 'px'; }
      else { r.S.size(this.m, 'single'); r.S.el.style.left = '0px'; }
      for (const l of vis) this.furnish(l);
      for (const e of [this.shade, this.flapW, this.gloss]) e.style.visibility = 'hidden';
    }
    emit(kind) { this.on.moved?.(kind); }

    /* открыть книгу на месте at */
    async open(at) {
      try { await document.fonts?.ready; } catch (e) { /* */ }
      if (this.dead) return;
      this.layout();
      await this.show(await this.resolve(at), 'open');
      this.paginate();
    }
    /* новое место сразу (оглавление, ссылка, закладка, ползунок) */
    async show(pos, kind = 'jump') {
      this.abort();
      const t = ++this.tok, used = new Set();
      if (this.spread) {
        const L = this.pick(pos.s, used), R = this.pick(pos.s, used); L.size(this.m, 'left'); R.size(this.m, 'right');
        await Promise.all([this.put(L, pos.s, pos.p), this.put(R, pos.s, pos.p + 1)]);
        if (t !== this.tok || this.dead) return;
        this.roles = { L, R };
      } else {
        const S = this.pick(pos.s, used); S.size(this.m, 'single');
        await this.put(S, pos.s, pos.p);
        if (t !== this.tok || this.dead) return;
        this.roles = { S };
      }
      this.pos = pos; this.arrange(); this.emit(kind); this.prefetch();
    }
    async jump(at) { if (this.m && !this.dead) await this.show(await this.resolve(at), 'jump'); }
    /* шрифт или размер окна: та же доля главы на новой вёрстке */
    async relayout() {
      if (!this.pos || this.dead || !this.stage.clientWidth || !this.stage.clientHeight) return;
      this.abort();
      const f = this.pos.p / (this.counts.get(this.pos.s) || 1);
      this.layout();
      await this.show(await this.resolve({ s: this.pos.s, f }), 'layout');
      this.paginate();
    }
    /* следующая глава заранее — в свободной странице, чтобы ход через конец главы начался сразу */
    prefetch() {
      const pos = this.pos, t = this.tok;
      idle().then(async () => {
        if (t !== this.tok || this.turn || this.dead) return;
        const used = new Set(Object.values(this.roles)), nx = await this.next(pos);
        if (t !== this.tok || this.turn || this.dead) return;
        if (nx) { const l = this.pick(nx.s, used); if (l.s !== nx.s || l.gen !== this.gen) { l.size(this.m, this.spread ? 'left' : 'single'); this.put(l, nx.s, nx.p); } }
        this.src.warm?.(nx, this.spread);
      });
    }
    /* номера страниц по всей книге: вёрстка всех глав в фоне */
    async paginate() {
      const g = this.gen;
      for (let s = 0; s < this.src.count; s++) {
        if (this.counts.has(s)) continue;
        await idle();
        if (g !== this.gen || this.dead) return;
        if (!this.counts.has(s)) await this.put(this.bg, s, 0);
        if (g !== this.gen || this.dead) return;
      }
      if (this.src.kind === 'text') this.bg.box.replaceChildren();
      this.bg.s = -1;
      const starts = []; let acc = 0;
      for (let s = 0; s < this.src.count; s++) { starts.push(acc); const n = this.counts.get(s) || 1; acc += this.spread ? Math.ceil(n / 2) * 2 : n; }
      this.starts = starts; this.total = acc;
      for (const l of Object.values(this.roles)) this.furnish(l);
      this.on.pages?.();
    }
    folio(pos = this.pos) { return this.starts && pos ? this.starts[pos.s] + pos.p + 1 : null; }

    /* ---------- загиб ---------- */
    async planF() {
      const tgt = await this.next(this.pos);
      if (!tgt) { this.on.end?.(); return null; }
      const used = new Set(Object.values(this.roles));
      if (this.spread) {
        // лист — текущая правая; на обороте — следующая левая; под ним — следующая правая; левая лежит
        const flap = this.pick(tgt.s, used), under = this.pick(tgt.s, used);
        flap.size(this.m, 'left'); under.size(this.m, 'right');
        await Promise.all([this.put(flap, tgt.s, tgt.p), this.put(under, tgt.s, tgt.p + 1)]);
        return { fwd: true, tgt, leaf: this.roles.R, under, still: this.roles.L, flap, page: true, x: this.m.W, after: { L: flap, R: under } };
      }
      const under = this.pick(tgt.s, used), copy = this.pick(this.pos.s, used);
      under.size(this.m, 'single'); copy.size(this.m, 'single');
      await Promise.all([this.put(under, tgt.s, tgt.p), this.put(copy, this.pos.s, this.pos.p)]);
      return { fwd: true, tgt, leaf: this.roles.S, under, flap: copy, page: false, x: 0, after: { S: under } };
    }
    async planB() {
      const tgt = await this.prev(this.pos);
      if (!tgt) return null;
      const used = new Set(Object.values(this.roles));
      if (this.spread) {
        // тот же ход от прошлого разворота к текущему, от конца к началу: прошлая правая ложится на текущую правую,
        // её оборот — текущая левая, под ней открывается прошлая левая
        const still = this.pick(tgt.s, used), leaf = this.pick(tgt.s, used);
        still.size(this.m, 'left'); leaf.size(this.m, 'right');
        await Promise.all([this.put(still, tgt.s, tgt.p), this.put(leaf, tgt.s, tgt.p + 1)]);
        return { fwd: false, tgt, leaf, under: this.roles.R, still, flap: this.roles.L, page: true, x: this.m.W, after: { L: still, R: leaf } };
      }
      const leaf = this.pick(tgt.s, used), copy = this.pick(tgt.s, used);
      leaf.size(this.m, 'single'); copy.size(this.m, 'single');
      await Promise.all([this.put(leaf, tgt.s, tgt.p), this.put(copy, tgt.s, tgt.p)]);
      return { fwd: false, tgt, leaf, under: this.roles.S, flap: copy, page: false, x: 0, after: { S: leaf } };
    }
    /* страницы на время хода: места, слои и видимость */
    setUp(pl) {
      const side = this.spread ? 'right' : 'single', used = new Set([pl.still, pl.under, pl.leaf, pl.flap].filter(Boolean));
      const lay = (l, sd, x, z) => { l.size(this.m, sd); Object.assign(l.el.style, { left: x + 'px', zIndex: String(z), visibility: 'visible', transform: '', opacity: '' }); clip(l.el, ''); };
      if (pl.still) lay(pl.still, 'left', 0, 2);
      lay(pl.under, side, pl.x, 1);
      lay(pl.leaf, side, pl.x, 3);
      Object.assign(pl.flap.el.style, { left: pl.x + 'px', zIndex: '5', visibility: 'hidden' });
      for (const l of this.leaves) if (!used.has(l)) l.el.style.visibility = 'hidden';
      this.night = getComputedStyle(this.stage).getPropertyValue('--bk-night').trim() === '1';
    }
    paint(gm) {
      const tr = this.turn;
      if (!tr) return;
      if (!gm) {
        for (const e of [this.shade, this.flapW, this.gloss]) e.style.visibility = 'hidden';
        tr.flap.el.style.visibility = 'hidden'; clip(tr.leaf.el, ''); return;
      }
      const W = this.m.W, H = this.m.H, x = tr.x + 'px', lifted = poly(gm.lifted), M = mat(gm.m);
      const k = Math.min(1, 6.4 * gm.done * (1 - gm.done)), lift = Math.sin(Math.PI * gm.done), { ang, g0, depth } = gm;
      clip(tr.leaf.el, poly(gm.kept));
      // бумага оборота с тенью от всего листа
      Object.assign(this.flap.style, { left: x, width: W + 'px', height: H + 'px', transform: M }); clip(this.flap, lifted);
      this.flapW.style.filter = `drop-shadow(0 2px 10px rgba(0,0,0,${(0.26 * k).toFixed(3)}))`; this.flapW.style.visibility = 'visible';
      // страница на обороте
      const [a, b, c, d, e, f] = gm.m, fl = tr.flap.el;
      if (tr.page) { fl.style.transform = mat([-a, -b, c, d, a * W + e, b * W + f]); clip(fl, poly(gm.lifted.map(q => ({ x: W - q.x, y: q.y })))); fl.style.opacity = ''; }
      else { fl.style.transform = M; clip(fl, lifted); fl.style.opacity = '0.1'; }
      fl.style.visibility = 'visible';
      // свет на обороте: тень у сгиба, блик по изгибу, тень к краю; ночью — светлые канты вместо теней
      const crease = g0 + Math.min(24, depth * 0.1), px = v => v.toFixed(1) + 'px', a3 = v => (v * k).toFixed(3);
      Object.assign(this.gloss.style, { left: x, width: W + 'px', height: H + 'px', transform: M, visibility: 'visible' }); clip(this.gloss, lifted);
      this.gloss.style.backgroundImage = this.night
        ? `linear-gradient(${ang}deg, rgba(255,255,255,${a3(0.2)}) ${px(g0)}, rgba(255,255,255,${a3(0.06)}) ${px(crease)}, rgba(255,255,255,${a3(0.14)}) ${px(g0 + depth * 0.45)}, rgba(255,255,255,${a3(0.18)}) ${px(g0 + depth)})`
        : `linear-gradient(${ang}deg, rgba(0,0,0,${a3(0.12 + 0.1 * lift)}) ${px(g0)}, rgba(255,255,255,0) ${px(crease)}, rgba(255,255,255,${a3(tr.page ? 0.12 : 0.5)}) ${px(g0 + depth * 0.45)}, rgba(0,0,0,${a3(0.06)}) ${px(g0 + depth)})`;
      // тень поднятого листа на открывшейся странице
      const reach = Math.min(W * 0.3, 20 + depth * 0.25);
      Object.assign(this.shade.style, { left: x, width: W + 'px', height: H + 'px', visibility: 'visible' }); clip(this.shade, lifted);
      this.shade.style.backgroundImage = `linear-gradient(${ang}deg, rgba(0,0,0,${a3(0.14 + 0.2 * lift)}) ${px(g0)}, rgba(0,0,0,0) ${px(g0 + reach)})`;
    }
    point(p) { const tr = this.turn; if (!tr) return; tr.pt = p; this.paint(fold(p, tr.corner, this.m.W, this.m.H)); }
    /* начать ход: false — листать некуда или идёт другая подготовка */
    async begin(fwd, top) {
      if (!this.m || !this.pos || this.turn || this.planning || this.dead) return false;
      this.planning = true;
      const g = this.gen, t = this.tok;
      let pl = null;
      try { pl = fwd ? await this.planF() : await this.planB(); } catch (e) { console.error(e); } finally { this.planning = false; }
      if (!pl || g !== this.gen || t !== this.tok || this.turn || this.dead) return false;
      const W = this.m.W, c = { x: W, y: top ? 0 : this.m.H }, flat = { x: W - 0.5, y: c.y }, turned = { x: -W - 2, y: c.y };
      this.setUp(pl);
      this.turn = { ...pl, corner: c, flat, turned, ok: undefined, pt: fwd ? flat : turned };
      this.point(this.turn.pt);
      return true;
    }
    settle(ok) {
      const tr = this.turn;
      if (!tr) return;
      cancelAnimationFrame(this.raf); this.turn = null;
      if (ok) { this.pos = tr.tgt; this.roles = tr.after; }
      this.arrange();
      if (ok) this.emit(tr.fwd ? 'forward' : 'back');
      this.prefetch();
    }
    /* ход, который доворачивается сам, — досчитать сразу; ход под пальцем — вернуть лист */
    quick() { const tr = this.turn; if (!tr || tr.ok === undefined) return false; this.run++; this.settle(tr.ok); return true; }
    abort() { if (!this.turn) return; this.run++; this.settle(this.turn.ok === true); }
    /* -> Promise<boolean>: true — дошла до конца, false — её прервали */
    animate(from, to, ms, ease, path = null) {
      cancelAnimationFrame(this.raf);
      const run = ++this.run;
      if (this.reduced || ms <= 0) { this.point(path ? path(1) : to); return Promise.resolve(true); }
      return new Promise(res => {
        const t0 = performance.now();
        const frame = now => {
          if (run !== this.run || this.dead) { res(false); return; }
          const t = Math.min(1, (now - t0) / ms), k = ease(t);
          this.point(path ? path(k) : { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k });
          if (t < 1) this.raf = requestAnimationFrame(frame); else res(true);
        };
        this.raf = requestAnimationFrame(frame);
      });
    }
    /* нажатие, клавиша, кнопка: полный ход по дуге; быстрые нажатия листают быстро */
    async flip(fwd) {
      if (this.turn && !this.quick()) return false;
      if (!await this.begin(fwd, false)) return false;
      const tr = this.turn, { W, H } = this.m, c = tr.corner;
      tr.ok = true;
      const done = await this.animate(null, null, this.spread ? 650 : 520, easeIO, fwd ? t => arc(t, c, W, H) : t => arc(1 - t, c, W, H));
      if (done && this.turn === tr) this.settle(true);
      return true;
    }
    async dragStart(fwd, top) { if (this.turn) this.quick(); return this.begin(fwd, top); }
    /* вперёд палец держит угол; назад лист приходит из перевёрнутого положения вдвое быстрее пальца */
    dragMove(dx, dy) {
      const tr = this.turn;
      if (!tr || tr.ok !== undefined) return;
      this.point(tr.fwd ? { x: tr.corner.x + dx, y: tr.corner.y + dy } : { x: tr.turned.x + 2 * Math.max(0, dx), y: tr.corner.y + dy * 0.5 });
    }
    dragEnd(vx) {
      const tr = this.turn;
      if (!tr || tr.ok !== undefined) return;
      const gm = fold(tr.pt, tr.corner, this.m.W, this.m.H), d = gm ? gm.done : tr.fwd ? 0 : 1;
      const ok = tr.fwd ? (d > 0.2 || vx < -0.3) && vx < 0.3 : (d < 0.8 || vx > 0.3) && vx > -0.3;
      tr.ok = ok;
      const rest = ok === tr.fwd ? 1 - d : d;
      this.animate(tr.pt, tr.fwd === ok ? tr.turned : tr.flat, Math.max(160, Math.round(460 * rest)), easeOut).then(fin => { if (fin && this.turn === tr) this.settle(ok); });
    }

    /* ---------- касания, мышь, колесо ---------- */
    locate(cx, cy) {
      const r = this.bk.getBoundingClientRect(), x = cx - r.left, y = cy - r.top, W = this.m.W, pad = this.m.pad;
      const side = this.spread ? (x < W ? 'left' : 'right') : 'single', px = side === 'right' ? x - W : x;
      const margin = side === 'left' ? (px < pad.o ? 'outer' : null) : side === 'right' ? (px > W - pad.o ? 'outer' : null) : px < pad.o ? 'left' : px > W - pad.i ? 'right' : null;
      return { x, y, side, px, W, H: r.height, margin, share: px / W, inside: x >= 0 && y >= 0 && x <= r.width && y <= r.height };
    }
    bind() {
      const st = this.stage;
      this.h = {
        down: e => this.down(e), move: e => this.move(e), up: e => this.up(e, false), cancel: e => this.up(e, true), wheel: e => this.wheel(e),
        click: e => { if (performance.now() - (this.dragged || 0) < 500) { e.preventDefault(); e.stopPropagation(); } },
      };
      st.addEventListener('pointerdown', this.h.down); st.addEventListener('pointermove', this.h.move);
      addEventListener('pointerup', this.h.up); addEventListener('pointercancel', this.h.cancel);
      st.addEventListener('wheel', this.h.wheel, { passive: false }); st.addEventListener('click', this.h.click, true);
      this.ro = new ResizeObserver(() => {
        if (this.stage.clientWidth === this.sw && this.stage.clientHeight === this.sh) return;
        clearTimeout(this.rt); this.rt = setTimeout(() => this.relayout(), 140);
      });
      this.ro.observe(st);
    }
    down(e) {
      if (!this.pos || e.button > 0 || !e.isPrimary || this.g?.drag) return;
      const s = this.locate(e.clientX, e.clientY), mouse = e.pointerType === 'mouse';
      const edge = s.side === 'left' ? s.share < 0.25 : s.side === 'right' ? s.share > 0.75 : s.share < 0.22 || s.share > 0.78;
      const now = performance.now();
      this.g = { id: e.pointerId, mouse, x0: e.clientX, y0: e.clientY, t0: now, s, link: e.target.closest?.('a,button'), sel: !!String(getSelection?.() || '').trim(),
        can: !this.pan && s.inside && (!mouse || edge), drag: false, vx: 0, lx: e.clientX, lt: now };
    }
    move(e) {
      const g = this.g;
      if (!g || g.id !== e.pointerId) return;
      if (g.mouse && e.buttons === 0) { this.up(e, true); return; }
      const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
      if (!g.drag) {
        if (!g.can || Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy)) return;
        g.drag = true; g.fwd = dx < 0;
        try { this.stage.setPointerCapture(e.pointerId); } catch (x) { /* палец уже отпущен */ }
        getSelection?.()?.removeAllRanges?.();
        g.ready = this.dragStart(g.fwd, g.s.y < g.s.H / 2).then(ok => { g.ok = ok; if (ok && g.mv) this.dragMove(...g.mv); return ok; });
      }
      const now = performance.now();
      g.vx = 0.7 * ((e.clientX - g.lx) / Math.max(1, now - g.lt)) + 0.3 * g.vx; g.lx = e.clientX; g.lt = now;
      g.mv = [dx, dy];
      if (g.ok) this.dragMove(dx, dy);
    }
    up(e, cancel) {
      const g = this.g;
      if (!g || g.id !== e.pointerId) return;
      this.g = null;
      if (g.drag) { this.dragged = performance.now(); g.ready.then(ok => { if (ok) this.dragEnd(cancel ? 0 : g.vx); }); return; }
      if (cancel || Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > 10 || performance.now() - g.t0 > 500) return;
      if (g.link || g.sel || String(getSelection?.() || '').trim()) return;
      const s = g.s;
      if (!s.inside) { this.flip(s.x > (this.spread ? this.m.W : this.m.W / 2)); return; }   // стол вокруг книги
      if (g.mouse) {   // мышью листают полем страницы: щелчок по тексту — это щелчок по тексту
        if (s.margin === 'left') this.flip(false); else if (s.margin === 'right') this.flip(true); else if (s.margin === 'outer') this.flip(s.side === 'right');
        return;
      }
      if (s.side === 'right') { this.flip(true); return; }
      if (s.side === 'left') { this.flip(false); return; }
      if (s.share < 0.3) this.flip(false); else if (s.share > 0.7) this.flip(true);
    }
    wheel(e) {
      if (e.ctrlKey || e.metaKey || !this.pos || this.pan) return;
      e.preventDefault();
      const w = this.wh || (this.wh = { sum: 0, lock: false, t: 0 });
      w.sum += (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode === 1 ? 30 : e.deltaMode === 2 ? 300 : 1);
      clearTimeout(w.t); w.t = setTimeout(() => { w.lock = false; w.sum = 0; }, 200);   // инерция трекпада — тот же жест
      if (!w.lock && Math.abs(w.sum) >= 40) { w.lock = true; this.flip(w.sum > 0); w.sum = 0; }
    }
    setPan(on) { this.pan = !!on; this.stage.classList.toggle('bk-pan', this.pan); for (const l of this.leaves) l.pan = this.pan; }
    visible() { return Object.values(this.roles); }
    destroy() {
      this.dead = true; this.run++; cancelAnimationFrame(this.raf); clearTimeout(this.rt); this.ro?.disconnect();
      const st = this.stage;
      st.removeEventListener('pointerdown', this.h.down); st.removeEventListener('pointermove', this.h.move);
      removeEventListener('pointerup', this.h.up); removeEventListener('pointercancel', this.h.cancel);
      st.removeEventListener('wheel', this.h.wheel); st.removeEventListener('click', this.h.click, true);
      st.classList.remove('bk-desk', 'bk-text', 'bk-pdf', 'bk-narrow', 'bk-spread', 'bk-pan');
    }
  }

  /* ---------- стиль: бумага днём и ночью, стол, страницы, слои загиба ---------- */
  const CSS = `
.bk-desk{--bk-paper:#fbf8f1;--bk-back:#efe9dd;--bk-desk:#e6e3dc;--bk-ink:#26231f;--bk-soft:#9a9285;--bk-fold:rgba(0,0,0,.085);--bk-near:rgba(0,0,0,.02);--bk-edge:rgba(0,0,0,.045);--bk-night:0;
  position:relative;overflow:hidden!important;background:var(--bk-desk);touch-action:none;-webkit-tap-highlight-color:transparent;overscroll-behavior:none}
.bk-desk.bk-narrow{background:var(--bk-paper)}
.bk-desk.bk-pan{touch-action:pan-x pan-y}
.bk{position:absolute}
.bk-desk:not(.bk-narrow) .bk{box-shadow:0 18px 50px rgba(0,0,0,.16),0 2px 6px rgba(0,0,0,.08)}
.bk-clip{position:absolute;inset:0;overflow:hidden}
.pv{position:absolute;top:0;left:0;overflow:hidden;background:var(--bk-paper);transform-origin:0 0;will-change:transform,clip-path;contain:layout paint;color:var(--bk-ink)}
.bk-desk:not(.bk-narrow) .pv:not(.left):not(.right){background:linear-gradient(90deg,var(--bk-edge),transparent 30px),var(--bk-paper)}
.pv.left{background:linear-gradient(270deg,var(--bk-fold),var(--bk-near) 18px,transparent 44px),var(--bk-paper)}
.pv.right{background:linear-gradient(90deg,var(--bk-fold),var(--bk-near) 18px,transparent 44px),var(--bk-paper)}
.pv-head{position:absolute;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:center;font:500 10.5px/1 "PT Serif",Georgia,serif;letter-spacing:.14em;text-transform:uppercase;color:var(--bk-soft);pointer-events:none}
.pv-num{position:absolute;text-align:center;font:12.5px/1 "PT Serif",Georgia,serif;font-variant-numeric:tabular-nums;color:var(--bk-soft);pointer-events:none}
.pv-box{position:absolute;overflow:hidden;overflow:clip}
.bk-pan .pv-box{overflow:auto}
.bk-shade,.bk-flapw,.bk-gloss{position:absolute;top:0;left:0;pointer-events:none;visibility:hidden}
.bk-shade{z-index:2}.bk-flapw{inset:0;z-index:4}.bk-gloss{z-index:6;transform-origin:0 0}
.bk-flap{position:absolute;top:0;transform-origin:0 0;background:var(--bk-back);will-change:transform,clip-path}
.bk-off{position:absolute;left:-30000px;top:0;visibility:hidden;pointer-events:none}
.bk-pdf .pv{background:#fff}
.bk-pdf .pv-box{display:grid;place-items:center}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .bk-desk{--bk-paper:#151515;--bk-back:#202020;--bk-desk:#0c0c0d;--bk-ink:#ebe8e3;--bk-soft:#8e8a84;--bk-fold:rgba(255,255,255,.05);--bk-near:rgba(255,255,255,.012);--bk-edge:rgba(255,255,255,.03);--bk-night:1}}
:root[data-theme="dark"] .bk-desk{--bk-paper:#151515;--bk-back:#202020;--bk-desk:#0c0c0d;--bk-ink:#ebe8e3;--bk-soft:#8e8a84;--bk-fold:rgba(255,255,255,.05);--bk-near:rgba(255,255,255,.012);--bk-edge:rgba(255,255,255,.03);--bk-night:1}
@media print{.bk-desk{display:none}}`;
  function styles() { if (document.getElementById('bkStyle')) return; const s = document.createElement('style'); s.id = 'bkStyle'; s.textContent = CSS; document.head.appendChild(s); }

  window.StepPages = { Book: (o) => { styles(); return new Book(o); }, fold, desk, arc };
})();
