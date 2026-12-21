// Builds progress_python.json for ApolloCore tests with the site's own code (index.html, served as on the web).
// For seeded records of a learner who is weeks into the course it keeps what the site computes about progress:
// XP by parts, level, rank, hours, achievements, the streak and the days of the streak calendar, the spaced reviews,
// «Повторение дня» (its queue, session and the cards of each topic), what a topic's answers record, the world checks
// and the Pulse Lite steps. The material is read from protected/ by the tests, so only the records are stored here.
// Deterministic (seeded): run  node ios/tools/make_progress.mjs  and commit the result.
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
const S = site.pick(['validate', 'initial', 'dkey', 'lessonTasks', 'taskId', 'add']);
const run = src => site.run(src);
if (!run('PY_OK') || !run('aiOk()')) throw new Error('the site must see Python and the AI here');

export const WEEKS = [1, 2, 3, 4, 5, 6, 7, 8, 12, 16];
const read = p => JSON.parse(fs.readFileSync(path.join(ROOT, 'protected', p), 'utf8'));
const index = read('lessons/index.json');
const content = Object.fromEntries(WEEKS.map(n => [n, read(`content/w${String(n).padStart(2, '0')}.json`)]));
const lessons = {};
for (const sec of index.sections) for (const l of sec.lessons) if (l.ready) lessons[l.ready] = read(`lessons/${l.ready}.json`);

let seed = 22122026;
const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = a => a[int(0, a.length - 1)];
const chance = p => rnd() < p;
const HINTS = ['H0', 'H0', 'H0', 'H1', 'H2', 'H3', 'H4'];
const day = k => S.add(TODAY, -k);
const recent = () => day(int(0, 45));
const LONG = 'Разобрал ошибку: индекс выходил за границу списка, исправил условие цикла.';

function fill(st, c) {
  const upto = c === 0 ? 0 : c === 1 ? WEEKS.length : int(1, WEEKS.length);
  st.activeWeek = WEEKS[Math.max(0, upto - 1)];
  if (chance(0.3)) st.pauses = [{ fromWeek: pick([3, 5, 8]), weeks: int(1, 2), reason: 'болезнь' }];
  for (const n of WEEKS.slice(0, upto)) {
    const L = content[n];
    for (let i = 0; i < 5; i++) {
      const id = S.dkey(n, i);
      const done = c === 1 || chance(0.75);
      if (!done) {
        if (chance(0.3)) st.days[id] = { date: '', minutes: '', independence: '', hint: '', outcome: 'в работе', evidence: '', tests: '', error: '', commit: '', docs: '', decision: 'двигаться дальше', completed: false };
        continue;
      }
      const date = day(int(1, 50));
      st.days[id] = { date, minutes: String(int(30, 320)), independence: String(pick([2, 2, 3, 3, 4])), hint: pick(HINTS),
        outcome: 'Решил задачи дня, программа работает на всех примерах.', evidence: 'solution.py', tests: 'тесты 1–9 пройдены',
        error: chance(0.5) ? LONG : '', commit: chance(0.4) ? 'feat: day ' + id : '', docs: chance(0.15) ? 'Stepik' : chance(0.4) ? 'docs.python.org: срезы' : '',
        decision: 'двигаться дальше', completed: true, ...(chance(0.3) ? { auto: true } : {}) };
      for (const interval of [1, 3, 7, 14]) {
        const key = `${id}@${date}+${interval}`;
        if (!chance(0.45)) continue;
        const outcome = chance(0.7) ? 'passed' : 'repeat', when = S.add(date, interval + int(0, 2));
        if (when > TODAY) continue;
        const cards = chance(0.5) ? [{ t: 'q', ok: chance(0.8) }, { t: 't', ok: outcome === 'passed' }, { t: 'e', ok: chance(0.7) }] : null;
        st.reviews[key] = { date: when, outcome, note: 'Повторение дня', attempts: [{ date: when, outcome, note: 'Повторение дня' }], ...(cards ? { cards } : {}) };
      }
      const D = L.days[i];
      if (D.quiz?.length && chance(0.8)) {
        const qs = D.quiz.map(() => pick([1, 1, 2, 3]));
        const right = qs.filter(s => s === 1 || s === 2).length, pct = Math.round(right / qs.length * 100);
        st.quiz[id] = { first: Math.min(pct, int(40, 100)), best: pct, last: pct, attempts: int(1, 4), date, ver: L.version, qs };
      }
      for (const t of S.lessonTasks(D)) {
        if (!chance(0.8)) continue;
        const passed = chance(0.85), hint = pick(HINTS);
        st.tasks[S.taskId(n, i, t)] = { passed, attempts: int(1, 6), hint, code: 'print(1)', date, ...(passed && t.level && t.id !== 'p' ? { lvl: t.level } : {}), ...(passed && chance(0.8) ? { sd: recent() } : {}) };
      }
      for (const num of D.stepik || []) {
        const ls = lessons[num.replace('.', '-')];
        if (!ls) continue;
        for (const s of ls.steps) {
          const k = `${ls.id}:${s.id}`, kind = s.id[0];
          if (!chance(0.75)) continue;
          if (kind === 't') st.notes.st[k] = { ok: chance(0.85), n: int(1, 5), h: pick([0, 0, 0, 1, 2, 4]), code: 'print(2)', ...(chance(0.9) ? { d: recent() } : {}), ...(chance(0.1) ? { sp: true } : {}) };
          else if (kind === 'q') st.notes.st[k] = { ok: chance(0.75), n: int(1, 3), h: 0 };
          else st.notes.st[k] = { ok: true, n: 0, h: 0 };
        }
      }
      if (D.project?.task && chance(0.6)) st.notes.ai[S.taskId(n, i, D.project.task)] = { v: pick(['верно', 'верно', 'частично']), f: 'отзыв', s: '', d: date, a: 'abc' };
    }
    /* the week check: complete, a draft, or none */
    const r = c === 1 ? 0 : rnd(), hi = c === 1;
    if (r < 0.5) st.scores[n] = { date: day(int(0, 30)), reviewer: 'самопроверка', theory: String(int(hi ? 17 : 10, 20)), practice: String(int(hi ? 21 : 12, 25)), independent: String(int(hi ? 21 : 12, 25)),
      debug: String(int(hi ? 13 : 6, 15)), explain: String(int(hi ? 13 : 6, 15)), evidence: 'Задача, тесты, отладка и объяснение — всё записано.', decision: 'двигаться дальше', next: 'план' };
    else if (r < 0.65) st.scores[n] = { date: TODAY, reviewer: '', theory: '15', practice: '', independent: '', debug: '', explain: '', evidence: 'мало', decision: 'провести диагностику', next: '' };
  }
  for (let p = 1; p <= 9; p++) {
    st.gates[p] = {}; for (let i = 0; i < 4; i++) st.gates[p][i] = c === 1 || chance(0.6);
    st.passed[p] = (c === 1 && p <= 2) || chance(0.25);
  }
  for (let k = 0; k < 20; k++) if (chance(0.6)) st.notes.tday[day(k)] = int(5, 400);
  if (chance(0.5)) st.plan[TODAY] = pick([4, 5, 6]);
}

const cases = [];
for (let c = 0; c < 12; c++) {
  const st = S.initial();
  fill(st, c);
  cases.push(S.validate(JSON.parse(JSON.stringify(st))));
}

function load(st) {
  run(`for(const k of Object.keys(contentData))delete contentData[k];RL.index=null;RL.meta=null;RL.lessons={};RV.tried=new Set();RV.show=null;lesson=null;lessonContent=null`);
  site.context.__state = st; site.context.__content = content; site.context.__index = index; site.context.__lessons = lessons;
  run(`state=JSON.parse(JSON.stringify(__state));for(const[n,c]of Object.entries(__content))contentData[n]=c;RL.index=__index;RL.meta=null;RL.lessons=JSON.parse(JSON.stringify(__lessons));reconcilePassed()`);
}
const J = src => run(`JSON.parse(JSON.stringify(${src}))`);

function compute(st) {
  load(st);
  const out = J(`(()=>{const x=xpParts(),lv=levelInfo(x.total);return{xp:x,level:lv,rank:rank(),passedCount:passedCount(),hours:hours(),
    passed:Object.fromEntries(PH.map(p=>[p.id,!!state.passed[p.id]])),
    canPass:PH.map(p=>canPass(p)),avgInd:PH.map(p=>avgInd(p)),passDates:PH.map(p=>passDates(p)),
    achievements:achievements().map(a=>({id:a.id,value:a.value,goal:a.goal,got:a.got})),
    streaks:streaks(),solved:Object.fromEntries(solvedByDay()),
    reviews:reviewItems().map(r=>({key:r.key,interval:r.interval,due:r.due,passed:r.passed,day:r.x.id})),
    queue:rvQueue().map(r=>({key:r.key,weak:rvWeak(r)})),
    pulse:pulseSteps().map(x=>({k:x.k,n:x.n,i:x.i,title:x.title,state:x.state}))}})()`);
  /* the calendar's day lists, for the days with solved tasks */
  out.dayTasks = Object.fromEntries(Object.keys(out.solved).sort().slice(-4).map(d => [d, J(`streakDayTasks(${JSON.stringify(d)})`)]));
  /* «Повторение дня»: every topic due is tried (its material is loaded), so the session holds those with cards */
  run(`for(const r of reviewItems())RV.tried.add(r.key)`);
  out.cards = J(`Object.fromEntries(rvQueue().map(r=>[r.key,(rvCards(r)||[]).map(c=>({k:c.k,t:c.t,src:c.src||'iv',ref:c.t==='e'?c.q.q:c.src==='quiz'?c.x.q:c.src==='task'?c.x.id:c.l.id+':'+c.s.id}))]))`);
  out.session = J(`(()=>{rvState();const s=rvSession();return{done:s.done.map(r=>r.key),list:s.list.map(r=>r.key),rest:s.rest,next:s.next,rv:state.notes.rv}})()`);
  /* the answers of every card of the session's topics, at random — and what the site records for each topic */
  const answers = {};
  for (const key of out.session.list) for (const c of out.cards[key]) answers[c.k] = chance(0.75);
  site.context.__answers = answers;
  out.answers = answers;
  out.recorded = J(`(()=>{const st=rvState(),o={};for(const r of rvSession().list){const cards=rvCards(r);for(const c of cards)st.res[c.k]={ok:__answers[c.k]};o[r.key]={outcome:rvRecord(r,cards),review:state.reviews[r.key]}}return{topics:o,after:(()=>{const s=rvSession();return{done:s.done.map(r=>r.key),list:s.list.map(r=>r.key),rest:s.rest,next:s.next}})()}})()`);
  return out;
}

const out = { today: TODAY, weeks: WEEKS, cases: cases.map(st => ({ state: st, ...compute(st) })) };
// the records written by the site's own review session are accepted by the site
for (const c of out.cases) S.validate({ ...c.state, reviews: { ...c.state.reviews, ...Object.fromEntries(Object.entries(c.recorded.topics).map(([k, v]) => [k, v.review])) } });
const topics = out.cases.reduce((a, c) => a + c.session.list.length, 0), cards = out.cases.reduce((a, c) => a + Object.values(c.cards).flat().length, 0);
fs.writeFileSync(path.join(OUT, 'progress_python.json'), JSON.stringify(out) + '\n');
console.log(`wrote progress_python.json: ${out.cases.length} states, ${topics} review topics today, ${cards} cards, ${out.cases.reduce((a, c) => a + c.achievements.filter(x => x.got).length, 0)} achievements got`);
