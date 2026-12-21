// Builds focus_blocks.json for ApolloCore tests with the site's own focus.js (public/focus.js): random focus sessions
// (start, presence and absence second by second, the phone sleeping, «Остановить») played through the rules of
// focus.js with a fake clock, and what they give — the blocks of each day and the minutes credited to the course —
// after every step; and the merges of two copies of a block. focus.js is not changed: its rules are read from the
// file and run here without the page (the circle, the panel and the server are left out).
// Deterministic (seeded): run  node ios/tools/make_focus.mjs  and commit the result.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT = path.resolve(HERE, '../ApolloCore/Tests/ApolloCoreTests/Fixtures');
const src = fs.readFileSync(path.join(ROOT, 'public/focus.js'), 'utf8');
const from = src.indexOf("'use strict';") + "'use strict';".length, to = src.indexOf('/* ---------- сервер');
if (from < 20 || to < 0) throw new Error('focus.js: the rules are not where they were');
const body = src.slice(from, to);

function engine(clock) {
  const RealDate = Date;
  const FakeDate = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(clock.now); }
    static now() { return clock.now; }
  };
  const document = { get visibilityState() { return clock.present ? 'visible' : 'hidden'; }, hasFocus: () => clock.present };
  const store = new Map();
  const localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const make = new Function('document', 'localStorage', 'Date', 'window', `${body}
    function later() {} function paint() {} function switchUser() {}
    return { set cfg(v) { cfg = v; }, get doc() { return doc; }, set doc(v) { doc = v; }, get here() { return here; },
      start, stop, complete, tick, cleanBlock, mergeBlock, mergeDay, init(u) { user = u; key = 'k'; } };`);
  return make(document, localStorage, FakeDate, {});
}

let seed = 25122026;
const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const chance = p => rnd() < p;
const dateOf = ms => new Date(ms + 5 * 3600000).toISOString().slice(0, 10);  // Asia/Qyzylorda, UTC+5
const T0 = Date.UTC(2026, 11, 21, 4, 0, 0);

const sessions = [];
for (let s = 0; s < 30; s++) {
  const steady = s % 3 === 0;  // no absences and no sleep: blocks get done
  const clock = { now: T0 + int(0, 20) * 3600000 + (s === 7 ? 19 * 3600000 + 1800000 : 0), present: true };
  const E = engine(clock), credit = [];
  E.init('u');
  E.cfg = { course: 'py', today: () => dateOf(clock.now), user: () => 'u', active: () => true, credit: (m, d) => credit.push([m, d]), toast() {}, sfx: null, onChange: null };
  const steps = [];
  const record = (op, extra = {}) => { steps.push({ op, now: clock.now, today: dateOf(clock.now), ...extra, credit: credit.splice(0), here: E.here, days: JSON.parse(JSON.stringify(E.doc.days)) }); };
  E.start(); record('start');
  const n = steady ? int(120, 220) : int(20, 140);
  for (let k = 0; k < n; k++) {
    const r = rnd();
    if (!steady && r < 0.04) { clock.now += int(61, 600) * 1000; }            // the phone slept
    else clock.now += (chance(0.4) ? 1 : int(2, 45)) * 1000;
    if (!steady && chance(0.05)) clock.present = !clock.present;             // left the app, or came back
    if (!clock.present && chance(0.1)) clock.present = true;
    if (chance(steady ? 0.003 : 0.015)) { E.stop(); record('stop'); if (chance(0.5)) { E.start(); record('start'); } continue; }
    if (chance(0.02)) { E.start(); record('start'); continue; }              // a start while one runs: nothing; after a block: the next
    E.tick(); record('tick', { present: clock.present });
  }
  sessions.push(steps);
}

/* two copies of one block */
const blk = () => {
  const r = ['run', 'stop', 'broken', 'done'][int(0, 3)], s = 1766300000000 + int(0, 3) * 1000;
  const b = { s, m: chance(0.9) ? 25 : int(1, 200), f: int(0, 1600) + (chance(0.3) ? 0.25 : 0), a: int(0, 300), n: int(0, 5), r, t: s + int(0, 1600000), w: chance(0.5) ? 0 : s + int(0, 99999), ok: chance(0.8) ? 0 : s + 5000 };
  if (chance(0.6)) b.c = chance(0.5) ? { py: int(0, 1500) } : { py: int(0, 900), en: int(0, 600) };
  if (chance(0.5)) b.k = { py: int(0, 25) };
  if (chance(0.05)) b.r = 'odd';
  if (chance(0.05)) b.s = -1;
  return b;
};
const E = engine({ now: T0, present: true });
const merges = [];
for (let k = 0; k < 300; k++) {
  const a = blk(), b = blk(), ca = E.cleanBlock(a), cb = E.cleanBlock(b), more = [blk(), blk()];
  merges.push({ a, b, ca, cb, merged: ca && cb && ca.s === cb.s ? E.mergeBlock(ca, cb) : null, more, day: E.mergeDay([ca, cb].filter(Boolean), more.map(E.cleanBlock).filter(Boolean)) });
}

fs.writeFileSync(path.join(OUT, 'focus_blocks.json'), JSON.stringify({ sessions, merges }) + '\n');
const ends = sessions.map(s => s[s.length - 1].days).flatMap(d => Object.values(d).flat()).reduce((m, b) => (m[b.r] = (m[b.r] || 0) + 1, m), {});
console.log(`wrote focus_blocks.json: ${sessions.length} sessions, ${sessions.reduce((a, s) => a + s.length, 0)} steps, blocks ${JSON.stringify(ends)}, ${merges.length} merges`);
