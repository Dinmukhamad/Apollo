// Builds pyjobs_python.json for ApolloCore tests: what the site sends to its Python (the harness run_job) when the learner
// presses «Отправить на проверку» or «Запустить» — for tasks of every kind (functions, stdin → stdout, SQL) and the tasks
// of the course lessons. The job is built by the site's own code: the job expressions are cut from checkTask(), runTask()
// and lsCheck() of index.html and evaluated as they are. The app must send exactly the same job; then the same harness in
// the same Pyodide gives the same verdict as on the site. The reference solutions go in as the code.
// Deterministic: run  node ios/tools/make_pyjobs.mjs  and commit the result.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSite } from './site.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT = path.resolve(HERE, '../ApolloCore/Tests/ApolloCoreTests/Fixtures');
const site = loadSite({ clock: { now: '2026-12-21T09:00:00Z' }, web: true });
if (site.errors.length) throw site.errors[0];
const fnSrc = name => site.run(`${name}.toString()`);
const cut = (src, re, what) => { const m = re.exec(src); if (!m) throw new Error(`index.html: ${what} not found`); return m[1]; };

/* the site's own expressions, with the page's inputs replaced by parameters */
const testExpr = cut(fnSrc('checkTask'), /const job=([\s\S]*?);\n/, 'the job of checkTask');
const runExpr = cut(fnSrc('runTask'), /const job=([\s\S]*?);\n/, 'the job of runTask')
  .replaceAll('codeOf(id)', 'code').replace("$('#in-'+id)?.value??''", 'stdin');
const courseExpr = cut(fnSrc('lsCheck'), /pyRun\((\{mode:'test'[\s\S]*?\}\)\)\})\s*,\s*Math/, 'the job of lsCheck');
const courseRunExpr = cut(fnSrc('lsRun'), /pyRun\((\{mode:'run'[\s\S]*?\})\s*,\s*6000\)/, 'the job of lsRun').replace("$('#ls-code').value", 'code');
if (runExpr.includes('$(') || runExpr.includes('codeOf')) throw new Error('runTask job still reads the page');
const testJob = site.run(`(t,code)=>(${testExpr})`);
const runJob = site.run(`(t,code,stdin)=>(${runExpr})`);
const courseJob = site.run(`(s,code)=>(${courseExpr})`);
const courseRunJob = site.run(`(code,inp)=>(${courseRunExpr})`);
const limits = {
  test: fnSrc('checkTask').match(/pyRun\(job,t\.kind==='sql'\?(\d+):(\d+)\)/).slice(1).map(Number),
  run: fnSrc('runTask').match(/pyRun\(job,t\.kind==='sql'\?(\d+):(\d+)\)/).slice(1).map(Number),
  course: fnSrc('lsCheck').match(/Math\.max\((\d+),s\.tests\.length\*(\d+)\)/).slice(1).map(Number),
};

const read = p => JSON.parse(fs.readFileSync(path.join(ROOT, 'protected', p), 'utf8'));
const plain = v => JSON.parse(JSON.stringify(v));
const cases = [];
/* tasks of the weeks: a spread over kinds and weeks, with their reference solutions */
const want = { fn: 14, io: 1, sql: 10 };
const got = { fn: 0, io: 0, sql: 0 };
for (let n = 7; n <= 44; n += 1) {
  const c = read(`content/w${String(n).padStart(2, '0')}.json`);
  c.days.forEach((d, i) => {
    for (const t of [...(d.tasks || []), ...(d.project?.task ? [d.project.task] : [])]) {
      if (!want[t.kind] || got[t.kind] >= want[t.kind] || !t.solution?.code) continue;
      if (t.kind !== 'io' && (n + i) % 3) continue;   // a spread, not the first tasks only
      got[t.kind]++;
      const code = t.solution.code;
      cases.push({ name: `w${n}d${i + 1}t${t.id}`, n, i, id: t.id, kind: t.kind,
        test: plain(testJob(t, code)), run: plain(runJob(t, code, t.kind === 'io' ? t.tests[0].in : '')) });
    }
  });
}
/* tasks of the course lessons (stdin → stdout) */
const course = [];
for (const id of ['2-2', '4-1', '7-4', '9-2', '13-4']) {
  const L = read(`lessons/${id}.json`);
  for (const s of L.steps.filter(x => x.type === 'task').slice(0, 2)) {
    course.push({ name: `${id}:${s.id}`, lesson: id, step: s.id, test: plain(courseJob(s, 'print(1)')), run: plain(courseRunJob('print(1)', 'x')) });
  }
}
fs.writeFileSync(path.join(OUT, 'pyjobs_python.json'), JSON.stringify({ limits, cases, course }) + '\n');
console.log(`wrote pyjobs_python.json: ${cases.length} tasks (${Object.entries(got).map(([k, v]) => `${k} ${v}`).join(', ')}), ${course.length} course tasks; limits`, JSON.stringify(limits));
