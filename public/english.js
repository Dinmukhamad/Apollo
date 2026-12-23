/* Apollo · курс английского: уровни A0–A2 по «Практическому курсу» Александра Бебриса (english/aN.md → protected/english/course.json).
   Урок — видео, правило, слова и фразы: переведи вслух и письменно. Ответ, совпавший с образцом, засчитывается сразу;
   другой проверяет Claude Haiku (/api/en/check) и объясняет ошибку. Подсказки H1–H4 — та же лестница, что и в Python
   (/api/ai/hint). Пройденный урок отдаёт слова и трудные фразы в карточки. Вход — общий с главной страницей, записи —
   свои (/api/en/state). localStorage — только кэш, чтобы страница открывалась сразу. Голос: озвучка и распознавание
   браузера, на iPhone — микрофон клавиатуры. */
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
    const busy = listening || player || Object.keys(checking).length || /TEXTAREA|INPUT/.test(document.activeElement?.tagName); // плеер не перерисовывается
    if (JSON.stringify(state) !== before && !busy) render();
  }
  if (box.dirty) push();
}

/* ---------- материалы ---------- */
/* курс: уровни A0–A2 и уроки (tools/english/build.py); отдаётся только после входа */
let course = null, coursePromise = null;
function getCourse() {
  return coursePromise ||= fetch(REMOTE ? `${API}/api/content/english/course.json` : 'protected/english/course.json',
    { cache: 'no-cache', headers: REMOTE ? { Authorization: 'Bearer ' + AUTH.token } : {} })
    .then(r => { if (r.status === 401) toLogin(); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(data => (course = data))
    .catch(e => { coursePromise = null; throw e; });
}
const levelName = level => level.id.toUpperCase();
const allLessons = c => c.levels.flatMap(level => level.lessons.map(l => ({ level, l })));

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
const micHint = () => `<p class="small muted">${canListen() ? 'Скажи фразу вслух, надиктуй её («Сказать») или напиши и нажми «Проверить».' : 'Скажи фразу вслух, потом напиши или надиктуй её и нажми «Проверить». ' + KEYBOARD}</p>`;

/* ---------- карточки ---------- */
const INTERVALS = [1, 3, 7, 14, 30, 60];
function addCard(en, ru, from) {
  const id = 'c' + hash(String(en).toLowerCase().trim());
  if (!en || !ru || (state.cards[id] && myCard(state.cards[id]))) return false; // карточка давнего курса заменяется
  state.cards[id] = { en, ru, from, step: 0, due: addDays(today(), 1), upd: Date.now() };
  save();
  return true;
}
const dueCards = () => Object.entries(state.cards).filter(([, c]) => myCard(c) && c.due <= today()).sort((a, b) => a[1].due.localeCompare(b[1].due));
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
  if (document.visibilityState !== 'visible' || (!listening && !videoPlaying() && Date.now() - lastInput > 180000)) return; // идёт видео урока — это занятие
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
/* ИИ-наставник в кружке (public/tutor.js) видит, где ты: урок и часть или фраза, до которой прокручен экран, или раздел;
   с full — ещё текст урока и то, что ты ввёл. */
function tutorContext(full) {
  const txt = (el, n) => (el ? el.innerText.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, n) : '');
  const typed = root => (root ? $$('input[type=text], textarea', root).filter(x => x.value.trim()).map(x => 'Мой ответ: ' + x.value.trim()).join('\n').slice(0, 8000) : '');
  const route = location.hash.slice(1) || 'today', main = byId('main'), l = ctx?.lesson;
  if (LESSON_ROUTE.test(route) && l) {
    const mid = innerHeight * 0.4, above = sel => $$(sel, main).filter(x => x.getBoundingClientRect().top < mid).pop();
    const cur = above('li.phrase'), section = above('section.step') || $('section.step', main);
    const where = `${levelName(ctx.level)} · урок ${l.n} «${l.title}»`;
    const part = cur ? `фраза «${cur.querySelector('.phrase-ru')?.textContent}»` : section?.querySelector('h2')?.textContent.trim() || '';
    return { course: 'en', kind: 'step', lang: 'ru', place: `${where}${part ? ` · ${part}` : ''}`.slice(0, 200),
      ...(full ? { page: `Курс английского, ${where}. Правило урока: ${l.rules.join(' ')}${part ? ` Сейчас на экране: ${part}.` : ''}\n\n${txt(main, 6000)}`, work: typed(cur || main) } : {}) };
  }
  const names = { today: 'Сегодня', course: 'Курс', cards: 'Карточки', progress: 'Прогресс' };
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
   XP: посмотренное видео — 10; фраза с первой попытки без подсказок — 3, после ошибки или подсказки — 2, после открытого
   ответа — 1. Уровень в шапке — номер звания, полоска — путь до следующего. Весь курс — около 5 000 XP. */
const RANKS = [[0, 'Новичок'], [200, 'Ученик'], [600, 'Знаток фраз'], [1200, 'Собеседник'], [2200, 'Рассказчик'],
  [3400, 'Путешественник'], [4800, 'Свободный разговор']];
function rankInfo(xp) {
  let i = 0;
  while (i + 1 < RANKS.length && RANKS[i + 1][0] <= xp) i++;
  const [floor, name] = RANKS[i], next = RANKS[i + 1];
  return { L: i + 1, name, floor, next: next ? { xp: next[0], name: next[1] } : null,
    into: xp - floor, need: next ? next[0] - floor : 0, pct: next ? (xp - floor) / (next[0] - floor) : 1 };
}
const XP_VIDEO = 10;
const XP_KEY = /^a[012][-.]\d+#(v|\d+)$/; // «a0-1» — уроки прежнего видеокурса: пройденными не считаются, но заработанный XP остаётся
const xpTotal = () => Object.entries(state.steps).reduce((a, [k, v]) => a + (XP_KEY.test(k) ? v.xp || 0 : 0), 0);

/* ---------- уроки: что сделано ----------
   Записи урока: «a0.1#v» — видео (где остановился, посмотрено), «a0.1#3» — фраза, «a0.1:complete» — урок пройден.
   Урок пройден, когда видео посмотрено и по каждой фразе есть верный перевод или открытый ответ. */
const pkey = (l, i) => `${l.id}#${i}`;
const vkey = l => `${l.id}#v`;
const video = l => rec(vkey(l));
function pstate(l, i) {
  const r = rec(pkey(l, i));
  return { r, hints: r.hints || [], ok: !!r.ok, shown: !!r.shown, done: !!(r.ok || r.shown), tries: r.tries || 0 };
}
const phrasesDone = l => l.phrases.filter((_, i) => pstate(l, i).done).length;
const lessonDone = l => !!rec(l.id + ':complete').done;
const lessonReady = l => (!l.video || !!video(l).done) && phrasesDone(l) === l.phrases.length;
const lessonStarted = l => !!(video(l).t || video(l).done) || l.phrases.some((_, i) => { const s = pstate(l, i); return s.done || s.tries || s.hints.length || s.r.ans; });
const lessonShare = l => (phrasesDone(l) + (video(l).done ? 1 : 0)) / (l.phrases.length + (l.video ? 1 : 0));
const nPhrases = n => `${n} ${plural(n, 'фраза', 'фразы', 'фраз')}`;
const lessonMeta = l => [l.video ? `видео ${l.video.min} мин` : 'добавка без видео', nPhrases(l.phrases.length),
  `${l.words.length} ${plural(l.words.length, 'слово', 'слова', 'слов')}`].join(' · ');
/* где я: первый по порядку урок, который ещё не пройден */
function whereAmI(c) {
  const list = allLessons(c), at = list.find(x => !lessonDone(x.l)) || null;
  return { at, done: list.filter(x => lessonDone(x.l)).length, total: list.length };
}
/* сводка для главной страницы: она не грузит материалы английского и берёт «где я» отсюда */
function summary() {
  const xp = xpTotal(), r = rankInfo(xp), where = course ? whereAmI(course) : null, at = where?.at;
  return { at: today(), xp, rank: r.name, level: r.L, done: where?.done ?? state.summary?.done ?? 0, total: where?.total ?? state.summary?.total ?? 155,
    next: at ? { id: at.l.id, level: levelName(at.level), n: at.l.n, title: at.l.title } : where ? null : state.summary?.next || null };
}
/* урок пройден: огонёк дня, слова и фразы, давшиеся с трудом, — в карточки */
function settle(l) {
  const k = l.id + ':complete';
  if (!lessonReady(l) || rec(k).done) return;
  setRec(k, { done: true, at: today() });
  let added = 0;
  for (const [en, ru] of l.words) added += addCard(en, ru, l.id) ? 1 : 0;
  l.phrases.forEach((p, i) => { const s = pstate(l, i); if (s.tries || s.shown || s.hints.length) added += addCard(p.en[0], p.ru, l.id) ? 1 : 0; });
  toast(added ? 'Урок пройден! Слова и трудные фразы — в карточках.' : 'Урок пройден!');
  checkDayGoal();
  paintStreak();
}

/* ---------- сравнение с образцом без ИИ ----------
   Регистр, знаки, дефисы и сокращения не важны (I'm = I am, don't = do not), числа словами и цифрами равны.
   's и 'd читаются по следующему слову: He's a doctor — только is (He has a doctor — ошибка), He's got — только has,
   It's made — is или has; 'd — would, перед причастием ещё и had. */
const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const PARTICIPLE = /^(?:\w+ed|been|got|had|become|gone|done|seen|made|taken|given|found|left|lost|broken|begun|bought|brought|built|written|known|put|read|told|thought|sold|paid|spent|sent|said|shown|run|come|grown|forgotten|eaten|driven|ridden|flown|slept|kept|felt|met|won|cut|set|hit|held|heard|understood|drunk|stolen|chosen|spoken|fallen)$/;
const ADJECTIVE_ED = /^(?:tired|interested|married|bored|surprised|excited|scared|worried|closed|red)$/;
const ADVERB = /^(?:just|already|always|never|not|ever|really|also|still)$/;
function spread(text) {
  const words = text.split(' ');
  let out = [[]];
  words.forEach((word, i) => {
    const m = word.match(/^(it|he|she|that|what|who|where|how|there|here|i|you|we|they)'(s|d)$/);
    if (!m) { out.forEach(o => o.push(word)); return; }
    let j = i + 1;
    while (ADVERB.test(words[j] || '')) j++;
    const next = words[j] || '', perfect = PARTICIPLE.test(next) && !ADJECTIVE_ED.test(next);
    const forms = m[2] === 's' ? (/^(?:been|got|had|become)$/.test(next) ? ['has'] : perfect ? ['is', 'has'] : ['is'])
      : /^(?:been|got)$/.test(next) ? ['had'] : perfect ? ['would', 'had'] : ['would'];
    out = out.flatMap(o => forms.map(f => [...o, m[1], f])).slice(0, 16);
  });
  return out.map(o => o.join(' '));
}
function readings(text) {
  const t = String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[’‘ʼ´`]/g, "'")
    .replace(/\b(?:[a-z]\.){2,}/g, m => m.replace(/\./g, '')) // U.S. → us
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/\bwon't\b/g, 'will not').replace(/\bcan't\b|\bcannot\b/g, 'can not').replace(/n't\b/g, ' not')
    .replace(/'m\b/g, ' am').replace(/'re\b/g, ' are').replace(/'ve\b/g, ' have').replace(/'ll\b/g, ' will')
    .replace(/\blet's\b/g, 'let us')
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(new RegExp(`\\b(${NUMBERS.join('|')})\\b`, 'g'), w => String(NUMBERS.indexOf(w)))
    .replace(/\b(\d+) hundred\b/g, (_, n) => String(n * 100)).replace(/\b(\d+) thousand\b/g, (_, n) => String(n * 1000))
    .replace(/\s+/g, ' ').trim();
  return spread(t).map(x => x.replace(/'/g, ''));
}
/* какой из образцов совпал с ответом */
function sameAs(answer, list) {
  const mine = new Set(readings(answer));
  return list.find(x => readings(x).some(r => mine.has(r)));
}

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

/* ---------- урок: фразы и подсказки ---------- */
let ctx = null; // открытый урок: { level, lesson, next }
const checking = {}; // фразы, которые сейчас у ИИ
const HINT_UI = {}; // по фразе: открыт ли блок подсказки, вопросы наставника и переписка; сами подсказки — в записях
const hui = key => HINT_UI[key] ||= { open: false, busy: false, ask: '', reply: '', questions: [], dialog: [], understood: '' };
const hintHtml = t => String(t).replace(/```[a-z]*\n?|```/g, '').split('\n').filter(x => x.trim()).map(x => md(x).replace(/`([^`]+)`/g, '<code>$1</code>')).join('<br>');
function hintsHtml(l, i) {
  const s = pstate(l, i), h = hui(pkey(l, i)), level = s.hints.length + 1;
  const list = s.hints.map((t, k) => `<div class="note ai-hint"><b>H${k + 1}.</b> ${hintHtml(t)}</div>`).join('');
  if (!REMOTE || level > 4) return list;
  if (!h.open) return `${list}<div class="row"><button class="btn btn-sm" type="button" data-act="hintOpen" data-i="${i}">${icon('bolt')} Подсказка H${level}</button></div>`;
  const off = h.busy ? ' disabled' : '';
  if (h.questions.length) return `${list}<div class="hint-box"><p><b>Наставник уточняет перед H${level}.</b>${h.understood ? ` <span class="small muted">${esc(h.understood)}</span>` : ''}</p>
      <ul>${h.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul>
      <textarea id="hr-${i}" data-input="hintReply" data-i="${i}" rows="2" maxlength="2000" aria-label="Ответ наставнику" placeholder="Ответь своими словами — тогда будет подсказка H${level}">${esc(h.reply)}</textarea>
      <div class="row"><button class="btn btn-sm btn-main" type="button" data-act="hintReply" data-i="${i}"${off}>${h.busy ? 'Думаю…' : 'Ответить'}</button><button class="btn btn-sm" type="button" data-act="hintReset" data-i="${i}"${off}>Без уточнений</button></div></div>`;
  return `${list}<div class="hint-box"><textarea id="ha-${i}" data-input="hintAsk" data-i="${i}" rows="2" maxlength="2000" aria-label="Что непонятно" placeholder="Что непонятно? Можно не писать">${esc(h.ask)}</textarea>
      <div class="row"><button class="btn btn-sm btn-main" type="button" data-act="hint" data-i="${i}"${off}>${h.busy ? 'Думаю…' : `Получить H${level}`}</button></div></div>`;
}
const modelHtml = (text, note) => `<div class="phrase-en">${sayBtn(text)}<span class="stack"><b lang="en">${esc(text)}</b>${note ? `<span class="small muted">${note}</span>` : ''}</span></div>`;
function phraseHtml(l, i) {
  const p = l.phrases[i], s = pstate(l, i), busy = !!checking[pkey(l, i)];
  const badge = s.ok ? `<span class="badge ok">${icon('check')} ${s.r.xp} XP</span>` : s.shown ? '<span class="badge">ответ открыт</span>' : '';
  let body = `<div class="phrase-top"><span class="step-num">${s.ok ? icon('check') : i + 1}</span><p class="phrase-ru">${esc(p.ru)}</p>${badge}</div>`;
  if (s.ok) {
    const model = readings(p.en[0]), same = readings(s.r.ans).some(x => model.includes(x));
    body += modelHtml(p.en[0], same ? '' : `Твой вариант тоже верный: <span lang="en">${esc(s.r.ans)}</span>`);
  } else {
    if (s.shown) body += modelHtml(p.en[0], 'Прослушай, повтори вслух и напиши сам — так запомнится.');
    body += `<input type="text" id="ph-${i}" data-input="ans" data-i="${i}" data-enter="check" lang="en" maxlength="300" autocomplete="off" autocapitalize="sentences" spellcheck="false" placeholder="Скажи по-английски" aria-label="Перевод фразы ${i + 1}" value="${esc(s.r.ans || '')}">
      <div class="row">${micHtml('ph-' + i)}<button class="btn btn-main" type="button" data-act="check" data-i="${i}"${busy ? ' disabled' : ''}>${busy ? 'Проверяю…' : 'Проверить'}</button><span class="spacer"></span>
        ${!s.shown && (s.tries >= 2 || s.hints.length >= 4) ? `<button class="btn btn-link" type="button" data-act="reveal" data-i="${i}">Показать ответ</button>` : ''}</div>`;
    if (s.r.note) body += `<div class="note warn" role="status">${md(s.r.note)}</div>`;
    body += hintsHtml(l, i);
  }
  return `<li class="phrase${s.ok ? ' done' : ''}" id="p-${i}">${body}</li>`;
}
function paintPhrase(l, i) {
  const el = ctx?.lesson === l && byId('p-' + i);
  if (!el) return;
  const focus = document.activeElement?.id;
  el.outerHTML = phraseHtml(l, i);
  if (focus && el.id && byId(focus) && !byId(focus).disabled) byId(focus).focus({ preventScroll: true });
}
/* после шага урока: полоска, счётчик фраз, «урок пройден» */
function afterStep(l) {
  settle(l);
  if (ctx?.lesson !== l) return;
  const bar = byId('bar'), count = byId('phrase-count'), done = byId('lesson-done');
  if (bar) bar.innerHTML = barHtml(l);
  if (count) count.textContent = `${phrasesDone(l)} из ${l.phrases.length}`;
  if (done) done.innerHTML = doneHtml(l, ctx.next);
}
async function checkPhrase(i, button) {
  const l = ctx?.lesson;
  if (!l || checking[pkey(l, i)]) return;
  const key = pkey(l, i), p = l.phrases[i], field = byId('ph-' + i), answer = field?.value.trim() || '';
  if (pstate(l, i).ok) return;
  if (!/[a-z]/i.test(answer)) { toast('Сначала скажи или напиши по-английски.'); field?.focus(); return; }
  if (listening) { listening.stop = true; listening.r.stop(); }
  const hit = sameAs(answer, p.en);
  let note = '';
  if (!hit) {
    if (REMOTE) {
      checking[key] = true;
      const data = await ai('check', { lesson: l.id, index: i, answer }, button);
      delete checking[key];
      if (!data) { paintPhrase(l, i); return; }
      if (!data.correct) note = data.note_ru || 'Пока не так. Посмотри на правило урока и попробуй ещё раз.';
    } else note = 'Не совпало с образцом. Проверь порядок слов по правилу урока.';
  }
  const s = pstate(l, i); // за время проверки запись могла прийти с другого устройства
  if (s.ok) { paintPhrase(l, i); return; }
  if (note) setRec(key, { ans: answer, tries: s.tries + 1, note });
  else {
    setRec(key, { ans: answer, ok: true, xp: s.shown ? 1 : !s.tries && !s.hints.length ? 3 : 2, note: '', at: today() });
    delete HINT_UI[key];
    if (ctx?.lesson === l) say(hit || p.en[0]);
  }
  paintPhrase(l, i);
  if (!note) afterStep(l);
}
function reveal(i) {
  const l = ctx?.lesson;
  if (!l || pstate(l, i).done) return;
  setRec(pkey(l, i), { shown: true, note: '', at: today() });
  say(l.phrases[i].en[0]);
  paintPhrase(l, i);
  afterStep(l);
}
/* подсказка следующей ступени: если из ответа и слов ученика неясно, что непонятно, наставник сначала спросит */
async function getHint(i, replying) {
  const l = ctx?.lesson, level = ctx?.level;
  if (!l) return;
  const key = pkey(l, i), h = hui(key), s = pstate(l, i), step = s.hints.length + 1, p = l.phrases[i];
  if (h.busy || step > 4) return;
  if (replying) {
    const a = h.reply.trim();
    if (!a) { toast('Ответь на вопросы наставника — хотя бы коротко.'); return; }
    h.dialog = [...h.dialog, { who: 'me', text: a.slice(0, 2000) }];
  }
  h.busy = true;
  paintPhrase(l, i);
  const r = await api('/api/ai/hint', { method: 'POST', body: {
    level: step, place: 'english', lesson: `Курс английского, ${levelName(level)}, урок ${l.n} «${l.title}»`.slice(0, 600),
    task: `Переведи на английский, сказать и написать: «${p.ru}»\nПравило урока:\n${l.rules.join('\n')}\nСлова урока: ${l.words.map(w => w.join(' — ')).join('; ')}`,
    code: (byId('ph-' + i)?.value || s.r.ans || '').trim(), reference: p.en.join('\n'), previous: s.hints.slice(0, step - 1),
    ask: h.ask.trim().slice(0, 2000), dialog: h.dialog.slice(-4) } });
  h.busy = false;
  if (!r.ok) { toast(errorText(r)); if (replying) h.dialog = h.dialog.slice(0, -1); }
  else if (r.data.questions?.length) {
    h.understood = String(r.data.understood || '');
    h.questions = r.data.questions.map(String);
    h.reply = '';
    h.dialog = [...h.dialog, { who: 'ai', text: h.questions.join('\n').slice(0, 2000) }].slice(-4);
  } else {
    setRec(key, { hints: [...pstate(l, i).hints.slice(0, step - 1), String(r.data.hint || '').slice(0, 1500)] });
    delete HINT_UI[key];
  }
  paintPhrase(l, i);
}

/* ---------- урок: видео ----------
   Плеер YouTube без лишних cookie; он сам присылает время и состояние: страница помнит, где остановился, считает минуты,
   пока видео идёт, и засчитывает его на 90 %. */
const YT = 'https://www.youtube-nocookie.com';
let player = null; // { lesson, frame, playing, t, saved, dur, ad }
const videoPlaying = () => !!player?.playing;
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function videoHtml(l) {
  const v = video(l), min = l.video.min, at = !v.done && v.t > 5 ? v.t : 0;
  return `<section class="tile step${v.done ? ' done' : ''}" id="step-video"><div class="step-head"><span class="step-num" id="video-num">${v.done ? icon('check') : icon('play')}</span><h2>Видео</h2><span class="spacer"></span>
      <span class="badge${v.done ? ' ok' : ''}" id="video-badge">${v.done ? `${icon('check')} ${v.xp} XP` : `${min} мин`}</span></div>
    <div class="video" id="video"><button class="video-play" type="button" data-act="play" aria-label="Смотреть видео урока">
      <img src="https://i.ytimg.com/vi/${l.video.id}/hqdefault.jpg" alt=""><span class="video-btn">${icon('play')}</span></button></div>
    <p class="small muted">${at ? `Остановился на ${clock(at)} — продолжит с этого места.` : min > 40 ? 'Видео длинное: можно разделить на два дня, место запомнится.' : 'Смотри и повторяй за преподавателем вслух.'}</p>
    <div class="row">${v.done ? '' : `<button class="btn" type="button" data-act="watched" id="watched">${icon('check')} Посмотрел</button>`}
      <a class="btn btn-link" href="https://www.youtube.com/watch?v=${l.video.id}${at ? `&t=${Math.floor(at)}s` : ''}" target="_blank" rel="noopener">Открыть на YouTube</a></div></section>`;
}
function play() {
  const l = ctx?.lesson, box = byId('video');
  if (!l?.video || !box) return;
  const v = video(l), start = v.done ? 0 : Math.max(0, Math.floor((v.t || 0) - 3));
  const f = document.createElement('iframe');
  f.title = `Видео урока «${l.title}»`;
  f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  f.allowFullscreen = true;
  f.referrerPolicy = 'strict-origin-when-cross-origin'; // без адреса сайта YouTube отвечает «ошибка 153»
  f.dataset.study = '1'; // фокус-блок: нажатие в плеер — учёба, а не уход
  f.addEventListener('load', () => f.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), YT));
  f.src = `${YT}/embed/${l.video.id}?autoplay=1&enablejsapi=1&rel=0&playsinline=1&start=${start}&origin=${encodeURIComponent(location.origin)}`;
  player = { lesson: l, frame: f, playing: false, t: v.done ? 0 : v.t || 0, saved: v.t || 0, dur: l.video.min * 60 };
  box.replaceChildren(f);
}
function savePosition() {
  if (!player || video(player.lesson).done || !(player.t > 5) || Math.abs(player.t - player.saved) < 3) return;
  player.saved = player.t;
  setRec(vkey(player.lesson), { t: Math.floor(player.t) });
}
function markWatched(l) {
  if (video(l).done) return;
  setRec(vkey(l), { done: true, xp: XP_VIDEO, at: today() });
  toast(`Видео засчитано: +${XP_VIDEO} XP.`);
  if (ctx?.lesson === l) { // плеер не перерисовывается: видео продолжает играть
    byId('step-video')?.classList.add('done');
    const num = byId('video-num'), badge = byId('video-badge');
    if (num) num.innerHTML = icon('check');
    if (badge) { badge.className = 'badge ok'; badge.innerHTML = `${icon('check')} ${XP_VIDEO} XP`; }
    byId('watched')?.remove();
  }
  afterStep(l);
}
function onPlayerMessage(e) {
  if (!player || e.origin !== YT || e.source !== player.frame.contentWindow) return;
  let d;
  try { d = JSON.parse(e.data); } catch (err) { return; }
  const info = d?.info, now = d?.event === 'onStateChange' ? info : info?.playerState;
  if (info && typeof info === 'object') {
    // короткая длительность — это реклама, а не урок: её время не становится местом в видео и не засчитывает его
    if (info.duration > 0) { player.ad = info.duration < player.lesson.video.min * 30; if (!player.ad) player.dur = info.duration; }
    if (typeof info.currentTime === 'number' && !player.ad) player.t = info.currentTime;
  }
  if (typeof now === 'number') {
    const was = player.playing;
    player.playing = now === 1;
    if (was && now !== 1) savePosition(); // пауза или конец
  }
  if (player.playing && Math.abs(player.t - player.saved) >= 30) savePosition();
  if (!player.ad && player.t >= player.dur * 0.9) markWatched(player.lesson);
}

/* ---------- страницы ---------- */
const TABS = [['today', 'Сегодня', 'tent'], ['course', 'Курс', 'map'], ['cards', 'Карточки', 'recall'], ['progress', 'Прогресс', 'chart']];
const LESSON_ROUTE = /^a[012]\.\d+$/;
function drawTabs(route) {
  const r = LESSON_ROUTE.test(route) ? 'course' : route;
  const current = TABS.some(t => t[0] === r) ? r : 'today';
  const html = TABS.map(([id, name, ic]) => `<a class="tab" href="#${id}"${current === id ? ' aria-current="page"' : ''} aria-label="${name}">${icon(ic)}<span>${name}</span></a>`).join('');
  byId('tabs').innerHTML = html;
  byId('dock').innerHTML = html;
}
const crumbs = (href, text) => `<div class="crumbs"><a href="${href}">${icon('left')} ${text}</a></div>`;
/* полоска урока: видео и фразы; зелёное — верно, серое с рамкой — ответ открыт, красное — пока не получилось */
const barHtml = l => (l.video ? `<a href="#step-video" data-act="jump" data-id="step-video" class="wide${video(l).done ? ' done' : ''}" aria-label="Видео"></a>` : '')
  + l.phrases.map((_, i) => { const s = pstate(l, i); return `<a href="#p-${i}" data-act="jump" data-id="p-${i}" class="${s.ok ? 'done' : s.shown ? 'seen' : s.tries ? 'fail' : ''}" aria-label="Фраза ${i + 1}"></a>`; }).join('');
const meter = share => `<div class="meter"><span style="width:${Math.round(share * 100)}%"></span></div>`;

async function viewToday(main, token) {
  const c = await getCourse();
  if (token !== view) return;
  const w = whereAmI(c), at = w.at, due = dueCards().length, minutes = state.time[today()] || 0;
  const xp = xpTotal(), lv = rankInfo(xp);
  // темп: урок в день; следующий открыть можно, но «Сегодня» советует остановиться
  const rested = at && !lessonStarted(at.l) && lessonOn(today());
  const started = at && lessonStarted(at.l);
  const nextHtml = !at ? `<section class="tile"><span class="eyebrow">Курс пройден</span><h2>Все уроки A0–A2 сделаны</h2>
      <p class="muted">Повторяй карточки и пересматривай уроки, где было трудно.</p></section>`
    : rested ? `<section class="tile"><span class="eyebrow">Урок дня сделан</span><h2>Завтра: ${esc(at.l.title)}</h2>
      <p class="muted">Новое лучше ложится после сна. Сегодня можно повторить карточки.</p>
      <div class="row"><a class="btn btn-main" href="#cards">${icon('recall')} Карточки</a><a class="btn btn-link" href="#${at.l.id}">Всё равно открыть урок ${at.l.n}</a></div></section>`
    : `<section class="tile next-lesson"><span class="eyebrow now">${esc(at.level.title)} · урок ${at.l.n} из ${at.level.lessons.length}</span><h2>${esc(at.l.title)}</h2>
      <p class="muted">${lessonMeta(at.l)}.${at.l.video?.min > 40 && !started ? ' Длинное видео можно разделить на два дня.' : ''}</p>
      ${started ? meter(lessonShare(at.l)) : ''}
      <div class="row"><a class="btn btn-main" href="#${at.l.id}">${started ? 'Продолжить' : 'Начать урок'}</a><a class="btn" href="#course">Весь курс</a></div></section>`;
  main.innerHTML = `<div class="head">${crumbs('./#courses', 'Мои курсы')}<h1>English</h1>
      <p class="lead">Сегодня <b class="clock" id="clock">${minutes}</b>&nbsp;мин. Урок: видео, правило, слова и фразы вслух.</p></div>
    <div class="grid-2">${nextHtml}<section class="tile streak-tile" id="streak-tile">${streakTileHtml(streakState())}</section></div>
    <div class="grid-2"><section class="tile"><div class="row"><h2>${esc(lv.name)}</h2><span class="spacer"></span><span class="badge">${xp} XP</span></div>
      <div class="meter gold"><span style="width:${(lv.pct * 100).toFixed(1)}%"></span></div>
      <p class="small muted">${lv.next ? `До звания «${esc(lv.next.name)}» — ${lv.next.xp - xp} XP.` : 'Высшее звание курса.'} Пройдено уроков: ${w.done} из ${w.total}.</p>
      <div class="row"><a class="btn" href="#progress">${icon('chart')} Прогресс</a></div></section>
    <section class="tile"><div class="row"><h2>Карточки</h2><span class="spacer"></span><span class="badge ${due ? 'now' : 'ok'}">${due ? `${due} на сегодня` : 'всё повторено'}</span></div>
      <p class="small muted">Слова пройденных уроков и фразы, давшиеся с трудом, возвращаются через 1, 3, 7, 14 и 30 дней.</p>
      <div class="row"><a class="btn" href="#cards">${icon('recall')} Повторить</a></div></section></div>`;
}

function lessonRow(l, now) {
  const done = lessonDone(l);
  return `<a class="day-row${done ? ' done' : ''}${now ? ' now' : ''}" href="#${l.id}"><span class="day-n">${done ? icon('check') : l.n}</span>
    <span class="day-t"><b>${esc(l.title)}</b><span class="small muted">${l.video ? `видео ${l.video.min} мин` : 'добавка без видео'}</span></span>
    <span class="small muted nowrap">${!done && lessonStarted(l) ? `${phrasesDone(l)}/${l.phrases.length}` : ''}</span></a>`;
}
async function viewCourse(main, token) {
  const c = await getCourse();
  if (token !== view) return;
  const w = whereAmI(c), openId = w.at?.level.id || c.levels[0].id;
  main.innerHTML = `<div class="head">${crumbs('#today', 'Сегодня')}<h1>Курс</h1><p class="lead">Три уровня по порядку: A0, A1, A2. Урок в день.</p>
      <p class="small muted">Видео: <a href="${esc(c.source.url)}" target="_blank" rel="noopener">${esc(c.source.name)}</a>. Правила, слова и фразы к урокам подобраны для этого сайта по темам и слайдам роликов. Пять уроков «добавка» в конце A0 — без видео.</p></div>
    ${c.levels.map(level => {
      const done = level.lessons.filter(lessonDone).length;
      return `<section class="tile"><details class="level" id="level-${level.id}"${level.id === openId ? ' open' : ''}><summary><h2>${esc(level.title)}</h2><span class="spacer"></span><span class="badge${done === level.lessons.length ? ' ok' : ''}">${done} из ${level.lessons.length}</span></summary>
        <div class="stack"><p class="small muted">${esc(level.about)}</p>${level.lessons.map(l => lessonRow(l, w.at?.l === l)).join('')}</div></details></section>`;
    }).join('')}`;
}

const doneHtml = (l, next) => lessonDone(l) ? `<section class="tile reward"><span class="eyebrow">${icon('crown')} Урок пройден</span>
  <p>Слова и трудные фразы — в карточках. На сегодня этого хватит.</p>
  <div class="row"><a class="btn btn-main" href="#cards">${icon('recall')} Карточки</a>${next ? `<a class="btn" href="#${next.l.id}">Следующий урок ${icon('right')}</a>` : ''}</div></section>` : '';
async function viewLesson(main, token, id) {
  const c = await getCourse();
  if (token !== view) return;
  const list = allLessons(c), k = list.findIndex(x => x.l.id === id);
  if (k < 0) { location.hash = 'course'; return; }
  const { level, l } = list[k], prev = list[k - 1], next = list[k + 1];
  ctx = { level, lesson: l, next };
  main.innerHTML = `<div class="head">${crumbs('#course', 'Курс')}<span class="eyebrow">${esc(level.title)} · урок ${l.n} из ${level.lessons.length}</span><h1>${esc(l.title)}</h1>
      <p class="small muted">${lessonMeta(l)}</p><div class="steps-bar" id="bar">${barHtml(l)}</div></div>
    ${l.video ? videoHtml(l) : ''}
    <section class="tile step" id="step-rule"><div class="step-head"><span class="step-num">${icon('bolt')}</span><h2>Правило</h2></div>
      <div class="stack">${l.rules.map(r => `<p class="rule">${md(r)}</p>`).join('')}<p class="small muted">Непонятно — спроси наставника в кружке в углу: он видит этот урок.</p></div></section>
    <section class="tile step" id="step-words"><div class="step-head"><span class="step-num">${icon('book')}</span><h2>Слова</h2><span class="spacer"></span><button class="btn btn-sm" type="button" data-act="sayWords">${icon('sound')} Все</button></div>
      <ul class="words">${l.words.map(([en, ru]) => `<li>${sayBtn(en)}<span><b lang="en">${esc(en)}</b><span class="muted"> — ${esc(ru)}</span></span></li>`).join('')}</ul></section>
    <section class="tile step" id="step-phrases"><div class="step-head"><span class="step-num">${icon('mic')}</span><h2>Фразы</h2><span class="spacer"></span><span class="badge" id="phrase-count">${phrasesDone(l)} из ${l.phrases.length}</span></div>
      ${micHint()}
      <ol class="phrases-list">${l.phrases.map((_, i) => phraseHtml(l, i)).join('')}</ol></section>
    <div id="lesson-done" style="display:contents">${doneHtml(l, next)}</div>
    <div class="row">${prev ? `<a class="btn" href="#${prev.l.id}">${icon('left')} Предыдущий</a>` : `<a class="btn" href="#course">Весь курс</a>`}<span class="spacer"></span>${next ? `<a class="btn" href="#${next.l.id}">Следующий ${icon('right')}</a>` : ''}</div>`;
}

/* карточки уроков (и прежнего видеокурса, «a0-1») и свои фразы; карточки давних курсов в базе остаются, но не показываются */
const myCard = c => c.from === 'own' || /^a[012][-.]\d+$/.test(c.from || '');
function viewCards(main) {
  const all = Object.values(state.cards).filter(myCard);
  main.innerHTML = `<div class="head">${crumbs('#today', 'Сегодня')}<h1>Карточки</h1><p class="lead">Сначала скажи вслух по-английски, потом проверь себя.</p></div>
    <section class="tile"><div id="flash"></div></section>
    <section class="tile"><h2>Своя фраза</h2><p class="small muted">То, что захотелось сказать по-английски, но не получилось.</p>
      <label class="field">По-английски<input type="text" id="own-en" maxlength="200" lang="en"></label>
      <label class="field">По-русски<input type="text" id="own-ru" maxlength="200" data-enter="ownCard"></label>
      <div class="row"><button class="btn btn-sm" type="button" data-act="ownCard">Добавить</button></div></section>
    <section class="tile"><h2>Все карточки · ${all.length}</h2>${all.length ? all.sort((a, b) => a.due.localeCompare(b.due)).slice(0, 100).map(c =>
      `<div class="line">${sayBtn(c.en)}<span class="spacer">${esc(c.en)} <span class="muted">— ${esc(c.ru)}</span></span><span class="small muted">${fmtDay(c.due)}</span></div>`).join('') : '<p class="muted">Карточки появятся после первого пройденного урока.</p>'}</section>`;
  startFlash('flash', dueCards().slice(0, 30).map(([id]) => id));
}

async function viewProgress(main, token) {
  const c = await getCourse().catch(() => null);
  if (token !== view) return;
  const xp = xpTotal(), lv = rankInfo(xp), s = streakState(), lessons = c ? allLessons(c) : [];
  const hard = lessons.flatMap(({ l }) => l.phrases.map((p, i) => ({ p, s: pstate(l, i) })))
    .filter(x => x.s.done && (x.s.tries || x.s.shown || x.s.hints.length)).sort((a, b) => (b.s.r.upd || 0) - (a.s.r.upd || 0)).slice(0, 30);
  const rows = (c?.levels || []).map(level => {
    const phrases = level.lessons.reduce((a, l) => a + l.phrases.length, 0);
    return `<tr><td>${esc(level.title)}</td><td class="num">${level.lessons.filter(lessonDone).length} из ${level.lessons.length}</td><td class="num">${level.lessons.reduce((a, l) => a + phrasesDone(l), 0)} из ${phrases}</td></tr>`;
  }).join('');
  main.innerHTML = `<div class="head">${crumbs('#today', 'Сегодня')}<h1>Прогресс</h1></div>
    <div class="grid-2"><section class="tile"><span class="eyebrow">${icon('crown')} Звание</span><h2>${esc(lv.name)}</h2>
      <p class="lead num">${xp} XP</p><div class="meter gold"><span style="width:${(lv.pct * 100).toFixed(1)}%"></span></div>
      <p class="small muted">${lv.next ? `До «${esc(lv.next.name)}» — ${lv.next.xp - xp} XP.` : 'Высшее звание.'} Видео — ${XP_VIDEO} XP, фраза с первого раза — 3, после ошибки или подсказки — 2, после открытого ответа — 1.</p>
      <ol class="ranks">${RANKS.map(([at, name], i) => `<li class="${i + 1 === lv.L ? 'now' : i + 1 < lv.L ? 'done' : ''}"><span>${esc(name)}</span><span class="num muted">${at} XP</span></li>`).join('')}</ol></section>
    <section class="tile"><span class="eyebrow">${icon('flame')} Серия</span><h2>${s.cur} ${plural(s.cur, 'день', 'дня', 'дней')} подряд</h2>${streakCalendar(s)}
      <p class="small muted">Рекорд — ${s.best}. Дней с огоньком — ${s.total}.</p>
      <div class="row"><span class="small">Занимался вне сайта:</span>${[10, 20, 30].map(n => `<button class="btn btn-sm" type="button" data-act="addMinutes" data-n="${n}">+${n} мин</button>`).join('')}</div></section></div>
    <section class="tile"><h2>По уровням</h2><div class="tbl"><table><thead><tr><th>Уровень</th><th>Уроки</th><th>Фразы</th></tr></thead><tbody>${rows}</tbody></table></div></section>
    <section class="tile"><h2>Где было трудно</h2>${hard.length ? hard.map(x => `<div class="line">${sayBtn(x.p.en[0])}<span class="spacer">${esc(x.p.en[0])} <span class="muted">— ${esc(x.p.ru)}</span></span></div>`).join('') : '<p class="muted">Здесь появятся фразы, с которыми пришлось повозиться.</p>'}</section>
    <section class="tile"><h2>Озвучка</h2><label class="field">Скорость голоса: <span id="rate-value">${state.settings.rate || 0.9}</span>
      <input type="range" min="0.6" max="1.2" step="0.05" value="${state.settings.rate || 0.9}" data-input="rate"></label>
      <div class="row">${sayBtn('I want to speak English.')}<span class="small muted">I want to speak English.</span></div></section>
    <section class="tile" id="old-audio" hidden></section>`;
  if (REMOTE) {
    const r = await api('/api/en/audio');
    const el = byId('old-audio');
    if (token === view && el && r.ok && r.data?.items?.length) {
      const mb = (r.data.used / 1048576).toFixed(1).replace('.', ',');
      el.hidden = false;
      el.innerHTML = `<h2>Голосовые прежнего курса</h2><p class="small muted">Остались записи голоса: ${r.data.items.length}, ${mb} МБ. Курсу они не нужны — можно удалить и освободить место.</p>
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
  savePosition();
  player = null;
}
async function render() {
  const token = ++view, route = location.hash.slice(1) || 'today', main = byId('main');
  stopAll();
  drawTabs(route);
  ctx = null;
  // уроки и карточки — колонкой для чтения, как разбор дня у Python-курса; обзорные страницы — во всю ширину
  main.classList.toggle('reading', LESSON_ROUTE.test(route) || route === 'cards');
  try {
    if (LESSON_ROUTE.test(route)) await viewLesson(main, token, route);
    else if (route === 'course') await viewCourse(main, token);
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
  sayWords: () => sayAll((ctx?.lesson?.words || []).map(w => w[0])),
  jump: el => byId(el.dataset.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
  mic: el => { const f = byId(el.dataset.field); if (f) dictate(f, el); },
  check: el => checkPhrase(Number(el.dataset.i), el.tagName === 'BUTTON' ? el : null),
  reveal: el => reveal(Number(el.dataset.i)),
  hintOpen: el => { const l = ctx?.lesson, i = Number(el.dataset.i); if (!l) return; hui(pkey(l, i)).open = true; paintPhrase(l, i); },
  hint: el => getHint(Number(el.dataset.i), false),
  hintReply: el => getHint(Number(el.dataset.i), true),
  hintReset: el => { const l = ctx?.lesson, i = Number(el.dataset.i); if (!l) return; Object.assign(hui(pkey(l, i)), { ask: '', reply: '', questions: [], dialog: [], understood: '' }); paintPhrase(l, i); },
  play: () => play(),
  watched: () => { if (ctx?.lesson) markWatched(ctx.lesson); },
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
    const kind = el.dataset.input, l = ctx?.lesson, i = Number(el.dataset.i);
    if (kind === 'ans' && l) setRec(pkey(l, i), { ans: el.value });
    if ((kind === 'hintAsk' || kind === 'hintReply') && l) hui(pkey(l, i))[kind === 'hintAsk' ? 'ask' : 'reply'] = el.value;
    if (kind === 'rate') {
      state.settings = { ...state.settings, rate: Number(el.value), upd: Date.now() };
      byId('rate-value').textContent = el.value;
      save();
    }
  });
  document.addEventListener('keydown', e => {
    const el = e.target.closest('[data-enter]');
    if (!el || e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    ACTS[el.dataset.enter]?.(el);
  });
  addEventListener('message', onPlayerMessage);
  addEventListener('hashchange', () => { if (/^#(p-|step-)/.test(location.hash)) return; render(); window.scrollTo(0, 0); });
  addEventListener('online', () => { push(); prefsSync(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { pull(); prefsSync(); } else { savePosition(); push(); }
  });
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
