// The app's reader of EPUB, FB2 and TXT books uses the site's own code: this script takes from public/library.js the
// functions that unpack a book into chapters (unzip, epubBook, fb2Book, txtBook, the white list clean() and helpers)
// and the reader's styles (.lb-text, .pv-flow), exactly as the site has them, and writes them into the app's resources.
// So a book splits into the same chapters in the app and on the site, and a place «chapter, share of it» means the same.
// It also writes library_cases.json: progress, place, size and time texts of the site for the app's tests.
// Run: node ios/tools/extract_reader.mjs   (CI checks that the result is committed)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSite } from './site.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT = path.resolve(HERE, '../ApolloCore/Sources/ApolloCore/Resources/site');
const FIX = path.resolve(HERE, '../ApolloCore/Tests/ApolloCoreTests/Fixtures');
const src = fs.readFileSync(path.join(ROOT, 'public/library.js'), 'utf8');

const BOOK = ['esc', 'xmlDoc', 'byTag', 'firstText', 'dirOf', 'resolve', 'decodeText', 'KEEP', 'DROP', 'clean', 'unzip', 'epubOpf',
  'epubBook', 'fb2Doc', 'fb2Info', 'fb2Book', 'txtBook'];
const RULES = ['MB', 'COURSES', 'BOOK_EXT', 'AUDIO_EXT', 'FMT', 'RATES', 'SLEEP', 'plural', 'sizeText', 'clock', 'longTime', 'ext', 'stem',
  'hue', 'fmtOf', 'progress', 'where', 'commonName', 'metaText'];
const end = src.lastIndexOf('})();');
if (end < 0) throw new Error('library.js: the end of its module not found');
const hooked = src.slice(0, end) + `globalThis.__lib = { ${[...BOOK, ...RULES].join(', ')} };\n` + src.slice(end);
const site = loadSite({ clock: { now: '2026-12-22T09:00:00Z' }, script: hooked });
if (site.errors.length) throw site.errors[0];
const lib = site.context.__lib;

function declare(name) {
  const v = lib[name];
  if (typeof v === 'function') {
    const s = Function.prototype.toString.call(v);
    return /^(async\s+)?function[\s*]/.test(s) ? s : `const ${name} = ${s};`;
  }
  if (v instanceof site.context.Set || Object.prototype.toString.call(v) === '[object Set]') return `const ${name} = new Set(${JSON.stringify([...v])});`;
  return `const ${name} = ${JSON.stringify(v)};`;
}

const head = '// Generated from public/library.js by ios/tools/extract_reader.mjs — the site\'s own code; do not edit by hand.\n';
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'reader_book.js'), head + "'use strict';\n" + BOOK.map(declare).join('\n') + '\n');

// the reader's styles: every rule of the site's library styles about the text of a book
const css = [];
for (const m of src.matchAll(/^\.(?:lb-text|lb-sans \.lb-text|pv-flow)\b/gm)) {
  // a rule, or several on one line, up to the line where its braces close
  let i = m.index, depth = 0, seen = false;
  for (; i < src.length; i++) {
    if (src[i] === '{') { depth++; seen = true; } else if (src[i] === '}') depth--;
    if (seen && depth === 0 && (src[i + 1] === '\n' || src[i + 1] === '`')) { i++; break; }
  }
  css.push(src.slice(m.index, i));
}
if (css.length < 20) throw new Error('library.js: the reader styles not found');
fs.writeFileSync(path.join(OUT, 'reader_book.css'), head.replace('//', '/*').replace('\n', ' */\n') + css.join('\n') + '\n');

// cases for the app's tests: the site's texts for the library list
const R = Object.fromEntries(RULES.map(n => [n, lib[n]]));
let seed = 70227;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const items = [];
for (let k = 0; k < 40; k++) {
  const audio = k % 2 === 1, n = audio ? int(1, 12) : 1;
  const files = Array.from({ length: n }, (_, i) => ({ id: 100 * k + i, name: audio ? `Глава_${String(i + 1).padStart(2, '0')} ${['', 'часть'][i % 2]}.${['mp3', 'm4b', 'ogg', 'flac'][k % 4]}` : `book ${k}.${['pdf', 'epub', 'fb2', 'txt'][k % 4]}`,
    mime: audio ? 'audio/mpeg' : Object.values(R.BOOK_EXT)[k % 4], size: int(1, 400) * 37000 + (k % 3 === 0 ? 1048576 * int(1, 30) : 0), seconds: audio ? (k % 5 ? int(30, 4000) + 0.5 : 0) : 0, complete: true }));
  const state = {};
  if (k % 7 === 0) state.done = true;
  if (audio) { if (k % 3) { state.track = int(0, n - 1); state.time = int(0, 3000) + 0.3; } }
  else if (k % 4 === 0) { state.page = int(1, 300); state.pages = 300; state.pct = state.page / 300; }
  else if (k % 3) { state.ch = int(0, 20); state.chs = 21; state.f = 0.25; state.pct = rnd(); }
  const it = { id: k, kind: audio ? 'audio' : 'book', title: `Книга ${k}`, author: k % 3 ? 'Автор' : '', files, state,
    size: files.reduce((s, f) => s + f.size, 0), seconds: files.reduce((s, f) => s + f.seconds, 0) };
  items.push({ item: it, progress: R.progress(it), where: R.where(it), meta: R.metaText(it), fmt: R.fmtOf(it), hue: R.hue(it.title + it.author) });
}
const names = [['Гарри Поттер 01.mp3', 'Гарри Поттер 02.mp3'], ['Book - Chapter 1.m4b', 'Book - Chapter 2.m4b', 'Book - Chapter 10.m4b'], ['01.mp3', '02.mp3'],
  ['Мастер и Маргарита - часть 1.mp3', 'Мастер и Маргарита - часть 2.mp3'], ['a_b_c track1.ogg', 'a_b_c track2.ogg']].map(l => [l, R.commonName(l)]);
const sizes = [0, 1, 1023, 1024, 500000, 1048576, 1048577, 5 * 1048576 + 300000, 10 * 1048576 + 1, 300 * 1048576].map(b => [b, R.sizeText(b)]);
const clocks = [0, 5.9, 59, 61, 3599, 3600, 3725.4, 86399].map(s => [s, R.clock(s), R.longTime(s)]);
const stems = ['Мой_файл.mp3', '  a  b .EPUB', 'no-ext', 'x.tar.gz'].map(s => [s, R.stem(s), R.ext(s)]);
fs.writeFileSync(path.join(FIX, 'library_cases.json'), JSON.stringify({ items, names, sizes, clocks, stems, rates: R.RATES, sleep: R.SLEEP, bookExt: R.BOOK_EXT, audioExt: R.AUDIO_EXT }, null, 0) + '\n');
console.log(`wrote reader_book.js (${BOOK.length} pieces), reader_book.css (${css.length} rules), library_cases.json (${items.length} items)`);
