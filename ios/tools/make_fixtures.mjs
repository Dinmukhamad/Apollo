// Builds the test fixtures of ApolloCore with the site's own code (index.html, public/english.js):
//  - python_full.json, python_no_notes.json, english_full.json — records as the site keeps them, plus fields the app does not know;
//  - merge_python.json, merge_english.json — conflict cases and the result the site's merge gives for each;
//  - summary_python.json, summary_english.json — what the «Мои курсы» cards show for given records and dates.
// Deterministic (seeded): run  node ios/tools/make_fixtures.mjs  and commit the result.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadSite } from './site.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT = path.resolve(HERE, '../ApolloCore/Tests/ApolloCoreTests/Fixtures');
const TODAY = '2026-12-21';
const clock = { now: TODAY + 'T09:00:00Z' };
const site = loadSite({ clock });
if (site.errors.length) throw site.errors[0];
const S = site.pick(['validate', 'merge3', 'signature', 'cj', 'initial', 'CURRICULUM', 'MERGE_ONE', 'MERGE_MAPS', 'MERGE_NOTES']);
const clone = x => JSON.parse(JSON.stringify(x));
const write = (name, data) => { fs.writeFileSync(path.join(OUT, name), JSON.stringify(data, null, 1) + '\n'); console.log('wrote', name); };

/* ---------- seeded random ---------- */
let seed = 20261221;
const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = a => a[int(0, a.length - 1)];
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const pastDate = () => addDays('2026-10-27', int(0, 54));
const WORDS = ['цикл', 'срез', 'функция', 'тест', 'SQL', 'JOIN', 'индекс', 'commit', 'ветка', 'ошибка', 'вывод', 'Ünïcödé ✓', 'emoji 🚀', 'кавычки "x"', 'слэш \\ n', 'табуляция\tи\nперенос'];
const text = (n = 4) => Array.from({ length: n }, () => pick(WORDS)).join(' ');
const dayKey = () => `w${int(1, 44)}d${int(1, 5)}`;
const taskKey = () => `${dayKey()}t${pick(['01', '02', '05', '09', '12', '19', 'b1', 'b3', 'p', '3', '7'])}`;

/* ---------- valid records of the Python course, by section ---------- */
const GEN = {
  days: () => rnd() < 0.25 ? { date: pastDate(), outcome: text(5), auto: true, aj: rnd() < 0.5, completed: true }
    : rnd() < 0.2 ? { date: '', minutes: '', independence: '', hint: '', outcome: text(2), evidence: '', tests: '', completed: false }
    : { date: pastDate(), minutes: String(int(20, 300)), independence: String(int(0, 4)), hint: pick(['H0', 'H1', 'H2', 'H3', 'H4']), outcome: text(5),
        evidence: 'commit ' + int(1000, 9999), tests: 'pytest ' + int(3, 40) + ' passed', error: rnd() < 0.5 ? text(4) : '', commit: 'feat-' + int(1, 99),
        docs: rnd() < 0.3 ? 'Stepik' : text(3), decision: text(2), completed: true },
  tasks: () => { const passed = rnd() < 0.7, d = pastDate(); return { passed, attempts: int(1, 9), hint: pick(['H0', 'H1', 'H2', 'H3', 'H4']), code: 'def f(x):\n    return x * 2  # ' + text(1), date: d, ...(rnd() < 0.6 ? { lvl: int(1, 3) } : {}), ...(passed && rnd() < 0.8 ? { sd: d } : {}) }; },
  quiz: () => { const b = int(0, 100); return { first: int(0, b), best: b, last: int(0, 100), attempts: int(1, 5), date: pastDate(), ver: 'v' + int(1, 3), ...(rnd() < 0.5 ? { qs: [1, 0, 2, 3, 1].slice(0, int(1, 5)) } : {}) }; },
  reviews: () => ({ date: pastDate(), outcome: pick(['passed', 'repeat']), note: text(2), attempts: rnd() < 0.5 ? [{ date: pastDate(), outcome: 'repeat', note: text(1) }] : [], ...(rnd() < 0.6 ? { cards: [{ t: 'q', ok: true }, { t: 't', ok: rnd() < 0.5 }, { t: 'e', ok: true }] } : {}) }),
  scores: () => ({ date: pastDate(), reviewer: 'ИИ-наставник · экзамен недели', evidence: 'Решил задачу экзамена и исправил код с ошибкой', decision: text(2), next: text(2),
    theory: String(int(10, 20)), practice: String(int(10, 25)), independent: String(int(10, 25)), debug: String(int(5, 15)), explain: String(int(5, 15)) }),
  plan: () => int(4, 16),
  'n.recall': () => text(3), 'n.iv': () => text(6), 'n.steps': () => [true, false, rnd() < 0.5], 'n.code': () => 'print(' + int(1, 99) + ')',
  'n.seen': () => true, 'n.roadmap': () => true, 'n.time': () => int(1, 600), 'n.tday': () => int(1, 600), 'n.hints': () => ['H1: ' + text(3), 'H2: ' + text(4)],
  'n.ai': () => ({ v: pick(['верно', 'частично', 'неверно']), f: text(6), s: text(3), d: pastDate(), a: 'h' + int(100, 999) }),
  'n.st': () => { const ok = rnd() < 0.7; return { ok, n: int(1, 6), h: int(0, 4), ...(rnd() < 0.5 ? { code: 'x = ' + int(1, 9) } : {}), ...(ok ? { d: pastDate() } : {}), ...(ok && rnd() < 0.2 ? { sp: true } : {}), ...(rnd() < 0.3 ? { ah: ['подсказка ' + text(2)] } : {}) }; },
  'n.journal': () => ({ date: pastDate(), minutes: String(int(10, 200)), independence: '2', hint: 'H1', outcome: text(3), evidence: '', tests: '', error: '', commit: '', docs: '', decision: '', completed: false }),
  'n.exam': () => ({ made: pastDate(), task: { title: text(2), text: text(8), solution: 'def f():\n    pass', tests: [{ in: '1', out: '2' }] },
    bug: { text: text(3), code: 'x=1', solution: 'x=2', note: text(2), tests: [{ in: '', out: '2' }] }, questions: [text(3), text(3), text(3)], answers: [text(2), text(2), text(2)],
    ans: { code: '', fix: '', why: '', q: ['', '', ''] }, res: { task: -1, bug: -1, feedback: '', graded: '' } }),
  'n.rv': () => ({ n: 3, res: { 'w3d2:q': { ok: true, tries: 1, given: 'b' } }, code: { 'w3d2:t': 'print(2)' }, ans: { 'w3d2:e': text(3) }, tries: { 'w3d2:t': 2 } }),
  'n.focus': () => [{ s: 1765000000000 + int(0, 9e8), m: 25, f: 1500, a: int(0, 90), n: int(0, 3), r: 'done', t: 1765000000000 + int(0, 9e8) }],
};
const KEYS = {
  days: dayKey, tasks: taskKey, quiz: dayKey, reviews: () => `${dayKey()}@${pastDate()}+${pick([1, 3, 7, 14])}`, scores: () => String(int(1, 44)), plan: pastDate,
  'n.recall': dayKey, 'n.iv': dayKey, 'n.steps': dayKey, 'n.code': taskKey, 'n.seen': () => `${dayKey()}:${pick(['warm', 'theory', 'quiz', 'log', 'q3', 't02', 'tb1'])}`,
  'n.roadmap': () => pick(['variables', 'loops', 'functions', 'list-comprehensions', 'decorators', 'pip', 'testing', 'fastapi']), 'n.time': dayKey, 'n.tday': pastDate,
  'n.hints': () => rnd() < 0.5 ? dayKey() : taskKey(), 'n.ai': () => rnd() < 0.7 ? taskKey() : `${dayKey()}:${pick(['warm', 'iv', 'log', 'week'])}`,
  'n.st': () => `${int(2, 15)}-${int(1, 4)}:${pick(['t', 'q', 'r', 'g'])}${int(1, 12)}`, 'n.journal': dayKey, 'n.exam': () => String(int(1, 44)),
  'n.rv': () => TODAY, 'n.focus': pastDate,
};
const SECTIONS = Object.keys(GEN);
const get = (s, sec) => sec.startsWith('n.') ? (s.notes[sec.slice(2)] ||= {}) : (s[sec] ||= {});

function richState(size) {
  const s = S.initial();
  s.activeWeek = int(1, 44); s.theme = pick(['light', 'dark']);
  s.pauses = [{ fromWeek: 3, weeks: 1, reason: 'отпуск' }];
  s.gates = { 1: { 0: true, 1: true, 2: true, 3: false }, 2: { 0: true } };
  s.passed = { 1: true, 2: false };
  for (const sec of SECTIONS) for (let i = 0; i < size; i++) get(s, sec)[KEYS[sec]()] = GEN[sec]();
  return S.validate(s);
}
const canonical = s => { const v = S.validate(s); if (S.cj(S.validate(v)) !== S.cj(v)) throw new Error('validate is not stable'); return v; };

/* fields the app does not know: on top, in notes and inside records (the site drops them on its next load; the app must not) */
const withUnknown = s => {
  const x = clone(s);
  x.futureSection = { added: '2027-01-01', list: [1, 2.5, -3e-7, true, null, 'строка'] };
  x.notes.futureNotes = { 'w1d1': { deep: { deeper: ['x'] } } };
  const someDay = Object.keys(x.days)[0];
  if (someDay) x.days[someDay].futureField = 'не трогать';
  return x;
};

fs.mkdirSync(OUT, { recursive: true });
const full = canonical(richState(6));
write('python_full.json', withUnknown(full));
const noNotes = clone(full); delete noNotes.notes;
write('python_no_notes.json', noNotes);

/* ---------- merge cases: base, this device, the database, which save is later → the site's result ---------- */
function mutate(s, n) {
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (r < 0.08) { s.activeWeek = int(1, 44); continue; }
    if (r < 0.12) { s.theme = s.theme === 'dark' ? 'light' : 'dark'; continue; }
    if (r < 0.15) { s.pauses = rnd() < 0.5 ? [] : [...s.pauses, { fromWeek: int(1, 44), weeks: int(1, 3), reason: text(1) }]; continue; }
    const sec = pick(SECTIONS), map = get(s, sec), keys = Object.keys(map);
    const op = rnd();
    if (op < 0.35 && keys.length) delete map[pick(keys)];
    else if (op < 0.7 && keys.length) map[pick(keys)] = GEN[sec]();
    else map[KEYS[sec]()] = GEN[sec]();
  }
  return canonical(s);
}
const cases = [];
for (let i = 0; i < 40; i++) {
  const base = canonical(richState(int(1, 2)));
  const local = mutate(clone(base), int(0, 8)), remote = mutate(clone(base), int(0, 8));
  // a few records changed on both sides on purpose
  const doneDay = () => { let d; do d = GEN.days(); while (!d.completed); return d; };
  if (i % 3 === 0) { const k = 'w7d2'; local.days[k] = doneDay(); remote.days[k] = doneDay(); }
  const noBase = i % 10 === 9, localWins = rnd() < 0.5;
  const L = canonical(local), R = canonical(remote);
  // the app's unknown fields ride along on both sides (top level and notes only: inside records the site keeps whole records)
  const Lx = clone(L), Rx = clone(R);
  if (i % 2 === 0) { Lx.appOnlyLocal = { n: i }; Rx.appOnlyRemote = [i]; Rx.notes.futureNotes = { k: i }; }
  const expected = S.merge3(noBase ? null : S.signature(base), clone(Lx), clone(Rx), localWins);
  cases.push({ name: `case${String(i).padStart(2, '0')}`, base: noBase ? null : base, local: Lx, remote: Rx, localWins, expected });
}
write('merge_python.json', { today: TODAY, cases });

/* ---------- what the course card shows (Python): records × date → numbers of the site ---------- */
const summary = (state, day) => {
  clock.now = day + 'T09:00:00Z';
  return site.run(`(()=>{state=validate(${JSON.stringify(state)});reconcilePassed();
    const q=nextQuest(),lv=levelInfo(xpParts().total),sk=streaks();
    return {done:completed().length,week:q.w.n,phase:q.w.phase,day:q.i,allDone:q.allDone,xp:xpParts().total,level:lv.L,into:lv.into,need:lv.need,
      rank:rank(),passed:PH.filter(p=>state.passed[p.id]).map(p=>p.id),streak:sk.cur,best:sk.best,today:sk.today,due:rvQueue().length};})()`);
};
// a streak-rich state: 5+ solved code tasks on many recent days
const streaky = clone(full);
for (let d = 0; d < 20; d++) {
  const day = addDays('2026-12-21', -d); if (d === 6 || d === 13) continue;
  for (let t = 1; t <= 5 + (d % 2); t++) streaky.notes.st[`${2 + (d % 10)}-${1 + (t % 3)}:t${t + d % 7}`] = { ok: true, n: 1, h: t % 5, d: day };
}
// world 1 passed: every gate ticked, week 6 check 80+, independence 2+ on two dates — and world 2 ticked without the right to it
const world = clone(full);
for (let w = 1; w <= 7; w++) for (let d = 1; d <= 5; d++) world.days[`w${w}d${d}`] = { date: w % 2 ? '2026-11-02' : '2026-11-09', minutes: '90', independence: '3', hint: 'H1', outcome: 'Решил все задачи дня', evidence: 'commit 1', tests: 'pytest 9 passed', error: '', commit: 'w', docs: '', decision: 'дальше', completed: true };
world.gates[1] = Object.fromEntries(S.CURRICULUM.phases[0].gate.map((_, i) => [i, true]));
world.scores['6'] = { date: '2026-11-10', reviewer: 'ИИ', evidence: 'Экзамен недели сдан полностью и честно', decision: 'дальше', next: 'мир 2', theory: '18', practice: '22', independent: '22', debug: '13', explain: '13' };
world.passed = { 1: true, 2: true };
const states = { full, streaky: canonical(streaky), world: canonical(world), empty: canonical(S.initial()) };
for (const c of cases.slice(0, 6)) states[c.name] = c.expected;
const sumCases = [];
for (const name of Object.keys(states))
  for (const day of ['2026-12-21', '2026-12-24', '2026-12-26', '2027-02-01'])
    sumCases.push({ name: `${name}@${day}`, state: name, today: day, expected: summary(states[name], day) });
clock.now = TODAY + 'T09:00:00Z';
write('summary_python.json', { states, cases: sumCases });

/* ---------- English: the merge of english.js and the card's numbers ---------- */
const enSrc = fs.readFileSync(path.join(ROOT, 'public/english.js'), 'utf8');
const between = (a, b) => { const i = enSrc.indexOf(a), j = enSrc.indexOf(b, i); if (i < 0 || j < 0) throw new Error('english.js: ' + a); return enSrc.slice(i, j); };
const enCtx = vm.createContext({});
vm.runInContext(between('function tidy', '\nconst stored') + between('const newer', '\n/* ---------- сервер'), enCtx);
const enMerge = vm.runInContext('merge', enCtx);
const enCard = (st, day) => {
  clock.now = day + 'T09:00:00Z';
  return site.run(`(()=>{const st=${JSON.stringify(st)},t=today(),steps=st.steps||{},sum=st.summary||{};
    const done=Object.keys(steps).filter(k=>/^m\\d+d\\d+:complete$/.test(k)&&steps[k]?.done).length;
    const due=Object.values(st.cards||{}).filter(c=>c?.due&&c.due<=t).length;
    const sk=enStreak(st);
    return {started:Object.keys(steps).some(k=>/^m\\d+/.test(k)),done,total:sum.total||20,xp:sum.xp||0,rank:sum.rank||'Стажёр',level:sum.level||1,
      debts:sum.debts||0,next:sum.next||null,streak:sk.cur,streakToday:sk.today,due};})()`);
};
const enGen = {
  steps: () => rnd() < 0.4 ? { done: true, at: pastDate(), upd: 1765000000000 + int(0, 9e8) }
    : { tries: int(1, 3), result: { score: int(0, 10), passed: rnd() < 0.6 }, answer: text(5), ...(rnd() < 0.5 ? { passed: true, xp: int(10, 60), at: pastDate() } : {}), upd: 1765000000000 + int(0, 9e8) },
  cards: () => ({ en: 'I am ' + text(1), ru: text(2), from: 'm1d' + int(1, 20), step: int(0, 4), due: addDays('2026-12-15', int(0, 15)), upd: 1765000000000 + int(0, 9e8) }),
  errors: () => ({ said: 'I has', better: 'I have', why: text(2), from: 'W1D1-T3', at: pastDate(), upd: 1765000000000 + int(0, 9e8) }),
};
const enKeys = { steps: () => rnd() < 0.5 ? `m1d${int(1, 20)}:complete` : `W${int(1, 4)}D${int(1, 20)}-T${int(1, 4)}`, cards: () => 'c' + int(1000, 9999), errors: () => 'e' + int(1000, 9999) };
const enState = n => {
  const s = { version: 1, start: '2026-12-08', steps: {}, cards: {}, errors: {}, time: {}, days: {}, settings: { rate: 0.9, goal: 30, upd: 1765000000000 } };
  for (const sec of Object.keys(enGen)) for (let i = 0; i < n; i++) s[sec][enKeys[sec]()] = enGen[sec]();
  for (let i = 0; i < n; i++) { s.time[addDays('2026-12-08', int(0, 13))] = int(1, 70); s.days[addDays('2026-12-08', int(0, 13))] = true; }
  s.summary = { at: '2026-12-20', xp: int(0, 900), rank: 'Оператор', level: 2, done: int(0, 20), total: 20, debts: int(0, 2), next: { month: 1, week: 2, day: 7, title: 'What I can do', kind: 'урок' } };
  return s;
};
const enFull = enState(8);
enFull.futureEnglish = { keep: ['me', 1.25] };
write('english_full.json', enFull);
const enCases = [];
for (let i = 0; i < 30; i++) {
  const base = enState(int(1, 5)), local = clone(base), remote = clone(base);
  for (const side of [local, remote]) for (let k = 0; k < int(0, 6); k++) {
    const sec = pick(Object.keys(enGen)), keys = Object.keys(side[sec]);
    if (keys.length && rnd() < 0.5) side[sec][pick(keys)] = enGen[sec](); else side[sec][enKeys[sec]()] = enGen[sec]();
  }
  remote.time[addDays('2026-12-08', int(0, 13))] = int(1, 99); local.days['2026-12-2' + int(0, 1)] = true;
  if (i % 4 === 0) remote.start = '2026-12-01';
  if (i % 5 === 0) local.settings = { ...local.settings, rate: 1.1, upd: 1766000000000 };
  if (i % 2 === 0) remote.remoteOnly = { i };
  enCases.push({ name: `en${String(i).padStart(2, '0')}`, local, remote: i === 29 ? null : remote, expected: enMerge(clone(local), i === 29 ? null : clone(remote)) });
}
write('merge_english.json', { cases: enCases });
const enStates = { full: enFull, empty: { version: 1, start: TODAY, steps: {}, cards: {}, errors: {}, time: {}, days: {}, settings: {} } };
for (const c of enCases.slice(0, 6)) enStates[c.name] = c.expected;
write('summary_english.json', { states: enStates, cases: Object.keys(enStates).flatMap(name => ['2026-12-10', '2026-12-21', '2026-12-30']
  .map(day => ({ name: `${name}@${day}`, state: name, today: day, expected: enCard(enStates[name], day) }))) });
