/* Apollo · курс английского: месяцы по 20 уроков из документа владельца (english/months/mNN.md → protected/english/mNN.json).
   Урок — фразы дня и задания T1–T4 (вспомни, сцена, скажи, грамматика) и бонус-разговор; пятый день недели — босс.
   Каждое задание проверяет Claude Haiku по критериям урока (/api/en/check): балл 0–10, зачёт от 7, XP задания.
   Не сдал — повтор на следующий день за половину XP. Вход — общий с главной страницей, записи — свои (/api/en/state).
   localStorage — только кэш, чтобы страница открывалась сразу. Голос: озвучка и распознавание браузера, на iPhone —
   микрофон клавиатуры; модели Claude звук не принимают, поэтому устные ответы сдаются надиктованным текстом. */
'use strict';

/* ---------- окружение ---------- */
const API = (window.PBQ_API_URL ?? 'https://python-backend-quest-api.onrender.com').replace(/\/+$/, '');
const REMOTE = /^https?:$/.test(location.protocol) && !!API;
const MAIN = 'dinmukhamad_python_roadmap_44_v1';
const readJson = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
const AUTH = readJson(MAIN + '_auth');
const LOGIN = AUTH?.login || 'local';
const KEY = 'apollo_en_v1:' + LOGIN;
const THEME = (readJson(MAIN + '_ui') || {}).theme;
if (THEME === 'light' || THEME === 'dark') document.documentElement.setAttribute('data-theme', THEME);
const toLogin = () => location.replace('./#courses'); // вход и регистрация — на главной

/* ---------- мелочи ---------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const byId = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const md = v => esc(v).replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
  .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*([^*]+)\*/g, '<i>$1</i>');
const icon = id => `<svg class="i" aria-hidden="true"><use href="#i-${id}"/></svg>`;
/* the account badge, as on the main page; the account card itself opens there (./#account) */
{
  const a = document.getElementById('acctLink');
  if (a && AUTH?.login) {
    const p = String(AUTH.login).split(/[._-]+/).filter(Boolean);
    a.textContent = ((p.length > 1 ? p[0][0] + p[1][0] : String(AUTH.login).slice(0, 1)) || '?').toUpperCase();
    a.title = 'Аккаунт ' + AUTH.login; a.setAttribute('aria-label', 'Аккаунт ' + AUTH.login); a.hidden = false;
  }
}
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c; };
const TZ = 'Asia/Qyzylorda'; // как у Python-курса
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmtDay = s => new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(s + 'T12:00:00Z'));
const cap = s => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);
const countWords = s => (String(s || '').match(/[A-Za-zА-Яа-яЁё0-9]+(?:['’‘ʼ-][A-Za-zА-Яа-яЁё0-9]+)*/g) || []).length; // как на сервере
function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
function toast(text) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = text;
  byId('toasts').append(t);
  setTimeout(() => t.remove(), 4500);
}
/* разделы документа (памятки месяца): абзацы, списки, таблицы, блоки кода */
function blocksHtml(blocks) {
  return (blocks || []).map(b => b.type === 'p' ? `<p>${md(b.text)}</p>`
    : b.type === 'list' ? `<${b.ordered ? 'ol' : 'ul'} class="doc-list">${b.items.map(x => `<li>${md(x)}</li>`).join('')}</${b.ordered ? 'ol' : 'ul'}>`
    : b.type === 'table' ? tableHtml(b.head, b.rows)
    : b.type === 'code' ? `<pre class="code">${esc(b.text)}</pre>`
    : b.type === 'h' ? `<h3>${md(b.text)}</h3>` : '').join('');
}
const tableHtml = (head, rows, sayCol = -1) => `<div class="tbl"><table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td>${i === sayCol ? `<span class="say-cell">${sayBtn(c)}${md(c)}</span>` : md(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

/* ---------- записи ---------- */
const initial = () => ({ version: 1, start: today(), steps: {}, cards: {}, errors: {}, time: {}, days: {}, settings: { rate: 0.9, goal: 30, upd: 0 } });
/* поля прежнего курса (игра «Слова», голосовые, счётчики слушания) больше не нужны: из записей убираются */
function tidy(s) { delete s.words; delete s.game; delete s.recs; delete s.stats; return s; }
const stored = readJson(KEY);
const box = { rev: stored?.rev || 0, dirty: !!stored?.dirty, state: tidy({ ...initial(), ...(stored?.state || {}) }) };
let state = box.state;
function persist() { try { localStorage.setItem(KEY, JSON.stringify(box)); } catch (e) { /* кэш не записался — записи всё равно уходят в базу */ } }
function save() { state.summary = summary(); box.dirty = true; persist(); schedulePush(); queueHud(); }
let hudRaf = 0;
const queueHud = () => { cancelAnimationFrame(hudRaf); hudRaf = requestAnimationFrame(() => paintHud()); }; // опыт и серия в шапке — после изменений
const rec = key => state.steps[key] || {};
function setRec(key, patch) { state.steps[key] = { ...rec(key), ...patch, upd: Date.now() }; save(); return state.steps[key]; }

/* объединение с базой: у каждой записи свой upd, побеждает более поздняя; минуты — большее; огоньки дней — со всех устройств */
const newer = (a, b) => !a ? b : !b ? a : (b.upd || 0) > (a.upd || 0) ? b : a;
const mergeMap = (a = {}, b = {}) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, newer(a[k], b[k])]));
function merge(local, remote) {
  if (!remote) return local;
  const time = { ...(remote.time || {}) };
  for (const [d, m] of Object.entries(local.time || {})) time[d] = Math.max(m, time[d] || 0);
  return tidy({
    ...remote, ...local, version: 1, time, days: { ...(remote.days || {}), ...(local.days || {}) },
    start: local.start < (remote.start || local.start) ? local.start : remote.start || local.start,
    steps: mergeMap(local.steps, remote.steps), cards: mergeMap(local.cards, remote.cards),
    errors: mergeMap(local.errors, remote.errors), settings: newer(local.settings, remote.settings)
  });
}

/* ---------- сервер ---------- */
async function api(path, { method = 'GET', body, timeout = 90000 } = {}) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), timeout);
  try {
    const res = await fetch(API + path, {
      method, signal: stop.signal, cache: 'no-store',
      headers: { Authorization: 'Bearer ' + (AUTH?.token || ''), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) toLogin();
    return { ok: res.ok, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: null };
  } finally { clearTimeout(timer); }
}
const errorText = r => typeof r.data?.detail === 'string' ? r.data.detail
  : 'Нет связи с сервером. Бесплатный сервер просыпается до минуты — попробуй ещё раз.';
async function ai(path, body, button, busy = 'Проверяю…') {
  if (!REMOTE) { toast('Проверка ИИ работает на сайте после входа.'); return null; }
  const label = button?.innerHTML;
  if (button) { button.disabled = true; button.textContent = busy; }
  const r = await api('/api/en/' + path, { method: 'POST', body });
  if (button?.isConnected) { button.disabled = false; button.innerHTML = label; }
  if (!r.ok) { toast(errorText(r)); return null; }
  return r.data;
}

let pushTimer = 0, pushing = null;
function schedulePush() { if (!REMOTE) return; clearTimeout(pushTimer); pushTimer = setTimeout(() => push(), 1500); }
function adopt(remote, rev) { box.state = state = merge(state, remote); box.rev = rev || 0; persist(); }
async function push(tries = 0) {
  if (!REMOTE || !box.dirty) return;
  if (pushing) { await pushing; return push(tries); }
  const sent = JSON.stringify(box.state);
  pushing = api('/api/en/state', { method: 'PUT', body: { state: JSON.parse(sent), base_revision: box.rev } });
  const r = await pushing;
  pushing = null;
  if (r.ok) { box.rev = r.data.revision; box.dirty = JSON.stringify(box.state) !== sent; persist(); if (box.dirty) schedulePush(); }
  else if (r.status === 409 && tries < 3) { adopt(r.data?.detail?.state, r.data?.detail?.revision); return push(tries + 1); }
  else if (r.status !== 401) { clearTimeout(pushTimer); pushTimer = setTimeout(() => push(), 60000); } // ещё раз через минуту
}
async function pull() {
  if (!REMOTE) return;
  const r = await api('/api/en/state');
  if (r.ok && r.data && r.data.revision !== box.rev) {
    const before = JSON.stringify(state);
    adopt(r.data.state, r.data.revision);
    const busy = listening || Object.keys(sending).length || Object.keys(checking).length || /TEXTAREA|INPUT/.test(document.activeElement?.tagName);
    if (JSON.stringify(state) !== before && !busy) render();
  }
  if (box.dirty) push();
}

/* ---------- материалы ---------- */
const files = {};
function content(name) {
  return files[name] ||= fetch(REMOTE ? `${API}/api/content/english/${name}.json` : `protected/english/${name}.json`,
    { cache: 'no-cache', headers: REMOTE ? { Authorization: 'Bearer ' + AUTH.token } : {} })
    .then(r => { if (r.status === 401) toLogin(); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .catch(e => { delete files[name]; throw e; });
}
/* месяцы курса: список собранных (months.json) и каждый месяц целиком — их немного, грузятся все */
let course = null; // [{ n, data }] по порядку
async function getCourse() {
  if (course) return course;
  const list = await content('months');
  course = await Promise.all(list.months.map(async m => ({ n: m.n, data: await content(m.file) })));
  return course;
}

/* ---------- озвучка ---------- */
const synth = window.speechSynthesis;
let voices = [], unlocked = false, utterance = null; // последняя фраза: Chrome теряет фразу без ссылки на неё и не сообщает, что она кончилась
const VOICES = [['Samantha', 'Google US English', 'Aria', 'Jenny', 'Ava', 'Allison'], ['Alex', 'Aaron', 'Guy', 'Evan', 'Tom']];
function loadVoices() { voices = (synth?.getVoices() || []).filter(v => /^en[-_]US/i.test(v.lang)); }
if (synth) { loadVoices(); synth.addEventListener?.('voiceschanged', loadVoices); }
const voice = i => VOICES[i].map(name => voices.find(v => v.name.includes(name))).find(Boolean);
let sayRun = 0;
function say(text, { slow = false, who = 0, onend, chain = false } = {}) {
  if (!synth) { toast('Этот браузер не умеет озвучивать текст.'); onend?.(); return; }
  unlocked = true;
  if (!chain) sayRun++; // своя фраза останавливает список, который читается вслух
  if (synth.speaking || synth.pending) synth.cancel(); // лишний cancel прямо перед speak в Safari иногда глушит и новую фразу
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  u.rate = slow ? 0.65 : state.settings.rate || 0.9;
  const v = voice(who) || voice(0);
  if (v) u.voice = v;
  if (onend) { u.onend = onend; u.onerror = onend; }
  const off = () => { if (utterance === u) loud(false); }; // фраза, прерванная новой, режим не выключает
  u.addEventListener('end', off); u.addEventListener('error', off);
  utterance = u;
  loud(true);
  synth.speak(u);
}
/* фразы дня подряд: каждая — по разу, с паузой */
function sayAll(lines) {
  const run = ++sayRun;
  let i = 0;
  const next = () => { if (run === sayRun && i < lines.length) say(lines[i++], { chain: true, onend: () => setTimeout(next, 600) }); };
  next();
}
/* iPhone разрешает голос только после касания: если касание ничего не озвучило, оно «будит» озвучку для ответа ИИ */
function unlockSpeech() {
  if (unlocked || !synth) return;
  unlocked = true;
  const u = new SpeechSynthesisUtterance(' ');
  const off = () => { if (utterance === u) loud(false); };
  u.addEventListener('end', off); u.addEventListener('error', off);
  utterance = u;
  loud(true);
  synth.speak(u);
}
/* iPhone: переключатель «Без звука» глушит голос в Safari — синтезатор речи там звучит как «фоновый» звук игр и сайтов,
   а видео и музыка (<audio>) звучат и без звонка. Пока звучит фраза, страница просит у iOS режим «воспроизведение»:
   navigator.audioSession (iOS 17+) и тихий звук через <audio> (он включает этот режим и на старых iOS). После фразы —
   снова обычный режим: в нём работает распознавание речи. */
const SILENCE = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';
let hush = null, loudTimer = 0;
function loud(on) {
  if (!IOS) return;
  clearTimeout(loudTimer);
  if (!on) { loudTimer = setTimeout(quiet, 1500); return; } // пауза между фразами — без переключений
  try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch (e) { /* iOS до 17 */ }
  if (!hush) { hush = new Audio(SILENCE); hush.loop = true; hush.setAttribute('playsinline', ''); }
  if (hush.paused) hush.play().catch(() => { /* без касания iOS не даст — остаётся audioSession */ });
}
function quiet() {
  clearTimeout(loudTimer);
  if (!IOS) return;
  hush?.pause();
  try { if (navigator.audioSession && navigator.audioSession.type !== 'auto') navigator.audioSession.type = 'auto'; } catch (e) { /* iOS до 17 */ }
}
const sayBtn = (text, slow = false) => `<button class="say" type="button" data-act="say" data-text="${esc(text)}"${slow ? ' data-slow="1"' : ''} aria-label="Прослушать">${icon('sound')}</button>`;

/* ---------- распознавание речи ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ANDROID = /Android/i.test(navigator.userAgent);
/* распознавание пробуется везде, где браузер его объявляет, и в приложении на экране «Домой» на iPhone; если служба
   распознавания отказала (service-not-allowed), это запоминается, и дальше — диктовка через микрофон клавиатуры */
const NO_SR = 'apollo_en_no_sr';
const canListen = () => !!SR && localStorage.getItem(NO_SR) !== '1';
function srRefused(error) {
  if (error !== 'service-not-allowed') return false;
  try { localStorage.setItem(NO_SR, '1'); } catch (e) { /* не запомнилось — спросим ещё раз */ }
  return true;
}
const KEYBOARD = 'Нажми на поле и говори через микрофон на клавиатуре (нужна клавиатура English). Текст руками не исправляй.';
let listening = null;
const MIC_ERRORS = { 'not-allowed': 'Нет доступа к микрофону.', 'service-not-allowed': 'Здесь браузер не распознаёт речь.',
  'audio-capture': 'Микрофон не найден.', network: 'Распознаванию речи нужен интернет.' };
/* диктовка в поле: распознанное дописывается к тому, что уже есть; поле получает input — черновик и счётчик слов обновляются */
function dictate(field, button) {
  if (listening) { listening.stop = true; listening.r.stop(); return; }
  let kept = field.value.trim(), now = '', heard = false, restarts = 0; // kept — текст до этого сеанса распознавания
  const max = field.maxLength > 0 ? field.maxLength : 4000;
  quiet(); // микрофону — обычный режим звука (см. loud)
  const r = new SR();
  r.lang = 'en-US'; r.interimResults = true; r.continuous = !ANDROID;
  const watchdog = setTimeout(() => {
    if (heard || listening?.r !== r) return;
    listening.stop = true; r.abort(); toast('Микрофон ничего не передал. ' + KEYBOARD);
  }, 15000);
  r.onresult = e => {
    heard = true;
    // каждый раз весь список: Safari присылает уже готовые фразы повторно, и сложение с resultIndex удваивает слова
    let fin = '', interim = '';
    for (let i = 0; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) fin += t + ' '; else interim += t + ' ';
    }
    now = fin.trim();
    field.value = [kept, now, interim.trim()].filter(Boolean).join(' ').slice(0, max);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  r.onerror = e => {
    const why = MIC_ERRORS[e.error];
    if (!why) return; // no-speech и aborted — сеанс просто закончится
    srRefused(e.error);
    heard = true;
    if (listening?.r === r) listening.stop = true;
    toast(why + ' ' + KEYBOARD);
  };
  r.onend = () => {
    kept = [kept, now].filter(Boolean).join(' '); now = '';
    if (ANDROID && listening?.r === r && !listening.stop && heard && restarts++ < 8) { try { r.start(); return; } catch (e) { /* закончить */ } }
    clearTimeout(watchdog);
    if (listening?.r === r) listening = null;
    if (button.isConnected) { button.classList.remove('rec'); button.innerHTML = `${icon('mic')} Сказать`; }
  };
  listening = { r, stop: false, field };
  button.classList.add('rec'); button.innerHTML = `${icon('stop')} Стоп`;
  try { r.start(); } catch (e) { listening = null; button.classList.remove('rec'); toast(KEYBOARD); }
}
const micHtml = fieldId => canListen() ? `<button class="btn" type="button" data-act="mic" data-field="${esc(fieldId)}">${icon('mic')} Сказать</button>` : '';
const micHint = () => `<p class="small muted">${canListen() ? 'Нажми «Сказать» и говори короткими фразами. На телефоне можно и микрофоном клавиатуры (English). Текст руками не исправляй: не то слово — подсказка про произношение.' : KEYBOARD}</p>`;

/* ---------- карточки и банк ошибок ---------- */
const INTERVALS = [1, 3, 7, 14, 30, 60];
function addCard(en, ru, from) {
  const id = 'c' + hash(String(en).toLowerCase().trim());
  if (!en || !ru || state.cards[id]) return false;
  state.cards[id] = { en, ru, from, step: 0, due: addDays(today(), 1), upd: Date.now() };
  save();
  return true;
}
function addError(m, from) {
  if (!m?.said || !m?.better || m.said === m.better) return;
  state.errors['e' + hash(m.said + '>' + m.better)] = { said: m.said, better: m.better, why: m.why || '', from, at: today(), upd: Date.now() };
  addCard(m.better, 'Исправь: ' + m.said, from);
  save();
}
const dueCards = () => Object.entries(state.cards).filter(([, c]) => c.due <= today()).sort((a, b) => a[1].due.localeCompare(b[1].due));
function answerCard(id, knew) {
  const c = state.cards[id];
  if (!c) return;
  const step = knew ? Math.min(c.step + 1, INTERVALS.length - 1) : 0;
  state.cards[id] = { ...c, step, due: addDays(today(), INTERVALS[step]), upd: Date.now() };
  save();
}
const flashes = {};
function startFlash(id, ids) { flashes[id] = { queue: ids, shown: false, done: 0, again: {} }; paintFlash(id); }
function paintFlash(id) {
  const el = byId(id), s = flashes[id];
  if (!el || !s) return;
  const card = state.cards[s.queue[0]];
  if (!card) { el.innerHTML = `<div class="note ok">${s.done ? `Повторено карточек: ${s.done}.` : 'Сегодня повторять нечего.'}</div>`; return; }
  el.innerHTML = `<div class="flash"><span class="small muted">Осталось ${s.queue.length}</span><div class="big">${esc(card.ru)}</div>
    ${s.shown
    ? `<div class="big">${esc(card.en)}</div>${sayBtn(card.en)}
       <div class="row"><button class="btn" data-act="flashNo" data-flash="${id}">Ещё раз</button><button class="btn btn-main" data-act="flashYes" data-flash="${id}">Знаю</button></div>`
    : `<p class="small muted">Скажи вслух по-английски и проверь себя.</p><button class="btn btn-main" data-act="flashShow" data-flash="${id}">Показать</button>`}</div>`;
}
function answerFlash(id, knew) {
  const s = flashes[id], card = s.queue.shift();
  if (!s.again[card]) answerCard(card, knew); // забытая карточка, показанная ещё раз, остаётся на завтра, а не уходит на 3 дня
  if (!knew && !s.again[card]) { s.again[card] = true; s.queue.push(card); }
  s.done++; s.shown = false;
  paintFlash(id);
}

/* ---------- время и серия ---------- */
let lastInput = Date.now();
['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach(ev => addEventListener(ev, () => { lastInput = Date.now(); }, { passive: true }));
setInterval(() => {
  if (window.StepFocus?.running()) return; // идёт фокус-блок: минуты считает он (focusCredit), без двойного счёта
  if (document.visibilityState !== 'visible' || (!listening && Date.now() - lastInput > 180000)) return;
  const d = today();
  state.time[d] = (state.time[d] || 0) + 1;
  box.dirty = true; persist();
  if (state.time[d] % 3 === 0) schedulePush();
  const clock = byId('clock');
  if (clock) clock.textContent = state.time[d];
  checkDayGoal();
  paintStreak();
}, 60000);
/* Фокус-блок (public/focus.js) — один на весь Apollo: кружок в углу, переход на Python-курс его не прерывает.
   Пока он идёт, минутный счётчик выше стоит, а минуты блока, прошедшие на этой странице, приходят сюда — в минуты дня. */
function focusCredit(n, d) {
  state.time[d] = (state.time[d] || 0) + n;
  box.dirty = true; persist(); schedulePush();
  const clock = byId('clock');
  if (clock && d === today()) clock.textContent = state.time[d];
  checkDayGoal();
  paintStreak();
}
/* ИИ-наставник в кружке (public/tutor.js) видит, где ты: месяц, день и задание, до которого прокручен экран, или раздел;
   с full — ещё текст этого задания и то, что ты ввёл. */
function tutorContext(full) {
  const txt = (el, n) => (el ? el.innerText.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, n) : '');
  const typed = root => {
    if (!root) return '';
    const out = [];
    $$('textarea', root).forEach(t => { if (t.value.trim()) out.push('Мой ответ:\n' + t.value); });
    $$('input[type=text], input:not([type])', root).forEach(x => { if (x.value.trim()) out.push('Мой ответ: ' + x.value); });
    return out.join('\n\n').slice(0, 8000);
  };
  const route = location.hash.slice(1) || 'today', main = byId('main'), day = route.match(/^m(\d+)d(\d+)$/);
  if (day && ctx?.day) {
    const parts = $$('section.step', main), mid = innerHeight * 0.4;
    const cur = parts.filter(x => x.getBoundingClientRect().top < mid).pop() || parts[0];
    const part = cur?.querySelector('h2')?.textContent.trim() || '';
    const where = `Месяц ${day[1]} · день ${day[2]} «${ctx.day.title}»`;
    return { course: 'en', kind: 'step', lang: 'ru', place: `${where}${part ? ` · ${part}` : ''}`,
      ...(full ? { page: `Курс английского, ${where}${ctx.day.grammar ? `, грамматика дня: ${ctx.day.grammar}` : ''}. Часть: ${part}\n\n${txt(cur || main, 7000)}`, work: typed(cur) } : {}) };
  }
  const names = { today: 'Сегодня', month: 'Месяц', cards: 'Карточки', progress: 'Прогресс' };
  return { course: 'en', kind: 'page', lang: 'ru', place: `Английский · ${names[route] || 'Курс'}`, ...(full ? { page: txt(main, 3000), work: typed(main) } : {}) };
}
/* сайты из материалов курса: отлучка на них по ссылке страницы (до 10 минут) — учёба, а не уход */
const FOCUS_HOSTS = ['www.youtube.com', 'youtube.com', 'm.youtube.com', 'claude.ai'];

/* Серия дней. Огонёк дня загорается, когда за день набрана цель (минуты английского на сайте) или сделан урок.
   state.days[дата] — огонёк уже зажжён: он остаётся, даже если цель потом поднять. Один пропуск раз в 7 дней — выходной:
   серия не обрывается, но и не растёт; два пропуска подряд или второй за 7 дней — серия с нуля. */
const MILESTONES = [3, 7, 14, 21, 30, 50, 75, 100, 150, 200, 250, 300, 365];
const LEGACY_DAYS = '2026-12-08'; // до этого дня огоньков не было: день засчитывался за 30 минут или занятие
const streakGoal = () => state.settings.goal || 30;
const dayDiff = (a, b) => Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000);
const lessonOn = d => Object.entries(state.steps).some(([k, v]) => k.endsWith(':complete') && v.done && v.at === d);
const goalMet = d => (state.time[d] || 0) >= streakGoal() || lessonOn(d);
function activeDays() {
  const days = new Set(Object.keys(state.days || {}));
  for (const [d, m] of Object.entries(state.time)) if (d < LEGACY_DAYS && m >= 30) days.add(d);
  for (const [k, v] of Object.entries(state.steps)) if (k.endsWith(':complete') && v.at) days.add(v.at);
  return days;
}
/* вся история по порядку: текущая серия, рекорд, выходные и не под угрозой ли серия сегодня */
function streakState(days = activeDays(), now = today()) {
  const list = [...days].filter(d => d <= now).sort(), rests = new Set();
  let cur = 0, best = 0, lastRest = null, pending = null;
  for (let d = list[0]; d && d <= now; d = addDays(d, 1)) {
    if (days.has(d)) { cur++; best = Math.max(best, cur); pending = null; continue; }
    if (d === now) break; // сегодня ещё не кончилось
    if (cur > 0 && !pending && (!lastRest || dayDiff(d, lastRest) >= 7)) { pending = lastRest = d; rests.add(d); continue; }
    if (pending) rests.delete(pending); // второй пропуск подряд: первый был не выходным, а началом обрыва
    cur = 0; lastRest = pending = null;
  }
  const doneToday = days.has(now), minutes = state.time[now] || 0, goal = streakGoal();
  const risk = !doneToday && cur > 0 && !!lastRest && dayDiff(now, lastRest) < 7; // пропуск сегодня оборвёт серию
  return { cur, best, rests, days, now, doneToday, risk, minutes, goal, total: list.length };
}
function checkDayGoal() {
  const d = today();
  if (state.days?.[d] || !goalMet(d)) return;
  state.days = { ...(state.days || {}), [d]: 1 };
  save();
  const s = streakState(), n = s.cur;
  toast(MILESTONES.includes(n) ? `Серия ${n} ${plural(n, 'день', 'дня', 'дней')} подряд — новая отметка! Так держать.`
    : `Огонёк дня зажжён: серия ${n} ${plural(n, 'день', 'дня', 'дней')}.`);
  paintHud();
  const btn = byId('streakBtn');
  if (btn) { btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop'); }
}
const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const monday = d => addDays(d, -((new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7));
const dayMark = (s, d) => d > s.now ? 'future' : s.days.has(d) ? 'done' : s.rests.has(d) ? 'rest' : d === s.now ? 'today' : 'miss';
const MARK = { done: 'огонёк', rest: 'выходной — серия не оборвалась', miss: 'пропуск', today: 'сегодня: огонёк ещё не зажжён', future: '' };
function weekStrip(s) {
  const start = monday(s.now);
  return `<div class="week-strip">${WD.map((w, i) => {
    const d = addDays(start, i), m = dayMark(s, d);
    return `<div class="wd">${w}<span class="dot ${m}${d === s.now ? ' is-today' : ''}" title="${MARK[m]}">${m === 'done' ? icon('flame') : ''}</span></div>`;
  }).join('')}</div>`;
}
function streakCalendar(s) {
  const start = addDays(monday(s.now), -28);
  return `<div class="cal">${WD.map(w => `<span class="h">${w}</span>`).join('')}${Array.from({ length: 35 }, (_, i) => {
    const d = addDays(start, i), m = dayMark(s, d);
    return `<span class="dot ${m}${d === s.now ? ' is-today' : ''}" title="${fmtDay(d)}${MARK[m] ? ' · ' + MARK[m] : ''}">${Number(d.slice(8))}</span>`;
  }).join('')}</div>`;
}
function streakTileHtml(s) {
  const left = Math.max(0, s.goal - s.minutes), next = MILESTONES.find(m => m > s.cur), days = n => `${n} ${plural(n, 'день', 'дня', 'дней')}`;
  const status = s.doneToday ? `Огонёк дня горит.${next ? ` До отметки «${days(next)}» — ${days(next - s.cur)}.` : ''}`
    : !s.cur ? `Сделай урок или набери ${s.goal} минут английского — и начнётся серия.`
    : s.risk ? `Сегодня без пропуска: урок или ещё ${left} мин, иначе серия начнётся с нуля — выходной на этой неделе уже был.`
    : `Урок или ещё ${left} мин — и огонёк дня зажжётся. Пропуск сегодня станет выходным недели — серия сохранится.`;
  return `<div class="streak-head"><span class="flame-big${s.doneToday ? ' lit' : ''}">${icon('flame')}</span>
      <div><div class="streak-num">${s.cur}</div><div class="small muted nowrap">${plural(s.cur, 'день', 'дня', 'дней')} подряд</div></div><span class="spacer"></span>
      <div class="small muted streak-side">рекорд ${s.best}<br>${Math.min(s.minutes, 999)} / ${s.goal} мин</div></div>
    <div class="meter"><span style="width:${s.doneToday ? 100 : Math.min(100, Math.round(s.minutes / s.goal * 100))}%"></span></div>
    <p class="small${s.risk ? ' risk' : ''}">${status}</p>${weekStrip(s)}`;
}
function paintStreak() {
  const tile = byId('streak-tile');
  if (tile) tile.innerHTML = streakTileHtml(streakState());
  paintHud();
  if (byId('streakDialog')?.open) byId('streakDialog').innerHTML = streakDialogHtml();
}

/* ---------- опыт и звания ----------
   XP — только за сданные задания, сколько написано у задания в документе (T1 10, T2 20, T3 30, T4 10, бонус 30, боссы 50–300);
   сдано с повтора — половина. Звания — лестница продаж: за полный месяц (около 2 500 XP) — «Старший оператор»
   и почти полпути до «Супервайзера». Уровень в шапке — номер звания, полоска — путь до следующего. */
const RANKS = [[0, 'Стажёр'], [700, 'Оператор'], [1800, 'Старший оператор'], [3200, 'Супервайзер'], [5000, 'Руководитель группы'],
  [7500, 'Менеджер отдела'], [10500, 'Директор по продажам']];
function rankInfo(xp) {
  let i = 0;
  while (i + 1 < RANKS.length && RANKS[i + 1][0] <= xp) i++;
  const [floor, name] = RANKS[i], next = RANKS[i + 1];
  return { L: i + 1, name, floor, next: next ? { xp: next[0], name: next[1] } : null,
    into: xp - floor, need: next ? next[0] - floor : 0, pct: next ? (xp - floor) / (next[0] - floor) : 1 };
}
const isTaskKey = k => /^m\d+:W\d+D\d+-/.test(k);
const xpTotal = () => Object.entries(state.steps).reduce((a, [k, v]) => a + (isTaskKey(k) ? v.xp || 0 : 0), 0);

/* ---------- курс: задания и дни ---------- */
const TYPE = {
  recall: { name: 'Вспомни', min: '5 мин', hint: 'Закрой фразы дня и переведи на английский по памяти.' },
  scene: { name: 'Сцена дня', min: '10 мин' },
  speak: { name: 'Скажи', min: '10 мин' },
  grammar: { name: 'Грамматика', min: '5 мин', hint: 'Впиши ответ к каждому пункту: пропущенное слово, исправленную фразу, вопрос или перевод.' },
  bonus: { name: 'Бонус', min: '10–30 мин' },
  boss_talk: { name: 'Монолог', min: '' },
  roleplay: { name: 'Ролевая игра', min: '' },
  test: { name: 'Тест', min: '', hint: 'Переведи на английский.' }
};
const ITEMIZED = new Set(['recall', 'grammar', 'test']);
const VOICE = new Set(['speak', 'boss_talk']);
const PASS = 7;
const tkey = (m, t) => `m${m}:${t.id}`;
const isT = t => /^T\d$/.test(t.slot); // задания урока T1–T4
const required = d => d.tasks.filter(t => t.type !== 'bonus'); // бонус — по желанию
/* состояние задания: попытки, зачёт, когда можно повторить (на следующий день после неудачной попытки) */
function tstate(m, t) {
  const r = rec(tkey(m, t)), tries = r.tries || [], last = tries.at(-1);
  const retryOn = last && !r.passed ? addDays(last.at, 1) : null;
  return { r, tries, passed: !!r.passed, tried: tries.length > 0, failed: tries.length > 0 && !r.passed, retryOn,
    open: !r.passed && (!retryOn || retryOn <= today()), xpNext: tries.length ? Math.round(t.xp / 2) : t.xp };
}
const dayDone = (m, d) => required(d).every(t => tstate(m, t).tried); // урок сделан: каждое задание сдано на проверку
const dayPassed = (m, d) => required(d).every(t => tstate(m, t).passed);
const dayXp = (m, d) => d.tasks.reduce((a, t) => a + (rec(tkey(m, t)).xp || 0), 0);
const dayMax = d => d.tasks.reduce((a, t) => a + t.xp, 0);
const KIND = d => d.kind !== 'boss' ? 'Урок' : /месяц/i.test(d.title) ? 'Босс месяца' : 'Босс недели';
const dayMinutes = d => d.kind !== 'boss' ? '30 минут, с бонусом до 60' : /месяц/i.test(d.title) ? 'около 45 минут' : '30–40 минут';
const allDays = c => c.flatMap(({ n, data }) => data.days.map(d => ({ m: n, month: data, d })));
/* где я: первый день, где не все задания сданы на проверку; повторы — задания, которые не сданы и уже можно переделать */
function whereAmI(c) {
  const list = allDays(c), at = list.find(x => !dayDone(x.m, x.d)) || null;
  const debts = [], later = [];
  for (const x of list) for (const t of x.d.tasks) {
    const s = tstate(x.m, t);
    if (s.failed) (s.open ? debts : later).push({ ...x, t, s });
  }
  return { at, debts, later, done: list.filter(x => dayDone(x.m, x.d)).length, total: list.length, last: list.at(-1) };
}
const weekOf = (month, d) => month.weeks.find(w => w.n === d.week);
/* сводка для главной страницы: она не грузит материалы английского и берёт «где я» отсюда */
function summary() {
  const xp = xpTotal(), r = rankInfo(xp), where = course ? whereAmI(course) : null, at = where?.at;
  return { at: today(), xp, rank: r.name, level: r.L, done: where?.done ?? state.summary?.done ?? 0, total: where?.total ?? state.summary?.total ?? 20,
    debts: where?.debts.length || 0,
    next: at ? { month: at.m, week: at.d.week, day: at.d.n, title: at.d.title, kind: KIND(at.d) } : where ? null : state.summary?.next || null };
}
/* урок сделан: огонёк дня, фразы — в карточки; босс сдан целиком — награда */
function settleDay(m, d, month) {
  const k = d.id + ':complete';
  if (dayDone(m, d) && !rec(k).done) {
    setRec(k, { done: true, at: today() });
    d.phrases.forEach(p => addCard(p.en, p.ru, d.id));
    toast(d.kind === 'boss' ? 'Все задания босса сданы на проверку.' : `Урок сделан!${d.phrases.length ? ' Фразы дня — в карточках.' : ''}`);
    checkDayGoal();
    paintStreak();
  }
  if (d.kind === 'boss' && dayPassed(m, d) && !rec(d.id + ':reward').done) {
    setRec(d.id + ':reward', { done: true, at: today() });
    const reward = d.n === month.days.at(-1).n && month.reward ? month.reward : d.reward;
    if (reward) toast('Награда: ' + reward);
  }
}

/* ---------- шапка, серия, тема ---------- */
const isDark = () => { const t = document.documentElement.getAttribute('data-theme'); return t ? t === 'dark' : !!window.matchMedia?.('(prefers-color-scheme: dark)').matches; };
function paintHud() {
  const el = byId('hudStats');
  if (!el) return;
  const xp = xpTotal(), lv = rankInfo(xp), s = streakState(), dark = isDark();
  const tip = `Учебных дней подряд: ${s.cur}. Огонёк дня — урок или ${s.goal} минут английского; один выходной в неделю серию не обрывает. Сегодня ${s.minutes} из ${s.goal} мин.`;
  el.innerHTML = `<button class="lvl" type="button" data-act="openLevel" aria-label="Звание «${esc(lv.name)}», ${xp} XP. Открыть прогресс">
      <span class="lvl-gem"><b>${lv.L}</b></span>
      <span class="lvl-info"><small><b>${esc(lv.name)}</b><span class="num">${lv.next ? `${lv.into}/${lv.need}` : xp} XP</span></small><span class="meter gold"><span style="width:${(lv.pct * 100).toFixed(1)}%"></span></span></span></button>
    <button class="streak${s.cur ? ' on' : ''}${s.doneToday ? ' today' : ''}" id="streakBtn" type="button" data-act="openStreak" title="${esc(tip)} Открыть календарь серии." aria-label="${esc(tip)} Открыть календарь серии.">${icon('flame')}<span class="num">${s.cur}</span>${s.doneToday ? '' : `<small class="num">${Math.min(s.minutes, 999)}/${s.goal}</small>`}</button>
    <button class="icon-btn hide-s" type="button" data-act="theme" aria-label="${dark ? 'Включить светлую тему' : 'Включить тёмную тему'}">${icon(dark ? 'sun' : 'moon')}</button>`;
}
/* окно серии: месяц, огонёк в каждом дне с целью — как календарь серии у Python-курса */
const STK = { month: '' };
function streakDialogHtml() {
  const s = streakState(), t = s.now, mon = STK.month || t.slice(0, 7);
  const [y, mo] = mon.split('-').map(Number), first = `${mon}-01`, len = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const lead = (new Date(first + 'T12:00:00Z').getUTCDay() + 6) % 7, hit = d => s.days.has(d);
  const name = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(first + 'T12:00:00Z')).replace(/\s*г\.$/, '');
  const cells = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map(x => `<span class="sk-wd">${x}</span>`);
  for (let k = 0; k < lead; k++) cells.push('<span class="sk-day empty"></span>');
  for (let dd = 1; dd <= len; dd++) {
    const d = `${mon}-${String(dd).padStart(2, '0')}`, col = (lead + dd - 1) % 7, min = state.time[d] || 0, on = hit(d), part = !on && min > 0 && d <= t;
    const lp = on && col > 0 && dd > 1 && hit(addDays(d, -1)), ln = on && col < 6 && dd < len && hit(addDays(d, 1));
    cells.push(`<span class="sk-day${on ? ' hit' : part ? ' part' : ''}${d > t ? ' fut' : ''}${s.rests.has(d) ? ' we' : ''}${d === t ? ' now' : ''}${lp ? ' lp' : ''}${ln ? ' ln' : ''}" style="--p:${Math.min(1, min / s.goal).toFixed(2)}" title="${fmtDay(d)}: ${min} мин${on ? ' — огонёк' : s.rests.has(d) ? ' — выходной, серия не оборвалась' : ''}"><span class="sk-mark">${on ? icon('flame') : part ? `<b>${min}</b>` : ''}</span><span class="sk-n">${dd}</span></span>`);
  }
  return `<div class="band" style="--wc:var(--now)"></div>
  <div class="sheet-head"><div class="t"><span class="eyebrow">${icon('flame')} Серия English · дни подряд</span><h2 id="streakTitle">${s.cur} ${plural(s.cur, 'день', 'дня', 'дней')} подряд</h2></div><button class="icon-btn" type="button" data-close="streakDialog" aria-label="Закрыть">${icon('x')}</button></div>
  <div class="sheet-body stack">
    <div class="sk-stats"><div><b class="num">${s.cur}</b><span>текущая серия</span></div><div><b class="num">${s.best}</b><span>лучшая серия</span></div><div><b class="num">${s.total}</b><span>дней с огоньком</span></div><div><b class="num">${Math.min(s.minutes, 999)}/${s.goal}</b><span>минут сегодня</span></div></div>
    <div class="sk-nav"><button class="icon-btn" type="button" data-act="streakMonth" data-step="-1" aria-label="Предыдущий месяц">${icon('left')}</button><b>${esc(name)}</b><button class="icon-btn" type="button" data-act="streakMonth" data-step="1" aria-label="Следующий месяц" ${mon >= t.slice(0, 7) ? 'disabled' : ''}>${icon('right')}</button></div>
    <div class="sk-grid">${cells.join('')}</div>
    <div class="sk-legend"><span><i class="hit">${icon('flame')}</i>урок или ${s.goal} мин</span><span><i class="part"></i>начато</span><span><i class="we"></i>выходной — серия цела</span></div>
    <p class="xs muted">Огонёк дня загорается за сделанный урок или ${s.goal} минут английского на сайте. Один пропуск раз в 7 дней — выходной, серию не обрывает; два пропуска подряд или второй за неделю — серия с нуля. У Python-курса своя серия.</p>
    <div class="row"><span class="small">Цель дня:</span>${[15, 30, 45, 60].map(n => `<button class="btn btn-sm ${s.goal === n ? 'btn-main' : ''}" type="button" data-act="setGoal" data-n="${n}">${n} мин</button>`).join('')}</div>
  </div>`;
}
function openDialog(id, html) {
  const d = byId(id);
  d.innerHTML = html;
  if (!d.open) d.showModal();
}
/* тема — настройка аккаунта (/api/prefs), одна на все курсы: 'system' | 'light' | 'dark'. Как у главной (prefsSync в index.html):
   копия — в *_ui.theme, чтобы страница сразу открывалась в своей теме; изменение ждёт в ui.prefsDirty.theme, пока его не примет
   сервер, и ответ сервера его не перетирает. Остальные ключи *_ui — главной страницы, их здесь не трогаем. */
const UIKEY = MAIN + '_ui', THEMES = ['system', 'light', 'dark'];
const readUi = () => readJson(UIKEY) || {};
const writeUi = ui => { try { localStorage.setItem(UIKEY, JSON.stringify(ui)); } catch (e) { /* копия не записалась */ } };
function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme); else root.removeAttribute('data-theme');
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) {
    m.dataset.auto ??= m.content;
    m.content = theme === 'dark' ? '#161617' : theme === 'light' ? '#FAFAFC' : m.dataset.auto;
  }
  paintHud();
}
function toggleTheme() {
  const theme = isDark() ? 'light' : 'dark', ui = readUi();
  writeUi({ ...ui, theme, prefsDirty: { ...(ui.prefsDirty || {}), theme: true } });
  applyTheme(theme);
  prefsSync();
}
let prefsBusy = false, prefsAgain = false;
async function prefsSync() {
  if (!REMOTE) return;
  if (prefsBusy) { prefsAgain = true; return; } // переключили ещё раз, пока запрос в пути: отправить после него
  prefsBusy = true;
  try {
    let ui = readUi(), r;
    if (ui.prefsDirty?.theme && THEMES.includes(ui.theme)) {
      const sent = ui.theme;
      r = await api('/api/prefs', { method: 'PUT', body: { prefs: { theme: sent } } });
      ui = readUi();
      if (r.ok && ui.theme === sent && ui.prefsDirty) { delete ui.prefsDirty.theme; writeUi(ui); }
    } else r = await api('/api/prefs');
    const theme = r.ok ? r.data?.prefs?.theme : undefined;
    ui = readUi();
    if (THEMES.includes(theme) && !ui.prefsDirty?.theme && ui.theme !== theme) { writeUi({ ...ui, theme }); applyTheme(theme); }
  } catch (e) { /* в следующий раз */ } finally {
    prefsBusy = false;
    if (prefsAgain) { prefsAgain = false; prefsSync(); }
  }
}

/* ---------- задание: поля ответа, проверка, разбор ---------- */
let ctx = null; // открытый день: { m, month, day }
const checking = {}; // задания, которые сейчас у ИИ
const fixHtml = x => `<div class="fix"><span><s>${esc(x.wrong)}</s> → <b>${esc(x.right)}</b></span>${x.why_ru ? `<span class="small muted">${md(x.why_ru)}</span>` : ''}</div>`;
function verdictHtml(t, s) {
  const res = s.r.result;
  if (!res) return '';
  const counts = [`слов: ${res.words ?? countWords(s.r.answer)}`, ...Object.entries(res.counts || {}).filter(([k]) => k !== 'words').map(([k, v]) => `${esc(k)}: ${v}`)];
  return `<div class="verdict ${res.passed ? 'ok' : 'bad'}">
    <div class="verdict-top"><span class="score num"><b>${res.score}</b>/10</span><span class="verdict-say">${res.passed ? `Зачёт${s.r.xp ? ` · +${s.r.xp} XP` : ''}` : `Не сдано: нужно ${PASS} из 10`}</span></div>
    ${res.criteria?.length ? `<ul class="crit">${res.criteria.map(c => `<li class="${c.met ? 'met' : 'miss'}">${icon(c.met ? 'check' : 'x')}<span>${esc(c.name)}</span></li>`).join('')}</ul>` : ''}
    <p class="small muted">${counts.join(' · ')}</p>
    ${res.mistakes?.length ? `<div class="stack"><b class="small">Ошибки — исправленные фразы ушли в карточки</b>${res.mistakes.map(fixHtml).join('')}</div>` : ''}
    ${res.pronunciation?.length ? `<p class="small"><b>Произношение:</b> ${res.pronunciation.map(esc).join(' · ')}</p>` : ''}
    ${res.good_ru ? `<p class="small"><b>Получилось:</b> ${md(res.good_ru)}</p>` : ''}
    ${res.tip_ru ? `<p class="small"><b>Совет:</b> ${md(res.tip_ru)}</p>` : ''}
  </div>`;
}
const triesHtml = s => s.tries.length ? `<p class="small muted">Попытки: ${s.tries.map(x => `${fmtDay(x.at)} — ${x.score}/10${x.xp ? ` (+${x.xp} XP)` : ''}`).join(' · ')}</p>` : '';
/* что сдаётся: пункты 1) 2)… — строками, разговор — твои реплики, остальное — текст из поля */
function answerOf(m, t) {
  const r = rec(tkey(m, t));
  if (ITEMIZED.has(t.type) && t.items) return t.items.map((_, i) => `${i + 1}) ${String(r.items?.[i] || '').trim() || '—'}`).join('\n');
  if (t.type === 'roleplay' && !String(r.draft || '').trim()) return myLines(r.log).join('\n');
  return String(r.draft || '').trim();
}
const myLines = log => (log || []).filter(x => x.who === 'me').map(x => x.text.trim()).filter(Boolean);
function fieldsHtml(m, t, s) {
  const key = tkey(m, t), r = s.r, off = s.open ? '' : ' readonly';
  if (ITEMIZED.has(t.type) && t.items) {
    const lead = t.lead || TYPE[t.type]?.hint || '';
    return `${lead ? `<p>${md(cap(lead))}</p>` : ''}<ol class="items">${t.items.map((x, i) => `<li><label class="item"><span>${md(x)}</span>
      <input type="text" id="it-${esc(key)}-${i}" data-input="item" data-key="${esc(key)}" data-i="${i}" lang="en" autocomplete="off" autocapitalize="sentences" spellcheck="false" maxlength="300"${off} value="${esc(r.items?.[i] || '')}"></label></li>`).join('')}</ol>`;
  }
  const label = t.type === 'roleplay' ? 'Мои реплики — по одной в строке' : t.type === 'bonus' && t.chat ? '3 исправления, которые получил, и 3 новые фразы' : 'Ответ по-английски';
  const ph = t.type === 'roleplay' ? 'Возьми свои реплики из разговора выше или вставь их из приложения Claude.'
    : t.type === 'bonus' && t.chat ? 'Corrections:\n1) …\n2) …\n3) …\nNew phrases:\n1) …\n2) …\n3) …' : '';
  return `<label class="field">${label}<textarea id="ans-${esc(key)}" data-input="draft" data-key="${esc(key)}" lang="en" maxlength="6000" rows="${VOICE.has(t.type) ? 6 : 5}" spellcheck="false" placeholder="${esc(ph)}"${off}>${esc(r.draft || '')}</textarea></label>
    <div class="row"><span class="small muted" id="wc-${esc(key)}">${countWords(r.draft)} ${plural(countWords(r.draft), 'слово', 'слова', 'слов')}</span><span class="spacer"></span>
      ${t.type === 'roleplay' && s.open ? `<button class="btn btn-sm" type="button" data-act="takeLines" data-key="${esc(key)}">Взять мои реплики из разговора</button>` : ''}
      ${s.open && (VOICE.has(t.type) || t.type === 'scene') ? micHtml('ans-' + key) : ''}</div>
    ${s.open && VOICE.has(t.type) ? micHint() : ''}`;
}
/* задание целиком: заголовок, текст, сцена, разговор, поля, кнопка и разбор */
const chats = {}, sending = {};
function taskHtml(m, d, t, k) {
  const key = tkey(m, t), s = tstate(m, t), type = TYPE[t.type] || { name: t.type, min: '' }, busy = !!checking[key];
  const badge = s.passed ? `<span class="badge ok">${icon('check')} ${s.r.xp} XP</span>` : s.failed ? `<span class="badge bad">повтор${s.open ? '' : ' завтра'}</span>` : `<span class="badge">${t.xp} XP</span>`;
  const optional = t.type === 'bonus' ? ' · по желанию' : '';
  let body = `<p class="task-id small muted">${esc(t.id)} · ${esc(t.type)} · ${t.xp} XP${type.min ? ` · ${type.min}` : ''}${optional}</p>`;
  if (t.scene) body += `<div class="scene"><p><b>Сцена:</b> ${md(t.scene)}</p>
      ${t.search ? `<a class="btn btn-sm" href="https://www.youtube.com/results?search_query=${encodeURIComponent(t.search)}" target="_blank" rel="noopener">${icon('play')} Найти на YouTube</a>` : ''}
      <p class="xs muted">Или на платформе, где у тебя есть фильм. Смотри с английскими субтитрами.</p></div>`;
  if (!(ITEMIZED.has(t.type) && t.items)) body += `<p>${md(cap(t.task))}</p>`;
  if (t.criteria) body += `<details class="crit-list"><summary>Критерии проверки</summary><p class="small">${md(t.criteria)}</p></details>`;
  if (t.slot === 'REVIEW') body += reviewHtml(m, d, t);
  if (t.chat) { chats[key] = { m, t }; body += `<div class="stack chatbox" id="chatbox-${esc(key)}">${chatHtml(key)}</div>`; }
  body += fieldsHtml(m, t, s);
  if (s.open) {
    body += `${s.failed ? `<div class="note warn">Повтор: за зачёт теперь половина XP (+${s.xpNext}).</div>` : ''}
      <div class="row"><button class="btn btn-main" type="button" data-act="submit" data-key="${esc(key)}"${busy ? ' disabled' : ''}>${busy ? 'Проверяю…' : 'Сдать на проверку'}</button>
      <span class="small muted">Проверяет Claude Haiku по критериям урока. Зачёт — от ${PASS} из 10.</span></div>`;
  } else if (s.failed) {
    body += `<div class="note warn">Повтор — ${s.retryOn === addDays(today(), 1) ? 'завтра' : fmtDay(s.retryOn)}, перед новым уроком: так правило курса. За зачёт с повтора — половина XP (+${s.xpNext}).</div>`;
  }
  body += verdictHtml(t, s) + triesHtml(s);
  if (s.tried && t.key) body += `<details><summary>Ключ</summary><p class="small">${md(t.key)}</p><p class="xs muted">Подходит любой ответ с тем же смыслом и верной грамматикой.</p></details>`;
  return `<section class="tile step task${s.passed ? ' done' : s.failed ? ' failed' : ''}" id="t-${esc(t.id)}"><div class="step-head"><span class="step-num">${s.passed ? icon('check') : k}</span>
      <h2>${isT(t) ? `${esc(t.slot)} · ` : ''}${esc(type.name)}</h2><span class="spacer"></span>${badge}</div>
    <div class="stack">${body}</div></section>`;
}
/* итог месяца: ответы, которые нужно сравнить (W1D1-T3 и сегодняшний монолог) */
function reviewHtml(m, d, t) {
  const ids = [...new Set([...(t.task.match(/W\d+D\d+-[A-Z]+\d*/g) || []), ...d.tasks.filter(x => x.type === 'boss_talk').map(x => x.id)])].filter(id => id !== t.id);
  const found = ids.map(id => ({ id, r: rec(`m${m}:${id}`) })).filter(x => x.r.answer || x.r.draft);
  return found.length ? `<div class="stack">${found.map(x => `<details class="was"><summary>Твой ответ ${esc(x.id)}${x.r.tries?.[0] ? ` · ${fmtDay(x.r.tries[0].at)}` : ''}</summary><p class="quote">${esc(x.r.answer || x.r.draft)}</p></details>`).join('')}</div>`
    : '<p class="small muted">Здесь появятся твои ответы для сравнения, когда они будут сданы.</p>';
}
function paintTask(key) {
  const c = taskOf(key);
  const el = c && byId('t-' + c.t.id);
  if (!el) return;
  const focus = document.activeElement?.id;
  el.outerHTML = taskHtml(c.m, c.d, c.t, c.d.tasks.indexOf(c.t) + 1);
  if (focus && byId(focus) && !byId(focus).readOnly) byId(focus).focus();
  paintBar();
}
const taskOf = key => {
  if (!ctx?.day) return null;
  const t = ctx.day.tasks.find(x => tkey(ctx.m, x) === key);
  return t ? { m: ctx.m, d: ctx.day, t } : null;
};
async function submit(key, button) {
  const c = taskOf(key);
  if (!c || checking[key]) return;
  const { m, d, t } = c, s = tstate(m, t);
  if (!s.open) return;
  if (listening) { listening.stop = true; listening.r.stop(); }
  const answer = answerOf(m, t);
  if (!countWords(answer.replace(/^\d+\)\s*—?$/gm, ''))) { toast(t.type === 'roleplay' ? 'Сначала поговори с Claude или вставь свои реплики.' : 'Сначала напиши или надиктуй ответ.'); return; }
  if (ITEMIZED.has(t.type) && t.items && /—$/m.test(answer) && !confirm('Не все пункты заполнены — пустые засчитаются как ошибка. Сдать так?')) return;
  checking[key] = true;
  const data = await ai('check', { month: m, task_id: t.id, answer }, button);
  delete checking[key];
  if (!data) { paintTask(key); return; }
  const now = tstate(m, t); // за время проверки запись могла прийти с другого устройства
  if (now.passed) { paintTask(key); return; }
  const xp = data.passed ? (now.tried ? Math.round(t.xp / 2) : t.xp) : 0;
  const tries = [...now.tries, { at: today(), score: data.score, passed: data.passed, xp }];
  const { model, ...result } = data;
  setRec(key, { tries, result, answer, ...(data.passed ? { passed: true, xp, at: today() } : {}) });
  (data.mistakes || []).forEach(x => addError({ said: x.wrong, better: x.right, why: x.why_ru }, key));
  toast(data.passed ? `Зачёт: ${data.score}/10 · +${xp} XP` : `${data.score}/10 — не сдано. Повтор завтра, за повтор — половина XP.`);
  paintTask(key);
  settleDay(m, d, ctx.month);
  const prize = byId('reward');
  if (prize && ctx?.day === d) prize.innerHTML = rewardHtml(m, ctx.month, d);
}

/* ---------- разговор с Claude: бонус урока и ролевая игра босса ---------- */
function chatHtml(key) {
  const c = chats[key], log = rec(key).log || [], pending = sending[key], s = tstate(c.m, c.t), mine = myLines(log).length;
  const bubbles = log.map((x, i) => x.who === 'me' ? `<div class="bubble me">${esc(x.text)}</div>`
    : `<div class="bubble"><span>${esc(x.text)}</span><span class="tools">${sayBtn(x.text)}${x.ru ? `<button class="btn btn-link small" type="button" data-act="ru" data-i="${i}">перевод</button>` : ''}</span>${x.ru ? `<span class="ru" hidden>${esc(x.ru)}</span>` : ''}</div>`).join('')
    + (pending !== undefined ? `<div class="bubble me">${esc(pending)}</div><div class="bubble"><span class="muted">…</span></div>` : '');
  return `<details class="prompt"><summary>Начало разговора для Claude</summary>
      <pre class="code">${esc(c.t.chat)}</pre>
      <p class="xs muted">Сайт передаёт его Claude сам — просто начни разговор ниже. Можно и в приложении Claude: скопируй текст, поговори там голосом и вставь результат в поле ответа.</p>
      <div class="row"><button class="btn btn-sm" type="button" data-act="copy" data-text="${esc(c.t.chat)}">Скопировать</button></div></details>
    <div class="chat" id="chat-${esc(key)}">${bubbles || `<p class="small muted">Claude ждёт первую реплику. Поздоровайся — например: <i>Hi! Nice to meet you.</i></p>`}</div>
    ${s.open ? `<div class="compose"><textarea id="say-${esc(key)}" rows="2" maxlength="800" data-enter="send" data-key="${esc(key)}" lang="en" aria-label="Реплика для Claude" placeholder="Скажи или напиши по-английски"></textarea>
      <div class="row">${micHtml('say-' + key)}<button class="btn btn-main" type="button" data-act="send" data-key="${esc(key)}">Отправить</button><span class="spacer"></span>
        <span class="small muted">Твоих реплик: ${mine}</span>${log.length ? `<button class="btn btn-link" type="button" data-act="restartChat" data-key="${esc(key)}">Начать заново</button>` : ''}</div>
      ${canListen() ? '' : `<p class="small muted">${KEYBOARD}</p>`}</div>` : `<p class="small muted">Твоих реплик: ${mine}</p>`}`;
}
function paintChat(key, follow = false) {
  const el = byId('chatbox-' + key);
  if (!el || !chats[key]) return;
  const typed = byId('say-' + key)?.value || '';
  el.innerHTML = chatHtml(key);
  const field = byId('say-' + key);
  if (field && typed) field.value = typed;
  if (follow) byId('chat-' + key)?.lastElementChild?.scrollIntoView?.({ block: 'nearest' });
}
async function send(key) {
  const c = chats[key], field = byId('say-' + key), text = field?.value.trim();
  if (!c || !text || sending[key] !== undefined) return;
  if (listening) { listening.stop = true; listening.r.abort(); }
  const history = [...(rec(key).log || []), { who: 'me', text }];
  sending[key] = text;
  field.value = '';
  paintChat(key, true);
  const data = await ai('talk', { level: 'A2', scenario: c.t.chat.slice(0, 2000), history: history.slice(-40).map(({ who, text }) => ({ who, text: text.slice(0, 800) })) }, null);
  delete sending[key];
  if (!data) { paintChat(key); const input = byId('say-' + key); if (input && !input.value) input.value = text; return; }
  setRec(key, { log: [...history, { who: 'ai', text: data.reply, ru: data.reply_ru }] });
  if (!byId('chatbox-' + key)) return; // пока ждали ответ, ушли со страницы: реплика сохранена, вслух не читаем
  paintChat(key, true);
  say(data.reply);
}

/* ---------- страницы ---------- */
const TABS = [['today', 'Сегодня', 'tent'], ['month', 'Месяц', 'map'], ['cards', 'Карточки', 'recall'], ['progress', 'Прогресс', 'chart']];
function drawTabs(route) {
  const r = /^m\d+d\d+$/.test(route) ? 'month' : route;
  const current = TABS.some(t => t[0] === r) ? r : 'today';
  const html = TABS.map(([id, name, ic]) => `<a class="tab" href="#${id}"${current === id ? ' aria-current="page"' : ''} aria-label="${name}">${icon(ic)}<span>${name}</span></a>`).join('');
  byId('tabs').innerHTML = html;
  byId('dock').innerHTML = html;
}
const crumbs = (href, text) => `<div class="crumbs"><a href="${href}">${icon('left')} ${text}</a></div>`;
/* полоска заданий дня: зелёное — сдано, красное — не сдано, серое — ещё не сдавал */
const barHtml = (m, d) => d.tasks.map(t => { const s = tstate(m, t); return `<a href="#t-${esc(t.id)}" data-act="jump" data-id="${esc(t.id)}" class="${s.passed ? 'done' : s.failed ? 'fail' : ''}${t.type === 'bonus' ? ' opt' : ''}" aria-label="${esc(t.id)}"></a>`; }).join('');
function paintBar() { const el = byId('bar'); if (el && ctx?.day) el.innerHTML = barHtml(ctx.m, ctx.day); }
const dayHref = x => `#m${x.m}d${x.d.n}`;
const taskChips = (m, d) => `<p class="small muted">${d.tasks.map(t => { const s = tstate(m, t); return `${s.passed ? '✓ ' : s.failed ? '✗ ' : ''}${isT(t) ? t.slot + ' ' : ''}${TYPE[t.type]?.name || t.type}`; }).join(' · ')}</p>`;

async function viewToday(main, token) {
  const c = await getCourse();
  if (token !== view) return;
  const w = whereAmI(c), at = w.at, due = dueCards().length, minutes = state.time[today()] || 0;
  const xp = xpTotal(), lv = rankInfo(xp);
  // темп: новый урок — один в календарный день; следующий можно открыть, но «Сегодня» советует отдохнуть
  const rested = at && !at.d.tasks.some(t => tstate(at.m, t).tried) && lessonOn(today());
  const debtsHtml = w.debts.length ? `<section class="tile debts"><span class="eyebrow now">${icon('recall')} Сначала — повтор</span>
      <h2>${w.debts.length} ${plural(w.debts.length, 'задание', 'задания', 'заданий')} переделать</h2>
      <p class="small muted">Не сдано с первого раза: переделай перед новым уроком. За зачёт с повтора — половина XP.</p>
      <div class="stack">${w.debts.map(x => `<a class="day-row" href="${dayHref(x)}" data-act="goTask" data-href="${dayHref(x)}" data-id="${esc(x.t.id)}"><span class="day-n">${esc(isT(x.t) ? x.t.slot : '!')}</span>
        <span class="day-t"><b>${esc(x.t.id)} · ${esc(TYPE[x.t.type]?.name || x.t.type)}</b><span class="small muted">День ${x.d.n} «${esc(x.d.title)}» · было ${x.s.tries.at(-1).score}/10</span></span><span class="badge">+${x.s.xpNext} XP</span></a>`).join('')}</div></section>` : '';
  const nextHtml = !at ? `<section class="tile"><span class="eyebrow">Месяц ${w.last?.m || 1} пройден</span><h2>Все уроки сданы</h2>
      <p>${w.last?.month.reward ? `<b>Награда месяца:</b> ${md(w.last.month.reward)}` : 'Следующий месяц появится, когда будет готов его документ.'}</p>
      <p class="small muted">Пока — карточки и повторы. Следующий месяц появится на сайте, когда будет готов.</p></section>`
    : rested ? `<section class="tile"><span class="eyebrow">Урок дня сделан</span><h2>Завтра: день ${at.d.n} · ${esc(at.d.title)}</h2>
      <p class="muted">Новое лучше ложится после сна. Сегодня — карточки и бонус-разговор, если он не сделан.</p>
      <div class="row"><a class="btn btn-main" href="#cards">${icon('recall')} Карточки</a><a class="btn btn-link" href="${dayHref(at)}">Всё равно открыть день ${at.d.n}</a></div></section>`
    : `<section class="tile"><span class="eyebrow now">Месяц ${at.m} · неделя ${at.d.week} · день ${at.d.n} из ${at.month.days.length} · ${KIND(at.d)}</span><h2>${esc(at.d.title)}</h2>
      ${at.d.grammar ? `<p class="muted">Грамматика дня: ${md(at.d.grammar)}</p>` : `<p class="muted">${md(weekOf(at.month, at.d)?.goal || '')}</p>`}
      <div class="steps-bar">${barHtml(at.m, at.d)}</div>${taskChips(at.m, at.d)}
      <div class="row"><a class="btn btn-main" href="${dayHref(at)}">${at.d.tasks.some(t => tstate(at.m, t).tried) ? 'Продолжить' : 'Начать'} · ${dayMinutes(at.d)}</a><a class="btn" href="#month">Весь месяц</a></div></section>`;
  main.innerHTML = `<div class="head">${crumbs('./#courses', 'Мои курсы')}<h1>English</h1>
      <p class="lead">Сегодня <b class="clock" id="clock">${minutes}</b>&nbsp;мин. Урок — 30 минут: фразы дня и четыре задания с проверкой Claude.</p></div>
    ${debtsHtml}
    <div class="grid-2">${nextHtml}<section class="tile streak-tile" id="streak-tile">${streakTileHtml(streakState())}</section></div>
    ${w.later.length ? `<div class="note">${icon('recall')} Повтор завтра: ${w.later.map(x => esc(x.t.id)).join(', ')}.</div>` : ''}
    <div class="grid-2"><section class="tile"><div class="row"><h2>${esc(lv.name)}</h2><span class="spacer"></span><span class="badge">${xp} XP</span></div>
      <div class="meter gold"><span style="width:${(lv.pct * 100).toFixed(1)}%"></span></div>
      <p class="small muted">${lv.next ? `До звания «${esc(lv.next.name)}» — ${lv.next.xp - xp} XP.` : 'Высшее звание курса.'} XP дают только сданные задания.</p>
      <div class="row"><a class="btn" href="#progress">${icon('chart')} Таблица XP</a></div></section>
    <section class="tile"><div class="row"><h2>Карточки</h2><span class="spacer"></span><span class="badge ${due ? 'now' : 'ok'}">${due ? `${due} на сегодня` : 'всё повторено'}</span></div>
      <p class="small muted">Фразы сделанных уроков и твои ошибки из проверки возвращаются через 1, 3, 7, 14 и 30 дней.</p>
      <div class="row"><a class="btn" href="#cards">${icon('recall')} Повторить</a></div></section></div>`;
}

async function viewMonth(main, token) {
  const c = await getCourse();
  if (token !== view) return;
  const w = whereAmI(c);
  main.innerHTML = c.map(({ n: m, data: month }) => {
    const got = month.days.reduce((a, d) => a + dayXp(m, d), 0), max = month.days.reduce((a, d) => a + dayMax(d), 0), done = month.days.filter(d => dayDone(m, d)).length;
    return `<div class="head">${crumbs('#today', 'Сегодня')}<span class="eyebrow">Месяц ${m} · ${month.days.length} уроков · ${month.weeks.length} недели</span><h1>${esc(month.title)}</h1>
        ${month.intro.map(p => `<p class="lead">${md(p)}</p>`).join('')}</div>
      <section class="tile"><div class="row"><h2>Прогресс месяца</h2><span class="spacer"></span><span class="badge">${got} из ${max} XP</span></div>
        <div class="meter"><span style="width:${max ? Math.round(got / max * 100) : 0}%"></span></div>
        <p class="small muted">Сделано уроков: ${done} из ${month.days.length}. Задание сдаётся кнопкой «Сдать на проверку» — промпт и критерии сайт подставляет сам, XP записывается в «Прогресс».</p>
        ${month.guide.map(g => `<details class="guide"><summary>${esc(g.title)}</summary><div class="stack doc">${blocksHtml(g.blocks)}</div></details>`).join('')}</section>
      ${month.weeks.map(wk => {
        const days = month.days.filter(d => d.week === wk.n);
        return `<section class="tile"><span class="eyebrow">Неделя ${wk.n}</span><h2>${esc(wk.title)}</h2>${wk.goal ? `<p class="muted">${md(wk.goal)}</p>` : ''}
          <div class="stack">${days.map(d => {
            const done = dayDone(m, d), passed = dayPassed(m, d), now = w.at?.d === d, tried = d.tasks.some(t => tstate(m, t).tried);
            return `<a class="day-row${passed ? ' done' : ''}${now ? ' now' : ''}" href="#m${m}d${d.n}"><span class="day-n">${passed ? icon('check') : d.n}</span>
              <span class="day-t"><b>${d.kind === 'boss' ? `${icon('swords')} ` : ''}${esc(d.title)}</b><span class="small muted">${d.kind === 'boss' ? d.tasks.map(t => TYPE[t.type]?.name || t.type).join(' · ') : d.grammar ? md(d.grammar) : ''}</span></span>
              <span class="small muted nowrap">${tried ? `${dayXp(m, d)}/${dayMax(d)} XP` : `${dayMax(d)} XP`}${done && !passed ? ' · есть повтор' : ''}</span></a>`;
          }).join('')}</div>
          ${wk.reward ? `<p class="small"><b>Награда за босса:</b> ${md(wk.reward)}</p>` : ''}</section>`;
      }).join('')}
      ${month.reward ? `<section class="tile"><span class="eyebrow">${icon('crown')} Награда месяца</span><p>${md(month.reward)}</p></section>` : ''}`;
  }).join('');
}

async function viewDay(main, token, m, n) {
  const c = await getCourse();
  if (token !== view) return;
  const month = c.find(x => x.n === m)?.data, d = month?.days.find(x => x.n === n);
  if (!d) { location.hash = 'month'; return; }
  ctx = { m, month, day: d };
  const i = month.days.indexOf(d), prev = month.days[i - 1], next = month.days[i + 1], wk = weekOf(month, d);
  main.innerHTML = `<div class="head">${crumbs('#month', 'Месяц ' + m)}<span class="eyebrow">Неделя ${d.week}${wk ? ` «${esc(wk.title)}»` : ''} · день ${d.n} из ${month.days.length} · ${KIND(d)} · ${dayMinutes(d)}</span><h1>${esc(d.title)}</h1>
      ${d.grammar ? `<p class="lead">Грамматика дня: ${md(d.grammar)}</p>` : d.kind === 'boss' && wk?.goal ? `<p class="lead">${md(wk.goal)}</p>` : ''}
      <div class="steps-bar" id="bar">${barHtml(m, d)}</div></div>
    ${prev && !dayDone(m, prev) ? `<div class="note warn">Сначала закончи <a href="#m${m}d${prev.n}">день ${prev.n}</a>: пропустил день — не перескакивай, а сдвинь урок.</div>` : ''}
    ${d.phrases.length || d.tables.length ? `<section class="tile step"><details class="phrases" open><summary class="step-head"><span class="step-num">${icon('sound')}</span><h2>Фразы дня</h2></summary>
      <div class="stack">${d.phrases.length ? `<p class="small muted">Прочитай каждую вслух 2 раза, потом закрой их (нажми на заголовок) и делай задания по порядку.</p>
        ${tableHtml(['Фраза', 'Перевод'], d.phrases.map(p => [p.en, p.ru]), 0)}
        <div class="row"><button class="btn btn-sm" type="button" data-act="sayAll">${icon('sound')} Прослушать все</button></div>` : ''}
        ${d.tables.map(t => tableHtml(t.head, t.rows, 0)).join('')}
        ${d.notes.map(x => `<p>${md(x)}</p>`).join('')}</div></details></section>` : ''}
    ${d.tasks.map((t, k) => taskHtml(m, d, t, k + 1)).join('')}
    <div id="reward" style="display:contents">${rewardHtml(m, month, d)}</div>
    <div class="row">${prev ? `<a class="btn" href="#m${m}d${prev.n}">${icon('left')} День ${prev.n}</a>` : `<a class="btn" href="#month">Весь месяц</a>`}<span class="spacer"></span>${next ? `<a class="btn btn-main" href="#m${m}d${next.n}">День ${next.n} ${icon('right')}</a>` : ''}</div>`;
}

/* награда босса (у последнего дня — награда месяца): видна заранее, «заслужена» — когда все задания босса сданы */
function rewardHtml(m, month, d) {
  const last = d === month.days.at(-1) && !!month.reward, reward = last ? month.reward : d.reward, passed = d.kind === 'boss' && dayPassed(m, d);
  return reward ? `<section class="tile${passed ? ' reward' : ''}"><span class="eyebrow">${icon('crown')} ${last ? 'Награда месяца' : 'Награда'}</span>
    <p>${md(reward)}</p>${passed ? '<span class="badge ok">заслужена</span>' : '<p class="small muted">Откроется, когда все задания босса сданы.</p>'}</section>` : '';
}
function viewCards(main) {
  const all = Object.values(state.cards);
  main.innerHTML = `<div class="head">${crumbs('#today', 'Сегодня')}<h1>Карточки</h1><p class="lead">Сначала скажи вслух по-английски, потом проверь себя.</p></div>
    <section class="tile"><div id="flash"></div></section>
    <section class="tile"><h2>Своя фраза</h2><p class="small muted">То, что захотелось сказать по-английски, но не получилось.</p>
      <label class="field">По-английски<input type="text" id="own-en" maxlength="200" lang="en"></label>
      <label class="field">По-русски<input type="text" id="own-ru" maxlength="200" data-enter="ownCard"></label>
      <div class="row"><button class="btn btn-sm" type="button" data-act="ownCard">Добавить</button></div></section>
    <section class="tile"><h2>Все карточки · ${all.length}</h2>${all.length ? all.sort((a, b) => a.due.localeCompare(b.due)).slice(0, 100).map(c =>
      `<div class="line">${sayBtn(c.en)}<span class="spacer">${esc(c.en)} <span class="muted">— ${esc(c.ru)}</span></span><span class="small muted">${fmtDay(c.due)}</span></div>`).join('') : '<p class="muted">Карточки появятся после первого урока: фразы дня и ошибки из проверки.</p>'}</section>`;
  startFlash('flash', dueCards().slice(0, 30).map(([id]) => id));
}

async function viewProgress(main, token) {
  const c = await getCourse().catch(() => []);
  if (token !== view) return;
  const xp = xpTotal(), lv = rankInfo(xp), s = streakState();
  const rows = Object.entries(state.steps).filter(([k, v]) => isTaskKey(k) && v.tries?.length)
    .flatMap(([k, v]) => v.tries.map(x => ({ ...x, id: k.split(':')[1] }))).sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  const errors = Object.values(state.errors).sort((a, b) => (b.at || '').localeCompare(a.at || '')).slice(0, 30);
  main.innerHTML = `<div class="head">${crumbs('#today', 'Сегодня')}<h1>Прогресс</h1></div>
    <div class="grid-2"><section class="tile"><span class="eyebrow">${icon('crown')} Звание</span><h2>${esc(lv.name)}</h2>
      <p class="lead num">${xp} XP</p><div class="meter gold"><span style="width:${(lv.pct * 100).toFixed(1)}%"></span></div>
      <p class="small muted">${lv.next ? `До «${esc(lv.next.name)}» — ${lv.next.xp - xp} XP.` : 'Высшее звание.'} Сдано с первого раза — XP задания, с повтора — половина.</p>
      <ol class="ranks">${RANKS.map(([at, name], i) => `<li class="${i + 1 === lv.L ? 'now' : i + 1 < lv.L ? 'done' : ''}"><span>${esc(name)}</span><span class="num muted">${at} XP</span></li>`).join('')}</ol></section>
    <section class="tile"><span class="eyebrow">${icon('flame')} Серия</span><h2>${s.cur} ${plural(s.cur, 'день', 'дня', 'дней')} подряд</h2>${streakCalendar(s)}
      <p class="small muted">Рекорд — ${s.best}. Дней с огоньком — ${s.total}.</p>
      <div class="row"><span class="small">Вне сайта (смотрел сцену, говорил с Claude в приложении):</span>${[10, 20, 30].map(n => `<button class="btn btn-sm" type="button" data-act="addMinutes" data-n="${n}">+${n} мин</button>`).join('')}</div></section></div>
    ${c.map(({ n: m, data: month }) => `<section class="tile"><h2>Месяц ${m} по неделям</h2><div class="tbl"><table><thead><tr><th>Неделя</th><th>Сделано уроков</th><th>XP</th></tr></thead><tbody>
      ${month.weeks.map(wk => { const days = month.days.filter(d => d.week === wk.n); return `<tr><td>${wk.n} · ${esc(wk.title)}</td><td class="num">${days.filter(d => dayDone(m, d)).length} из ${days.length}</td><td class="num">${days.reduce((a, d) => a + dayXp(m, d), 0)} из ${days.reduce((a, d) => a + dayMax(d), 0)}</td></tr>`; }).join('')}
      </tbody></table></div></section>`).join('')}
    <section class="tile"><h2>Таблица XP</h2><p class="small muted">Каждая сдача: дата, задание, балл и XP.</p>
      ${rows.length ? `<div class="tbl"><table class="xp-table"><thead><tr><th>Дата</th><th>Задание</th><th>Балл</th><th>XP</th></tr></thead><tbody>
        ${rows.slice(0, 300).map(x => `<tr class="${x.passed ? '' : 'miss'}"><td class="num">${fmtDay(x.at)}</td><td>${esc(x.id)}</td><td class="num">${x.score}/10</td><td class="num">${x.xp ? '+' + x.xp : '0'}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted">Пока пусто: сдай первое задание урока.</p>'}</section>
    <section class="tile"><h2>Банк ошибок</h2>${errors.length ? errors.map(e => fixHtml({ wrong: e.said, right: e.better, why_ru: e.why })).join('') : '<p class="muted">Ошибки из проверок появятся здесь и в карточках.</p>'}</section>
    <section class="tile"><h2>Озвучка</h2><label class="field">Скорость голоса: <span id="rate-value">${state.settings.rate || 0.9}</span>
      <input type="range" min="0.6" max="1.2" step="0.05" value="${state.settings.rate || 0.9}" data-input="rate"></label>
      <div class="row">${sayBtn('Is it a good time to talk?')}<span class="small muted">Is it a good time to talk?</span></div></section>
    <section class="tile" id="old-audio" hidden></section>`;
  if (REMOTE) {
    const r = await api('/api/en/audio');
    const el = byId('old-audio');
    if (token === view && el && r.ok && r.data?.items?.length) {
      const mb = (r.data.used / 1048576).toFixed(1).replace('.', ',');
      el.hidden = false;
      el.innerHTML = `<h2>Голосовые прежнего курса</h2><p class="small muted">Остались записи голоса из прежнего курса: ${r.data.items.length}, ${mb} МБ. В новом курсе они не нужны — их можно удалить и освободить место.</p>
        <div class="row"><button class="btn btn-sm" type="button" data-act="dropAudio">Удалить записи</button></div>`;
    }
  }
}

/* ---------- переходы ---------- */
let view = 0;
function stopAll() {
  sayRun++;
  synth?.cancel(); quiet();
  if (listening) { listening.stop = true; listening.r.abort(); }
}
async function render() {
  const token = ++view, route = location.hash.slice(1) || 'today', main = byId('main');
  stopAll();
  drawTabs(route);
  ctx = null;
  // уроки и карточки — колонкой для чтения, как разбор дня у Python-курса; обзорные страницы — во всю ширину
  main.classList.toggle('reading', /^(m\d+d\d+|cards)$/.test(route));
  const day = route.match(/^m(\d+)d(\d+)$/);
  try {
    if (day) await viewDay(main, token, +day[1], +day[2]);
    else if (route === 'month') await viewMonth(main, token);
    else if (route === 'cards') viewCards(main);
    else if (route === 'progress') await viewProgress(main, token);
    else await viewToday(main, token);
  } catch (e) {
    console.error(e);
    if (token === view) main.innerHTML = '<div class="note bad">Не получилось открыть страницу. Проверь интернет и обнови.</div>';
  }
  if (token === view && course && JSON.stringify(summary()) !== JSON.stringify(state.summary)) save(); // «где я» для карточки на «Моих курсах»
  checkDayGoal(); // минуты могли прийти с другого устройства
  paintStreak();
}

/* ---------- действия ---------- */
const ACTS = {
  say: el => say(el.dataset.text, { slow: !!el.dataset.slow }),
  sayAll: () => sayAll((ctx?.day?.phrases || []).map(p => p.en)),
  jump: el => byId('t-' + el.dataset.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
  goTask: el => { const id = el.dataset.id; location.hash = el.dataset.href.slice(1); setTimeout(() => byId('t-' + id)?.scrollIntoView({ block: 'start' }), 400); },
  mic: el => { const f = byId(el.dataset.field); if (f) dictate(f, el); },
  submit: el => submit(el.dataset.key, el),
  send: el => send(el.dataset.key),
  ru: el => { const ru = el.closest('.bubble').querySelector('.ru'); ru.hidden = !ru.hidden; },
  restartChat: el => { const k = el.dataset.key; if (sending[k] !== undefined || !confirm('Начать разговор заново? Реплики этого разговора сотрутся.')) return; setRec(k, { log: [] }); paintChat(k); },
  takeLines: el => {
    const k = el.dataset.key, lines = myLines(rec(k).log), field = byId('ans-' + k);
    if (!lines.length) { toast('В разговоре выше пока нет твоих реплик.'); return; }
    field.value = lines.join('\n');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  },
  copy: async el => { try { await navigator.clipboard.writeText(el.dataset.text); toast('Скопировано.'); } catch (e) { toast('Не получилось скопировать — выдели текст вручную.'); } },
  flashShow: el => { flashes[el.dataset.flash].shown = true; paintFlash(el.dataset.flash); const c = state.cards[flashes[el.dataset.flash].queue[0]]; if (c) say(c.en); },
  flashYes: el => answerFlash(el.dataset.flash, true),
  flashNo: el => answerFlash(el.dataset.flash, false),
  setGoal: el => { state.settings = { ...state.settings, goal: Number(el.dataset.n), upd: Date.now() }; save(); render(); refreshDialogs(); },
  openLevel: () => { location.hash = 'progress'; },
  openStreak: () => { STK.month = today().slice(0, 7); openDialog('streakDialog', streakDialogHtml()); },
  streakMonth: el => {
    const [y, m] = (STK.month || today().slice(0, 7)).split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + Number(el.dataset.step), 1));
    STK.month = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    if (STK.month > today().slice(0, 7)) STK.month = today().slice(0, 7);
    byId('streakDialog').innerHTML = streakDialogHtml();
  },
  theme: () => toggleTheme(),
  addMinutes: el => {
    const d = today(), n = Number(el.dataset.n);
    state.time[d] = (state.time[d] || 0) + n;
    save();
    toast(`Добавлено ${n} мин — сегодня ${state.time[d]}.`);
    render();
  },
  dropAudio: async el => {
    if (!confirm('Удалить голосовые записи прежнего курса?')) return;
    el.disabled = true;
    const r = await api('/api/en/audio', { method: 'DELETE' });
    if (!r.ok) { el.disabled = false; toast(errorText(r)); return; }
    toast(`Удалено записей: ${r.data.deleted}.`);
    byId('old-audio').hidden = true;
  },
  ownCard: () => {
    const en = byId('own-en').value.trim(), ru = byId('own-ru').value.trim();
    if (!en || !ru) { toast('Нужны обе строки.'); return; }
    if (!addCard(en, ru, 'own')) { toast('Такая карточка уже есть.'); return; }
    toast('Добавлено. Вернётся завтра.');
    viewCards(byId('main'));
  }
};
function refreshDialogs() {
  if (byId('streakDialog')?.open) byId('streakDialog').innerHTML = streakDialogHtml();
}

function boot() {
  document.addEventListener('click', e => {
    const close = e.target.closest('[data-close]');
    if (close) { byId(close.dataset.close)?.close(); return; }
    if (e.target.tagName === 'DIALOG') { e.target.close(); return; } // нажатие мимо окна
    const el = e.target.closest('[data-act]');
    if (el) {
      if (el.tagName === 'A') e.preventDefault();
      ACTS[el.dataset.act]?.(el);
    }
    unlockSpeech(); // после действия: если оно само ничего не озвучило
  });
  document.addEventListener('input', e => {
    const el = e.target.closest('[data-input]');
    if (!el) return;
    const k = el.dataset.key;
    if (el.dataset.input === 'draft') {
      setRec(k, { draft: el.value });
      const wc = byId('wc-' + k), n = countWords(el.value);
      if (wc) wc.textContent = `${n} ${plural(n, 'слово', 'слова', 'слов')}`;
    }
    if (el.dataset.input === 'item') {
      const items = [...(rec(k).items || [])];
      items[Number(el.dataset.i)] = el.value;
      setRec(k, { items });
    }
    if (el.dataset.input === 'rate') {
      state.settings = { ...state.settings, rate: Number(el.value), upd: Date.now() };
      byId('rate-value').textContent = el.value;
      save();
    }
  });
  document.addEventListener('keydown', e => {
    const el = e.target.closest('[data-enter]');
    if (!el || e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    if (el.tagName === 'TEXTAREA' && !window.matchMedia('(pointer: fine)').matches) return; // на телефоне Enter — новая строка
    e.preventDefault();
    if (el.dataset.enter === 'send') send(el.dataset.key);
    else ACTS[el.dataset.enter]?.(el);
  });
  addEventListener('hashchange', () => { if (/^#t-/.test(location.hash)) return; render(); window.scrollTo(0, 0); });
  addEventListener('online', () => { push(); prefsSync(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { pull(); prefsSync(); } else push(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  render();
  window.StepFocus?.init({ course: 'en', today, user: () => LOGIN, online: () => REMOTE && !!AUTH?.token,
    api: (path, o) => api(path, o), credit: focusCredit, toast: text => toast(text), hosts: FOCUS_HOSTS, context: tutorContext });
  applyTheme(readUi().theme); // строка состояния телефона — в цвет темы, как на главной
  prefsSync();
  pull();
}

if (REMOTE && !AUTH?.token) toLogin();
else boot();
