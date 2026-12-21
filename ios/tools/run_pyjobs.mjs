// Runs the jobs the app built (pyjob-*.json in the dump folder of the Swift tests) in Pyodide with the site's harness,
// as the site's worker does, with the reference solutions as the code: every test of every task must pass.
// Needs pyodide 0.26.4 (npm i --no-save --prefix ios/tools pyodide@0.26.4) and the network for SQLite.
// Usage: node ios/tools/run_pyjobs.mjs <dump folder>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPyodide } from 'pyodide';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2];
const harness = fs.readFileSync(path.resolve(HERE, '../ApolloCore/Sources/ApolloCore/Resources/site/py_harness.py'), 'utf8');
const py = await loadPyodide({ indexURL: path.resolve(HERE, 'node_modules/pyodide') + '/' });
py.runPython(harness);
let sqlReady = false, failed = 0, checked = 0;
for (const name of fs.readdirSync(dir).filter(f => f.startsWith('pyjob-')).sort()) {
  const job = { id: 1, ...JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) };
  if ((job.kind === 'sql' || /\bsqlite3\b/.test(job.code || '')) && !sqlReady) { await py.loadPackage('sqlite3'); sqlReady = true; }
  const r = JSON.parse(py.globals.get('run_job')(JSON.stringify(job)));
  const bad = (r.results || []).filter(x => !x.ok);
  if (r.fatal || !r.results?.length || bad.length) { failed++; console.error(name, r.fatal || JSON.stringify(bad[0]).slice(0, 300)); continue; }
  checked++;
}
console.log(`python check: ${checked} tasks passed every test, ${failed} failed`);
process.exit(failed || !checked ? 1 : 0);
