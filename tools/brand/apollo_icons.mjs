// Логотип Apollo: 15 вариантов значка, лист превью и замена значка на сайте.
//
//   node tools/brand/apollo_icons.mjs preview <папка>   15 вариантов: SVG каждого, preview.html и preview.png
//   node tools/brand/apollo_icons.mjs apply <вариант>   значок сайта = вариант (номер 1–15 или имя, например sunrise)
//
// apply пишет public/icons/apollo-<имя>{.svg,.ico,-32,-180,-192,-512,-maskable-512}.png и public/favicon.ico,
// убирает файлы прежнего значка, меняет адреса в index.html, english.html, manifest.webmanifest, sw.js и library.js,
// рисунок символа #brand в index.html и значка в шапке english.html и поднимает VERSION в sw.js.
// Имена файлов — с именем варианта: Safari хранит значок по адресу, новый рисунок должен прийти по новому адресу.
// Растр делает Chromium из Playwright (require('playwright')), .ico — PNG внутри, как раньше.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const W = '#fff', O = '#FF9F0A', DARK = '#2C2C2E', MOON = '#D8D8DE';
const r = n => Math.round(n * 10) / 10;
const rad = a => a * Math.PI / 180;

// лучи вокруг точки (cx, cy): углы в градусах (0 — вправо, 90 — вниз), от r1 до r2
const rays = (cx, cy, angles, r1, r2, width, color = W) => angles.map(a => {
  const c = Math.cos(rad(a)), s = Math.sin(rad(a));
  return `<path d="M${r(cx + c * r1)} ${r(cy + s * r1)}L${r(cx + c * r2)} ${r(cy + s * r2)}" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;
}).join('');

// листья лавра по дуге: центр (cx, cy), радиус R, углы a1→a2, side = 1 — правая ветвь, -1 — левая
function laurel(cx, cy, R, a1, a2, n, side) {
  let out = `<path d="M${r(cx + R * Math.cos(rad(a1)))} ${r(cy + R * Math.sin(rad(a1)))}A${R} ${R} 0 0 ${side > 0 ? 0 : 1} ${r(cx + R * Math.cos(rad(a2)))} ${r(cy + R * Math.sin(rad(a2)))}" fill="none" stroke="${O}" stroke-width="12" stroke-linecap="round"/>`;
  for (let i = 0; i < n; i++) {
    const a = a1 + (a2 - a1) * (i + .5) / n;
    const x = cx + R * Math.cos(rad(a)), y = cy + R * Math.sin(rad(a));
    const tangent = a + (side > 0 ? -90 : 90); // по ходу ветви к её концу
    for (const k of [-1, 1]) {
      const leafA = tangent + k * 38;
      const lx = x + Math.cos(rad(leafA)) * 26, ly = y + Math.sin(rad(leafA)) * 26;
      out += `<ellipse cx="${r(lx)}" cy="${r(ly)}" rx="27" ry="12" transform="rotate(${r(leafA)} ${r(lx)} ${r(ly)})" fill="${O}"/>`;
    }
  }
  const ta = a2, tx = cx + R * Math.cos(rad(ta)), ty = cy + R * Math.sin(rad(ta));
  const tipA = ta + (side > 0 ? -90 : 90);
  out += `<ellipse cx="${r(tx + Math.cos(rad(tipA)) * 20)}" cy="${r(ty + Math.sin(rad(tipA)) * 20)}" rx="27" ry="12" transform="rotate(${r(tipA)} ${r(tx + Math.cos(rad(tipA)) * 20)} ${r(ty + Math.sin(rad(tipA)) * 20)})" fill="${O}"/>`;
  return out;
}

// четырёхлучевая звезда-искра с центром (x, y)
const sparkle = (x, y, s, color) =>
  `<path d="M${x} ${y - s}C${x + s * .16} ${y - s * .16} ${x + s * .16} ${y - s * .16} ${x + s} ${y}C${x + s * .16} ${y + s * .16} ${x + s * .16} ${y + s * .16} ${x} ${y + s}C${x - s * .16} ${y + s * .16} ${x - s * .16} ${y + s * .16} ${x - s} ${y}C${x - s * .16} ${y - s * .16} ${x - s * .16} ${y - s * .16} ${x} ${y - s}Z" fill="${color}"/>`;

// Рисунки — в квадрате 512×512, на графитовой плитке; содержимое в пределах ~100…412.
export const VARIANTS = [
  { slug: 'sun', name: 'Солнце', idea: 'Аполлон — бог солнца и света: оранжевый диск, восемь лучей',
    glyph: `<circle cx="256" cy="256" r="82" fill="${O}"/>` + rays(256, 256, [0, 45, 90, 135, 180, 225, 270, 315], 128, 170, 30) },
  { slug: 'sunrise', name: 'Восход', idea: 'солнце встаёт над горизонтом — новый день, новое знание',
    glyph: `<path d="M148 304a108 108 0 0 1 216 0Z" fill="${O}"/>` + rays(256, 304, [-150, -120, -90, -60, -30], 138, 180, 26) +
      `<path d="M108 344H404" stroke="${W}" stroke-width="28" stroke-linecap="round"/><path d="M180 396H332" stroke="${W}" stroke-opacity=".55" stroke-width="28" stroke-linecap="round"/>` },
  { slug: 'monogram', name: 'Буква A', idea: 'строгая монограмма: белая A, оранжевая перекладина',
    glyph: `<path d="M186 306H326" stroke="${O}" stroke-width="50" stroke-linecap="round"/><path d="M140 404L256 112L372 404" fill="none" stroke="${W}" stroke-width="60" stroke-linecap="round" stroke-linejoin="round"/>` },
  { slug: 'dawn', name: 'A и солнце', idea: 'вместо перекладины в букве A восходит солнце',
    glyph: `<circle cx="256" cy="328" r="48" fill="${O}"/><path d="M136 404L256 110L376 404" fill="none" stroke="${W}" stroke-width="56" stroke-linecap="round" stroke-linejoin="round"/>` },
  { slug: 'steps', name: 'Ступени к солнцу', idea: 'ступени прежнего логотипа ведут к солнцу — связь со старым значком',
    glyph: `<path d="M128 404V336H208V268H288V200H368V404Z" fill="${W}" stroke="${W}" stroke-width="20" stroke-linejoin="round"/><circle cx="328" cy="128" r="40" fill="${O}"/>` },
  { slug: 'lyre', name: 'Лира', idea: 'лира — главный символ Аполлона, бога музыки и муз',
    glyph: `<path d="M226 236V384M256 236V384M286 236V384" stroke="${W}" stroke-opacity=".8" stroke-width="12" stroke-linecap="round"/>` +
      `<path d="M206 392C146 362 126 280 158 214C178 172 166 138 132 120M306 392C366 362 386 280 354 214C334 172 346 138 380 120" fill="none" stroke="${W}" stroke-width="32" stroke-linecap="round"/>` +
      `<path d="M168 228H344" stroke="${O}" stroke-width="30" stroke-linecap="round"/><path d="M196 398H316" stroke="${W}" stroke-width="34" stroke-linecap="round"/>` },
  { slug: 'laurel', name: 'Лавровый венок', idea: 'венок победителя (лавр — дерево Аполлона) вокруг буквы A',
    glyph: laurel(256, 262, 142, 112, 228, 4, -1) + laurel(256, 262, 142, 68, -48, 4, 1) +
      `<path d="M226 286H286" stroke="${W}" stroke-width="28" stroke-linecap="round"/><path d="M200 340L256 188L312 340" fill="none" stroke="${W}" stroke-width="36" stroke-linecap="round" stroke-linejoin="round"/>` },
  { slug: 'rocket', name: 'Ракета', idea: 'старт программы «Аполлон»: ракета уходит вверх по диагонали',
    glyph: `<g transform="rotate(45 256 256) translate(0 14)"><path d="M214 318C218 372 238 404 256 430C274 404 294 372 298 318Z" fill="${O}"/>` +
      `<path d="M198 238L152 300V346L198 318ZM314 238L360 300V346L314 318Z" fill="${W}" stroke="${W}" stroke-width="12" stroke-linejoin="round"/>` +
      `<path d="M256 86C308 132 322 206 318 312H194C190 206 204 132 256 86Z" fill="${W}"/><circle cx="256" cy="200" r="28" fill="${DARK}"/><circle cx="256" cy="200" r="13" fill="${O}"/></g>` },
  { slug: 'orbit', name: 'Орбита', idea: 'планета знаний и оранжевая орбита вокруг неё',
    glyph: `<g transform="rotate(-24 256 256)"><ellipse cx="256" cy="256" rx="162" ry="54" fill="none" stroke="${O}" stroke-width="22"/></g><circle cx="256" cy="256" r="90" fill="${W}"/>` +
      `<g transform="rotate(-24 256 256)"><path d="M94 256A162 54 0 0 0 418 256" fill="none" stroke="${DARK}" stroke-width="44"/><path d="M94 256A162 54 0 0 0 418 256" fill="none" stroke="${O}" stroke-width="22"/></g>` },
  { slug: 'moon', name: 'Флаг на Луне', idea: 'цель достигнута: флажок на Луне, как у экипажа «Аполлона-11»',
    glyph: `<path d="M256 226V102" stroke="${W}" stroke-width="16" stroke-linecap="round"/><path d="M264 102H352C366 102 372 114 364 126L350 140L364 154C372 166 366 178 352 178H264Z" fill="${O}"/>` +
      `<circle cx="256" cy="318" r="94" fill="${W}"/><circle cx="222" cy="296" r="22" fill="${MOON}"/><circle cx="296" cy="344" r="16" fill="${MOON}"/><circle cx="246" cy="370" r="11" fill="${MOON}"/><circle cx="300" cy="280" r="9" fill="${MOON}"/>` },
  { slug: 'arrow', name: 'Стрела', idea: 'Аполлон-лучник: стрела летит вверх и вправо — к цели',
    glyph: `<path d="M150 362L330 182" stroke="${W}" stroke-width="34" stroke-linecap="round"/>` +
      `<path d="M396 116L366 236L328 198L290 160Z" fill="${O}" stroke="${O}" stroke-width="16" stroke-linejoin="round"/>` +
      `<path d="M178 334H124M178 334V388M214 298H160M214 298V352" stroke="${W}" stroke-width="22" stroke-linecap="round"/>` },
  { slug: 'bow', name: 'Лук', idea: 'натянутый лук и стрела, нацеленная вверх',
    glyph: `<path d="M118 330L256 386L394 330" fill="none" stroke="${W}" stroke-opacity=".75" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M118 330C152 226 360 226 394 330" fill="none" stroke="${W}" stroke-width="32" stroke-linecap="round"/>` +
      `<path d="M256 404V150" stroke="${W}" stroke-width="18" stroke-linecap="round"/><path d="M256 100L298 170H214Z" fill="${O}" stroke="${O}" stroke-width="12" stroke-linejoin="round"/>` },
  { slug: 'column', name: 'Колонна', idea: 'колонна храма Аполлона в Дельфах — опора знаний',
    glyph: `<rect x="150" y="104" width="212" height="32" rx="10" fill="${O}"/><rect x="180" y="140" width="152" height="30" rx="8" fill="${O}"/><circle cx="176" cy="164" r="24" fill="${O}"/><circle cx="336" cy="164" r="24" fill="${O}"/>` +
      `<rect x="190" y="180" width="132" height="184" fill="${W}"/><path d="M223 194V350M256 194V350M289 194V350" stroke="${DARK}" stroke-opacity=".35" stroke-width="10" stroke-linecap="round"/>` +
      `<rect x="170" y="370" width="172" height="18" rx="6" fill="${W}"/><rect x="146" y="392" width="220" height="20" rx="8" fill="${W}"/>` },
  { slug: 'stars', name: 'Созвездие', idea: 'созвездие в форме буквы A, вершина — оранжевая звезда',
    glyph: `<path d="M128 400L188 290L256 124L324 290L384 400M188 290H324" fill="none" stroke="${W}" stroke-opacity=".7" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>` +
      [[188, 290], [324, 290], [128, 400], [384, 400]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="27" fill="${DARK}"/><circle cx="${x}" cy="${y}" r="19" fill="${W}"/>`).join('') +
      `<circle cx="256" cy="124" r="44" fill="${DARK}"/>` + sparkle(256, 124, 54, O) },
  { slug: 'mission', name: 'Путь к Луне', idea: 'траектория от Земли к Луне — маршрут курса от старта до цели',
    glyph: `<path d="M210 288C220 218 258 186 306 178" fill="none" stroke="${W}" stroke-width="16" stroke-linecap="round" stroke-dasharray="1 32"/>` +
      `<path d="M292 150L326 176L294 206" fill="none" stroke="${W}" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<circle cx="172" cy="344" r="62" fill="${W}"/><circle cx="150" cy="326" r="14" fill="${MOON}"/><circle cx="194" cy="366" r="10" fill="${MOON}"/>` +
      `<circle cx="362" cy="152" r="42" fill="${O}"/>` },
];

const DEFS = `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#48484A"/><stop offset="1" stop-color="#1D1D1F"/></linearGradient>`;
const TILE_BG = grad => `<rect width="512" height="512" rx="116" fill="url(#${grad})"/><rect x="2" y="2" width="508" height="508" rx="114" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="4"/>`;
const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs>${DEFS}</defs>${body}</svg>`;

export const tileSVG = v => svg(TILE_BG('g') + v.glyph);                          // плитка со скруглением: вкладка, шапка, манифест
export const squareSVG = v => svg(`<rect width="512" height="512" fill="url(#g)"/>` + v.glyph); // iOS скругляет сам
export const maskableSVG = v => svg(`<rect width="512" height="512" fill="url(#g)"/><g transform="translate(256 256) scale(.8) translate(-256 -256)">${v.glyph}</g>`); // безопасная зона Android
export const brandSymbol = v => TILE_BG('g-brand') + v.glyph;                     // внутренность <symbol id="brand"> в index.html

function pick(arg) {
  const n = Number(arg);
  const v = Number.isInteger(n) ? VARIANTS[n - 1] : VARIANTS.find(x => x.slug === arg);
  if (!v) throw new Error(`нет варианта «${arg}»: 1–${VARIANTS.length} или ${VARIANTS.map(x => x.slug).join(', ')}`);
  return v;
}

async function withPage(fn) {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  try { return await fn(await browser.newPage()); } finally { await browser.close(); }
}

async function png(page, svgText, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent"><img src="data:image/svg+xml;base64,${Buffer.from(svgText).toString('base64')}" width="${size}" height="${size}" style="display:block"></body></html>`);
  await page.waitForFunction(() => document.images[0].complete);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}

// .ico с PNG внутри (16, 32, 48)
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(([size, data], i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e); head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt8(0, e + 2); head.writeUInt8(0, e + 3); head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs.map(([, d]) => d)]);
}

async function preview(outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const uri = s => `data:image/svg+xml;base64,${Buffer.from(s).toString('base64')}`;
  const cards = VARIANTS.map((v, i) => {
    fs.writeFileSync(path.join(outDir, `${String(i + 1).padStart(2, '0')}-${v.slug}.svg`), tileSVG(v));
    const t = uri(tileSVG(v));
    return `<article><div class="big"><img src="${t}" width="168" height="168" alt=""></div>
      <div class="meta"><b>${i + 1}. ${v.name}</b><span>${v.idea}</span>
      <div class="sizes"><img src="${t}" width="64" height="64" alt=""><img src="${t}" width="32" height="32" alt=""><img src="${t}" width="16" height="16" alt="">
      <span class="tab"><img src="${t}" width="16" height="16" alt="">Apollo</span></div>
      <div class="heads"><span class="hd light"><img src="${t}" width="34" height="34" alt=""><b>Apollo<small>Мои курсы</small></b></span><span class="hd dark"><img src="${t}" width="34" height="34" alt=""><b>Apollo<small>Мои курсы</small></b></span></div></div></article>`;
  }).join('');
  const html = `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Apollo — 15 вариантов значка</title><style>
    body{margin:0;padding:36px;background:#F5F5F7;font:14px/1.45 -apple-system,"Inter","Segoe UI",Roboto,sans-serif;color:#1D1D1F}
    h1{margin:0 0 4px;font-size:28px;letter-spacing:-.02em}p.lead{margin:0 0 24px;color:#6E6E73}
    main{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
    article{display:flex;gap:16px;background:#fff;border-radius:18px;padding:16px;box-shadow:0 1px 2px rgba(0,0,0,.05),0 6px 20px rgba(0,0,0,.05)}
    .big img{display:block;border-radius:38px;filter:drop-shadow(0 6px 14px rgba(0,0,0,.18))}
    .meta{display:flex;flex-direction:column;gap:6px;min-width:0}.meta>b{font-size:16px}.meta>span{color:#6E6E73;font-size:12.5px;min-height:36px}
    .sizes{display:flex;align-items:center;gap:10px;margin-top:2px}
    .tab{display:inline-flex;align-items:center;gap:6px;background:#E8E8ED;border-radius:8px;padding:5px 9px;font-size:12px}
    .heads{display:flex;gap:6px}.hd{display:inline-flex;align-items:center;gap:8px;padding:7px 10px;border-radius:10px;font-size:12.5px}
    .hd img{border-radius:9px}.hd b{display:block;line-height:1.1}.hd small{display:block;font:600 8.5px/1.4 ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;opacity:.6}
    .light{background:#FAFAFC;border:1px solid #E5E5EA}.dark{background:#161617;color:#F5F5F7}
  </style></head><body><h1>Apollo — 15 вариантов значка</h1><p class="lead">Один стиль с сайтом: графитовая плитка, белый рисунок, оранжевый акцент. Рядом — значок в размерах 64, 32 и 16 px, во вкладке браузера и в шапке сайта (светлая и тёмная тема).</p><main>${cards}</main></body></html>`;
  fs.writeFileSync(path.join(outDir, 'preview.html'), html);
  await withPage(async page => {
    await page.setViewportSize({ width: 1560, height: 900 });
    await page.setContent(html);
    await page.waitForFunction(() => [...document.images].every(i => i.complete));
    await page.screenshot({ path: path.join(outDir, 'preview.png'), fullPage: true });
  });
  console.log(`готово: ${outDir}/preview.html, preview.png и ${VARIANTS.length} SVG`);
}

function edit(file, fn) {
  const p = path.join(ROOT, file);
  const before = fs.readFileSync(p, 'utf8'), after = fn(before);
  if (after !== before) fs.writeFileSync(p, after);
}

async function apply(arg) {
  const v = pick(arg), base = `apollo-${v.slug}`, dir = path.join(ROOT, 'public', 'icons');
  for (const f of fs.readdirSync(dir)) if (/^(stepl|apollo-[a-z]+)[.-]/.test(f) && !f.startsWith(base + '.') && !f.startsWith(base + '-')) fs.unlinkSync(path.join(dir, f));
  fs.writeFileSync(path.join(dir, `${base}.svg`), tileSVG(v));
  await withPage(async page => {
    const tile = {};
    for (const s of [16, 32, 48, 192, 512]) tile[s] = await png(page, tileSVG(v), s);
    fs.writeFileSync(path.join(dir, `${base}-32.png`), tile[32]);
    fs.writeFileSync(path.join(dir, `${base}-192.png`), tile[192]);
    fs.writeFileSync(path.join(dir, `${base}-512.png`), tile[512]);
    fs.writeFileSync(path.join(dir, `${base}-180.png`), await png(page, squareSVG(v), 180));
    fs.writeFileSync(path.join(dir, `${base}-maskable-512.png`), await png(page, maskableSVG(v), 512));
    const icoData = ico([[16, tile[16]], [32, tile[32]], [48, tile[48]]]);
    fs.writeFileSync(path.join(dir, `${base}.ico`), icoData);
    fs.writeFileSync(path.join(ROOT, 'public', 'favicon.ico'), icoData);
  });
  const names = s => s.replace(/icons\/(?:stepl|apollo-[a-z]+)(?=[.-])/g, `icons/${base}`);
  for (const f of ['index.html', 'public/english.html', 'public/manifest.webmanifest', 'public/sw.js', 'public/library.js']) edit(f, names);
  edit('index.html', s => s.replace(/(<symbol id="brand" viewBox="0 0 512 512">)[\s\S]*?(<\/symbol>)/, (_, a, b) => a + brandSymbol(v) + b));
  edit('public/english.html', s => s.replace(/(<svg class="brand-mark" viewBox="0 0 512 512" aria-hidden="true">)[\s\S]*?(<\/svg>)/, (_, a, b) => a + brandSymbol(v) + b));
  edit('public/sw.js', s => s.replace(/const VERSION = 'pbq-shell-v(\d+)-[a-z0-9-]+';/, (_, n) => `const VERSION = 'pbq-shell-v${Number(n) + 1}-${base}';`));
  console.log(`значок сайта: ${VARIANTS.indexOf(v) + 1}. ${v.name} (${base})`);
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'preview' && arg) await preview(path.resolve(arg));
else if (cmd === 'apply' && arg) await apply(arg);
else { console.log('node tools/brand/apollo_icons.mjs preview <папка> | apply <номер или имя>'); process.exitCode = 1; }
