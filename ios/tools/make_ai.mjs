// Builds ai_python.json for ApolloCore tests with the site's own code (index.html, served as on the web, so the AI is on).
// For the learners of progress_python.json, with AI reviews, interview and warm-up answers, project ticks, minutes and
// course-lesson attempts added, it keeps the texts the site sends to the AI mentor: weekContext() in its three forms,
// weekFacts(), examCovered(), dayFacts(), lessonFacts(), journalTask() and journalCode(); and examClean() of a few exams.
// The records' maps are kept in sorted key order (as the app and the server's jsonb read them), so lists come in one order.
// Deterministic (seeded): run  node ios/tools/make_ai.mjs  after make_progress.mjs and commit the result.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSite } from './site.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT = path.resolve(HERE, '../ApolloCore/Tests/ApolloCoreTests/Fixtures');
const base = JSON.parse(fs.readFileSync(path.join(OUT, 'progress_python.json'), 'utf8'));
const TODAY = base.today, WEEKS = base.weeks;
const clock = { now: TODAY + 'T09:00:00Z' };
const site = loadSite({ clock, web: true });
if (site.errors.length) throw site.errors[0];
const run = src => site.run(src);
const S = site.pick(['validate', 'dkey', 'lessonTasks', 'taskId', 'add']);
if (!run('aiOk()')) throw new Error('the site must see the AI here');

const read = p => JSON.parse(fs.readFileSync(path.join(ROOT, 'protected', p), 'utf8'));
const index = read('lessons/index.json');
const content = Object.fromEntries(WEEKS.map(n => [n, read(`content/w${String(n).padStart(2, '0')}.json`)]));
const lessons = {};
for (const sec of index.sections) for (const l of sec.lessons) if (l.ready) lessons[l.ready] = read(`lessons/${l.ready}.json`);

let seed = 5122026;
const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = a => a[int(0, a.length - 1)];
const chance = p => rnd() < p;
const VERDICTS = ['верно', 'частично', 'неверно'];
const FEED = ['Решение верное: цикл проходит по всем элементам, граничный случай пустого списка учтён.',
  'Почти: условие выхода из цикла пропускает последний элемент. Проверь индекс на списке из одного числа.\n\nСледующий шаг — тест на пустой ввод.',
  'Неверно: функция печатает результат, а должна возвращать его. ' + 'Подробнее: '.repeat(30)];
const sortKeys = o => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

function enrich(st) {
  const n0 = st.notes;
  for (const n of WEEKS) for (let i = 0; i < 5; i++) {
    const id = S.dkey(n, i), D = content[n].days[i];
    for (const t of S.lessonTasks(D)) {
      const tid = S.taskId(n, i, t);
      if (st.tasks[tid] && chance(0.3)) n0.ai[tid] = { v: pick(VERDICTS), f: pick(FEED), s: 'Проверь граничный случай.', d: S.add(TODAY, -int(0, 30)), a: 'x1' };
      if (st.tasks[tid] && chance(0.2)) n0.code[tid] = chance(0.5) ? '  ' : 'def solve(a):\n    return sorted(a)\n' + '# пояснение\n'.repeat(int(0, 140));
      if (st.tasks[tid] && !st.tasks[tid].passed && chance(0.5)) st.tasks[tid].code = 'x = input()\nprint(x[::-1])';
    }
    if (chance(0.25)) n0.recall[id] = 'Список — изменяемый тип. ' + 'Ответ по памяти. '.repeat(int(1, 50));
    if (chance(0.2)) n0.iv[id] = '1. Срез создаёт новый список.\n2. ' + 'Объясняю своими словами. '.repeat(int(1, 40));
    if (chance(0.15)) n0.ai[id + ':warm'] = { v: pick(VERDICTS), f: pick(FEED), s: '', d: TODAY, a: 'w' };
    if (chance(0.15)) n0.ai[id + ':iv'] = { v: pick(VERDICTS), f: pick(FEED), s: '', d: TODAY, a: 'i' };
    if (D.project?.steps && chance(0.5)) n0.steps[id] = D.project.steps.map(() => chance(0.6));
    if (chance(0.4)) n0.time[id] = int(1, 400);
    if (chance(0.25) && st.days[id]) st.days[id].error = chance(0.5) ? '' : 'Перепутал индексы: ' + 'длинное описание. '.repeat(int(1, 30));
    if (chance(0.2) && st.days[id]) st.days[id].outcome = 'Сделал задачи дня и разобрался со срезами. ' + 'Подробно. '.repeat(int(1, 60));
    for (const num of D.stepik || []) {
      const ls = lessons[num.replace('.', '-')];
      if (!ls) continue;
      for (const s of ls.steps) if (s.type === 'task' && chance(0.5)) {
        const k = `${ls.id}:${s.id}`, prev = n0.st[k] || { ok: false, n: 0, h: 0 };
        n0.st[k] = { ...prev, n: int(1, 6), h: pick([0, 0, 1, 2, 3, 4]), ok: chance(0.6), ...(chance(0.6) ? { code: 'n = int(input())\nprint(n * 2)\n' + '# ещё строка\n'.repeat(int(0, 60)) } : {}) };
      }
    }
  }
  if (chance(0.5)) st.plan[TODAY] = pick([4, 5, 6, 8]);
  st.tasks = sortKeys(st.tasks);
  n0.st = sortKeys(n0.st);
  st.days = sortKeys(st.days);
  return st;
}

function load(st) {
  site.context.__state = st; site.context.__content = content; site.context.__index = index; site.context.__lessons = lessons;
  run(`for(const k of Object.keys(contentData))delete contentData[k];state=JSON.parse(JSON.stringify(__state));for(const[n,c]of Object.entries(__content))contentData[n]=c;
    RL.index=__index;RL.meta=null;RL.lessons=JSON.parse(JSON.stringify(__lessons));lesson=null;lessonContent=null`);
}
const J = src => run(`JSON.parse(JSON.stringify(${src}))`);

const cases = [];
for (const [ci, c] of base.cases.entries()) {
  const st = enrich(S.validate(JSON.parse(JSON.stringify(c.state))));
  // validate keeps what the site keeps; the maps stay sorted after it
  const state = S.validate(JSON.parse(JSON.stringify(st)));
  state.tasks = sortKeys(state.tasks); state.notes.st = sortKeys(state.notes.st); state.days = sortKeys(state.days);
  load(state);
  const weeks = {};
  if (ci % 4 === 1) for (const n of WEEKS) weeks[n] = J(`{plain:weekContext(${n}),journal:weekContext(${n},true),upto2:weekContext(${n},true,2),facts:weekFacts(${n}),covered:examCovered(${n})}`);
  const days = {};
  for (const n of WEEKS) for (let i = 0; i < 5; i++) {
    if (!chance(0.18)) continue;
    const id = S.dkey(n, i);
    run(`lesson={n:${n},i:${i},step:0};lessonContent=lessonData(${n},${i})`);
    days[id] = J(`{n:${n},i:${i},facts:dayFacts(${n},${i}),lesson:lessonFacts(${n},${i},lessonData(${n},${i})),task:journalTask(${n},${i}),code:journalCode(${n},${i})}`);
    run('lesson=null;lessonContent=null');
  }
  cases.push({ state, weeks, days });
}

// examClean(): exams as the AI might make them, with too much and wrong kinds of things
const exams = [];
for (let k = 0; k < 6; k++) {
  const raw = {
    made: k === 3 ? 'вчера' : TODAY,
    task: { title: 'Сумма чётных'.repeat(k === 2 ? 40 : 1), text: 'Прочитай числа и выведи сумму чётных.', solution: 'print(sum(int(x) for x in input().split() if int(x) % 2 == 0))',
      tests: Array.from({ length: k === 1 ? 14 : 5 }, (_, j) => j === 2 && k === 4 ? { in: 3, out: '1' } : { in: `${j} ${j + 1} ${j + 2}`, out: String(j % 2 ? j + 1 : 2 * j + 2) }) },
    bug: { text: 'Найди ошибку.', code: 'print(sum(x for x in input().split()))', solution: 'print(sum(int(x) for x in input().split()))', note: 'Строки не переведены в числа.',
      tests: [{ in: '1 2', out: '3' }, { in: '5', out: '5' }] },
    questions: ['Что такое генератор?', 'Зачем int()?', 'Что вернёт sum([])?', 'лишний вопрос'],
    answers: ['Ленивая последовательность.', 'Строку в число.', '0'],
    ans: k === 5 ? 'нет' : { code: 'print(1)', fix: 'x', why: 'потому что', q: ['а', 'б'] },
    res: k === 5 ? null : { task: k === 0 ? 3 : 2.5, bug: -1, feedback: 'хорошо', graded: k === 0 ? TODAY : 'нет' },
  };
  exams.push({ raw, clean: J(`examClean(${JSON.stringify(raw)})`) });
}

fs.writeFileSync(path.join(OUT, 'ai_python.json'), JSON.stringify({ today: TODAY, weeks: WEEKS, cases, exams }) + '\n');
const nd = cases.reduce((a, c) => a + Object.keys(c.days).length, 0);
console.log(`wrote ai_python.json: ${cases.length} states, ${cases.reduce((a, c) => a + Object.keys(c.weeks).length, 0)} weeks, ${nd} lessons, ${exams.length} exams`);
