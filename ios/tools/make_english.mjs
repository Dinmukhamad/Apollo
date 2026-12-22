// Builds english_course.json for ApolloCore tests with the English course's own code (public/english.js).
// For seeded records of a learner some days into month 1 it keeps what the course computes: the state of every task,
// the lessons done and passed, «where am I», the summary for «Мои курсы», XP and the rank, the streak with its rest days,
// the cards due, the answer sent for each task — and what the records become after the course's own actions:
// an answer checked (submit() with the AI's answer given), cards answered, minutes counted, the day's goal reached.
// Deterministic (seeded, the clock fixed): run  node ios/tools/make_english.mjs  and commit the result.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSite } from './site.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT = path.resolve(HERE, '../ApolloCore/Tests/ApolloCoreTests/Fixtures');
const TODAY = '2026-12-22', NOW = TODAY + 'T09:00:00Z';
const clock = { now: NOW };
const site = loadSite({ clock, script: fs.readFileSync(path.join(ROOT, 'public/english.js'), 'utf8') });
if (site.errors.length) throw site.errors[0];
const run = src => site.run(src);
const J = src => run(`JSON.parse(JSON.stringify(${src}))`);
const month = JSON.parse(fs.readFileSync(path.join(ROOT, 'protected/english/m01.json'), 'utf8'));
site.context.__month = month;
run('course=[{n:1,data:__month}]');
if (run('today()') !== TODAY) throw new Error('the clock is not fixed: ' + run('today()'));

let seed = 61226;
const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = a => a[int(0, a.length - 1)];
const chance = p => rnd() < p;
const add = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const UPD = Date.parse(NOW) - 86400000;

function makeState(c) {
  const st = { version: 1, start: add(TODAY, -30), steps: {}, cards: {}, errors: {}, time: {}, days: {}, settings: { rate: 0.9, goal: pick([15, 30, 30, 45]), upd: UPD } };
  const upto = c === 0 ? 0 : c === 1 ? month.days.length : int(1, 16);
  let back = upto + int(0, 6);
  for (const d of month.days.slice(0, upto)) {
    const at = add(TODAY, -Math.max(0, back--));
    for (const t of d.tasks) {
      if (t.type === 'bonus' && chance(0.5)) continue;
      const n = chance(0.7) ? 1 : int(1, 3), tries = [];
      let passed = false, xp = 0;
      for (let k = 0; k < n; k++) {
        const ok = k === n - 1 ? chance(0.75) : false, when = add(at, k);
        if (when > TODAY) break;
        const x = ok ? (k ? Math.round(t.xp / 2) : t.xp) : 0;
        tries.push({ at: when, score: ok ? int(7, 10) : int(2, 6), passed: ok, xp: x });
        if (ok) { passed = true; xp = x; }
      }
      const r = { tries, upd: UPD, answer: 'My name is Dinmukhamad.', result: { score: tries.at(-1)?.score ?? 0, passed } };
      if (passed) Object.assign(r, { passed: true, xp, at: tries.at(-1).at });
      if (t.items && chance(0.6)) r.items = t.items.map((_, i) => chance(0.8) ? 'answer ' + i : '');
      if (!t.items && chance(0.6)) r.draft = chance(0.2) ? '  ' : 'I work in sales and I am learning English every day.';
      if (t.chat && chance(0.7)) r.log = [{ who: 'ai', text: 'Hi! Nice to meet you.' }, { who: 'me', text: 'Hi, I am Dinmukhamad.' }, { who: 'ai', text: 'Where are you from?', ru: 'Откуда ты?' }, { who: 'me', text: '  I am from Almaty. ' }];
      if (tries.length) st.steps[`m1:${t.id}`] = r;
    }
    if (chance(0.85)) st.steps[d.id + ':complete'] = { done: true, at, upd: UPD };
    for (const p of d.phrases) if (chance(0.7)) {
      const h = run(`hash(${JSON.stringify(String(p.en).toLowerCase().trim())})`);
      st.cards['c' + h] = { en: p.en, ru: p.ru, from: d.id, step: int(0, 5), due: add(TODAY, int(-6, 20)), upd: UPD };
    }
  }
  for (let k = 0; k < 40; k++) if (chance(0.55)) st.time[add(TODAY, -k)] = int(1, 70);
  if (chance(0.5)) st.time[TODAY] = int(0, 50);
  for (let k = 1; k < 40; k++) if (chance(0.5)) st.days[add(TODAY, -k)] = 1;
  if (chance(0.3)) for (let k = 0; k < 6; k++) st.time[add('2026-12-07', -k)] = int(10, 60); // before the day lights existed
  st.errors['e' + run('hash("i am work>i work")')] = { said: 'I am work', better: 'I work', why: 'to be не нужен', from: 'm1:W1D1-T3', at: add(TODAY, -3), upd: UPD };
  return st;
}

function load(st) { site.context.__st = st; run('box.state=state=tidy(JSON.parse(JSON.stringify(__st)));ctx=null'); }

const tasksOf = () => month.days.flatMap(d => d.tasks.map(t => ({ d, t })));
function compute() {
  return J(`(()=>{const w=whereAmI(course),s=streakState(),xp=xpTotal();return{
    summary:summary(),xp,rank:rankInfo(xp),
    where:{at:w.at?w.at.d.id:null,debts:w.debts.map(x=>x.t.id),later:w.later.map(x=>x.t.id),done:w.done,total:w.total},
    streak:{cur:s.cur,best:s.best,rests:[...s.rests].sort(),doneToday:s.doneToday,risk:s.risk,minutes:s.minutes,goal:s.goal,total:s.total},
    due:dueCards().map(([id])=>id),
    tasks:Object.fromEntries(course[0].data.days.flatMap(d=>d.tasks.map(t=>{const x=tstate(1,t);return[t.id,{passed:x.passed,tried:x.tried,failed:x.failed,retryOn:x.retryOn,open:x.open,xpNext:x.xpNext,answer:answerOf(1,t)}]}))),
    days:Object.fromEntries(course[0].data.days.map(d=>[d.id,{done:dayDone(1,d),passed:dayPassed(1,d),xp:dayXp(1,d),max:dayMax(d),kind:KIND(d),minutes:dayMinutes(d)}]))}})()`);
}

const cases = [];
for (let c = 0; c < 12; c++) {
  const st = makeState(c);
  load(st);
  const out = { state: st, ...compute(), actions: [] };
  // the course's own actions on these records, one after another; after each — the records
  const open = tasksOf().filter(({ t }) => J(`tstate(1,course[0].data.days.flatMap(d=>d.tasks).find(x=>x.id===${JSON.stringify(t.id)})).open`));
  for (let k = 0; k < 3 && open.length; k++) {
    const { d, t } = open.splice(int(0, open.length - 1), 1)[0], key = `m1:${t.id}`;
    // what was typed: the items, the draft, or the lines of a conversation
    const typed = t.items ? { items: t.items.map((_, i) => (i % 3 === 2 ? '' : `answer ${i}`)) } : t.type === 'roleplay' && chance(0.5) ? {} : { draft: 'I am from Almaty. I work in sales. Nice to meet you.' };
    clock.now = new Date(Date.parse(NOW) + (k + 1) * 60000).toISOString();
    site.context.__typed = typed; site.context.__key = key;
    run('setRec(__key,__typed)');
    const passed = chance(0.6), score = passed ? int(7, 10) : int(1, 6);
    const data = { task_id: t.id, score, passed, xp: passed ? t.xp : 0, words: 11, counts: { words: 11, phrases: 3 }, criteria: [{ name: 'не меньше 40 слов', met: passed }],
      mistakes: chance(0.6) ? [{ wrong: 'I am work', right: 'I work', why_ru: 'to be не нужен' }, { wrong: 'He go', right: 'He goes', why_ru: '3-е лицо' }] : [],
      pronunciation: ['wok → work'], good_ru: 'Хорошо.', tip_ru: 'Больше фраз дня.', model: 'claude-haiku-5-5' };
    site.context.__data = data;
    run(`ai=async()=>JSON.parse(JSON.stringify(__data));ctx={m:1,month:course[0].data,day:course[0].data.days.find(x=>x.id===${JSON.stringify(d.id)})}`);
    const answer = J(`answerOf(1,ctx.day.tasks.find(x=>x.id===${JSON.stringify(t.id)}))`);
    await run(`submit(__key)`);
    out.actions.push({ kind: 'check', task: t.id, typed, data, now: Date.parse(clock.now), answer, after: J('state') });
  }
  const due = J('dueCards().map(([id])=>id)');
  for (const id of due.slice(0, 3)) {
    const knew = chance(0.6);
    clock.now = new Date(Date.parse(NOW) + 10 * 60000).toISOString();
    run(`answerCard(${JSON.stringify(id)},${knew})`);
    out.actions.push({ kind: 'card', id, knew, now: Date.parse(clock.now), after: J('state') });
  }
  const n = int(5, 40);
  clock.now = new Date(Date.parse(NOW) + 20 * 60000).toISOString();
  run(`focusCredit(${n},today())`);
  out.actions.push({ kind: 'minutes', n, now: Date.parse(clock.now), after: J('state') });
  clock.now = NOW;
  out.end = compute();
  cases.push(out);
}

// the hash of a card's or a mistake's id (hash() of english.js)
const hashes = ['', 'hello', 'i’m from almaty.', 'Привет, мир 🌍', 'i am work>i work'].map(s => [s, run(`hash(${JSON.stringify(s)})`)]);
const words = ['', 'I’m from Almaty.', "don't stop-me now", 'Я работаю — в продажах 2 года', '1) — 2) I am'].map(s => [s, run(`countWords(${JSON.stringify(s)})`)]);
const ranks = [0, 699, 700, 1799, 2500, 10500, 20000].map(x => [x, J(`rankInfo(${x})`)]);
fs.writeFileSync(path.join(OUT, "english_course.json"), JSON.stringify({ month, today: TODAY, now: Date.parse(NOW), cases, hashes, words, ranks }) + '\n');
console.log(`wrote english_course.json: ${cases.length} states, ${cases.reduce((a, c) => a + c.actions.length, 0)} actions`);
