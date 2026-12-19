/* Apollo · ИИ-наставник: чат в окне кружка (public/focus.js) на обеих страницах — Python-курс и английский.

   Переписка одна на аккаунт и лежит в базе (server/tutor.py: GET, POST, DELETE /api/tutor). С каждым вопросом уходит,
   где ученик сейчас, — это даёт страница через StepFocus.init({context}): context(full) → {course, place, kind, lang,
   page, work} (page и work — только при full: текст экрана и то, что ученик ввёл). Наставник объясняет, а готового
   решения задачи на экране не даёт (роль tutor в server/prompts/mentor.md). Пишет он только в ответ: сам не начинает.

   Подключение: <script src="tutor.js"></script> до focus.js; focus.js сам вызывает mount, open, close и user. */
(() => {
  'use strict';
  const RELOAD = 60000;  // окно открыто снова спустя минуту — переписка подтягивается заново (могла измениться на другом устройстве)
  let box = null, opt = null, who = undefined, msgs = [], phase = 'idle', loadedAt = 0, sending = null, failed = null;
  let clearing = false, info = '', run = 0, whereTimer = 0, failedLoad = '';

  /* ---------- мелочи ---------- */
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cfg = () => opt?.cfg?.() || null;
  const fine = () => matchMedia('(pointer: fine)').matches;
  const ctx = (full = false) => { try { return cfg()?.context?.(full) || {}; } catch (e) { console.error(e); return {}; } };
  const online = () => { try { return !!cfg()?.online(); } catch (e) { return false; } };
  const api = (path, o) => cfg().api(path, o);
  const errText = (r, what) => (r?.status === 0 ? 'нет связи с сервером' : typeof r?.data?.detail === 'string' ? r.data.detail.replace(/\.$/, '') : `${what} (ошибка ${r?.status})`);

  /* ответ наставника: абзацы, списки, `код`, блоки ```кода```, **главное**; всё остальное — текстом */
  function md(src) {
    const code = [];
    const text = String(src || '').replace(/```[^\n`]*\n?([\s\S]*?)(?:```|$)/g, (_, c) => `\n\n\u0000${code.push(c.replace(/\s+$/, '')) - 1}\u0000\n\n`);
    const inline = t => esc(t).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    const kind = l => (/^\s*[-*•]\s+/.test(l) ? 'ul' : /^\s*\d+[.)]\s+/.test(l) ? 'ol' : 'p');
    return text.split(/\n{2,}/).map(p => p.replace(/^\n+|\s+$/g, '')).filter(Boolean).map(p => {
      const m = /^\u0000(\d+)\u0000$/.exec(p.trim());
      if (m) return `<pre><code>${esc(code[+m[1]])}</code></pre>`;
      const runs = [];
      for (const l of p.split('\n')) { const k = kind(l); if (runs.length && runs[runs.length - 1].k === k) runs[runs.length - 1].l.push(l); else runs.push({ k, l: [l] }); }
      return runs.map(r => (r.k === 'p' ? `<p>${r.l.map(inline).join('<br>')}</p>`
        : `<${r.k}>${r.l.map(l => `<li>${inline(l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ''))}</li>`).join('')}</${r.k}>`)).join('');
    }).join('');
  }

  const SPARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.5c.4 0 .7.3.8.7l.9 3.6a6 6 0 0 0 4.4 4.4l3.6.9a.8.8 0 0 1 0 1.6l-3.6.9a6 6 0 0 0-4.4 4.4l-.9 3.6a.8.8 0 0 1-1.6 0l-.9-3.6a6 6 0 0 0-4.4-4.4l-3.6-.9a.8.8 0 0 1 0-1.6l3.6-.9a6 6 0 0 0 4.4-4.4l.9-3.6c.1-.4.4-.7.8-.7Z"/></svg>';
  const SEND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/></svg>';
  const TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';

  /* быстрые вопросы на пустом экране: о шаге урока или о странице */
  const CHIPS = {
    py: { step: [['Объясни этот шаг', 'Объясни, о чём этот шаг и что здесь нужно понять.'], ['Где у меня ошибка?', 'Посмотри мой ответ: где ошибка и почему?'], ['Пример попроще', 'Покажи пример попроще на эту тему.']],
      page: [['С чего начать?', 'С чего мне начать сегодня?'], ['Объясни тему', 'Объясни тему, которую я сейчас прохожу, простыми словами.'], ['Как не застревать?', 'Что делать, когда застрял на задаче?']] },
    en: { step: [['Объясни правило', 'Объясни правило из этой части урока.'], ['Ещё примеры', 'Дай ещё примеры на эту тему с переводом.'], ['Где у меня ошибка?', 'Посмотри мой ответ: где ошибка и почему?']],
      page: [['С чего начать?', 'С чего мне начать сегодня?'], ['Объясни тему недели', 'Объясни тему этой недели простыми словами.'], ['Как запоминать слова?', 'Как лучше запоминать новые слова?']] }
  };

  const CSS = `
.tu-log{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:6px 12px 12px;display:flex;flex-direction:column;gap:8px}
.tu-msg{display:flex;flex-direction:column;max-width:88%}
.tu-msg.me{align-self:flex-end;align-items:flex-end}
.tu-msg.ai{align-self:flex-start;align-items:flex-start}
.tu-bub{padding:9px 13px;border-radius:18px;font-size:14px;line-height:1.5;overflow-wrap:anywhere;text-align:left}
.tu-msg.ai .tu-bub{background:var(--surface-2,var(--btn2));color:var(--ink);border-top-left-radius:6px}
.tu-msg.me .tu-bub{background:var(--accent);color:var(--on-accent);border-bottom-right-radius:6px;white-space:pre-wrap}
.tu-msg.me.wait .tu-bub{opacity:.7}
.tu-bub p,.tu-bub ul,.tu-bub ol,.tu-bub pre{margin:0}
.tu-bub>*+*{margin-top:8px}
.tu-bub ul,.tu-bub ol{padding-left:20px}
.tu-bub li+li{margin-top:3px}
.tu-bub code{font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:.86em;padding:1px 5px;border-radius:6px;background:color-mix(in srgb,var(--ink) 9%,transparent)}
.tu-bub pre{padding:10px 12px;border-radius:12px;background:var(--bg,var(--surface));box-shadow:inset 0 0 0 1px var(--line,transparent);overflow-x:auto;font-size:12.5px;line-height:1.5}
.tu-bub pre code{padding:0;border-radius:0;background:none;font-size:inherit}
.tu-place{align-self:center;max-width:92%;margin:8px 0 0;padding:2px 10px;border-radius:99px;background:color-mix(in srgb,var(--ink) 6%,transparent);font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tu-typing .tu-bub{display:flex;gap:4px;padding:14px 15px}
.tu-typing i{width:7px;height:7px;border-radius:50%;background:var(--muted);opacity:.35}
@media (prefers-reduced-motion:no-preference){.tu-typing i{animation:tuDot 1.2s infinite ease-in-out}.tu-typing i:nth-child(2){animation-delay:.15s}.tu-typing i:nth-child(3){animation-delay:.3s}
  .tu-msg.new{animation:tuIn .22s ease both}@keyframes tuIn{from{opacity:0;transform:translateY(6px)}}}
@keyframes tuDot{0%,60%,100%{opacity:.35;transform:none}30%{opacity:1;transform:translateY(-3px)}}
.tu-fail{margin-top:5px;font-size:12px;line-height:1.4;color:var(--bad,#e5484d);text-align:right}
.tu-link{padding:0;border:0;background:none;color:var(--ink);font:inherit;font-weight:600;text-decoration:underline;text-underline-offset:2px;cursor:pointer}
.tu-hello{margin:auto 0;display:grid;justify-items:start;gap:8px;padding:10px 4px}
.tu-hello .tu-ava{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--accent);color:var(--on-accent)}
.tu-hello .tu-ava svg{width:22px;height:22px}
.tu-hello b{font-size:17px;font-weight:650;letter-spacing:-.01em}
.tu-hello p{margin:0;font-size:14px;line-height:1.5;color:var(--muted)}
.tu-hello p b{font-size:inherit;font-weight:600;color:var(--ink)}
.tu-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}
.tu-chips button{min-height:34px;padding:0 13px;border:0;border-radius:980px;background:var(--btn2);color:var(--ink);font:inherit;font-size:13px;font-weight:500;cursor:pointer}
.tu-bar{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin:0 12px 8px;padding:8px 10px 8px 12px;border-radius:14px;background:var(--surface-2,var(--btn2));font-size:13px;line-height:1.4}
.tu-bar span{flex:1;min-width:150px}
.tu-bar button{min-height:30px;padding:0 12px;border:0;border-radius:980px;background:var(--btn2);color:var(--ink);font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.tu-bar button.main{background:var(--bad,#e5484d);color:#fff}
.tu-form{flex:none;margin:0;padding:8px 12px 10px;border-top:1px solid var(--line,color-mix(in srgb,var(--ink) 10%,transparent))}
.tu-field{display:flex;align-items:flex-end;gap:6px;padding:5px 5px 5px 14px;border-radius:22px;background:var(--surface-2,var(--btn2));box-shadow:inset 0 0 0 1px var(--line,transparent)}
.tu-field:focus-within{box-shadow:inset 0 0 0 1.5px var(--accent)}
.focus-fab .tu-field textarea{flex:1;width:auto;min-width:0;height:34px;min-height:0;max-height:140px;margin:0;padding:6px 0;border:0;border-radius:0;background:none;box-shadow:none;color:var(--ink);
  font-family:inherit;font-size:14.5px;font-weight:inherit;line-height:1.5;resize:none;outline:none}
.focus-fab .tu-field textarea:focus{border:0;box-shadow:none;outline:none}
.focus-fab .tu-field textarea::placeholder{color:var(--muted)}
.focus-fab .tu-field textarea:disabled{cursor:not-allowed}
@media (pointer:coarse){.focus-fab .tu-field textarea{font-size:16px}}
.tu-send{flex:none;display:grid;place-items:center;width:34px;height:34px;padding:0;border:0;border-radius:50%;background:var(--accent);color:var(--on-accent);cursor:pointer}
.tu-send svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
.tu-send:disabled{opacity:.3;cursor:default}
.tu-note{margin:6px 0 0;font-size:11.5px;line-height:1.35;color:var(--muted);text-align:center}
.tu-chips button:focus-visible,.tu-send:focus-visible,.tu-bar button:focus-visible,.tu-link:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
@media (hover:hover){.tu-chips button:hover,.tu-bar button:hover{filter:brightness(.95)}}`;

  /* ---------- отрисовка ---------- */
  const $ = s => box.querySelector(s);
  function bubble(m, extra = '') {
    return `<div class="tu-msg ${m.role === 'user' ? 'me' : 'ai'}${extra}"><div class="tu-bub">${m.role === 'user' ? esc(m.text) : md(m.text)}</div>`;
  }
  function logHtml() {
    if (!online()) return `<div class="tu-hello"><span class="tu-ava">${SPARK}</span><b>ИИ-наставник</b><p>Нет связи с сервером — наставник ответит, когда она появится.</p></div>`;
    if (phase === 'loading' && !msgs.length) return '<div class="tu-hello"><p>Загружаю переписку…</p></div>';
    const out = [];
    let place = null;
    const mark = p => { if (p && p !== place) out.push(`<div class="tu-place" title="${esc(p)}">${esc(p)}</div>`); if (p) place = p; };
    for (const m of msgs) { if (m.role === 'user') mark(m.place); out.push(bubble(m) + '</div>'); }
    if (sending) { mark(sending.body.place); out.push(bubble({ role: 'user', text: sending.text }, ' wait new') + '</div>', `<div class="tu-msg ai tu-typing new" aria-label="Наставник пишет"><div class="tu-bub"><i></i><i></i><i></i></div></div>`); }
    if (failed) {
      mark(failed.body.place);
      out.push(`${bubble({ role: 'user', text: failed.text })}<div class="tu-fail">Не получилось спросить: ${esc(failed.error)}. <button class="tu-link" type="button" data-tu="retry">Повторить</button> · <button class="tu-link" type="button" data-tu="edit">Изменить</button></div></div>`);
    }
    if (out.length) return out.join('');
    if (phase === 'error') return `<div class="tu-hello"><p>Не получилось загрузить переписку: ${esc(failedLoad)}.</p><button class="tu-link" type="button" data-tu="reload">Попробовать ещё раз</button></div>`;
    const c = ctx(), set = CHIPS[c.course === 'en' ? 'en' : 'py'][c.kind === 'step' ? 'step' : 'page'];
    return `<div class="tu-hello"><span class="tu-ava">${SPARK}</span><b>Привет! Я ИИ-наставник.</b>
      <p>${c.place ? `Вижу, где ты сейчас: <b>${esc(c.place)}</b>. ` : ''}Спроси, что непонятно, — объясню на примерах. Готовое решение задачи не дам, но помогу дойти до него самому.</p>
      <div class="tu-chips">${set.map(([label, q]) => `<button type="button" data-tu-ask="${esc(q)}">${esc(label)}</button>`).join('')}</div></div>`;
  }
  function draw(stick = true) {
    if (!box) return;
    const log = $('.tu-log'), atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    log.innerHTML = logHtml();
    const bar = $('.tu-bar');
    bar.hidden = !(clearing || info);
    bar.innerHTML = clearing ? '<span>Очистить всю переписку с наставником?</span><button class="main" type="button" data-tu="clear-yes">Очистить</button><button type="button" data-tu="clear-no">Отмена</button>'
      : info ? `<span>${esc(info)}</span><button type="button" data-tu="info-ok">Понятно</button>` : '';
    const ta = $('textarea'), can = online();
    ta.disabled = !can;
    ta.placeholder = can ? (ctx().lang === 'en' ? 'Ask your tutor…' : 'Спроси наставника…') : 'Нет связи с сервером';  // и в whereNow
    $('.tu-send').disabled = !can || !!sending || !ta.value.trim();
    if (opt.tools) opt.tools.innerHTML = msgs.length && can ? `<button class="fp-ib" type="button" data-tu="clear" aria-label="Очистить переписку" title="Очистить переписку">${TRASH}</button>` : '';
    if (stick || atEnd) log.scrollTop = log.scrollHeight;
  }
  /* «Видит: …» в голове окна и язык поля — по тому, что сейчас на экране (страница могла смениться при открытом окне) */
  function whereNow() {
    if (!opt?.where || !box) return;
    const c = ctx(), p = c.place || '';
    const t = p ? `Видит: ${p}` : 'Спроси, что непонятно';
    if (opt.where.textContent !== t) {
      opt.where.textContent = t; opt.where.title = p;
      if (!msgs.length && !sending && !failed && phase !== 'loading') draw();  // приветствие называет место
    }
    const ta = $('textarea'), ph = !online() ? 'Нет связи с сервером' : c.lang === 'en' ? 'Ask your tutor…' : 'Спроси наставника…';
    if (ta.placeholder !== ph) ta.placeholder = ph;
  }
  function grow() { const ta = $('textarea'); ta.style.height = 'auto'; ta.style.height = `${Math.min(140, Math.max(34, ta.scrollHeight))}px`; }

  /* ---------- сервер ---------- */
  async function load() {
    if (!online() || phase === 'loading') return;
    const mine = run, wasEmpty = !msgs.length;
    phase = 'loading'; if (wasEmpty) draw();
    const r = await api('/api/tutor');
    if (mine !== run) return;
    if (r?.status === 200 && Array.isArray(r.data?.messages)) { msgs = r.data.messages; phase = 'ready'; loadedAt = Date.now(); }
    else { phase = msgs.length ? 'ready' : 'error'; failedLoad = errText(r, 'сервер не ответил'); }
    draw();
  }
  async function send(text, again = null) {
    text = String(text || '').trim();
    if (!text || sending || !online()) return;
    let body = again;
    if (!body) {
      const c = ctx(true);
      body = { text, course: c.course === 'en' || (!c.course && cfg()?.course === 'en') ? 'en' : 'py', place: String(c.place || '').slice(0, 400),
        page: String(c.page || '').slice(0, 8000), work: String(c.work || '').slice(0, 8000), lang: c.lang === 'en' ? 'en' : 'ru' };
    }
    const mine = run;
    sending = { text, body }; failed = null; info = ''; clearing = false;
    draw();
    const r = await api('/api/tutor', { method: 'POST', body: { ...body, text } });
    if (mine !== run) return;
    sending = null;
    if (r?.status === 200 && Array.isArray(r.data?.messages)) {
      msgs.push(...r.data.messages); loadedAt = Date.now();
      const t = r.data.today;
      if (t && t.limit - t.used <= 10) info = t.used >= t.limit ? `Лимит запросов к ИИ на сегодня исчерпан (${t.limit}). Он обновится в 00:00 UTC.` : `Сегодня осталось ${t.limit - t.used} из ${t.limit} запросов к ИИ.`;
      if (!opt.open()) opt.badge?.(true);
    } else {
      failed = { text, body, error: errText(r, 'сервер не ответил') };
      if (!opt.open()) opt.badge?.(true);
    }
    draw(false);
    const last = $('.tu-log .tu-msg.ai:last-of-type');
    if (r?.status === 200 && last) { last.classList.add('new'); const log = $('.tu-log'); log.scrollTop = Math.max(0, last.offsetTop - 8); }
  }
  async function clearAll() {
    const mine = run;
    const r = await api('/api/tutor', { method: 'DELETE' });
    if (mine !== run) return;
    clearing = false;
    if (r?.status === 200) { msgs = []; failed = null; info = ''; } else info = `Не получилось очистить: ${errText(r, 'сервер не ответил')}.`;
    draw();
  }

  /* ---------- для focus.js ---------- */
  function mount(el, o) {
    box = el; opt = o;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    box.innerHTML = `<div class="tu-log" role="log" aria-live="polite" aria-label="Переписка с наставником"></div><div class="tu-bar" hidden></div>
      <form class="tu-form"><div class="tu-field"><textarea rows="1" maxlength="4000" aria-label="Вопрос наставнику"></textarea>
        <button class="tu-send" type="submit" aria-label="Отправить" title="Отправить (Enter)">${SEND}</button></div>
        <p class="tu-note">Видит экран и твой ответ · решение не выдаёт</p></form>`;
    const ta = $('textarea');
    $('.tu-form').addEventListener('submit', e => { e.preventDefault(); const t = ta.value; if (!t.trim() || sending) return; ta.value = ''; grow(); send(t); });
    ta.addEventListener('input', () => { grow(); $('.tu-send').disabled = !online() || !!sending || !ta.value.trim(); });
    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && fine()) { e.preventDefault(); $('.tu-form').requestSubmit(); }
    });
    const act = e => {
      const ask = e.target.closest('[data-tu-ask]');
      if (ask) { send(ask.dataset.tuAsk); return; }
      const a = e.target.closest('[data-tu]')?.dataset.tu;
      if (a === 'retry' && failed) { const f = failed; failed = null; send(f.text, f.body); }
      else if (a === 'edit' && failed) { ta.value = failed.text; failed = null; draw(); grow(); ta.focus(); }
      else if (a === 'reload') load();
      else if (a === 'clear') { clearing = true; info = ''; draw(false); box.querySelector('[data-tu="clear-no"]')?.focus(); }
      else if (a === 'clear-no') { clearing = false; draw(false); }
      else if (a === 'clear-yes') clearAll();
      else if (a === 'info-ok') { info = ''; draw(false); }
    };
    box.addEventListener('click', act);
    opt.tools?.addEventListener('click', act);
    /* другой шаг, раздел или часть урока — «Видит: …»: сразу после прокрутки и раз в секунду, пока окно открыто
       (страница после перехода рисуется не сразу) */
    addEventListener('scroll', () => { clearTimeout(whereTimer); whereTimer = setTimeout(() => { if (opt.open()) whereNow(); }, 250); }, { passive: true });
    setInterval(() => { if (opt.open()) whereNow(); }, 1000);
    addEventListener('online', () => { if (opt.open()) { draw(); load(); } });
    draw();
  }
  function open() {
    if (!box) return;
    whereNow(); draw();
    if (online() && !sending && (phase === 'idle' || phase === 'error' || Date.now() - loadedAt > RELOAD)) load();
    if (fine()) setTimeout(() => $('textarea')?.focus({ preventScroll: true }), 30);
  }
  function close() { clearing = false; }
  function user(login) {
    if (login === who) return;
    who = login; run++; msgs = []; phase = 'idle'; loadedAt = 0; sending = null; failed = null; clearing = false; info = '';
    if (box) { $('textarea').value = ''; grow(); draw(); }
  }
  window.StepTutor = { mount, open, close, user, _md: md };
})();
