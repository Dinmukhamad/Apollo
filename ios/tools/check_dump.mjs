// The app's merge results, judged by the site itself: every record set the Swift tests wrote to the dump folder
// must be accepted by the site's validate() and give exactly what the site's own merge gives.
// Usage: node ios/tools/check_dump.mjs <dump folder>   (ApolloCore tests write it when APOLLO_DUMP_DIR is set)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSite } from './site.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2];
if (!dir) { console.error('usage: check_dump.mjs <folder>'); process.exit(2); }
const fixtures = path.resolve(HERE, '../ApolloCore/Tests/ApolloCoreTests/Fixtures');
const { today, cases } = JSON.parse(fs.readFileSync(path.join(fixtures, 'merge_python.json'), 'utf8'));
const site = loadSite({ clock: { now: today + 'T09:00:00Z' } });
const S = site.pick(['validate', 'cj']);
let failed = 0, checked = 0;
for (const c of cases) {
  const file = path.join(dir, `python-${c.name}.json`);
  if (!fs.existsSync(file)) { console.error('missing', file); failed++; continue; }
  const app = JSON.parse(fs.readFileSync(file, 'utf8'));
  let seen;
  try { seen = S.validate(app); } catch (e) { console.error(c.name, 'the site rejects the app result:', e.message); failed++; continue; }
  if (S.cj(seen) !== S.cj(c.expected)) { console.error(c.name, 'differs from the site merge'); failed++; continue; }
  checked++;
}
// round trips: what the app read and wrote back must be what it read, as the site sees it
for (const name of fs.readdirSync(dir).filter(f => f.startsWith('roundtrip-'))) {
  const { input, output } = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  if (JSON.stringify(sortKeys(input)) !== JSON.stringify(sortKeys(output))) { console.error(name, 'round trip changed the records'); failed++; continue; }
  try { if (name.startsWith('roundtrip-python')) S.validate(output); } catch (e) { console.error(name, 'site rejects:', e.message); failed++; continue; }
  checked++;
}
// lesson changes: the site accepts the records the app wrote, and keeps every field of them as written
for (const name of fs.readdirSync(dir).filter(f => f.startsWith('lesson-'))) {
  const app = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  let seen;
  try { seen = S.validate(app); } catch (e) { console.error(name, 'the site rejects the app records:', e.message); failed++; continue; }
  if (JSON.stringify(sortKeys(seen)) !== JSON.stringify(sortKeys(app))) { console.error(name, 'the site changes what the app wrote'); failed++; continue; }
  checked++;
}
// English: the site's own english.js takes the records the app wrote as they are (its merge keeps them whole)
// and counts the same «где я» for «Мои курсы» from them
const english = fs.readdirSync(dir).filter(f => f.startsWith('encourse-'));
if (english.length) {
  const en = JSON.parse(fs.readFileSync(path.join(fixtures, 'english_course.json'), 'utf8'));
  const E = loadSite({ clock: { now: new Date(en.now).toISOString() }, script: fs.readFileSync(path.resolve(HERE, '../../public/english.js'), 'utf8') });
  E.context.__month = en.month;
  E.run('course=[{n:1,data:__month}]');
  for (const name of english) {
    const app = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    E.context.__app = app;
    const merged = JSON.parse(E.run('JSON.stringify(merge(JSON.parse(JSON.stringify(__app)),JSON.parse(JSON.stringify(__app))))'));
    if (JSON.stringify(sortKeys(merged)) !== JSON.stringify(sortKeys(app))) { console.error(name, 'the English site changes what the app wrote'); failed++; continue; }
    E.run('box.state=state=tidy({...initial(),...JSON.parse(JSON.stringify(__app))})');
    const { at, ...mine } = app.summary || {}, { at: _, ...site } = JSON.parse(E.run('JSON.stringify(summary())'));
    if (app.summary && JSON.stringify(sortKeys(mine)) !== JSON.stringify(sortKeys(site))) { console.error(name, 'English summary differs:', JSON.stringify(mine), JSON.stringify(site)); failed++; continue; }
    checked++;
  }
}
function sortKeys(v) { return Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])])) : v; }
console.log(`site check: ${checked} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
