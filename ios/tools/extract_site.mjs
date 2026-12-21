// Copies what the app needs from the site's index.html into ApolloCore resources:
// the 44-week plan (CURRICULUM), the game rules (XP, ranks, worlds, streak goal…) and the Python test harness.
// Run after the site changes: node ios/tools/extract_site.mjs  (the site itself is not touched).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSite } from './site.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../ApolloCore/Sources/ApolloCore/Resources/site');
const site = loadSite();
if (site.errors.length) throw site.errors[0];
const f = site.pick(['CURRICULUM', 'WORLDS', 'RANKS', 'XP', 'TASK_XP', 'STREAK_GOAL', 'PLAN_MIN', 'PLAN_MAX', 'PLAN_PICK',
  'weights', 'COURSE', 'SITE', 'PY_HARNESS', 'HL_RE', 'PYODIDE_URL', 'MERGE_ONE', 'MERGE_MAPS', 'MERGE_NOTES', 'WEEK_NOTES']);
const rules = {
  site: f.SITE, course: f.COURSE, worlds: f.WORLDS, ranks: f.RANKS, xp: f.XP, taskXp: f.TASK_XP,
  streakGoal: f.STREAK_GOAL, plan: { min: f.PLAN_MIN, max: f.PLAN_MAX, pick: f.PLAN_PICK },
  weights: f.weights.map(([key, title, max]) => ({ key, title, max })),
  merge: { one: f.MERGE_ONE, maps: f.MERGE_MAPS, notes: f.MERGE_NOTES, weekNotes: f.WEEK_NOTES },
  highlight: f.HL_RE.source, pyodide: f.PYODIDE_URL, timeZone: 'Asia/Qyzylorda',
};
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'curriculum.json'), JSON.stringify(f.CURRICULUM));
fs.writeFileSync(path.join(OUT, 'rules.json'), JSON.stringify(rules, null, 1));
fs.writeFileSync(path.join(OUT, 'py_harness.py'), f.PY_HARNESS);
// the site's Python runner (pyStart, pyReset, pyRun: a Web Worker with Pyodide and the harness), taken as it is:
// the app runs it in a hidden web view, so the code is checked exactly as on the site
const runner = [
  `const PYODIDE_URL=${JSON.stringify(f.PYODIDE_URL)};`,
  `const PY_HARNESS=${JSON.stringify(f.PY_HARNESS)};`,
  (fs.readFileSync(path.join(HERE, '../../index.html'), 'utf8').match(/^const PY=\{[^\n]*\};$/m) || [''])[0],
  site.run('pyStart.toString()'), site.run('pyReset.toString()'), site.run('pyRun.toString()'),
].join('\n');
fs.writeFileSync(path.join(OUT, 'py_runner.js'), runner + '\n');
// the records of a new learner (initial()): the first copy of an account that has none in the database yet
fs.writeFileSync(path.join(OUT, 'initial_python.json'), JSON.stringify(site.run('initial()')) + '\n');
console.log('site resources written to', path.relative(process.cwd(), OUT));
