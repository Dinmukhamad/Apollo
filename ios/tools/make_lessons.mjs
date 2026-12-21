// Builds lessons_python.json for ApolloCore tests with the site's own code (index.html, served as on the web: Python
// and the AI are available there). For records of several kinds and the material of a few weeks it keeps what the site
// computes: the steps of each day and their states, progress, points, where to continue, what is left before the day
// counts (lessonGate), the results line of the journal, and which days the site records by itself (autoComplete).
// The material is read from protected/ by the tests, so only the records and the answers are stored here.
// Deterministic (seeded): run  node ios/tools/make_lessons.mjs  and commit the result.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSite } from './site.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT = path.resolve(HERE, '../ApolloCore/Tests/ApolloCoreTests/Fixtures');
const TODAY = '2026-12-21';
const clock = { now: TODAY + 'T09:00:00Z' };
const site = loadSite({ clock, web: true });
if (site.errors.length) throw site.errors[0];
const S = site.pick(['validate', 'initial', 'dkey', 'lessonTasks', 'taskId']);
const run = src => site.run(src);
if (!run('PY_OK') || !run('aiOk()')) throw new Error('the site must see Python and the AI here');

const WEEKS = [1, 2, 4, 6, 7, 8, 12, 44];
const read = p => JSON.parse(fs.readFileSync(path.join(ROOT, 'protected', p), 'utf8'));
const index = read('lessons/index.json');
const content = Object.fromEntries(WEEKS.map(n => [n, read(`content/w${String(n).padStart(2, '0')}.json`)]));
const lessons = {};
for (const sec of index.sections) for (const l of sec.lessons) if (l.ready) lessons[l.ready] = { ...l, steps: read(`lessons/${l.ready}.json`).steps };

let seed = 7212026;
const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = a => a[int(0, a.length - 1)];
const chance = p => rnd() < p;
const HINTS = ['H0', 'H0', 'H0', 'H1', 'H2', 'H3', 'H4'];
const past = () => { const d = new Date('2026-11-20T12:00:00Z'); d.setUTCDate(d.getUTCDate() + int(0, 30)); return d.toISOString().slice(0, 10); };
const verdict = ok => ({ v: ok ? 'верно' : pick(['частично', 'неверно']), f: 'отзыв', s: '', d: past(), a: 'abc' });

/* how far a day is done: 0 — untouched, 1 — started, 2 — most of it, 3 — everything the site asks for */
function fillDay(st, n, i, level) {
  const L = content[n].days[i], id = S.dkey(n, i);
  const seen = k => { st.notes.seen[id + ':' + k] = true; };
  if (level === 0) return;
  if (chance(0.6)) seen('warm'); else if (chance(0.5)) st.notes.recall[id] = 'по памяти: ' + int(1, 99);
  if (chance(0.7)) seen('theory');
  if (chance(0.3)) seen('iv');
  /* the test: marks per question, on this material version or an older one */
  if (L.quiz?.length && chance(0.8)) {
    const qs = L.quiz.map(() => level === 3 ? pick([1, 1, 2]) : pick([0, 1, 2, 3]));
    const right = qs.filter(s => s === 1 || s === 2).length, pct = Math.round(right / qs.length * 100);
    st.quiz[id] = { first: Math.round(qs.filter(s => s === 1).length / qs.length * 100), best: pct, last: pct, attempts: int(1, 9), date: past(),
      ver: chance(0.85) ? content[n].version : 'old-version', qs };
  }
  /* tasks of the day and the project step */
  for (const t of S.lessonTasks(L)) {
    const tid = S.taskId(n, i, t);
    const r = level === 3 ? 'pass' : pick(['none', 'none', 'try', 'pass', 'pass']);
    if (r === 'none') continue;
    const hint = level === 3 && chance(0.7) ? 'H0' : pick(HINTS);
    st.tasks[tid] = { passed: r === 'pass', attempts: int(1, 6), hint, code: 'print(1)', date: past(), ...(r === 'pass' && t.level && t.id !== 'p' ? { lvl: t.level } : {}), ...(r === 'pass' && chance(0.5) ? { sd: past() } : {}) };
    if (t.id === 'p' && r === 'pass' && (level === 3 || chance(0.5))) st.notes.ai[tid] = verdict(level === 3 || chance(0.6));
    if (chance(0.3)) st.notes.code[tid] = 'def f():\n    pass';
  }
  /* the project's steps (and the five recovery steps after H3/H4) */
  if (L.project) {
    const all = L.project.steps.length + 5;
    st.notes.steps[id] = Array.from({ length: Math.min(12, all) }, (_, k) => level === 3 ? true : chance(0.4));
  }
  /* the course lessons of weeks 1–6 */
  for (const num of L.stepik || []) {
    const ls = lessons[num.replace('.', '-')];
    if (!ls) continue;
    for (const s of ls.steps) {
      const k = `${ls.ready}:${s.id}`, kind = s.id[0];
      if (level === 3 || chance(0.5)) {
        if (kind === 't') st.notes.st[k] = { ok: true, n: int(1, 4), h: level === 3 ? pick([0, 0, 1]) : int(0, 4), code: 'print(2)', d: past(), ...(chance(0.2) ? { sp: true } : {}) };
        else if (kind === 'q') st.notes.st[k] = { ok: level === 3 || chance(0.7), n: int(1, 3), h: 0 };
        else st.notes.st[k] = { ok: true, n: 0, h: 0 };
      } else if (kind === 't' && chance(0.3)) st.notes.st[k] = { ok: false, n: int(1, 3), h: int(0, 2), code: 'x' };
    }
  }
  if (L.interview?.length && (level === 3 || chance(0.4))) {
    st.notes.iv[id] = '1. ответ\n2. ответ';
    if (level === 3 || chance(0.5)) st.notes.ai[id + ':iv'] = verdict(true);
  }
  if (chance(0.25)) st.notes.journal[id] = { date: past(), minutes: String(int(10, 200)), independence: '', hint: '', outcome: 'черновик', evidence: '', tests: '', error: '', commit: '', docs: '', decision: 'двигаться дальше', completed: false };
  if (chance(0.3)) st.notes.time[id] = int(1, 400);
  /* a day already recorded in the journal */
  if (level >= 2 && chance(0.25)) st.days[id] = { date: past(), minutes: String(int(30, 300)), independence: String(int(2, 4)), hint: pick(HINTS), outcome: 'Решил задачи дня, всё работает.',
    evidence: 'solution.py', tests: 'тесты 1–9 пройдены', error: '', commit: '', docs: chance(0.2) ? 'Stepik' : '', decision: 'двигаться дальше', completed: true };
  else if (chance(0.15)) st.days[id] = { date: '', minutes: '', independence: '', hint: '', outcome: 'в работе', evidence: '', tests: '', error: '', commit: '', docs: '', decision: 'двигаться дальше', completed: false };
}

const cases = [];
for (let c = 0; c < 14; c++) {
  const st = S.initial();
  st.activeWeek = pick(WEEKS);
  if (chance(0.5)) st.plan[TODAY] = pick([4, 5, 6, 8]);
  for (const n of WEEKS) for (let i = 0; i < 5; i++) {
    const level = c === 0 ? 0 : c === 1 ? 3 : pick([0, 0, 1, 2, 3]);
    fillDay(st, n, i, level);
  }
  cases.push(S.validate(JSON.parse(JSON.stringify(st))));
}

/* what the site computes for one state: the rules run with the week material loaded and the course index known */
function compute(st) {
  run(`for(const k of Object.keys(contentData))delete contentData[k];RL.index=null;RL.meta=null;lesson=null;lessonContent=null;lessonVer=''`);
  site.context.__state = st; site.context.__content = content; site.context.__index = index;
  run(`state=JSON.parse(JSON.stringify(__state));for(const[n,c]of Object.entries(__content))contentData[n]=c;RL.index=__index;RL.meta=null`);
  const days = [];
  for (const n of WEEKS) for (let i = 0; i < 5; i++) {
    days.push(run(`(()=>{const n=${n},i=${i},id=dkey(n,i);
      const steps=STEPS(n,i).map(s=>[s[0],s[1],s[2]]);
      const out={n,i,steps,states:steps.map(([k])=>stepState(n,i,k)),progress:lessonProgress(n,i),points:lessonPoints(n,i),resume:resumeStep(n,i),gate:lessonGate(id)};
      lesson={n,i};lessonContent=lessonData(n,i);lessonVer=contentData[n].version||'';
      const r=siteResults(n,i);out.results={q:r.q,core:r.core,coreTotal:r.coreTotal,extra:r.extra,extraTotal:r.extraTotal,lv:r.lv,project:r.project,hint:r.hint,any:r.any,
        course:r.course?{solved:r.course.solved,total:r.course.total,t:r.course.t,q:r.course.q,tt:r.course.tt,qt:r.course.qt,hint:r.course.hint}:null};
      out.tasksLine=tasksLine(r);out.allLv=allLv(r);
      lesson=null;lessonContent=null;lessonVer='';
      return JSON.parse(JSON.stringify(out))})()`));
  }
  const auto = run(`(()=>{const done=autoComplete();return JSON.parse(JSON.stringify({done,days:Object.fromEntries(done.map(d=>[d,state.days[d]]))}))})()`);
  return { days, auto };
}

const out = { today: TODAY, weeks: WEEKS, cases: cases.map(st => ({ state: st, ...compute(st) })) };
// the site must accept what autoComplete wrote
for (const c of out.cases) S.validate({ ...c.state, days: { ...c.state.days, ...c.auto.days } });
const autos = out.cases.reduce((a, c) => a + c.auto.done.length, 0);
const gates = out.cases.reduce((a, c) => a + c.days.filter(d => d.gate === '').length, 0);
fs.writeFileSync(path.join(OUT, 'lessons_python.json'), JSON.stringify(out) + '\n');
console.log(`wrote lessons_python.json: ${out.cases.length} states, ${out.cases.length * WEEKS.length * 5} days, ${autos} recorded by the site, ${gates} with nothing left`);
