import http from 'node:http';
import { chromium, webkit } from '@playwright/test';
const EMBED = 'https://www.youtube-nocookie.com/embed/jNQXAC9IVRw?autoplay=1&rel=0';
const SANDBOX = 'sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"';
const CSP = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\'; frame-src https://www.youtube-nocookie.com https://player.vimeo.com">';
const page = (csp, sandbox) => `<!doctype html><meta charset=utf-8>${csp ? CSP : ''}<h1>т</h1><iframe width="640" height="360" src="${EMBED}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" ${sandbox ? SANDBOX : ''}></iframe>`;
http.createServer((q, r) => { const u = new URL(q.url, 'http://x'); r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(page(u.searchParams.has('csp'), u.searchParams.has('sandbox'))); }).listen(4999);
for (const type of [webkit, chromium]) {
  const b = await type.launch();
  await Promise.all(['fake', 'real'].flatMap((mode) => ['?csp&sandbox', '?csp', '?sandbox', '?'].map(async (q) => {
    const p = await (await b.newContext()).newPage();
    const log = [];
    p.on('console', (m) => m.type() === 'error' && log.push(m.text().slice(0, 160)));
    p.on('pageerror', (e) => log.push(`pageerror ${e.message.slice(0, 160)}`));
    p.on('response', (r) => r.url().includes('/embed/') && log.push(`ответ ${r.status()}`));
    p.on('requestfailed', (r) => r.url().includes('/embed/') && log.push(`сбой ${r.failure()?.errorText}`));
    let routed = 0;
    if (mode === 'fake') await p.route('https://www.youtube-nocookie.com/**', (r) => { routed++; return r.fulfill({ contentType: 'text/html; charset=utf-8', body: '<title>подмена</title><p>плеер</p>' }); });
    await p.goto(`http://127.0.0.1:4999/${q}`, { waitUntil: 'commit' });
    await p.waitForTimeout(12000);
    const f = p.frames()[1];
    const inside = f ? await Promise.race([f.evaluate(() => { const v = document.querySelector('video'); return JSON.stringify({ title: document.title, text: document.body?.innerText.replace(/\s+/g, ' ').slice(0, 80), video: v && { t: v.currentTime, ready: v.readyState } }); }).catch((e) => `ошибка: ${e.message.slice(0, 120)}`), new Promise((d) => setTimeout(d, 4000, 'нет ответа от рамки'))]) : 'рамки нет';
    const shot = await p.locator('iframe').screenshot({ timeout: 8000 }).catch(() => null);
    console.log([type.name(), mode, q, `подмен ${routed}`, f?.url().slice(0, 60), inside, `снимок ${shot?.length}`, [...new Set(log)].slice(0, 5).join(' ; ')].join(' | '));
  })));
  await b.close();
}
process.exit(0);
