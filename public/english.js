/* Apollo · курс английского: «Сегодня», программа, занятия недели, игра «Слова», карточки, прогресс.
   Вход — общий с главной страницей, записи — свои (/api/en/state), материалы — protected/english/.
   Все записи — в базе: записи курса (/api/en/state), голосовые (/api/en/audio), тема — в настройках аккаунта (/api/prefs).
   localStorage и IndexedDB — только кэш, чтобы страница открывалась сразу; в интерфейсе о хранении ничего не пишется.
   Голос: озвучка и распознавание браузера.
   Проверка речи идёт по тексту, который распознал браузер (/api/en/speech): модели Claude звук не принимают. */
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
const weekName = n => 'w' + String(n).padStart(2, '0');
const countWords = s => (String(s || '').match(/[A-Za-zА-Яа-яЁё0-9'’-]+/g) || []).length;
function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
function toast(text) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = text;
  byId('toasts').append(t);
  setTimeout(() => t.remove(), 4500);
}

/* ---------- записи ---------- */
const initial = () => ({ version: 1, start: today(), steps: {}, cards: {}, errors: {}, time: {}, days: {}, recs: {}, words: {},
  game: { xp: {}, best: {}, set: { daily: 10, sound: true, upd: 0 } }, settings: { rate: 0.9, goal: 30, upd: 0 },
  stats: { listen: {}, speak: {} } }); // секунды слушания и речи по дням — для счётчиков в «Прогрессе»
const stored = readJson(KEY);
const box = { rev: stored?.rev || 0, dirty: !!stored?.dirty, state: { ...initial(), ...(stored?.state || {}) } };
let state = box.state;
function persist() { try { localStorage.setItem(KEY, JSON.stringify(box)); } catch (e) { /* кэш не записался — записи всё равно уходят в базу */ } }
function save() { state.summary = summary(); box.dirty = true; persist(); schedulePush(); queueHud(); }
let hudRaf = 0;
const queueHud = () => { cancelAnimationFrame(hudRaf); hudRaf = requestAnimationFrame(() => paintHud()); }; // опыт и серия в шапке — после изменений
const rec = key => state.steps[key] || {};
function setRec(key, patch) { state.steps[key] = { ...rec(key), ...patch, upd: Date.now() }; save(); return state.steps[key]; }
function resetRec(key) { state.steps[key] = { upd: Date.now() }; save(); }

/* объединение с базой: у каждой записи свой upd, побеждает более поздняя; минуты — большее; огоньки дней — со всех устройств */
const newer = (a, b) => !a ? b : !b ? a : (b.upd || 0) > (a.upd || 0) ? b : a;
const mergeMap = (a = {}, b = {}) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, newer(a[k], b[k])]));
function merge(local, remote) {
  if (!remote) return local;
  const time = { ...(remote.time || {}) };
  for (const [d, m] of Object.entries(local.time || {})) time[d] = Math.max(m, time[d] || 0);
  return {
    ...remote, ...local, version: 1, time, days: { ...(remote.days || {}), ...(local.days || {}) },
    start: local.start < (remote.start || local.start) ? local.start : remote.start || local.start,
    steps: mergeMap(local.steps, remote.steps), cards: mergeMap(local.cards, remote.cards),
    errors: mergeMap(local.errors, remote.errors), settings: newer(local.settings, remote.settings),
    recs: mergeMap(local.recs, remote.recs), words: mergeMap(local.words, remote.words), game: mergeGame(local.game, remote.game),
    stats: mergeStats(local.stats, remote.stats)
  };
}
/* секунды слушания и речи за день — большее из двух копий, как минуты */
function mergeStats(a, b) {
  const out = {};
  for (const kind of ['listen', 'speak']) {
    const m = { ...(b?.[kind] || {}) };
    for (const [d, s] of Object.entries(a?.[kind] || {})) m[d] = Math.max(s, m[d] || 0);
    out[kind] = m;
  }
  return out;
}
/* игра: очки за день — большее, рекорд блица — больший, рекорд пар — меньшее время */
function mergeGame(a, b) {
  const blank = initial().game;
  a = { ...blank, ...(a || {}) }; b = { ...blank, ...(b || {}) };
  const xp = { ...b.xp }, best = { ...b.best };
  for (const [d, n] of Object.entries(a.xp)) xp[d] = Math.max(n, xp[d] || 0);
  for (const [k, v] of Object.entries(a.best)) best[k] = k === 'pairs' ? Math.min(v, best[k] ?? v) : Math.max(v, best[k] || 0);
  return { xp, best, set: newer(a.set, b.set) };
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
async function ai(path, body, button) {
  if (!REMOTE) { toast('ИИ работает на сайте после входа.'); return null; }
  if (enOnly() && body && !body.lang) body = { ...body, lang: 'en' }; // режим без русского: объяснения — простым английским
  const label = button?.innerHTML;
  if (button) { button.disabled = true; button.textContent = 'Думаю…'; }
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
    const busy = recorder || listening || (game && !game.over) || Object.keys(checking).length || /TEXTAREA|INPUT/.test(document.activeElement?.tagName);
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

/* ---------- озвучка ---------- */
const synth = window.speechSynthesis;
let voices = [], unlocked = false, utterance = null; // последняя фраза: Chrome теряет фразу без ссылки на неё и не сообщает, что она кончилась
const VOICES = [['Samantha', 'Google US English', 'Aria', 'Jenny', 'Ava', 'Allison'], ['Alex', 'Aaron', 'Guy', 'Evan', 'Tom']];
function loadVoices() { voices = (synth?.getVoices() || []).filter(v => /^en[-_]US/i.test(v.lang)); }
if (synth) { loadVoices(); synth.addEventListener?.('voiceschanged', loadVoices); }
const voice = i => VOICES[i].map(name => voices.find(v => v.name.includes(name))).find(Boolean);
let dialogRun = 0;
function say(text, { slow = false, who = 0, onend, dialog = false } = {}) {
  if (!synth) { toast('Этот браузер не умеет озвучивать текст.'); onend?.(); return; }
  unlocked = true;
  if (!dialog) dialogRun++; // своя фраза останавливает диалог, который читается вслух
  if (synth.speaking || synth.pending) synth.cancel(); // лишний cancel прямо перед speak в Safari иногда глушит и новую фразу
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  u.rate = slow ? 0.65 : state.settings.rate || 0.9;
  const v = voice(who) || voice(0);
  if (v) u.voice = v;
  if (who === 1 && !voice(1)) u.pitch = 0.7;
  if (onend) { u.onend = onend; u.onerror = onend; }
  const started = Date.now(); // слушание — сколько звучала фраза (для счётчиков)
  u.addEventListener('end', () => addStat('listen', Math.min(60, (Date.now() - started) / 1000)));
  const off = () => { if (utterance === u) loud(false); }; // фраза, прерванная новой, режим не выключает
  u.addEventListener('end', off); u.addEventListener('error', off);
  utterance = u;
  loud(true);
  synth.speak(u);
}
/* iPhone разрешает голос только после касания: если касание ничего не озвучило, оно «будит» озвучку для ответа ИИ
   (и тихий звук режима «воспроизведение» — см. loud) */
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
   снова обычный режим: в нём работают запись голоса и распознавание речи. */
const SILENCE = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';
let hush = null, loudTimer = 0;
function loud(on) {
  if (!IOS) return;
  clearTimeout(loudTimer);
  if (!on) { loudTimer = setTimeout(quiet, 1500); return; } // пауза между фразами диалога — без переключений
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
function playDialog(lines, slow) {
  const names = [...new Set(lines.map(l => l[0]))], run = ++dialogRun;
  let i = 0;
  const next = () => {
    if (run !== dialogRun || i >= lines.length) return;
    const [who, text] = lines[i++];
    say(text, { who: names.indexOf(who) % 2, slow, dialog: true, onend: () => setTimeout(next, 250) });
  };
  next();
}

/* ---------- распознавание речи ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ANDROID = /Android/i.test(navigator.userAgent);
/* распознавание пробуется везде, где браузер его объявляет, и в приложении на экране «Домой» на iPhone; если служба
   распознавания отказала (service-not-allowed — так iOS отвечал в таких приложениях), это запоминается, и дальше —
   диктовка через микрофон клавиатуры */
const NO_SR = 'apollo_en_no_sr';
const canListen = () => !!SR && localStorage.getItem(NO_SR) !== '1';
function srRefused(error) {
  if (error !== 'service-not-allowed') return false;
  try { localStorage.setItem(NO_SR, '1'); } catch (e) { /* не запомнилось — спросим ещё раз */ }
  return true;
}
const KEYBOARD = 'Нажми на поле и говори через микрофон на клавиатуре (нужна клавиатура English).';
let listening = null;
const MIC_ERRORS = { 'not-allowed': 'Нет доступа к микрофону.', 'service-not-allowed': 'Здесь браузер не распознаёт речь.',
  'audio-capture': 'Микрофон не найден.', network: 'Распознаванию речи нужен интернет.' };
function dictate(field, button) {
  if (listening) { listening.stop = true; listening.r.stop(); return; }
  let kept = field.value.trim(), now = '', heard = false, restarts = 0; // kept — текст до этого сеанса распознавания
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
    field.value = [kept, now, interim.trim()].filter(Boolean).join(' ').slice(0, 500);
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
    if (heard) addStat('speak', Math.min(300, (Date.now() - began) / 1000)); // сказанное в разговоре — тоже речь
    if (button.isConnected) { button.classList.remove('rec'); button.innerHTML = `${icon('mic')} Сказать`; }
  };
  const began = Date.now();
  listening = { r, stop: false, field };
  button.classList.add('rec'); button.innerHTML = `${icon('stop')} Стоп`;
  try { r.start(); } catch (e) { listening = null; button.classList.remove('rec'); toast(KEYBOARD); }
}

/* ---------- голос: запись на устройстве и в базе, проверка ИИ ---------- */
async function audioDb() {
  await window.ApolloRename?.idb('stepl-en-audio', 'apollo-en-audio', 'rec');  // база с прежним именем сайта (rename.js)
  return new Promise((ok, no) => {
    const r = indexedDB.open('apollo-en-audio', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('rec');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
const memAudio = {}; // копия в памяти: в приватном режиме Safari IndexedDB не хранит звук, а прослушать запись всё равно нужно
async function audioPut(key, value) {
  memAudio[key] = value;
  const db = await audioDb();
  await new Promise((ok, no) => {
    const t = db.transaction('rec', 'readwrite');
    t.objectStore('rec').put(value, LOGIN + ':' + key);
    t.oncomplete = ok;
    t.onerror = () => no(t.error);
  });
  db.close();
}
async function audioGet(key) {
  try {
    const db = await audioDb();
    const value = await new Promise((ok, no) => {
      const q = db.transaction('rec').objectStore('rec').get(LOGIN + ':' + key);
      q.onsuccess = () => ok(q.result);
      q.onerror = () => no(q.error);
    });
    db.close();
    return memAudio[key] || value || null;
  } catch (e) { return memAudio[key] || null; }
}
async function audioDel(key) {
  delete memAudio[key];
  try {
    const db = await audioDb();
    await new Promise((ok, no) => {
      const t = db.transaction('rec', 'readwrite');
      t.objectStore('rec').delete(LOGIN + ':' + key);
      t.oncomplete = ok;
      t.onerror = () => no(t.error);
    });
    db.close();
  } catch (e) { /* удалять нечего */ }
}
async function audioAll() {
  const items = new Map(await audioStored());
  for (const [key, value] of Object.entries(memAudio)) items.set(key, value);
  return [...items];
}
async function audioStored() {
  try {
    const db = await audioDb(), prefix = LOGIN + ':';
    const items = await new Promise((ok, no) => {
      const out = [], q = db.transaction('rec').objectStore('rec').openCursor();
      q.onsuccess = () => {
        const c = q.result;
        if (!c) { ok(out); return; }
        if (String(c.key).startsWith(prefix)) out.push([String(c.key).slice(prefix.length), c.value]);
        c.continue();
      };
      q.onerror = () => no(q.error);
    });
    db.close();
    return items;
  } catch (e) { return []; }
}
/* state.recs[key] — что известно о записи на всех устройствах: дата, длина, есть ли в базе, распознанный текст, проверка */
const audioUrl = key => `${API}/api/en/audio/${encodeURIComponent(key)}`;
const voiceMeta = key => { const m = state.recs[key]; return m && !m.gone ? m : null; };
function setVoice(key, patch) { state.recs[key] = { ...(state.recs[key] || {}), gone: false, ...patch, upd: Date.now() }; save(); }
let fullShown = false; // место под голосовые закончилось — сказать один раз
async function uploadAudio(key, value) {
  if (!REMOTE || !value?.blob?.size) return false;
  try {
    const res = await fetch(`${audioUrl(key)}?seconds=${value.seconds || 0}`, {
      method: 'PUT', body: value.blob,
      headers: { Authorization: 'Bearer ' + AUTH.token, 'Content-Type': value.blob.type || 'audio/webm' }
    });
    if (res.status === 401) { toLogin(); return false; }
    if (!res.ok) { // не вышло — отправится при следующем входе; про место — сказать, это решает сам ученик
      if (res.status === 413 && !fullShown) { fullShown = true; toast('Место под голосовые закончилось: удали старые записи в «Прогрессе».'); }
      return false;
    }
    const now = await audioGet(key);
    if (!now || now.made === value.made) { // пока отправлялась, её не перезаписали новой
      if (now) await audioPut(key, { ...now, synced: true }).catch(() => {});
      setVoice(key, { srv: true });
    }
    paintVoice(key);
    return true;
  } catch (e) { return false; }
}
let flushing = false;
/* записи, которые не ушли в базу (нет связи, или сделаны до того, как голосовые стали храниться в базе) */
async function flushAudio() {
  if (!REMOTE || flushing) return;
  flushing = true;
  try {
    for (const [key, value] of await audioAll()) {
      if (state.recs[key]?.gone) { await audioDel(key); continue; } // удалена на другом устройстве
      if (!state.recs[key]) setVoice(key, { at: value.at, sec: value.seconds, heard: '', srv: !!value.synced });
      if (!value.synced && !(await uploadAudio(key, value))) break; // нет связи или места — следующая попытка при следующем входе
    }
  } finally { flushing = false; }
}
async function fetchAudio(key) {
  try {
    const res = await fetch(audioUrl(key), { headers: { Authorization: 'Bearer ' + AUTH.token }, cache: 'no-store' });
    if (res.status === 401) { toLogin(); return null; }
    if (!res.ok) return null;
    const meta = voiceMeta(key) || {};
    const value = { blob: await res.blob(), at: meta.at || today(), seconds: meta.sec || 0, synced: true, made: Date.now() };
    await audioPut(key, value).catch(() => {});
    return value;
  } catch (e) { return null; }
}

/* распознавание во время записи: из него — текст для проверки ИИ */
const SPLIT = 'apollo_en_mic_split'; // на этом устройстве запись и распознавание мешают друг другу — проверка отдельно
const canBoth = () => canListen() && localStorage.getItem(SPLIT) !== '1';
function hearStart() {
  let r;
  quiet(); // микрофону — обычный режим звука (см. loud)
  try { r = new SR(); } catch (e) { return null; }
  const h = { r, text: '', now: '', error: '', stop: false, ended: false, restarts: 0, wait: null };
  r.lang = 'en-US'; r.interimResults = false; r.continuous = !ANDROID;
  r.onresult = e => {
    let t = '';
    for (let i = 0; i < e.results.length; i++) if (e.results[i].isFinal) t += e.results[i][0].transcript + ' ';
    h.now = t.trim();
  };
  r.onerror = e => { if (!['no-speech', 'aborted'].includes(e.error)) { h.error = e.error; srRefused(e.error); } };
  r.onend = () => {
    h.text = [h.text, h.now].filter(Boolean).join(' '); h.now = '';
    if (!h.stop && !h.error && h.restarts++ < 30) { try { r.start(); return; } catch (e) { /* закончить */ } }
    h.ended = true; h.wait?.();
  };
  try { r.start(); } catch (e) { return null; }
  return h;
}
function hearStop(h) {
  if (!h) return Promise.resolve('');
  h.stop = true;
  return new Promise(done => {
    let over = false;
    const finish = () => { if (over) return; over = true; done([h.text, h.now].filter(Boolean).join(' ').trim()); };
    if (h.ended) { finish(); return; }
    h.wait = finish;
    try { h.r.stop(); } catch (e) { finish(); }
    setTimeout(finish, 2500); // распознавание не всегда сообщает, что закончило
  });
}
/* уровень звука: полоска «микрофон слышит» и проверка, что запись не пустая */
function meterStart(stream, key) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    const ctx = new AC(), an = ctx.createAnalyser(), data = new Uint8Array(1024), m = { ctx, peak: 0, ran: false };
    an.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(an);
    ctx.resume?.()?.catch?.(() => {});
    m.timer = setInterval(() => {
      if (ctx.state !== 'running') return;
      an.getByteTimeDomainData(data);
      let max = 0;
      for (const v of data) max = Math.max(max, Math.abs(v - 128) / 128);
      m.ran = true; m.peak = Math.max(m.peak, max);
      const bar = byId('meter-' + key);
      if (bar) bar.style.width = Math.min(100, Math.round(max * 220)) + '%';
    }, 80);
    return m;
  } catch (e) { return null; }
}
function meterStop(m, key) {
  const bar = byId('meter-' + key);
  if (bar) bar.style.width = '0';
  if (!m) return null;
  clearInterval(m.timer);
  m.ctx.close?.()?.catch?.(() => {});
  return m.ran ? m.peak : null; // null — уровень измерить не вышло (так бывает на iPhone)
}

let recorder = null, opening = false;
const voiceTasks = {}; // ключ записи → что проверять: { kind: 'phrase' | 'free', target, task, after }
async function record(key, button, seconds, onDone) {
  if (recorder) { recorder.stop(); return; }
  if (opening) return; // второе касание, пока браузер спрашивает микрофон, не начинает вторую запись
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { toast('Этот браузер не умеет записывать звук.'); return; }
  if (listening) { listening.stop = true; listening.r.abort(); }
  dialogRun++; synth?.cancel(); quiet(); // образец не должен попасть в запись; микрофону — обычный режим звука
  let stream;
  opening = true;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) { toast('Разреши доступ к микрофону.'); return; }
  finally { opening = false; }
  // mp4 первым: его записывает и проигрывает и Safari на iPhone, webm — для остальных браузеров
  const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported?.(t));
  let mr;
  for (const opts of [{ ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32000 }, type ? { mimeType: type } : {}, undefined]) {
    try { mr = new MediaRecorder(stream, opts); break; } catch (e) { /* следующий вариант */ }
  }
  const chunks = [], started = Date.now(), label = button.innerHTML;
  const meter = meterStart(stream, key), hear = voiceTasks[key] && canBoth() ? hearStart() : null;
  const tick = setInterval(() => {
    const left = seconds - Math.round((Date.now() - started) / 1000);
    if (button.isConnected) button.innerHTML = `${icon('stop')} Стоп · ${Math.max(0, left)} с`;
    if (left <= 0 && mr.state === 'recording') mr.stop();
  }, 500);
  mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  mr.onstop = async () => {
    clearInterval(tick);
    const heard = await hearStop(hear), peak = meterStop(meter, key);
    stream.getTracks().forEach(t => t.stop());
    recorder = null;
    if (button.isConnected) { button.classList.remove('rec'); button.innerHTML = label; }
    const length = Math.max(1, Math.round((Date.now() - started) / 1000));
    const blob = new Blob(chunks, { type: mr.mimeType || type || 'audio/webm' });
    const silent = peak !== null && peak < 0.01; // в запись пришла тишина
    if (hear && (hear.error === 'audio-capture' || (silent && heard))) localStorage.setItem(SPLIT, '1');
    if (silent && heard) toast('Запись вышла пустой: здесь микрофон забирает распознавание. Проверка — по распознанному тексту, а дальше запись и проверка пойдут по очереди.');
    const fresh = { at: today(), sec: length, heard: (heard || '').slice(0, 4000), check: null, srv: false };
    if (!silent || heard) { addStat('speak', length); flushStats(); } // речь — для счётчиков в «Прогрессе»
    if (!silent && blob.size) {
      const value = { blob, at: today(), seconds: length, synced: false, made: Date.now() };
      await audioPut(key, value).catch(() => {}); // не сохранилась на устройстве — останется в памяти и уйдёт в базу
      setVoice(key, fresh);
      uploadAudio(key, value); // в фоне: не получится сейчас — уйдёт при следующем входе
    } else {
      await audioDel(key); // прошлая запись к новому тексту не относится
      setVoice(key, fresh);
    }
    paintVoice(key);
    onDone?.(length);
    if (fresh.heard && voiceTasks[key]) checkVoice(key);
  };
  recorder = mr;
  button.classList.add('rec'); button.innerHTML = `${icon('stop')} Стоп · ${seconds} с`;
  mr.start();
}
const recordButton = (key, seconds, text, extra = '') =>
  `<button class="btn" data-act="record" data-key="${esc(key)}" data-seconds="${seconds}"${extra}>${icon('mic')} ${text}</button>`;
/* запись с проверкой: кнопка, полоска уровня, плеер, распознанный текст и разбор ИИ */
function voiceHtml(key, { kind, target = '', task = '', seconds = 15, label = 'Записать', extra = '', after } = {}) {
  if (kind) voiceTasks[key] = { kind, target, task, after };
  return `<div class="voice" data-voice="${esc(key)}"><div class="row">${recordButton(key, seconds, label, extra)}<span class="meter mic" aria-hidden="true"><span id="meter-${esc(key)}"></span></span></div>
    <div class="stack" id="vo-${esc(key)}"></div></div>`;
}
const paintVoices = el => $$('[data-voice]', el).forEach(v => paintVoice(v.dataset.voice));
const urls = {}, checking = {};
async function paintVoice(key) {
  if (!byId('vo-' + key)) return;
  const local = await audioGet(key), el = byId('vo-' + key);
  if (!el || (listening && el.contains(listening.field))) return; // не выдёргивать поле, в которое сейчас идёт диктовка
  const meta = voiceMeta(key), v = voiceTasks[key], typed = byId('vt-' + key)?.value || '';
  let html = '';
  if (local?.blob) {
    if (urls[key]) URL.revokeObjectURL(urls[key]);
    urls[key] = URL.createObjectURL(local.blob);
    html += `<audio controls preload="metadata" src="${urls[key]}"></audio>`;
  } else if (meta?.srv && REMOTE) html += `<div class="row"><button class="btn btn-sm" data-act="loadVoice" data-key="${esc(key)}">${icon('play')} Прослушать запись · ${meta.sec || '?'} с</button></div>`;
  if (meta && (local?.blob || meta.srv)) html += `<p class="small muted">Запись ${fmtDay(meta.at || local?.at || today())} · ${meta.sec || local?.seconds || '?'} с</p>`;
  if (!v && !html) html = '<p class="small muted">Записи пока нет.</p>';
  if (v && meta) {
    if (checking[key]) html += '<p class="small muted">ИИ проверяет…</p>';
    else if (meta.check) html += checkHtml(meta.check, v.kind);
    else if (meta.heard) html += `<p class="small">Распознано: «${esc(meta.heard)}»</p><div class="row"><button class="btn btn-sm btn-main" data-act="checkVoice" data-key="${esc(key)}">Проверить ИИ</button></div>`;
    else html += `<div class="note">${canListen() ? 'Распознавание не расслышало речь в записи. Скажи то же ещё раз — для проверки:' : 'Здесь браузер не распознаёт речь. Продиктуй то же самое через микрофон на клавиатуре — для проверки:'}</div>
      <textarea id="vt-${esc(key)}" rows="2" lang="en" spellcheck="false" placeholder="Здесь появится сказанное">${esc(typed)}</textarea>
      <div class="row">${canListen() ? `<button class="btn btn-sm" data-act="mic" data-field="vt-${esc(key)}">${icon('mic')} Сказать</button>` : ''}<button class="btn btn-sm btn-main" data-act="typeVoice" data-key="${esc(key)}">Проверить ИИ</button></div>`;
  }
  el.innerHTML = html;
}
function checkHtml(c, kind) {
  if (kind === 'phrase') {
    return `<div class="stack"><p class="diff">${c.marks.map(m => `<span class="${m.ok ? 'ok' : 'miss'}">${esc(m.w)}</span>`).join(' ')} <span class="badge ${c.score >= 90 ? 'ok' : 'now'}">${c.score}%</span></p>
      <p class="small muted">Распознано: «${esc(c.heard)}»</p><p class="small">${tx(c.verdict)}</p>
      ${c.sounds.map(x => `<div class="fix"><span><b>${esc(x.word)}</b> ${x.heard ? `→ распознано «${esc(x.heard)}»` : '→ не распознано'}</span><span class="small">${tx(x.tip)}</span></div>`).join('')}
      ${c.focus ? `<p class="small"><b>Попробуй:</b> ${tx(c.focus)}</p>` : ''}</div>`;
  }
  return `<div class="stack"><p class="small muted">Распознано${c.words ? ` (${c.words} ${plural(c.words, 'слово', 'слова', 'слов')}${c.wpm ? `, ${c.wpm} в минуту` : ''})` : ''}: «${esc(c.heard)}»</p>
    <p>${tx(c.summary || '')}</p>${c.mistakes?.length ? c.mistakes.map(fixHtml).join('') : '<div class="note ok">Серьёзных ошибок нет.</div>'}
    <h3>Как сказать лучше</h3><div class="line"><button class="say" data-act="say" data-text="${esc(c.better)}" aria-label="Прослушать">${icon('sound')}</button><p class="quote">${esc(c.better)}</p></div>
    ${c.focus ? `<p class="small"><b>Дальше:</b> ${tx(c.focus)}</p>` : ''}${c.mistakes?.length ? '<p class="small muted">Ошибки добавлены в карточки.</p>' : ''}</div>`;
}
async function checkVoice(key, button) {
  const v = voiceTasks[key], meta = voiceMeta(key);
  if (!v || !meta?.heard || checking[key]) return;
  checking[key] = true;
  paintVoice(key);
  const body = v.kind === 'phrase'
    ? { kind: 'phrase', level: level(), target: v.target.slice(0, 1500), heard: meta.heard.slice(0, 4000) }
    : { kind: 'free', level: level(), task: v.task.slice(0, 600), heard: meta.heard.slice(0, 4000), seconds: Math.min(900, meta.sec || 0) };
  const data = await ai('speech', body, button);
  delete checking[key];
  if (data) {
    setVoice(key, { check: data });
    (data.mistakes || []).forEach(m => addError(m, key));
    v.after?.(data);
  }
  paintVoice(key);
}
/* подпись записи в «Прогрессе» */
function voiceLabel(key) {
  if (key.startsWith('then:')) { const [, m, q] = key.split(':'); return `Тогда и сейчас · ${monthName(m)} · вопрос ${String(q).slice(1)}`; }
  const [day, kind = '', i] = key.split(':'), d = day.match(/^w(\d+)d(\d)$/), n = Number(i) + 1;
  const where = day === 'w0' ? 'Неделя 0' : d ? `Неделя ${d[1]}, день ${d[2]}` : day;
  const what = { read: 'диалог за обе роли', diary: 'итог голосом', say: `фраза ${n}`, ide: `IDE, фраза ${n}`,
    q1: 'вопрос 1', q2: 'вопрос 2', q3: 'вопрос 3', f0: 'беглость, попытка 1', f1: 'беглость, попытка 2', f2: 'беглость, попытка 3' }[kind] || kind;
  return `${where} · ${what}`;
}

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
  state.errors['e' + hash(m.said + '>' + m.better)] = { said: m.said, better: m.better, why: m.why || '', kind: m.kind || '', from, at: today(), upd: Date.now() };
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
    ? `<div class="big">${esc(card.en)}</div><button class="say" data-act="say" data-text="${esc(card.en)}" aria-label="Прослушать">${icon('sound')}</button>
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
  if (window.StepFocus?.running()) { flushStats(); return; } // идёт фокус-блок: минуты считает он (focusCredit), без двойного счёта
  const playing = $$('video, audio').some(m => !m.paused) || !!recorder;
  if (document.visibilityState !== 'visible' || (!playing && Date.now() - lastInput > 180000)) return;
  const d = today();
  state.time[d] = (state.time[d] || 0) + 1;
  box.dirty = true; persist();
  if (state.time[d] % 3 === 0) schedulePush();
  const clock = byId('clock');
  if (clock) clock.textContent = state.time[d];
  checkDayGoal();
  paintStreak();
  flushStats();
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
/* ИИ-наставник в кружке (public/tutor.js) видит, где ты: неделя, день и часть урока, до которой прокручен экран, или раздел;
   с full — ещё текст этой части и то, что ты ввёл. В неделях «только английский» он отвечает по-английски. */
function tutorContext(full) {
  const txt = (el, n) => (el ? el.innerText.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, n) : '');
  const typed = root => {
    if (!root) return '';
    const out = [];
    $$('textarea', root).forEach(t => { if (t.value.trim()) out.push('Мой ответ:\n' + t.value); });
    $$('input[type=text], input:not([type])', root).forEach(x => { if (x.value.trim()) out.push('Мой ответ: ' + x.value); });
    const picked = $$('input[type=radio]:checked, input[type=checkbox]:checked', root).map(x => x.closest('label')?.innerText.trim()).filter(Boolean);
    if (picked.length) out.push('Выбрано: ' + picked.join(' | '));
    return out.join('\n\n').slice(0, 8000);
  };
  const route = location.hash.slice(1) || 'today', main = byId('main'), day = route.match(/^w(\d+)d(\d)$/);
  if (day && ctx?.day) {
    const parts = $$('section.step', main), mid = innerHeight * 0.4;
    const cur = parts.filter(x => x.getBoundingClientRect().top < mid).pop() || parts[0];
    const part = cur?.querySelector('h2')?.textContent.trim() || '';
    return { course: 'en', kind: 'step', lang: enOnly() ? 'en' : 'ru', place: `Неделя ${day[1]} · день ${day[2]} «${ctx.day.title}»${part ? ` · ${part}` : ''}`,
      ...(full ? { page: `Курс английского, неделя ${day[1]}${ctx.week?.title ? ` «${ctx.week.title}»` : ''}, день ${day[2]} «${ctx.day.title}»${ctx.day.ru ? ` (${ctx.day.ru})` : ''}. Часть: ${part}\n\n${txt(cur || main, 7000)}`, work: typed(cur) } : {}) };
  }
  const core = route.match(/^c(\d+)$/);
  if (core && ctx?.day) {
    const parts = $$('section.step', main), mid = innerHeight * 0.4;
    const cur = parts.filter(x => x.getBoundingClientRect().top < mid).pop() || parts[0];
    const part = cur?.querySelector('h2')?.textContent.trim() || '';
    return { course: 'en', kind: 'step', lang: 'ru', place: `Основа · формула ${core[1]} «${ctx.day.title}»${part ? ` · ${part}` : ''}`,
      ...(full ? { page: `Курс английского, «Основа», формула ${core[1]} «${ctx.day.title}» (${ctx.day.ru}). Часть: ${part}\n\n${txt(cur || main, 7000)}`, work: typed(cur) } : {}) };
  }
  const names = { today: 'Сегодня', core: 'Основа', map: 'Карта', program: 'Карта', words: 'Слова', cards: 'Карточки', progress: 'Прогресс', play: 'Игра «Слова»', blitz: 'Игра «Слова»', pairs: 'Игра «Слова»', start: 'Неделя 0' };
  const where = names[route] || (/^week\d+$/.test(route) ? `Неделя ${route.slice(4)}` : route.startsWith('practice-') ? 'Практика' : route.startsWith('pack-') ? 'Игра «Слова»' : 'Курс');
  return { course: 'en', kind: route === 'start' || route.startsWith('practice-') ? 'step' : 'page', lang: 'ru', place: `Английский · ${where}`,
    ...(full ? { page: txt(main, 3000), work: typed(main) } : {}) };
}
/* сайты из материалов курса: отлучка на них по ссылке страницы (до 10 минут) — учёба, а не уход */
const FOCUS_HOSTS = ['stepik.org', 'learningenglish.voanews.com', 'learnenglish.britishcouncil.org', 'easy-languages.org',
  'www.youtube.com', 'youtube.com',  // мир 5: живая речь — канал Corey Schafer
  'writeandimprove.com', 'www.writeandimprove.com', 'efset.org', 'www.efset.org',  // замеры недель 0, 18, 24, 32
  'docs.python.org', 'code.visualstudio.com', 'git-scm.com', 'docs.github.com', 'docs.docker.com', 'www.postgresql.org',
  'docs.pytest.org', 'www.sqlite.org'];

/* Счётчики: сколько слушал и сколько говорил. Слушание — видео и аудио уроков (не свои записи) и озвучка фраз и диалогов,
   речь — записи голосом. Секунды копятся в памяти и раз в минуту (и на паузе) уходят в state.stats[вид][дата]. */
const statBuf = { listen: 0, speak: 0 };
function addStat(kind, sec) { if (sec > 0 && sec < 3600) statBuf[kind] += sec; }
function flushStats() {
  if (!statBuf.listen && !statBuf.speak) return;
  const s = state.stats ||= { listen: {}, speak: {} }, d = today();
  for (const kind of ['listen', 'speak']) {
    if (!statBuf[kind]) continue;
    const m = s[kind] ||= {};
    m[d] = Math.round((m[d] || 0) + statBuf[kind]);
    statBuf[kind] = 0;
  }
  box.dirty = true; persist(); schedulePush();
}
const mediaAt = new WeakMap(); // где была запись урока в прошлый timeupdate: считаем только то, что проиграно подряд
document.addEventListener('timeupdate', e => {
  const m = e.target;
  if (!(m instanceof HTMLMediaElement) || m.paused || m.currentSrc.startsWith('blob:')) return;
  const last = mediaAt.get(m), t = m.currentTime;
  mediaAt.set(m, t);
  if (last !== undefined && t > last && t - last < 2) addStat('listen', (t - last) / (m.playbackRate || 1));
}, true);
['seeking', 'pause', 'ended'].forEach(ev => document.addEventListener(ev, e => {
  if (e.target instanceof HTMLMediaElement) { mediaAt.delete(e.target); if (ev !== 'seeking') flushStats(); }
}, true));
addEventListener('pagehide', flushStats);

/* Серия дней. Огонёк дня загорается, когда за день набрана цель (минуты английского на сайте) или сделано занятие.
   state.days[дата] — огонёк уже зажжён: он остаётся, даже если цель потом поднять. Один пропуск раз в 7 дней — выходной
   (в плане день 7 — отдых): серия не обрывается, но и не растёт; два пропуска подряд или второй за 7 дней — серия с нуля. */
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
    : !s.cur ? `Набери ${s.goal} минут английского — и начнётся серия.`
    : s.risk ? `Сегодня без пропуска: ещё ${left} мин, иначе серия начнётся с нуля — выходной на этой неделе уже был.`
    : `Ещё ${left} мин до огонька дня. Пропуск сегодня станет выходным недели — серия сохранится.`;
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

/* ---------- уровень и звание — по тем же правилам, что у Python-курса ----------
   Опыт: шаг занятия 20, сделанный день +50, босс недели 200 / 80 / 30 (от 80, от 60, меньше), выученное слово 5,
   очки игры — пятая часть. Уровни — та же лестница, что у Python (levelFloor). Звание — по пройденным мирам. */
const EN_XP = { step: 20, day: 50, boss: 200, partial: 80, fail: 30, word: 5 };
const EN_RANKS = ['Новичок', 'Новый сосед', 'Местный', 'Рассказчик', 'Собеседник', 'Коллега', 'Путешественник'];
const WORLD_WEEKS = [[1, 6], [7, 12], [13, 18], [19, 24], [25, 29], [30, 32]]; // как «Миры» в english/PLAN.md
const WORLD_NAMES = ['Знакомство', 'Повседневная жизнь', 'Истории и мнения', 'Свободный разговор', 'English для разработчика', 'Поездка и работа'];
const LESSONS_TOTAL = 32 * 6;
const levelFloor = L => 300 * (L - 1) + 50 * (L - 1) * (L - 2);
function levelInfo(xp) { let L = 1; while (levelFloor(L + 1) <= xp) L++; const a = levelFloor(L), b = levelFloor(L + 1); return { L, into: xp - a, need: b - a, pct: (xp - a) / (b - a) }; }
function xpTotal() {
  let xp = 0;
  for (const [k, v] of Object.entries(state.steps)) {
    if (!v?.done) continue;
    if (k.endsWith(':complete')) xp += EN_XP.day;
    else if (k.endsWith(':grade')) { const t = v.result?.total ?? 0; xp += t >= 80 ? EN_XP.boss : t >= 60 ? EN_XP.partial : EN_XP.fail; }
    else xp += EN_XP.step;
  }
  xp += Object.values(state.words || {}).filter(w => w.m >= 3).length * EN_XP.word;
  xp += Math.round(Object.values(state.game?.xp || {}).reduce((a, b) => a + b, 0) / 5);
  return xp;
}
/* мир пройден, когда у всех его недель босс сдан хотя бы на 60 */
const weekPassed = n => Object.entries(state.steps).some(([k, v]) => k.startsWith(`w${n}d`) && k.endsWith(':grade') && (v.result?.total ?? 0) >= 60);
function worldsPassed() { let n = 0; for (const [a, b] of WORLD_WEEKS) { for (let w = a; w <= b; w++) if (!weekPassed(w)) return n; n++; } return n; }
const rankName = () => EN_RANKS[Math.min(worldsPassed(), EN_RANKS.length - 1)];
const lessonsDone = () => Object.entries(state.steps).filter(([k, v]) => /^w\d+d\d:complete$/.test(k) && v.done).length;
const loaded = {}; // загруженные недели (wNN): материалы грузятся по одной неделе
/* программа курса: какие недели собраны и их дни (план недели кладёт build.py) — «где я», карта и прогресс без загрузки недель */
let programData = null;
const getProgram = () => content('program').then(p => (programData = p));
const weeksOf = p => p.worlds.flatMap(x => x.weeks);
const loadWeek = async n => (loaded[weekName(n)] ||= await content(weekName(n)));
/* неделя закрыта: все её дни сделаны и босс сдан хотя бы на 60 (меньше — неделю ещё раз, как в Python-курсе) */
const bossScore = w => { const b = w.days?.find(d => d.kind === 'boss'); return b ? rec(b.id + ':grade').result?.total ?? -1 : 100; };
const weekClosed = w => !!w.days?.length && w.days.every(dayDone) && bossScore(w) >= 60;
/* где я: первая собранная неделя, которая не закрыта, и в ней первый несделанный день (все сделаны, а босс ниже 60 — босс) */
function whereAmI(p) {
  const ready = weeksOf(p).filter(w => w.ready && w.days?.length), week = ready.find(w => !weekClosed(w)) || null;
  return { week, day: week ? week.days.find(d => !dayDone(d)) || week.days.find(d => d.kind === 'boss') || null : null, last: ready.at(-1) || null };
}
const worldOf = n => WORLD_WEEKS.findIndex(([a, b]) => n >= a && n <= b) + 1;
/* сводка для главной страницы: она не грузит материалы английского и берёт «где я» отсюда */
function summary() {
  const at = programData ? whereAmI(programData) : null, d = at?.day, n = at?.week?.n, world = n ? worldOf(n) : 0;
  return { at: today(), xp: xpTotal(), rank: rankName(), done: lessonsDone(), total: LESSONS_TOTAL,
    next: d ? { world, worldName: WORLD_NAMES[world - 1], week: n, day: at.week.days.indexOf(d) + 1, title: d.title, kind: KIND[d.kind] } : state.summary?.next || null };
}
/* шапка: уровень, огонёк, тема — разметка и классы как у Python-курса (hud() в index.html). Отдельного окна настроек нет,
   как и у Python: скорость озвучки — в «Прогрессе», цель дня — там же и в окне серии, слова и звуки игры — в «Словах». */
const isDark = () => { const t = document.documentElement.getAttribute('data-theme'); return t ? t === 'dark' : !!window.matchMedia?.('(prefers-color-scheme: dark)').matches; };
function paintHud() {
  const el = byId('hudStats');
  if (!el) return;
  const xp = xpTotal(), lv = levelInfo(xp), s = streakState(), dark = isDark(), r = rankName();
  const tip = `Учебных дней подряд: ${s.cur}. Огонёк дня — ${s.goal} минут английского или сделанное занятие; один выходной в неделю серию не обрывает. Сегодня ${s.minutes} из ${s.goal} мин.`;
  el.innerHTML = `<button class="lvl" type="button" data-act="openLevel" aria-label="Уровень ${lv.L}, ${xp} XP, звание «${esc(r)}». Открыть прогресс">
      <span class="lvl-gem"><b>${lv.L}</b></span>
      <span class="lvl-info"><small><b>${esc(r)}</b><span class="num">${lv.into}/${lv.need} XP</span></small><span class="meter gold"><span style="width:${(lv.pct * 100).toFixed(1)}%"></span></span></span></button>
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
    <div class="sk-legend"><span><i class="hit">${icon('flame')}</i>цель: ${s.goal} мин или занятие</span><span><i class="part"></i>начато</span><span><i class="we"></i>выходной — серия цела</span></div>
    <p class="xs muted">Огонёк дня загорается за ${s.goal} минут английского на сайте или за сделанное занятие. Один пропуск раз в 7 дней — выходной, серию не обрывает; два пропуска подряд или второй за неделю — серия с нуля. У Python-курса своя серия.</p>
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
   сервер, и ответ сервера его не перетирает. Остальные ключи *_ui (звуки, вид карты…) — главной страницы, их здесь не трогаем. */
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
const level = () => { const l = rec('w0:writing').result?.level; return !l ? 'A1' : l === 'A0' ? 'A1' : l === 'C1' ? 'B2' : l; };

/* ---------- занятия ---------- */
const REQUIRED = {
  lesson: ['warm', 'words', 'listen', 'grammar', 'speak', 'talk', 'ide', 'write', 'final'],
  review: ['replay', 'quiz', 'numbers', 'grammar', 'fluency', 'talk', 'write', 'final'],
  boss: ['talk', 'write', 'listen', 'grade'],
  light: ['game', 'ide', 'final'],
  core: ['warm', 'formula', 'words', 'ladder', 'sayit', 'talk', 'write'] // «Основа»: формула → слова → лестница заданий → речь (около 40 минут)
};
const STEP = {
  warm: ['Повторение', 5], words: ['Слова дня', 10], listen: ['Слушаю', 15], grammar: ['Грамматика', 10], speak: ['Произношу', 12],
  talk: ['Говорю', 15], ide: ['English в IDE', 8], write: ['Пишу', 10], final: ['Итог голосом', 5],
  replay: ['Слушаю без текста', 15], quiz: ['Вопросы по неделе', 5], numbers: ['Числа и буквы на слух', 8],
  fluency: ['Беглость: 90 → 60 → 45', 10], grade: ['Оценка', 2], game: ['Игра в слова', 15],
  formula: ['Формула', 6], ladder: ['Тренажёр', 12], sayit: ['Фразы вслух', 6]
};
const CORE_MIN = { warm: 4, formula: 6, words: 6, ladder: 12, sayit: 6, talk: 6, write: 5 }; // у «Основы» шаги короче: занятие около 45 минут
const stepMin = (d, s) => d.kind === 'core' ? CORE_MIN[s] : STEP[s][1];
const KIND = { lesson: 'Урок', review: 'Живая речь', boss: 'Босс', light: 'Лёгкий день', core: 'Формула' };
const doneSteps = d => REQUIRED[d.kind].filter(s => rec(`${d.id}:${s}`).done).length;
const dayDone = d => doneSteps(d) === REQUIRED[d.kind].length;
let ctx = null; // открытое занятие
const painters = {};
function markDone(key) {
  if (!rec(key).done) setRec(key, { done: true, at: today() });
  paintProgress();
}
function paintProgress() {
  if (!ctx?.day) return;
  const d = ctx.day, bar = byId('bar');
  if (bar) bar.innerHTML = REQUIRED[d.kind].map(s => `<a href="#" data-act="jump" data-step="${s}" class="${rec(`${d.id}:${s}`).done ? 'done' : ''}" aria-label="${STEP[s][0]}"></a>`).join('');
  REQUIRED[d.kind].forEach((s, k) => {
    const el = byId('st-' + s);
    if (!el) return;
    const done = !!rec(`${d.id}:${s}`).done;
    el.classList.toggle('done', done);
    $('.step-num', el).innerHTML = done ? icon('check') : k + 1;
  });
  if (d.kind === 'lesson' && byId('day-sum')) daySummary(d);
  if (dayDone(d) && !rec(d.id + ':complete').done) {
    setRec(d.id + ':complete', { done: true, at: today() });
    toast('Занятие сделано!');
    checkDayGoal(); // занятие зажигает огонёк дня, даже если минут меньше цели
    paintStreak();
  }
}

/* вопрос с вариантами: отвечают один раз */
/* Режим без русского (миры 4–6: у недели "lang": "en"): задания и разбор — простым английским, у главных текстов кнопка RU —
   перевод по нажатию (/api/en/translate). Переводы — на время открытой страницы. */
const enOnly = () => ctx?.week?.lang === 'en';
const translations = new Map();
const ruBtn = text => enOnly() && String(text || '').trim() ? `<button class="tr-btn" type="button" data-act="toRu" data-text="${esc(text)}" aria-label="Перевести на русский" title="Перевести на русский">RU</button>` : '';
const tx = text => md(text) + ruBtn(text); // тексты заданий: **жирный** и *курсив* — как в правилах грамматики
const txmd = tx;
async function translateTask(button) {
  const text = button.dataset.text, shown = button.nextElementSibling;
  if (shown?.classList.contains('tr-ru')) { shown.hidden = !shown.hidden; return; }
  const box = document.createElement('span');
  box.className = 'tr-ru'; box.textContent = 'Перевожу…';
  button.after(box);
  let ru = translations.get(text);
  if (!ru) { ru = (await ai('translate', { text: text.slice(0, 2000) }, null))?.ru; if (ru) translations.set(text, ru); }
  if (ru) box.innerHTML = md(ru); else box.remove();
}
/* варианты ответа — в своём постоянном порядке у каждого вопроса (от ключа и текста): верный нельзя запомнить по месту,
   а ответ хранится номером варианта в файле, поэтому порядок на экране его не меняет */
function optOrder(n, seed) {
  let s = parseInt(hash(seed), 36) >>> 0;
  const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const a = [...Array(n).keys()];
  for (let k = n - 1; k > 0; k--) { const j = Math.floor(rnd() * (k + 1)); [a[k], a[j]] = [a[j], a[k]]; }
  return a;
}
function choiceHtml(key, i, q, chosen, why = true) {
  const answered = chosen !== undefined;
  return `<div class="q"><b>${esc(q.q)}</b>${optOrder(q.opts.length, `${key}:${i}:${q.q}`).map(j =>
    `<button class="opt ${answered ? (j === q.a ? 'right' : j === chosen ? 'wrong' : '') : ''}" data-act="choose" data-key="${esc(key)}" data-i="${i}" data-j="${j}"${answered ? ' disabled' : ''}>${esc(q.opts[j])}</button>`).join('')}
    ${answered && why && q.why ? `<p class="small muted">${tx(q.why)}</p>` : ''}</div>`;
}

/* диктант: сравнение по словам (наибольшая общая последовательность) */
const wordsOf = s => String(s).toLowerCase().replace(/[’‘`]/g, "'").replace(/[^a-z0-9'\s]/g, ' ').split(/\s+/).map(w => w.replace(/^'+|'+$/g, '')).filter(Boolean);
function align(expected, typed) {
  const a = wordsOf(expected), b = wordsOf(typed);
  const L = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const hit = new Array(a.length).fill(false);
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) { hit[i] = true; i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  }
  const good = hit.filter(Boolean).length;
  return { words: a, hit, score: a.length ? good / Math.max(a.length, b.length) : 0 };
}
function dictationHtml(key, lines, results, { once = false, who = () => 0 } = {}) {
  return lines.map((line, i) => {
    const typed = results?.[i]?.typed, checked = typed !== undefined, r = checked ? align(line, typed) : null;
    return `<div class="dict"><div class="dict-line">
      <button class="say" data-act="say" data-text="${esc(line)}" data-who="${who(line)}" aria-label="Прослушать">${icon('sound')}</button>
      <button class="btn btn-sm" data-act="say" data-text="${esc(line)}" data-who="${who(line)}" data-slow="1">Медленно</button></div>
      <div class="dict-line"><input type="text" id="d-${esc(key)}-${i}" data-enter="checkDict" value="${esc(typed || '')}" placeholder="Что слышишь?" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" lang="en"${checked && once ? ' disabled' : ''}>
      <button class="btn btn-sm" data-act="checkDict" data-key="${esc(key)}" data-i="${i}"${checked && once ? ' disabled' : ''}>Проверить</button></div>
      ${checked ? `<p class="diff">${r.words.map((w, k) => `<span class="${r.hit[k] ? 'ok' : 'miss'}">${esc(w)}</span>`).join(' ')} <span class="badge ${r.score >= 0.99 ? 'ok' : 'now'}">${Math.round(r.score * 100)}%</span></p><p class="small muted">${esc(line)}</p>` : ''}</div>`;
  }).join('');
}
/* перевод с русского: сокращения и пунктуация не важны (I'm = I am) */
const CONTRACT = { "i'm": 'i am', "you're": 'you are', "he's": 'he is', "she's": 'she is', "it's": 'it is', "we're": 'we are',
  "they're": 'they are', "that's": 'that is', "what's": 'what is', "where's": 'where is', "who's": 'who is', "there's": 'there is',
  "isn't": 'is not', "aren't": 'are not', "don't": 'do not', "doesn't": 'does not', "can't": 'can not', cannot: 'can not', "let's": 'let us',
  // миры 2–6: will, would, have, had и отрицания — чтобы «I'll» и «I will» в ответе засчитывались одинаково
  "i'll": 'i will', "you'll": 'you will', "he'll": 'he will', "she'll": 'she will', "it'll": 'it will', "we'll": 'we will', "they'll": 'they will',
  "that'll": 'that will', "won't": 'will not', "i've": 'i have', "you've": 'you have', "we've": 'we have', "they've": 'they have',
  "i'd": 'i would', "you'd": 'you would', "he'd": 'he would', "she'd": 'she would', "we'd": 'we would', "they'd": 'they would',
  "wasn't": 'was not', "weren't": 'were not', "didn't": 'did not', "haven't": 'have not', "hasn't": 'has not', "hadn't": 'had not',
  "couldn't": 'could not', "shouldn't": 'should not', "wouldn't": 'would not', "mustn't": 'must not', "needn't": 'need not',
  "here's": 'here is', "how's": 'how is', "when's": 'when is', "why's": 'why is', "there're": 'there are', "what're": 'what are' };
const normEn = s => wordsOf(s).flatMap(w => (CONTRACT[w] || w).split(' ')).join(' ');
function editDistance(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) { const keep = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = keep; }
  }
  return d[b.length];
}
const shuffleArr = list => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pickOne = list => list[Math.floor(Math.random() * list.length)];
/* плитки «собери фразу» — в одном и том же порядке при каждой перерисовке и никогда не в правильном */
function tilesFor(t, seed) {
  const out = [...t.words, ...(t.extra || [])].map((w, i) => [w, i]);
  let h = parseInt(hash(seed), 36) || 7;
  for (let i = out.length - 1; i > 0; i--) { h = (Math.imul(h, 1103515245) + 12345) >>> 0; const j = h % (i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  if (out.every(([, i], k) => i === k)) out.reverse();
  return out;
}
const gramTasks = {}; // задания открытого блока: грамматика и лестница «Основы» — «ключ шага» → список
const orders = {}; // собираемая фраза: «ключ:номер задания» → номера выбранных плиток
function orderHtml(key, i, t, a) {
  const id = `${key}:${i}`, tiles = tilesFor(t, id), answer = t.words.join(' ') + (t.end || '.');
  if (a !== undefined) return `<div class="q"><b>${esc(t.ru)}</b><p class="diff"><span class="${a.ok ? 'ok' : 'miss'}">${esc(a.text)}</span></p>${a.ok ? '' : `<p class="small">Правильно: <b>${esc(answer)}</b></p>`}</div>`;
  const picked = orders[id] || [];
  return `<div class="q"><b>${esc(t.ru)}</b><div class="built">${picked.length ? picked.map((k, n) => `<button class="tile-w" data-act="gramUntile" data-id="${esc(id)}" data-n="${n}">${esc(tiles[k][0])}</button>`).join('') : '<span class="small muted">Нажимай на слова по порядку</span>'}</div>
    <div class="tiles">${tiles.map(([w], k) => picked.includes(k) ? '' : `<button class="tile-w" data-act="gramTile" data-key="${esc(key)}" data-i="${i}" data-k="${k}">${esc(w)}</button>`).join('')}</div></div>`;
}
function typeHtml(key, i, t, a) {
  return `<div class="q"><b>${esc(t.ru)}</b>${a !== undefined
    ? `<p class="diff"><span class="${a.ok ? 'ok' : 'miss'}">${esc(a.text)}</span></p>${a.ok ? '' : `<p class="small">Правильно: <b>${esc(t.accept[0])}</b></p>`}`
    : `<div class="dict-line"><input type="text" id="g-${esc(key)}-${i}" data-enter="gramType" data-key="${esc(key)}" data-i="${i}" lang="en" autocomplete="off" spellcheck="false" placeholder="По-английски">
       <button class="btn btn-sm" data-act="gramType" data-key="${esc(key)}" data-i="${i}">Проверить</button></div>`}</div>`;
}
const gramRight = (key, tasks) => tasks.filter((t, i) => { const a = (rec(key).ans || {})[i]; return t.type === 'choose' ? a === t.a : !!a?.ok; }).length;
function paintGrammar(key, tasks) {
  gramTasks[key] = tasks;
  const el = byId('gram-' + key), sum = byId('gram-sum-' + key);
  if (!el) return;
  const ans = rec(key).ans || {};
  repaint(el, tasks.map((t, i) => t.type === 'choose' ? choiceHtml(key, i, t, ans[i]) : t.type === 'order' ? orderHtml(key, i, t, ans[i]) : typeHtml(key, i, t, ans[i])).join(''));
  const done = tasks.every((_, i) => ans[i] !== undefined), right = gramRight(key, tasks), good = right >= tasks.length * 0.8;
  if (sum) sum.innerHTML = done ? `<div class="note ${good ? 'ok' : 'warn'}">Верно ${right} из ${tasks.length}. ${good ? 'Правило работает.' : 'Перечитай правило и пройди ещё раз — так оно закрепится.'}</div>
    <div class="row"><button class="btn btn-sm" data-act="gramAgain" data-key="${esc(key)}">Пройти ещё раз</button></div>` : '';
  if (done && !rec(key).done) markDone(key);
}
/* ---------- «Основа»: формулы, лестница заданий ---------- */
/* строка формулы «I'm + [кто / какой / где]»: слова вне скобок — неизменные, в скобках — слот, куда подставляется слово */
function formulaHtml(line) {
  return line.split(' + ').map(part => {
    const m = part.match(/^\[(.*?)\](.*)$/);
    return m ? `<span class="slot">${esc(m[1])}</span>${m[2].trim() ? `<span class="fix">${esc(m[2].trim())}</span>` : ''}` : `<span class="fix">${esc(part)}</span>`;
  }).join('<span class="plus">+</span>');
}
const rightAns = (t, a) => t.type === 'choose' ? a === t.a : !!a?.ok;
/* неверный ответ лестницы — в банк ошибок и в карточки: «было → как правильно» */
function ladderMiss(key, i) {
  const t = gramTasks[key]?.[i], a = rec(key).ans?.[i];
  if (!key.endsWith(':ladder') || !t || a === undefined || rightAns(t, a)) return;
  if (t.type === 'choose') {
    const fill = o => t.q.includes('___') ? t.q.replace('___', o) : o;
    addError({ said: fill(t.opts[a]), better: fill(t.opts[t.a]), why: t.why, kind: 'Основа' }, key);
  } else addError({ said: a.text, better: t.type === 'type' ? t.accept[0] : t.words.join(' ') + (t.end || '.'), why: '', kind: 'Основа' }, key);
}
function paintLadder(key, L, rungs) {
  gramTasks[key] = L.tasks;
  const el = byId('lad-' + key), sum = byId('lad-sum-' + key);
  if (!el) return;
  const ans = rec(key).ans || {};
  let html = '', last = 0;
  L.tasks.forEach((t, i) => {
    if (t.lvl !== last) {
      last = t.lvl;
      const own = L.tasks.map((x, j) => [x, j]).filter(([x]) => x.lvl === last), got = own.filter(([x, j]) => ans[j] !== undefined && rightAns(x, ans[j])).length;
      html += `<h3 class="rung"><span class="rung-n">${last}</span> ${esc(rungs[last])}<span class="spacer"></span><span class="small muted">${got} из ${own.length}</span></h3>`;
    }
    html += t.type === 'choose' ? choiceHtml(key, i, t, ans[i]) : t.type === 'order' ? orderHtml(key, i, t, ans[i]) : typeHtml(key, i, t, ans[i]);
    if (ans[i] === undefined && L.hints[t.lvl]) html += `<details class="hint"><summary>Подсказка</summary><p class="small">${md(L.hints[t.lvl])}</p></details>`;
  });
  repaint(el, html);
  const done = L.tasks.every((_, i) => ans[i] !== undefined), right = L.tasks.filter((t, i) => rightAns(t, ans[i])).length, good = right >= L.tasks.length * 0.8;
  if (sum) sum.innerHTML = done ? `<div class="note ${good ? 'ok' : 'warn'}">Верно ${right} из ${L.tasks.length}. ${good
      ? 'Формула усвоена. Ошибки (если были) — в карточках: они вернутся через день.' : 'Нужно хотя бы 80%, чтобы идти дальше. Перечитай формулу и переделай только ошибки — верные ответы останутся.'}</div>
    ${right < L.tasks.length ? `<div class="row"><button class="btn ${good ? 'btn-sm' : 'btn-main'}" data-act="ladderRetry" data-key="${esc(key)}">Переделать ошибки</button></div>` : ''}` : '';
  if (done && good && !rec(key).done) markDone(key);
}

/* числа и буквы на слух: каждый раз новые */
const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const TEENS = [[13, 'thirteen', 30, 'thirty'], [14, 'fourteen', 40, 'forty'], [15, 'fifteen', 50, 'fifty'], [16, 'sixteen', 60, 'sixty'],
  [17, 'seventeen', 70, 'seventy'], [18, 'eighteen', 80, 'eighty'], [19, 'nineteen', 90, 'ninety']];
const HUNDREDS = [[1200, 'twelve hundred'], [1400, 'fourteen hundred'], [1500, 'fifteen hundred'], [1600, 'sixteen hundred'], [1800, 'eighteen hundred']];
/* виды раундов: неделя выбирает свои (numbers.kinds) под тему — цены, время, годы…; без них — как в неделе 1 */
const NUM_KINDS = ['teen', 'teen', 'phone', 'spell', 'spell', 'apt', 'address'];
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen',
  'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = [['Tuesday', 'Thursday', 'Monday'], ['Thursday', 'Tuesday', 'Friday'], ['Saturday', 'Sunday', 'Monday'], ['Wednesday', 'Monday', 'Friday'], ['Sunday', 'Saturday', 'Tuesday']];
const words99 = n => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
const words999 = n => n < 100 ? words99(n) : `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ' ' + words99(n % 100) : ''}`;
const ordWords = n => n <= 12 ? ORD[n] : n < 20 ? ONES[n] + 'th' : n % 10 === 0 ? TENS[n / 10].replace(/y$/, 'ieth') : `${TENS[Math.floor(n / 10)]}-${ORD[n % 10]}`;
const pairWords = n => n % 100 === 0 ? 'hundred' : n % 100 < 10 ? 'oh ' + ONES[n % 100] : words99(n % 100); // 1905 → «oh five», 214 → «fourteen»
const yearWords = y => y >= 2000 && y < 2010 ? `two thousand${y % 10 ? ' ' + ONES[y % 10] : ''}` : `${words99(Math.floor(y / 100))} ${pairWords(y)}`;
const randInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
function numberTask(names, kinds = NUM_KINDS) {
  const kind = pickOne(kinds?.length ? kinds : NUM_KINDS);
  if (kind === 'teen') {
    const [a, aw, b, bw] = pickOne(TEENS), second = Math.random() < 0.5;
    return { kind, q: 'Какое число прозвучало?', say: `Number ${second ? bw : aw}.`, opts: [String(a), String(b)], answer: String(second ? b : a) };
  }
  if (kind === 'phone') {
    const n = Array.from({ length: 4 }, () => Math.floor(Math.random() * 10));
    return { kind, q: 'Запиши номер телефона цифрами', say: `My number is five five five, ${n.map(x => DIGITS[x]).join(' ')}.`, answer: '555' + n.join('') };
  }
  if (kind === 'spell') {
    const name = pickOne(names);
    return { kind, q: 'Запиши имя, которое назвали по буквам', say: `My name is spelled ${name.split('').join(', ')}.`, answer: name };
  }
  if (kind === 'apt') {
    const letter = pickOne('ABCDEF'.split('')), n = 1 + Math.floor(Math.random() * 9);
    return { kind, q: 'Запиши номер квартиры: буква и цифра', say: `I'm in apartment ${letter}, ${DIGITS[n]}.`, answer: letter + n };
  }
  if (kind === 'floor') { const n = randInt(1, 12); return { kind, q: 'Какой этаж? Запиши цифрой', say: `The office is on the ${ORD[n]} floor.`, answer: String(n) }; }
  if (kind === 'room') { const n = randInt(1, 5) * 100 + randInt(1, 30); return { kind, q: 'Запиши номер комнаты', say: `Go to room ${ONES[Math.floor(n / 100)]} ${pairWords(n)}.`, answer: String(n) }; }
  if (kind === 'price') {
    const d = randInt(2, 99), c = pickOne([25, 49, 50, 75, 95, 99, 5, 10, 40]);
    return { kind, q: 'Запиши цену цифрами', say: `That's ${words99(d)} ${pairWords(c)}.`, answer: `$${d}.${String(c).padStart(2, '0')}` };
  }
  if (kind === 'money') { const n = randInt(35, 120); return { kind, q: 'Запиши сумму цифрами', say: `The salary is ${words999(n)} thousand dollars a year.`, answer: `$${n},000` }; }
  if (kind === 'time') {
    const h = randInt(1, 12), m = pickOne([0, 5, 10, 15, 20, 30, 40, 45, 50, 55]);
    return { kind, q: 'Запиши время цифрами, например 7:15', say: `It's ${ONES[h]} ${m === 0 ? "o'clock" : pairWords(m)}.`, answer: `${h}:${String(m).padStart(2, '0')}` };
  }
  if (kind === 'year') { const y = randInt(1955, 2026); return { kind, q: 'Запиши год цифрами', say: `It happened in ${yearWords(y)}.`, answer: String(y) }; }
  if (kind === 'date') { const d = randInt(1, 31); return { kind, q: 'Какого числа? Запиши число месяца', say: `The meeting is on ${pickOne(MONTHS)} ${ordWords(d)}.`, answer: String(d) }; }
  if (kind === 'weekday') { const [day, ...rest] = pickOne(WEEKDAYS); return { kind, q: 'Какой день прозвучал?', say: `Let's meet on ${day}.`, opts: shuffleArr([day, ...rest]), answer: day }; }
  if (kind === 'percent') { const n = randInt(1, 19) * 5; return { kind, q: 'Запиши проценты цифрами', say: `About ${words99(n)} percent of the users.`, answer: `${n}%` }; }
  if (kind === 'temp') { const n = randInt(28, 104); return { kind, q: 'Запиши температуру цифрами', say: `It's ${words999(n)} degrees today.`, answer: `${n}°` }; }
  if (kind === 'score') { const a = randInt(0, 6), b = randInt(0, 6); return { kind, q: 'Запиши счёт, например 3:2', say: `The score is ${ONES[a]} to ${ONES[b]}.`, answer: `${a}:${b}` }; }
  if (kind === 'age') { const n = randInt(16, 85); return { kind, q: 'Сколько лет? Запиши цифрами', say: `My ${pickOne(['brother', 'sister', 'neighbor', 'boss', 'grandmother'])} is ${words99(n)}.`, answer: String(n) }; }
  if (kind === 'distance') { const n = randInt(1, 9) * 100 + pickOne([0, 50]); return { kind, q: 'Сколько метров? Запиши цифрами', say: `It's about ${words999(n)} meters from here.`, answer: String(n) }; }
  const [n, words] = pickOne(HUNDREDS);
  return { kind: 'address', q: 'Запиши номер дома цифрами', say: `The store is at ${words} Irving Street.`, answer: String(n) };
}
const numsState = {};
function paintNumbers(key, cfg) {
  const el = byId('nums'), s = numsState[key];
  if (!el || !s) return;
  if (s.i >= cfg.rounds) {
    el.innerHTML = `<div class="note ${s.ok >= cfg.rounds * 0.8 ? 'ok' : 'warn'}">Верно ${s.ok} из ${cfg.rounds}.</div>
      <div class="row"><button class="btn btn-sm" data-act="numRestart" data-key="${esc(key)}">Ещё ${cfg.rounds}</button></div>`;
    return;
  }
  const t = s.tasks[s.i], done = s.answer !== null;
  el.innerHTML = `<p class="small muted">${s.i + 1} из ${cfg.rounds} · ${esc(t.q)}</p>
    <div class="row"><button class="btn" data-act="numSay" data-key="${esc(key)}">${icon('sound')} Послушать</button><button class="btn btn-sm" data-act="numSay" data-key="${esc(key)}" data-slow="1">Медленно</button></div>
    ${t.opts ? `<div class="row">${t.opts.map(o => `<button class="btn ${done && o === t.answer ? 'btn-main' : ''}" data-act="numPick" data-key="${esc(key)}" data-v="${esc(o)}"${done ? ' disabled' : ''}>${esc(o)}</button>`).join('')}</div>`
      : `<div class="dict-line"><input type="text" id="num-in" data-enter="numCheck" data-key="${esc(key)}" autocomplete="off" autocorrect="off" spellcheck="false"${done ? ` disabled value="${esc(s.answer)}"` : ''}>
         <button class="btn btn-sm" data-act="numCheck" data-key="${esc(key)}"${done ? ' disabled' : ''}>Проверить</button></div>`}
    ${done ? `<div class="row"><span class="badge ${s.right ? 'ok' : 'now'}">${s.right ? 'верно' : `было: ${esc(t.answer)}`}</span><button class="btn btn-sm btn-main" data-act="numNext" data-key="${esc(key)}">Дальше</button></div>` : ''}`;
}
function answerNumber(key, value) {
  const s = numsState[key], t = s.tasks[s.i];
  if (s.answer !== null) return;
  // варианты — как есть; буквы — заглавные без лишнего; числа — только цифры (7:15 = 7.15 = 715, 07:15 тоже)
  const clean = v => t.opts ? v : t.kind === 'spell' || t.kind === 'apt' ? v.toUpperCase().replace(/[^A-Z0-9]/g, '') : v.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  s.answer = value; s.right = clean(value) === clean(t.answer);
  if (s.right) s.ok++;
  beep(s.right);
  paintNumbers(key, ctx.day.numbers);
}

/* перерисовка части занятия не стирает то, что уже набрано в других полях */
function repaint(el, html) {
  const typed = new Map($$('input[type=text]', el).map(x => [x.id, x.value]));
  el.innerHTML = html;
  $$('input[type=text]', el).forEach(x => { if (!x.value && typed.get(x.id)) x.value = typed.get(x.id); });
}

/* разговор с ИИ */
const talks = {}, sending = {}; // sending: реплика, которая сейчас у ИИ, — переживает перерисовку страницы
function talkShell(el, key, talk, { boss = false, lvl = level() } = {}) {
  talks[key] = { talk, boss, lvl };
  el.innerHTML = `<div class="note"><b>${esc(talk.title)}.</b> ${tx(talk.goal)}</div>
    ${talk.hints && !boss ? `<details><summary>Фразы-подсказки</summary><div class="chips">${talk.hints.map(h => `<button class="chip" data-act="hint" data-key="${esc(key)}" data-text="${esc(h)}">${esc(h)}</button>`).join('')}</div></details>` : ''}
    <div class="chat" id="chat-${esc(key)}"></div>
    <div class="compose"><textarea id="say-${esc(key)}" rows="2" maxlength="500" data-enter="send" data-key="${esc(key)}" lang="en" placeholder="Ответь по-английски"></textarea>
      <div class="row">${canListen() ? `<button class="btn" data-act="mic" data-key="${esc(key)}">${icon('mic')} Сказать</button>` : ''}
        <button class="btn btn-main" data-act="send" data-key="${esc(key)}">Отправить</button><span class="spacer"></span>
        <button class="btn btn-link" data-act="restartTalk" data-key="${esc(key)}">Начать заново</button></div>
      ${canListen() ? '' : `<p class="small muted">${KEYBOARD}</p>`}</div>
    <div id="after-${esc(key)}" class="stack"></div>`;
  painters[key] = () => paintTalk(key);
  paintTalk(key);
}
const talkLog = key => rec(key).log?.length ? rec(key).log : [{ who: 'ai', text: talks[key].talk.opening, ru: talks[key].talk.opening_ru }];
function paintTalk(key, follow = false) {
  const chat = byId('chat-' + key), after = byId('after-' + key), t = talks[key], pending = sending[key];
  if (!chat || !t) return;
  const log = talkLog(key), r = rec(key), mine = log.filter(m => m.who === 'me').length;
  chat.innerHTML = log.map((m, i) => m.who === 'me' ? `<div class="bubble me">${esc(m.text)}</div>`
    : `<div class="bubble"><span>${esc(m.text)}</span><span class="tools"><button class="say" data-act="say" data-text="${esc(m.text)}" aria-label="Прослушать">${icon('sound')}</button>
       ${m.ru ? `<button class="btn btn-link small" data-act="translate" data-i="${i}">перевод</button>` : ''}</span>${m.ru ? `<span class="ru" id="ru-${esc(key)}-${i}" hidden>${esc(m.ru)}</span>` : ''}</div>`).join('')
    + (pending ? `<div class="bubble me">${esc(pending)}</div><div class="bubble"><span class="muted">…</span></div>` : '');
  const need = t.boss ? 4 : 3;
  let html = `<p class="small muted">Твоих реплик: ${mine}${t.talk.turns ? ` из примерно ${t.talk.turns}` : ''}${r.goal_done ? ' · цель выполнена' : ''}</p>`;
  if (mine >= need) {
    html += t.boss
      ? (r.done ? '<span class="badge ok">разговор засчитан</span>' : `<div class="row"><button class="btn btn-main" data-act="done" data-key="${esc(key)}">Разговор окончен</button></div>`)
      : `<div class="row"><button class="btn ${r.report ? '' : 'btn-main'}" data-act="report" data-key="${esc(key)}">${r.report ? 'Разобрать ещё раз' : 'Закончить и разобрать'}</button></div>`;
  } else html += `<p class="small muted">Разбор откроется после ${need} реплик.</p>`;
  if (r.report) html += reportHtml(r.report);
  after.innerHTML = html;
  if (follow) chat.lastElementChild?.scrollIntoView?.({ block: 'nearest' }); // только за новой репликой, не при открытии страницы
}
const fixHtml = m => `<div class="fix"><span><s>${esc(m.said)}</s> → <b>${esc(m.better)}</b></span><span class="small muted">${tx(m.why || '')}${m.kind ? ` · ${esc(m.kind)}` : ''}</span></div>`;
function reportHtml(r) {
  return `<div class="stack"><p>${tx(r.summary)}</p>
    ${r.mistakes.length ? `<h3>Ошибки</h3>${r.mistakes.map(fixHtml).join('')}` : '<div class="note ok">Серьёзных ошибок нет.</div>'}
    ${r.phrases.length ? `<h3>Можно сказать естественнее</h3>${r.phrases.map(p => `<div class="line"><button class="say" data-act="say" data-text="${esc(p.en)}" aria-label="Прослушать">${icon('sound')}</button><span>${esc(p.en)} <span class="muted">— ${esc(p.ru)}</span></span></div>`).join('')}` : ''}
    <p class="small"><b>Дальше:</b> ${tx(r.next_step)}</p>
    <p class="small muted">Ошибки и новые слова добавлены в карточки.</p></div>`;
}
async function send(key) {
  const t = talks[key], field = byId('say-' + key), text = field?.value.trim();
  if (!text || sending[key] !== undefined) return;
  if (listening) { listening.stop = true; listening.r.abort(); }
  const history = [...talkLog(key), { who: 'me', text }];
  sending[key] = text;
  paintTalk(key, true);
  field.value = '';
  const data = await ai('talk', { level: t.lvl, scenario: t.talk.role, goal: t.talk.goal, history: history.slice(-40).map(({ who, text }) => ({ who, text: text.slice(0, 800) })) });
  delete sending[key];
  if (!data) { const input = byId('say-' + key); if (input && !input.value) input.value = text; paintTalk(key); return; }
  setRec(key, { log: [...history, { who: 'ai', text: data.reply, ru: data.reply_ru }], goal_done: data.done || rec(key).goal_done });
  if (!byId('chat-' + key)) return; // пока ждали ответ, ушли со страницы: реплика сохранена, вслух не читаем
  paintTalk(key, true);
  say(data.reply);
}
async function report(key, button) {
  const t = talks[key];
  const data = await ai('report', { level: t.lvl, goal: t.talk.goal, history: talkLog(key).slice(-60).map(({ who, text }) => ({ who, text: text.slice(0, 800) })) }, button);
  if (!data) return;
  setRec(key, { report: data, done: true, at: today() });
  data.mistakes.forEach(m => addError(m, key));
  [...data.words, ...data.phrases].forEach(p => addCard(p.en, p.ru, key));
  paintTalk(key);
  paintProgress();
}

/* письмо: сначала только места ошибок, после исправлений — разбор */
const writings = {};
function writeShell(el, key, writing, { boss = false, lvl = level() } = {}) {
  writings[key] = { writing, boss, lvl };
  el.innerHTML = `<div class="note">${tx(writing.task)}</div>
    <textarea id="text-${esc(key)}" data-input="write" data-key="${esc(key)}" maxlength="3000" lang="en" spellcheck="false">${esc(rec(key).draft || '')}</textarea>
    <div class="row"><span class="small muted" id="count-${esc(key)}"></span><span class="spacer"></span><button class="btn btn-link" data-act="restartWrite" data-key="${esc(key)}">Начать заново</button></div>
    <div id="wfb-${esc(key)}" class="stack"></div>`;
  painters[key] = () => paintWrite(key);
  paintWrite(key);
}
function countWrite(key) {
  const w = writings[key], el = byId('count-' + key), n = countWords(byId('text-' + key)?.value);
  if (!w || !el) return n;
  el.textContent = `${n} ${plural(n, 'слово', 'слова', 'слов')} · нужно от ${w.writing.min_words}`;
  $$(`[data-needs-words="${CSS.escape(key)}"]`).forEach(b => { b.disabled = n < w.writing.min_words; });
  return n;
}
function markedHtml(text, issues) {
  const spans = [];
  issues.forEach((issue, n) => {
    let at = text.indexOf(issue.fragment);
    while (at >= 0 && spans.some(s => at < s.end && at + issue.fragment.length > s.at)) at = text.indexOf(issue.fragment, at + 1);
    if (at >= 0) spans.push({ at, end: at + issue.fragment.length, n });
  });
  spans.sort((a, b) => a.at - b.at);
  let out = '', last = 0;
  for (const s of spans) { out += esc(text.slice(last, s.at)) + `<mark>${esc(text.slice(s.at, s.end))}<sup>${s.n + 1}</sup></mark>`; last = s.end; }
  return out + esc(text.slice(last));
}
function paintWrite(key) {
  const w = writings[key], el = byId('wfb-' + key), r = rec(key);
  if (!el || !w) return;
  const button = (act, text) => `<div class="row"><button class="btn btn-main" data-act="${act}" data-key="${esc(key)}" data-needs-words="${esc(key)}">${text}</button></div>`;
  let html = '';
  if (w.boss) html = r.done ? '<span class="badge ok">текст сдан</span>' : button('done', 'Сдать текст');
  else if (r.final) {
    const f = r.final;
    html = `<h3>Исправленный вариант</h3><p class="quote">${esc(f.corrected)}</p>
      <h3>Как естественнее</h3><p class="quote">${esc(f.natural)}</p>
      ${f.mistakes.length ? `<h3>Ошибки для повторения</h3>${f.mistakes.map(fixHtml).join('')}` : ''}
      <p class="small">${tx(f.comment)}</p>`;
  } else if (r.marks) {
    html = `<div class="note ok">${tx(r.marks.praise)}</div>
      ${r.marks.issues.length ? `<p class="quote">${markedHtml(r.marks.text, r.marks.issues)}</p><ol>${r.marks.issues.map(i => `<li><b>${esc(i.kind)}:</b> ${tx(i.hint)}</li>`).join('')}</ol><p class="small muted">Исправь прямо в поле выше.</p>`
        : '<p>Ошибок не нашлось.</p>'}
      ${button('writeFinal', r.marks.issues.length ? 'Проверить исправления' : 'Показать разбор')}`;
  } else html = button('writeMark', 'Проверить');
  el.innerHTML = html;
  const area = byId('text-' + key);
  if (area) area.readOnly = !!(w.boss && r.done); // сданный текст босса уже не правится: оценка идёт по нему
  countWrite(key);
}
async function writeMark(key, btn) {
  const w = writings[key], text = byId('text-' + key).value.trim();
  const data = await ai('write', { stage: 'mark', level: w.lvl, task: w.writing.task, text }, btn);
  if (!data) return;
  setRec(key, { draft: byId('text-' + key)?.value ?? text, marks: { praise: data.praise, issues: data.issues, text } });
  paintWrite(key);
}
async function writeFinal(key, btn) {
  const w = writings[key], text = byId('text-' + key).value.trim();
  const data = await ai('write', { stage: 'final', level: w.lvl, task: w.writing.task, text, first: rec(key).marks?.text || '' }, btn);
  if (!data) return;
  setRec(key, { final: data, done: true, at: today() });
  data.mistakes.forEach(m => addError(m, key));
  paintWrite(key);
  paintProgress();
}

/* тренажёр звука: какое из двух слов прозвучало */
const drills = {};
const DRILL_ROUNDS = 6;
function paintDrill(id) {
  const s = drills[id], el = byId(id);
  if (!el || !s) return;
  if (s.round >= DRILL_ROUNDS) {
    el.innerHTML = `<div class="note ok">Угадано ${s.ok} из ${DRILL_ROUNDS}.</div><div class="row"><button class="btn btn-sm" data-act="drillRestart" data-drill="${id}">Ещё раз</button></div>`;
    return;
  }
  if (!s.current) s.current = { pair: s.pairs[Math.floor(Math.random() * s.pairs.length)], i: Math.random() < 0.5 ? 0 : 1 };
  const { pair, i } = s.current, answered = s.answer !== undefined;
  el.innerHTML = `<p class="small muted">Какое слово звучит? ${s.round + 1} из ${DRILL_ROUNDS}</p><div class="row">
    <button class="btn" data-act="say" data-text="${esc(pair[i])}">${icon('sound')} Послушать</button>
    ${pair.map((w, j) => `<button class="btn ${answered && j === i ? 'btn-main' : ''}" data-act="drillPick" data-drill="${id}" data-j="${j}"${answered ? ' disabled' : ''}>${esc(w)}</button>`).join('')}
    ${answered ? `<span class="badge ${s.answer === i ? 'ok' : 'now'}">${s.answer === i ? 'верно' : `это было ${esc(pair[i])}`}</span><button class="btn btn-sm" data-act="drillNext" data-drill="${id}">Дальше</button>` : ''}</div>`;
}

/* части занятия */
const sayLine = (line, who = 0) => `<button class="say" data-act="say" data-text="${esc(line)}" data-who="${who}" aria-label="Прослушать">${icon('sound')}</button>`;
const transcriptHtml = lines => {
  const names = [...new Set(lines.map(l => l[0]))];
  return lines.map(([who, line]) => `<div class="line"><b>${esc(who)}</b><span class="spacer">${esc(line)}</span>${sayLine(line, names.indexOf(who) % 2)}</div>`).join('');
};
const doneButton = (key, text = 'Готово') => `<div class="row"><button class="btn btn-main" data-act="done" data-key="${esc(key)}">${text}</button></div>`;
/* диалог за обе роли: целиком, если он не длиннее того, что сервер сравнивает (1500 знаков), иначе — начало;
   время записи — по числу слов (около 75 слов в минуту — чтение вслух на A1–A2), от минуты до четырёх */
function readPart(transcript) {
  const lines = [];
  let len = 0;
  for (const l of transcript) { if (lines.length && len + l[1].length + 1 > 1400) break; lines.push(l); len += l[1].length + 1; }
  const text = lines.map(l => l[1]).join(' ');
  return { lines, text, all: lines.length === transcript.length, seconds: Math.min(240, Math.max(60, Math.round(countWords(text) * 0.8))) };
}
const BUILD = {
  warm(d, week, el, key) {
    el.innerHTML = `${d.warmup ? `<div class="note">${tx(d.warmup)}</div>` : ''}<div id="warm-cards"></div>${doneButton(key)}`;
    startFlash('warm-cards', dueCards().slice(0, 10).map(([id]) => id));
  },
  words(d, week, el, key) {
    el.innerHTML = '<p class="muted">Загружаю слова…</p>';
    wordBank().then(b => {
      const pack = b.packs.find(p => p.day === d.id);
      if (!pack || !el.isConnected) return;
      el.innerHTML = `<p class="small muted">${d.kind === 'core' ? 'Слова этой формулы: сразу ставь их в слоты.' : 'Слова диалога.'} Игра сначала спросит, знаешь ли слово: знакомые пролетят быстро, новые она покажет и закрепит. Шаг засчитан, когда на каждое слово есть верный ответ.</p>
        <div id="words-head"></div>
        <details><summary>Все слова дня</summary><div class="stack">${pack.ids.map(id => wordLine(b.all.get(id))).join('')}</div></details>
        <div id="game" class="game-host"><div class="row"><button class="btn btn-main" data-act="gStart" data-mode="lesson" data-pack="${esc(pack.id)}" data-step="${esc(key)}">${icon('bolt')} Учить слова дня</button></div></div>`;
      painters[key] = () => {
        const right = pack.ids.filter(id => (state.words[id]?.ok || 0) > 0).length, head = byId('words-head');
        if (head) head.innerHTML = `<span class="badge ${right === pack.ids.length ? 'ok' : ''}">Верный ответ: ${right} из ${pack.ids.length}</span>`;
        if (right === pack.ids.length && !rec(key).done) markDone(key);
      };
      painters[key]();
    }).catch(() => { if (el.isConnected) el.innerHTML = '<div class="note bad">Слова не загрузились. Проверь интернет и обнови страницу.</div>'; });
  },
  grammar(d, week, el, key) {
    const g = d.grammar;
    el.innerHTML = `<h3>${esc(g.title)}</h3><div class="note">${g.rule.map(p => `<p>${txmd(p)}</p>`).join('')}</div>
      <div class="stack">${g.examples.map(([en, ru]) => `<div class="line">${sayLine(en)}<span>${esc(en)} <span class="muted">— ${esc(ru)}</span></span></div>`).join('')}</div>
      <h3>Упражнения</h3><div class="stack" id="gram-${esc(key)}"></div><div class="stack" id="gram-sum-${esc(key)}"></div>`;
    painters[key] = () => paintGrammar(key, g.tasks);
    painters[key]();
  },
  ide(d, week, el, key) {
    const x = d.ide;
    el.innerHTML = `<h3>${esc(x.title)}</h3><p>${txmd(x.intro)}</p>
      <div class="ide-list">${x.items.map(([en, ru, note]) => `<div class="ide-row"><code>${esc(en)}</code><span>${esc(ru)}${note ? `<br><span class="small muted">${esc(note)}</span>` : ''}</span></div>`).join('')}</div>
      ${x.say?.length ? `<h3>Прочитай вслух</h3>${x.say.map((line, i) => `<div class="stack phrase"><div class="line">${sayLine(line)}<span>${esc(line)}</span></div>
        ${voiceHtml(`${d.id}:ide:${i}`, { kind: 'phrase', target: line, seconds: 12, label: 'Сказать' })}</div>`).join('')}` : ''}
      <h3>Проверь себя</h3><div class="stack" id="ide-quiz"></div>
      ${x.action ? `<details class="action"><summary>${esc(x.action.title)}</summary><ol>${x.action.steps.map(st => `<li>${md(st)}</li>`).join('')}</ol>
        ${x.action.link ? `<p class="small"><a href="${esc(x.action.link.url)}" target="_blank" rel="noopener">${esc(x.action.link.title)}</a></p>` : ''}</details>` : ''}`;
    painters[key] = () => {
      const ans = rec(key).ans || {}, quiz = byId('ide-quiz');
      if (quiz) quiz.innerHTML = x.tasks.map((q, i) => choiceHtml(key, i, q, ans[i])).join('');
      if (x.tasks.every((_, i) => ans[i] !== undefined) && !rec(key).done) markDone(key);
    };
    painters[key]();
    paintVoices(el);
  },
  numbers(d, week, el, key) {
    el.innerHTML = `<p class="small">${tx(d.numbers.tip)}</p><div class="stack" id="nums"></div>`;
    numsState[key] ||= { tasks: Array.from({ length: d.numbers.rounds }, () => numberTask(d.numbers.names, d.numbers.kinds)), i: 0, ok: 0, answer: null };
    painters[key] = () => paintNumbers(key, d.numbers);
    painters[key]();
  },
  game(d, week, el, key) {
    painters[key] = () => {
      const xp = state.game.xp[today()] || 0, goal = d.game.xp;
      if (xp >= goal && !rec(key).done) markDone(key);
      el.innerHTML = `<p>${tx(d.game.text)}</p><div class="meter"><span style="width:${Math.min(100, Math.round(xp / goal * 100))}%"></span></div>
        <p class="small muted">Сегодня ${xp} из ${goal} очков.</p>
        <div class="row"><a class="btn btn-main" href="#play">${icon('bolt')} Играть</a><a class="btn" href="#blitz">Блиц 60 секунд</a>
          ${rec(key).done ? '' : `<button class="btn btn-link" data-act="done" data-key="${esc(key)}">Отметить сделанным</button>`}</div>`;
    };
    painters[key]();
  },
  listen(d, week, el, key) {
    // урок VOA — видео; свой диалог (мир 6: поездка и работа) — озвучка сайта, как диалог босса, и по желанию живое видео по ссылке
    el.innerHTML = d.voa ? `<video controls playsinline preload="metadata" src="${esc(d.voa.video)}"></video>
      <div class="row"><span class="small muted">Скорость</span>${[0.75, 1].map(v => `<button class="btn btn-sm" data-act="rate" data-rate="${v}">${v}×</button>`).join('')}<span class="spacer"></span>
      <a class="small" href="${esc(d.voa.page)}" target="_blank" rel="noopener">Урок на сайте VOA</a></div>
      <p class="small muted">Первый раз смотри без субтитров. ${esc(week.credit)}</p><div class="stack" id="listen-body"></div>`
      : `<div class="row"><button class="btn" data-act="playLines" data-day="${esc(d.id)}">${icon('play')} Прослушать диалог</button><button class="btn btn-sm" data-act="playLines" data-day="${esc(d.id)}" data-slow="1">Медленнее</button>
      ${d.media ? `<span class="spacer"></span><a class="small" href="${esc(d.media.url)}" target="_blank" rel="noopener">${esc(d.media.title)}</a>` : ''}</div>
      <p class="small muted">Первый раз слушай без текста. ${esc(week.credit)}</p><div class="stack" id="listen-body"></div>`;
    painters[key] = () => {
      const r = rec(key), ans = r.ans || {}, body = byId('listen-body');
      let html = choiceHtml(key, 'gist', d.gist, ans.gist);
      if (ans.gist !== undefined) {
        html += `<details id="transcript"${r.shown ? ' open' : ''}><summary>Текст диалога — открой на втором просмотре</summary><div class="stack">${transcriptHtml(d.transcript)}</div></details>`;
        html += d.questions.map((q, i) => choiceHtml(key, i, q, ans[i])).join('');
        html += `<h3>Диктант</h3><p class="small muted">Нажми на динамик и напиши, что слышишь.</p>${dictationHtml(key, d.dictation, r.dict)}`;
      }
      repaint(body, html);
      byId('transcript')?.addEventListener('toggle', e => { if (e.target.open && !rec(key).shown) setRec(key, { shown: true }); });
      const complete = ans.gist !== undefined && d.questions.every((_, i) => ans[i] !== undefined) && d.dictation.every((_, i) => r.dict?.[i]);
      if (complete && !r.done) {
        const added = d.phrases.filter(p => addCard(p.en, p.ru, d.id)).length;
        markDone(key);
        if (added) toast(`Фразы урока добавлены в карточки: ${added}.`);
      }
    };
    painters[key]();
  },
  speak(d, week, el, key) {
    const read = readPart(d.transcript);
    const allChecked = () => d.phrases.every((_, i) => voiceMeta(`${d.id}:say:${i}`)?.check);
    const after = () => { if (allChecked()) markDone(key); };
    el.innerHTML = `<p class="small muted">Фразы урока по одной: послушай образец (можно медленно), нажми «Сказать» и повтори, копируя ритм. ИИ проверит, всё ли понятно, и подскажет, какой звук поправить.</p>
      ${d.phrases.map((p, i) => `<div class="stack phrase"><div class="line">${sayLine(p.en)}<button class="btn btn-sm" data-act="say" data-text="${esc(p.en)}" data-slow="1">Медленно</button><span><b>${esc(p.en)}</b> <span class="muted">${esc(p.ru)}</span></span></div>
        ${voiceHtml(`${d.id}:say:${i}`, { kind: 'phrase', target: p.en, seconds: 10, label: 'Сказать', after })}</div>`).join('')}
      <h3>${esc(week.sound.title)}</h3><p class="small">${tx(week.sound.tip)}</p><div id="drill"></div>
      ${d.voa?.pron ? `<details data-video="${esc(d.voa.pron)}"><summary>Видео VOA: произношение</summary></details>` : ''}
      ${d.voa?.speaking ? `<details data-video="${esc(d.voa.speaking)}"><summary>Видео VOA: разговорная практика</summary></details>` : ''}
      <h3>${read.all ? 'Весь диалог за обе роли' : `Диалог за обе роли: первые ${read.lines.length} ${plural(read.lines.length, 'реплика', 'реплики', 'реплик')}`}</h3><p class="small muted">Прочитай ${read.all ? 'диалог целиком' : 'начало диалога'} — ИИ сравнит с текстом.</p>
      <details><summary>Текст для чтения</summary><div class="stack">${transcriptHtml(read.lines)}</div></details>
      ${voiceHtml(d.id + ':read', { kind: 'phrase', target: read.text, seconds: read.seconds, label: 'Записать диалог' })}
      ${doneButton(key)}`;
    $$('details[data-video]', el).forEach(det => det.addEventListener('toggle', () => {
      if (det.open && !det.querySelector('video')) det.insertAdjacentHTML('beforeend', `<video controls playsinline src="${esc(det.dataset.video)}"></video>`);
    }));
    drills.drill = { pairs: week.sound.pairs, round: 0, ok: 0 };
    paintDrill('drill');
    paintVoices(el);
  },
  formula(d, week, el, key) {
    const f = d.formula;
    el.innerHTML = `<div class="formula" aria-label="Формула">${formulaHtml(f.line)}</div>
      <div class="note">${f.rule.map(p => `<p>${md(p)}</p>`).join('')}</div>
      <div class="stack">${f.examples.map(([en, ru]) => `<div class="line">${sayLine(en.replace(/ · /g, '. '))}<span>${esc(en)} <span class="muted">— ${esc(ru)}</span></span></div>`).join('')}</div>
      <div class="trap"><span class="eyebrow">Так ошибаются русскоязычные</span><p><s>${esc(f.trap.bad)}</s></p><p><b>${esc(f.trap.good)}</b></p><p class="small">${md(f.trap.why)}</p></div>
      <h3>Слова встают на места</h3><div class="slots">${f.slots.map(([k, v]) => `<div class="slot-row"><span class="slot">${esc(k)}</span><span>${esc(v)}</span></div>`).join('')}</div>
      <p class="small muted">Прочитай примеры вслух — кнопка со звуком даёт образец. Потом слова и тренажёр.</p>${doneButton(key, 'Понятно, дальше')}`;
  },
  ladder(d, week, el, key) {
    el.innerHTML = `<p class="small muted">Четыре ступени: узнать → подставить → собрать → сказать самому. Чтобы формула засчиталась, нужно 80% верных. Кнопка «Подсказка» ведёт к нужному месту в правиле, но ответа не даёт.</p>
      <div class="stack" id="lad-${esc(key)}"></div><div class="stack" id="lad-sum-${esc(key)}"></div>`;
    painters[key] = () => paintLadder(key, d.ladder, coreData?.rungs || {});
    painters[key]();
  },
  sayit(d, week, el, key) {
    const after = () => { if (d.phrases.every((_, i) => voiceMeta(`${d.id}:say:${i}`)?.check)) markDone(key); };
    el.innerHTML = `<p class="small muted">Русская фраза — ты говоришь по-английски. Не получилось — открой образец, послушай и повтори. ИИ проверит.</p>
      ${d.phrases.map((p, i) => `<div class="stack phrase"><div class="line">${sayLine(p.en)}<button class="btn btn-sm" data-act="say" data-text="${esc(p.en)}" data-slow="1">Медленно</button><span><b>${esc(p.ru)}</b></span></div>
        <details><summary>Образец</summary><p><b>${esc(p.en)}</b></p></details>
        ${voiceHtml(`${d.id}:say:${i}`, { kind: 'phrase', target: p.en, seconds: 10, label: 'Сказать', after })}</div>`).join('')}
      ${doneButton(key)}`;
    paintVoices(el);
  },
  talk(d, week, el, key) { (d.talk.standup ? standupShell : talkShell)(el, key, d.talk, { boss: d.kind === 'boss', lvl: level() }); },
  write(d, week, el, key) { writeShell(el, key, d.writing, { boss: d.kind === 'boss', lvl: level() }); },
  final(d, week, el, key) {
    el.innerHTML = `<p>${tx(d.final)}</p><p class="small muted">Говори минуту без остановки — ИИ разберёт ошибки и покажет, как сказать лучше.</p>
      ${voiceHtml(d.id + ':diary', { kind: 'free', task: d.final, seconds: 60, label: 'Записать минуту', after: () => markDone(key) })}
      ${d.external && d.kind === 'light' ? `<div class="row"><a class="btn" href="${esc(d.external.url)}" target="_blank" rel="noopener">${esc(d.external.title)}</a></div>` : ''}
      ${d.kind === 'lesson' ? '<div class="chips" id="day-sum"></div>' : ''}
      ${doneButton(key, 'Занятие сделано')}`;
    paintVoices(el);
    if (d.kind === 'lesson') daySummary(d);
  },
  replay(d, week, el, key) {
    const lessons = week.days.filter(x => x.kind === 'lesson' && (d.replay.includes(x.voa?.n) || d.replay.includes(x.id)));
    el.innerHTML = `<p class="small muted">Без текста. После каждого диалога скажи по-английски одним предложением, о чём он.</p>
      ${lessons.map(x => x.voa?.audio ? `<div class="stack"><b>Урок ${x.voa.n} · ${esc(x.title)}</b><audio controls preload="none" src="${esc(x.voa.audio)}"></audio></div>`
        : `<div class="stack"><b>${esc(x.title)}</b><div class="row"><button class="btn btn-sm" data-act="playLines" data-day="${esc(x.id)}">${icon('play')} Прослушать диалог</button></div></div>`).join('')}
      <div class="row"><a class="btn" href="${esc(d.external.url)}" target="_blank" rel="noopener">${esc(d.external.title)}</a></div>${doneButton(key)}`;
  },
  quiz(d, week, el, key) {
    painters[key] = () => {
      const ans = rec(key).ans || {};
      el.innerHTML = d.questions.map((q, i) => choiceHtml(key, i, q, ans[i])).join('');
      if (d.questions.every((_, i) => ans[i] !== undefined) && !rec(key).done) markDone(key);
    };
    painters[key]();
  },
  fluency(d, week, el, key) {
    el.innerHTML = `<p>${tx(d.fluency.task)}</p><p class="small muted">Один и тот же рассказ три раза, каждый раз быстрее. После каждой попытки ИИ разберёт ошибки и посчитает слова в минуту.</p>
      ${d.fluency.seconds.map((s, i) => `<div class="stack phrase"><b>Попытка ${i + 1} · ${s} секунд</b>
        ${voiceHtml(`${d.id}:f${i}`, { kind: 'free', task: d.fluency.task, seconds: s, label: `Рассказать за ${s} секунд`, extra: ` data-fluency="${esc(key)}" data-i="${i}" data-total="${d.fluency.seconds.length}"` })}</div>`).join('')}
      <div class="row"><button class="btn btn-link" data-act="done" data-key="${esc(key)}">Всё рассказано вслух без записи</button></div>`;
    paintVoices(el);
  },
  bossListen(d, week, el, key) {
    const names = [...new Set(d.listening.lines.map(l => l[0]))];
    const who = line => { const at = d.listening.lines.find(l => l[1].includes(line)); return at ? names.indexOf(at[0]) % 2 : 0; };
    el.innerHTML = `<p class="small muted">Новый диалог без текста. Слушать можно сколько угодно, отвечать — один раз.</p>
      <div class="row"><button class="btn" data-act="playDialog">${icon('play')} Прослушать диалог</button><button class="btn btn-sm" data-act="playDialog" data-slow="1">Медленнее</button></div>
      <div class="stack" id="boss-listen"></div>`;
    painters[key] = () => {
      const r = rec(key), ans = r.ans || {};
      repaint(byId('boss-listen'), d.listening.questions.map((q, i) => choiceHtml(key, i, q, ans[i], false)).join('')
        + `<h3>Диктант</h3>${dictationHtml(key, d.listening.dictation, r.dict, { once: true, who })}`);
      if (d.listening.questions.every((_, i) => ans[i] !== undefined) && d.listening.dictation.every((_, i) => r.dict?.[i]) && !r.done) markDone(key);
    };
    painters[key]();
  },
  grade(d, week, el, key) {
    painters[key] = () => {
      const r = rec(key), ready = ['talk', 'write', 'listen'].every(s => rec(`${d.id}:${s}`).done);
      if (r.result) {
        const x = r.result;
        el.innerHTML = `<h2>${x.total} из 100</h2>
          <p>${x.total >= 80 ? 'Неделя пройдена: дальше.' : x.total >= 60 ? 'Можно дальше, а слабое — в повторения.' : 'Пройди неделю ещё раз.'}</p>
          <div class="chips"><span class="chip">Разговор ${x.speaking} из 40</span><span class="chip">Письмо ${x.writing} из 30</span><span class="chip">Аудирование ${x.listening} из 30</span></div>
          <p>${tx(x.feedback)}</p><p class="small"><b>Дальше:</b> ${tx(x.next_step)}</p>
          ${x.mistakes.map(fixHtml).join('')}
          <div class="row"><button class="btn btn-sm" data-act="retakeBoss">Пересдать</button></div>`;
      } else {
        el.innerHTML = ready ? `<p>Разговор, письмо и аудирование сделаны.</p>${`<div class="row"><button class="btn btn-main" data-act="gradeBoss">Сдать босса</button></div>`}`
          : '<p class="muted">Сначала разговор, письмо и аудирование.</p>';
      }
    };
    painters[key]();
  }
};

async function gradeBoss(button) {
  const { day: d, week } = ctx;
  const talk = rec(d.id + ':talk'), write = rec(d.id + ':write'), listen = rec(d.id + ':listen');
  const data = await ai('boss', {
    level: level(), goal: d.talk.goal, task: d.writing.task, text: (write.draft || '').slice(0, 3000),
    week_phrases: week.days.flatMap(x => x.phrases || []).map(p => p.en).join('\n').slice(0, 3000),
    history: (talk.log || []).slice(-60).map(({ who, text }) => ({ who, text: text.slice(0, 800) }))
  }, button);
  if (!data) return;
  const q = d.listening.questions, right = q.filter((x, i) => listen.ans?.[i] === x.a).length;
  const heard = d.listening.dictation.reduce((sum, line, i) => sum + align(line, listen.dict?.[i]?.typed || '').score, 0) / d.listening.dictation.length;
  const speaking = data.speaking_task + data.speaking_fluency + data.speaking_accuracy + data.speaking_phrases;
  const writing = data.writing_task + data.writing_accuracy + data.writing_coherence;
  const listening = Math.round(15 * right / q.length + 15 * heard);
  setRec(d.id + ':grade', { done: true, at: today(), result: { speaking, writing, listening, total: speaking + writing + listening, feedback: data.feedback, next_step: data.next_step, mistakes: data.mistakes } });
  data.mistakes.forEach(m => addError(m, d.id));
  painters[d.id + ':grade']();
  paintProgress();
}

/* итог дня: слова, грамматика, понятность фраз */
async function daySummary(d) {
  const b = await wordBank().catch(() => null), el = byId('day-sum');
  if (!el) return;
  const pack = b?.packs.find(p => p.day === d.id), scores = d.phrases.map((_, i) => voiceMeta(`${d.id}:say:${i}`)?.check?.score).filter(x => x !== undefined);
  const chips = [
    pack ? `Слова дня: ${pack.ids.filter(id => (state.words[id]?.ok || 0) > 0).length} из ${pack.ids.length}` : '',
    d.grammar && rec(d.id + ':grammar').done ? `Грамматика: ${gramRight(d.id + ':grammar', d.grammar.tasks)} из ${d.grammar.tasks.length}` : '',
    scores.length ? `Понятность фраз: ${Math.round(scores.reduce((a, x) => a + x, 0) / scores.length)}%` : ''
  ].filter(Boolean);
  el.innerHTML = chips.map(t => `<span class="chip">${t}</span>`).join('');
}

/* ---------- игра «Слова» ---------- */
const GAPS = [0, 1, 2, 4, 8, 16]; // через сколько дней слово возвращается на ступенях 1–5
const GOAL = 100; // очков в день
// очки дня против цели: «40 из 100 очков», а с выполненной целью — «490 очков · цель 100 ✓» (а не «490 из 100»)
const goalText = xp => xp >= GOAL ? `${xp} ${plural(xp, 'очко', 'очка', 'очков')} · цель ${GOAL} ✓` : `${xp} из ${GOAL} очков`;
let bank = null, game = null, beeper = null;
async function wordBank() {
  if (bank) return bank;
  const data = await content('words'), all = new Map();
  const packs = data.packs.map(p => ({ ...p, ids: p.words.map(([en, ru, ex, exru]) => {
    const id = 'w' + hash(en.toLowerCase());
    all.set(id, { id, en, ru, ex, exru, pack: p.id, lesson: !!p.day });
    return id;
  }) }));
  return (bank = { packs, all });
}
const wstat = id => state.words[id] || { m: 0 };
const isDue = id => { const w = wstat(id); return w.m > 0 && (w.due || '') <= today(); };
/* новые слова игры за сегодня; слова уроков сюда не входят — их даёт занятие, а не игра */
const newToday = () => Object.entries(state.words).filter(([id, w]) => w.first === today() && !bank?.all.get(id)?.lesson).length;
/* варианты ответа не должны совпадать по смыслу: «thanks» и «thank you» — оба «спасибо» */
const meaning = ru => ru.replace(/\([^)]*\)/g, '').split(/[;,]/).map(x => x.trim().toLowerCase()).filter(Boolean);
const clash = (a, b) => a.en.toLowerCase() === b.en.toLowerCase() || meaning(a.ru).some(x => meaning(b.ru).includes(x));
function distractors(b, w, n = 3) {
  const own = shuffleArr(b.packs.find(p => p.id === w.pack).ids.map(id => b.all.get(id))), rest = shuffleArr([...b.all.values()]), out = [];
  for (const x of [...own, ...rest]) { // сначала из того же набора: похожие по теме варианты труднее
    if (out.length >= n) break;
    if (x.id !== w.id && !clash(x, w) && !out.some(y => y.id === x.id || clash(x, y))) out.push(x);
  }
  return out;
}
const dots = id => { const m = wstat(id).m || 0; return `<span class="dots" title="Ступень ${m} из 5" aria-label="ступень ${m} из 5">${'●'.repeat(m)}${'○'.repeat(5 - m)}</span>`; };
const wordLine = w => `<div class="line">${sayLine(w.en)}<span class="spacer">${esc(w.en)} <span class="muted">— ${esc(w.ru)}</span></span>${dots(w.id)}</div>`;
function beep(ok) {
  if (state.game.set.sound === false) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    beeper ||= new AC();
    const o = beeper.createOscillator(), g = beeper.createGain(), t = beeper.currentTime;
    o.type = 'sine';
    o.frequency.setValueAtTime(ok ? 660 : 220, t);
    if (ok) o.frequency.setValueAtTime(880, t + 0.08);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    o.connect(g).connect(beeper.destination);
    o.start(t); o.stop(t + 0.26);
  } catch (e) { /* без звука */ }
}
function addXp(n) {
  const d = today(), before = state.game.xp[d] || 0;
  state.game.xp[d] = before + n;
  save();
  if (before < GOAL && before + n >= GOAL) toast(`Цель дня — ${GOAL} очков — выполнена!`);
}
/* ступени 0–5: верный ответ поднимает на ступень, только если слову пора (повтор в тот же день не считается) */
function rateWord(id, ok, knew) {
  const w = wstat(id), m0 = w.m || 0, due = !m0 || (w.due || '') <= today();
  const m = !ok ? Math.max(1, m0 - 1) : knew ? Math.max(3, m0) : due ? Math.min(5, m0 + 1) : m0;
  state.words[id] = { m, due: !ok ? today() : knew || due ? addDays(today(), GAPS[m]) : w.due, ok: (w.ok || 0) + (ok ? 1 : 0),
    bad: (w.bad || 0) + (ok ? 0 : 1), first: w.first || today(), upd: Date.now() };
  save();
}
const LETTERS = /^[a-z]{3,12}$/i;
function taskType(w) {
  const m = wstat(w.id).m || 0;
  if (m === 0) return 'meet';
  if (m === 1) return pickOne(['pick-ru', 'pick-en']);
  if (m === 2) return 'listen';
  if (m === 3) return LETTERS.test(w.en) ? 'build' : 'listen';
  if (m === 4) return 'type';
  return canListen() ? pickOne(['say', 'type', 'listen']) : pickOne(['type', 'listen', 'pick-en']);
}
function makeTask(b, id, type) {
  const w = b.all.get(id), t = { id, type: type || taskType(w) };
  if (['meet', 'pick-ru', 'pick-en', 'listen'].includes(t.type)) t.opts = shuffleArr([w, ...distractors(b, w)]).map(x => x.id);
  if (t.type === 'build') {
    const extra = shuffleArr('eatoinsrhl'.split('').filter(c => !w.en.toLowerCase().includes(c))).slice(0, 2);
    t.letters = shuffleArr([...w.en.toLowerCase(), ...extra]);
  }
  return t;
}
async function startGame({ mode = 'learn', pack = null, step = null, more = 0 } = {}) {
  const b = await wordBank();
  if (game?.timer) clearInterval(game.timer);
  if (mode === 'blitz') { startBlitz(b); return; }
  if (mode === 'pairs') { startPairs(b); return; }
  let ids;
  if (mode === 'lesson' || mode === 'pack') {
    const p = b.packs.find(x => x.id === pack);
    if (!p) return;
    const todo = p.ids.filter(id => !(wstat(id).ok > 0));
    ids = mode === 'lesson' ? (todo.length ? todo : shuffleArr(p.ids).slice(0, 8))
      : [...shuffleArr(p.ids.filter(isDue)), ...p.ids.filter(id => !wstat(id).m)].slice(0, 10);
    if (!ids.length) ids = shuffleArr(p.ids).slice(0, 8); // в наборе всё выучено: просто тренировка
  } else {
    const due = shuffleArr([...b.all.keys()].filter(isDue)).slice(0, 10);
    const quota = Math.max(0, state.game.set.daily - newToday()) + more;
    const fresh = b.packs.flatMap(p => p.ids).filter(id => !wstat(id).m).slice(0, Math.min(more || 5, quota));
    ids = [...due, ...fresh];
  }
  game = { mode, pack, step, b, queue: ids.map(id => makeTask(b, id)), i: 0, right: 0, wrong: 0, combo: 0, bestCombo: 0, xp: 0, gain: 0,
    fresh: new Set(), answered: null, built: [], over: !ids.length };
  paintGame();
  sayTask();
}
function sayTask() {
  const g = game, t = g?.queue?.[g.i];
  if (t && !g.over && ['meet', 'listen'].includes(t.type)) say(g.b.all.get(t.id).en);
}
function answerGame(ok) {
  const g = game, t = g?.queue[g.i];
  if (!t || g.answered) return;
  g.answered = { ok, pick: g.pick };
  const first = !(wstat(t.id).m > 0);
  if (first) g.fresh.add(t.id);
  rateWord(t.id, ok, ok && first && t.type === 'meet');
  if (ok) {
    g.right++; g.combo++; g.bestCombo = Math.max(g.bestCombo, g.combo);
    g.gain = 10 + (g.combo >= 6 ? 10 : g.combo >= 3 ? 5 : 0);
    g.xp += g.gain; addXp(g.gain);
  } else {
    g.wrong++; g.combo = 0; g.gain = 0;
    g.queue.splice(Math.min(g.queue.length, g.i + 3), 0, makeTask(g.b, t.id, 'pick-ru')); // ещё раз через пару заданий
  }
  beep(ok);
  paintGame();
  const at = g.i;
  if (ok) setTimeout(() => { if (game === g && g.i === at && g.answered) nextGame(); }, 900);
}
function nextGame() {
  const g = game;
  if (!g || g.over || g.mode === 'pairs') return;
  g.i++; g.answered = null; g.built = []; g.heard = ''; g.typed = ''; g.note = ''; g.pick = undefined;
  if (g.i >= g.queue.length) {
    g.over = true;
    if (g.step) painters[g.step]?.();
  }
  paintGame();
  sayTask();
}
function pickGame(k) {
  const g = game, t = g?.queue?.[g.i];
  if (!t?.opts || g.answered || g.over) return;
  g.pick = k;
  if (g.mode === 'blitz') blitzAnswer(t.opts[k] === t.id);
  else answerGame(t.opts[k] === t.id);
}
function typeGame() {
  const g = game, t = g?.queue[g.i], input = byId('g-in');
  if (!t || g.answered || !input || !input.value.trim()) return;
  const w = g.b.all.get(t.id), a = normEn(input.value), want = normEn(w.en);
  const ok = a === want || (want.length >= 5 && editDistance(a, want) <= 1);
  g.typed = input.value.trim();
  g.note = ok && a !== want ? 'Засчитано, но в написании опечатка.' : '';
  answerGame(ok);
}
function speakGame() {
  const g = game, t = g?.queue[g.i];
  if (!t || g.answered || !SR) return;
  if (g.rec) { try { g.rec.stop(); } catch (e) { /* уже остановлено */ } return; }
  quiet(); // микрофону — обычный режим звука (см. loud)
  const w = g.b.all.get(t.id), r = new SR();
  let got = null;
  r.lang = 'en-US'; r.interimResults = false; r.maxAlternatives = 5;
  r.onresult = e => { got = [...e.results[0]].map(x => x.transcript); };
  r.onerror = e => { if (MIC_ERRORS[e.error]) toast(MIC_ERRORS[e.error] + (srRefused(e.error) ? ' ' + KEYBOARD : '')); };
  r.onend = () => {
    g.rec = null;
    if (game !== g || g.answered) return;
    if (!got) { paintGame(); return; } // ничего не расслышано — можно ещё раз
    const want = ` ${normEn(w.en)} `;
    g.heard = got[0];
    answerGame(got.some(x => ` ${normEn(x)} `.includes(want)));
  };
  g.rec = r;
  try { r.start(); } catch (e) { g.rec = null; toast(KEYBOARD); return; }
  paintGame();
}
/* блиц: 60 секунд, только уже знакомые слова, ступени не меняются */
function startBlitz(b) {
  const pool = [...b.all.values()].filter(w => wstat(w.id).m >= 1);
  game = { mode: 'blitz', b, pool, queue: [], i: 0, right: 0, wrong: 0, combo: 0, bestCombo: 0, xp: 0, answered: null, started: false, over: false, empty: pool.length < 8 };
  paintGame();
}
function blitzTask(g) {
  const w = pickOne(g.pool);
  return { id: w.id, type: pickOne(['pick-ru', 'pick-en']), opts: shuffleArr([w, ...distractors(g.b, w)]).map(x => x.id) };
}
function blitzGo() {
  const g = game;
  if (!g || g.mode !== 'blitz' || g.started) return;
  g.started = true; g.ends = Date.now() + 60000; g.queue = [blitzTask(g)]; g.i = 0;
  g.timer = setInterval(() => {
    if (game !== g) { clearInterval(g.timer); return; }
    const left = Math.max(0, Math.ceil((g.ends - Date.now()) / 1000)), clock = byId('g-clock');
    if (clock) clock.textContent = left + ' с';
    if (left <= 0) blitzEnd();
  }, 200);
  paintGame();
}
function blitzAnswer(ok) {
  const g = game;
  if (g.answered || g.over) return;
  g.answered = { ok, pick: g.pick };
  if (ok) { g.right++; g.combo++; g.bestCombo = Math.max(g.bestCombo, g.combo); g.xp += 2; } else { g.wrong++; g.combo = 0; }
  beep(ok);
  paintGame();
  setTimeout(() => { if (game !== g || g.over) return; g.queue.push(blitzTask(g)); g.i++; g.answered = null; g.pick = undefined; paintGame(); }, ok ? 250 : 900);
}
function blitzEnd() {
  const g = game;
  clearInterval(g.timer);
  g.over = true;
  if (g.xp) addXp(g.xp);
  if (g.right > (state.game.best.blitz || 0)) { state.game.best = { ...state.game.best, blitz: g.right }; g.record = true; save(); }
  paintGame();
}
/* пары: 6 знакомых слов и их переводы, на время; ошибка — плюс 3 секунды */
function startPairs(b) {
  const set = [];
  for (const w of shuffleArr([...b.all.values()].filter(x => wstat(x.id).m >= 1))) { if (set.length >= 6) break; if (!set.some(x => clash(x, w))) set.push(w); }
  game = { mode: 'pairs', b, words: set, left: shuffleArr(set.map(w => w.id)), right: shuffleArr(set.map(w => w.id)), sel: null, done: new Set(), miss: 0,
    wrongPair: null, started: Date.now(), over: false, empty: set.length < 6 };
  paintGame();
}
function tapPair(side, id) {
  const g = game;
  if (!g || g.mode !== 'pairs' || g.over || g.done.has(id)) return;
  if (!g.sel || g.sel.side === side) { g.sel = { side, id }; paintGame(); return; }
  if (g.sel.id === id) {
    g.done.add(id); g.sel = null; beep(true);
    if (g.done.size === g.words.length) {
      g.over = true; g.secs = Math.round((Date.now() - g.started) / 1000) + 3 * g.miss;
      addXp(20);
      if (!state.game.best.pairs || g.secs < state.game.best.pairs) { state.game.best = { ...state.game.best, pairs: g.secs }; g.record = true; save(); }
    }
    paintGame();
    return;
  }
  g.miss++; g.wrongPair = [g.sel.side + g.sel.id, side + id]; g.sel = null; beep(false);
  paintGame();
  setTimeout(() => { if (game === g) { g.wrongPair = null; paintGame(); } }, 500);
}
function pairsHtml(g) {
  if (g.empty) return `<div class="game-card"><p>Для «пар» нужно 6 слов, которые ты уже встречал в игре.</p><a class="btn btn-main" href="#play">Играть обычный раунд</a></div>`;
  if (g.over) return `<div class="game-card good"><span class="eyebrow">Все пары собраны</span><div class="big">${g.secs} с</div>
    <p class="small muted">С учётом ошибок: ${g.miss} × 3 с. ${g.record ? 'Новый рекорд!' : `Рекорд — ${state.game.best.pairs} с.`} +20 очков.</p>
    <div class="row"><button class="btn btn-main" data-act="gAgain">Ещё раз</button><a class="btn" href="#words">Все слова</a></div></div>`;
  const cell = (side, id) => {
    const w = g.b.all.get(id), cls = g.done.has(id) ? 'gone' : g.sel?.id === id && g.sel.side === side ? 'sel' : g.wrongPair?.includes(side + id) ? 'wrong' : '';
    return `<button class="g-opt ${cls}" data-act="gPair" data-side="${side}" data-id="${id}"${g.done.has(id) ? ' disabled' : ''}>${esc(side === 'en' ? w.en : w.ru)}</button>`;
  };
  return `<p class="small muted">Соедини слово и перевод: нажми на одно, потом на другое.</p>
    <div class="pairs"><div class="col">${g.left.map(id => cell('en', id)).join('')}</div><div class="col">${g.right.map(id => cell('ru', id)).join('')}</div></div>`;
}
function taskHtml(g, t, w, a) {
  const sayBtn = text => `<button class="say" data-act="say" data-text="${esc(text)}" aria-label="Прослушать">${icon('sound')}</button>`;
  const opts = show => `<div class="g-opts">${t.opts.map((id, k) => `<button class="g-opt ${a ? (id === t.id ? 'right' : a.pick === k ? 'wrong' : '') : ''}" data-act="gPick" data-k="${k}"${a ? ' disabled' : ''}><span class="k">${k + 1}</span><span>${esc(show(g.b.all.get(id)))}</span></button>`).join('')}</div>`;
  const ru = x => x.ru, en = x => x.en;
  switch (t.type) {
    case 'meet': return `<span class="eyebrow">Знаешь это слово?</span><div class="big">${esc(w.en)} ${sayBtn(w.en)}</div>${opts(ru)}${a ? '' : '<button class="btn btn-link" data-act="gDontKnow">Не знаю</button>'}`;
    case 'pick-ru': return `<span class="eyebrow">Выбери перевод</span><div class="big">${esc(w.en)} ${g.mode === 'blitz' ? '' : sayBtn(w.en)}</div>${opts(ru)}`;
    case 'pick-en': return `<span class="eyebrow">Как по-английски?</span><div class="big">${esc(w.ru)}</div>${opts(en)}`;
    case 'listen': return `<span class="eyebrow">Что прозвучало?</span><button class="say say-big" data-act="say" data-text="${esc(w.en)}" aria-label="Прослушать ещё раз">${icon('sound')}</button>${opts(en)}`;
    case 'build': {
      const n = w.en.length;
      return `<span class="eyebrow">Собери слово</span><div class="big">${esc(w.ru)} ${sayBtn(w.en)}</div>
        <div class="built">${g.built.map((k, i) => `<button class="tile-w" data-act="gUntile" data-n="${i}"${a ? ' disabled' : ''}>${esc(t.letters[k])}</button>`).join('') || `<span class="small muted">${n} ${plural(n, 'буква', 'буквы', 'букв')}</span>`}</div>
        ${a ? '' : `<div class="tiles">${t.letters.map((c, k) => g.built.includes(k) ? '' : `<button class="tile-w" data-act="gTile" data-k="${k}">${esc(c)}</button>`).join('')}</div>`}`;
    }
    case 'type': return `<span class="eyebrow">Напиши по-английски</span><div class="big">${esc(w.ru)} ${sayBtn(w.en)}</div>
      ${a ? `<p class="diff"><span class="${a.ok ? 'ok' : 'miss'}">${esc(g.typed || '')}</span></p>` : `<div class="dict-line g-type"><input type="text" id="g-in" data-enter="gCheck" lang="en" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Слово по-английски"><button class="btn btn-sm btn-main" data-act="gCheck">Проверить</button></div>`}`;
    default: return `<span class="eyebrow">Скажи по-английски</span><div class="big">${esc(w.ru)}</div>
      ${a ? (g.heard ? `<p class="small">Распознано: «${esc(g.heard)}»</p>` : '') : `<div class="row"><button class="btn btn-main${g.rec ? ' rec' : ''}" data-act="gSpeak">${icon(g.rec ? 'stop' : 'mic')} ${g.rec ? 'Слушаю…' : 'Сказать'}</button><button class="btn btn-link" data-act="gNoMic">Сейчас не могу говорить</button></div>`}`;
  }
}
function paintGame() {
  const el = byId('game'), g = game;
  if (!el || !g) return;
  if (g.mode === 'pairs') { el.innerHTML = pairsHtml(g); return; }
  if (g.mode === 'blitz' && (g.empty || !g.started || g.over)) {
    el.innerHTML = g.empty ? `<div class="game-card"><p>Для блица нужно 8 слов, которые ты уже встречал в игре.</p><a class="btn btn-main" href="#play">Играть обычный раунд</a></div>`
      : !g.started ? `<div class="game-card"><span class="eyebrow">Блиц</span><p>60 секунд: выбирай перевод как можно быстрее. Ошибка не отнимает очки, только серию.${state.game.best.blitz ? ` Рекорд — ${state.game.best.blitz}.` : ''}</p><button class="btn btn-main btn-big" data-act="gBlitzGo">Старт</button></div>`
      : `<div class="game-card good"><span class="eyebrow">Время!</span><div class="big">${g.right} ${plural(g.right, 'ответ', 'ответа', 'ответов')}</div>
         <p class="small muted">${g.record ? 'Новый рекорд!' : `Рекорд — ${state.game.best.blitz || g.right}.`} Ошибок: ${g.wrong}. +${g.xp} очков.</p>
         <div class="row"><button class="btn btn-main" data-act="gAgain">Ещё раз</button><a class="btn" href="#words">Все слова</a></div></div>`;
    return;
  }
  if (g.over) {
    el.innerHTML = !g.queue.length
      ? `<div class="game-card"><span class="eyebrow">На сегодня всё</span><p>${g.mode === 'learn' ? `Повторять нечего, а новых слов сегодня уже ${newToday()} из ${state.game.set.daily}.` : 'Здесь пока нечего повторять.'}</p>
         <div class="row"><button class="btn btn-main" data-act="gMore">Ещё 5 новых слов</button><a class="btn" href="#blitz">Блиц</a><a class="btn" href="#pairs">Пары</a></div></div>`
      : `<div class="game-card good"><span class="eyebrow">Раунд окончен</span><div class="big">+${g.xp} очков</div>
         <div class="chips"><span class="chip">Верно ${g.right} из ${g.right + g.wrong}</span><span class="chip">Новых слов: ${g.fresh.size}</span><span class="chip">Лучшая серия: ${g.bestCombo}</span><span class="chip">Сегодня ${goalText(state.game.xp[today()] || 0)}</span></div>
         <div class="row"><button class="btn btn-main" data-act="gAgain">${g.mode === 'lesson' ? 'Ещё раз' : 'Ещё раунд'}</button>${g.mode === 'lesson' ? '' : '<a class="btn" href="#words">Все слова</a>'}</div></div>`;
    return;
  }
  const t = g.queue[g.i], w = g.b.all.get(t.id), a = g.answered;
  const top = g.mode === 'blitz'
    ? `<div class="game-top"><span class="badge now" id="g-clock">${Math.max(0, Math.ceil((g.ends - Date.now()) / 1000))} с</span><span class="spacer"></span>${g.combo >= 3 ? `<span class="badge now">${icon('flame')} ${g.combo}</span>` : ''}<span class="badge">${g.right}</span></div>`
    : `<div class="game-top"><div class="meter g-progress"><span style="width:${Math.round(g.i / g.queue.length * 100)}%"></span></div>${g.combo >= 3 ? `<span class="badge now">${icon('flame')} ${g.combo}</span>` : ''}<span class="badge">${g.xp} очков</span></div>`;
  const fb = !a ? '' : a.ok ? `<div class="g-fb ok">Верно!${g.mode === 'blitz' ? '' : ` +${g.gain}${g.combo >= 3 ? ` · серия ${g.combo}` : ''}`}${g.note ? `<br><span class="small">${esc(g.note)}</span>` : ''}</div>`
    : `<div class="g-fb bad"><div class="line"><button class="say" data-act="say" data-text="${esc(w.en)}" aria-label="Прослушать">${icon('sound')}</button><span><b>${esc(w.en)}</b> — ${esc(w.ru)}<br><span class="small">${esc(w.ex)} — ${esc(w.exru)}</span></span></div></div>
       ${g.mode === 'blitz' ? '' : '<div class="row"><button class="btn btn-main" data-act="gNext">Дальше</button><span class="small muted">или Enter</span></div>'}`;
  el.innerHTML = `<div class="game">${top}<div class="game-card${a ? (a.ok ? ' good' : ' bad') : ''}">${taskHtml(g, t, w, a)}</div>${fb}</div>`;
  if (t.type === 'type' && !a) byId('g-in')?.focus({ preventScroll: true });
}

/* ---------- сценарии второго часа: поездка и работа ---------- */
const PRACTICE = {
  airport: { group: 'Поездка', title: 'Регистрация на рейс', turns: 8, goal: 'Зарегистрируйся на рейс: паспорт, куда летишь, багаж, место у окна.',
    role: 'You are a check-in agent at an airport. Check the passenger in: ask for the passport, the destination, bags, and window or aisle seat. Speak simply.',
    opening: 'Good morning! May I see your passport, please?', opening_ru: 'Доброе утро! Можно ваш паспорт?', hints: ['Here you are.', "I'm flying to …", 'I have one bag.', 'Can I have a window seat?', 'Thank you!'] },
  hotel: { group: 'Поездка', title: 'Заселение в отель', turns: 8, goal: 'Заселись: назови имя, спроси про завтрак и пароль Wi-Fi.',
    role: 'You are a hotel receptionist. Check the guest in: ask their name and how many nights, give a room number. Answer questions about breakfast and Wi-Fi.',
    opening: 'Hello, welcome! Do you have a reservation?', opening_ru: 'Здравствуйте! У вас есть бронь?', hints: ['Yes, I have a reservation.', 'My name is …', 'What time is breakfast?', "What's the Wi-Fi password?", 'Thank you!'] },
  cafe: { group: 'Поездка', title: 'Заказ в кафе', turns: 8, goal: 'Закажи еду и напиток, спроси цену и попроси счёт.',
    role: 'You are a waiter in a small cafe. Take the order, offer one extra thing, say the price when asked, bring the check.',
    opening: 'Hi there! What can I get you?', opening_ru: 'Здравствуйте! Что вам принести?', hints: ['Can I have a …, please?', 'How much is it?', 'No, thank you.', 'Can I get the check?', 'Here you are.'] },
  directions: { group: 'Поездка', title: 'Как пройти', turns: 6, goal: 'Спроси дорогу до метро и переспроси, если непонятно.',
    role: 'You are a person on the street. The student asks the way to the subway station. Give very simple directions: go straight, turn left, it is on the right.',
    opening: 'Hi! You look a little lost. Can I help you?', opening_ru: 'Привет! Вы, кажется, заблудились. Помочь?', hints: ['Excuse me, where is the subway?', 'Is it far?', 'Can you say that again, please?', 'Left or right?', 'Thanks a lot!'] },
  team: { group: 'Работа', title: 'Первый день в команде', turns: 8, goal: 'Представься команде: имя, чем занимаешься, что умеешь.',
    role: "You are Alex, a friendly team lead at a small IT company. It is the student's first day. Ask their name, where they are from, what they can do and what they are learning.",
    opening: "Hi! Welcome to the team. I'm Alex. Tell me about yourself!", opening_ru: 'Привет! Добро пожаловать в команду. Я Алекс. Расскажи о себе!', hints: ['Hi, Alex!', 'My name is …', "I'm a student.", "I'm learning Python.", 'Nice to meet you!'] },
  standup: { group: 'Работа', title: 'Стендап по Python-курсу', turns: 8, standup: true,
    goal: 'Тимлид знает твои последние занятия Python-курса (из журнала). Расскажи, что сделал, что будешь делать сегодня и что мешает.',
    role: 'You are Sam, a friendly team lead running a short daily stand-up.',
    opening: 'Good morning! What did you work on yesterday?', opening_ru: 'Доброе утро! Над чем ты вчера работал?', hints: ['Yesterday I worked on …', 'I finished …', "Today I'm going to …", "I'm stuck on …", 'No blockers.'] }
};
/* Стендап по Python-курсу: последние записи журнала Python-курса (что сделано, что мешало) — в сценарий разговора.
   Журнал берётся из записей Python-курса (/api/state) только для этого разговора и никуда не сохраняется. */
async function pythonJournal() {
  if (!REMOTE) return [];
  const r = await api('/api/state'), days = r.ok ? r.data?.state?.days : null;
  return Object.entries(days || {}).filter(([k, v]) => /^w\d+d\d$/.test(k) && v && typeof v === 'object' && (v.outcome || v.error || Number(v.minutes) > 0))
    .map(([k, v]) => { const [, n, d] = k.match(/^w(\d+)d(\d)$/); return { week: +n, day: +d, date: String(v.date || ''), minutes: Number(v.minutes) || 0,
      outcome: String(v.outcome || '').replace(/\s+/g, ' ').slice(0, 260), error: String(v.error || '').replace(/\s+/g, ' ').slice(0, 160), done: !!v.completed }; })
    .sort((a, b) => b.date.localeCompare(a.date) || b.week - a.week || b.day - a.day).slice(0, 3);
}
function standupRole(base, logs) {
  const rules = ' It is a daily stand-up with a junior backend developer who is learning Python. Ask one question at a time: what they did yesterday, what they are going to do today, and whether anything is blocking them; then ask one follow-up question about a concrete detail from their work. Short, simple sentences (A2–B1). Do not correct their English during the stand-up.';
  if (!logs.length) return base + rules + ' You do not know their recent work yet: ask them to tell you about it.';
  const facts = logs.map(l => `- ${l.date || 'recently'}: Python course week ${l.week}, day ${l.day}${l.minutes ? `, ${l.minutes} min` : ''}${l.done ? ', finished' : ', not finished'}. Result: ${l.outcome || 'not written'}${l.error ? `. Problem: ${l.error}` : ''}`).join('\n');
  return (base + rules + ' Their study journal (it is in Russian: use only the facts, speak English, never quote it):\n' + facts).slice(0, 1990);
}
const journalNote = logs => logs.length ? `<p class="small muted">Тимлид знает: ${logs.map(l => `неделя ${l.week}, день ${l.day}${l.date ? ` (${fmtDay(l.date)})` : ''}`).join('; ')} — из журнала Python-курса.</p>`
  : '<p class="small muted">В журнале Python-курса пока нет записей — тимлид попросит рассказать самому.</p>';
/* разговор со стендапом (сценарий второго часа или разговор урока с полем standup): сначала журнал, потом чат */
async function standupShell(el, key, talk, opts) {
  el.innerHTML = '<p class="small muted">Загружаю журнал Python-курса…</p>';
  const logs = await pythonJournal().catch(() => []);
  if (!el.isConnected) return;
  talkShell(el, key, { ...talk, role: standupRole(talk.role, logs) }, opts);
  el.insertAdjacentHTML('afterbegin', journalNote(logs));
}

/* ---------- страницы ---------- */
const TABS = [['today', 'Сегодня', 'tent'], ['core', 'Основа', 'book'], ['map', 'Карта', 'map'], ['words', 'Слова', 'bolt'], ['cards', 'Карточки', 'recall'], ['progress', 'Прогресс', 'chart']];
function drawTabs(route) {
  const r = /^(play|blitz|pairs|pack-)/.test(route) ? 'words' : route === 'program' ? 'map' : /^c\d+$/.test(route) ? 'core' : route;
  const current = TABS.some(t => t[0] === r) ? r : 'today';
  const html = TABS.map(([id, name, ic]) => `<a class="tab" href="#${id}"${current === id ? ' aria-current="page"' : ''} aria-label="${name}">${icon(ic)}<span>${name}</span></a>`).join('');
  byId('tabs').innerHTML = html;
  byId('dock').innerHTML = html;
}
const crumbs = (href, text) => `<div class="crumbs"><a href="${href}">${icon('left')} ${text}</a></div>`;
const stepsBar = d => `<div class="steps-bar">${REQUIRED[d.kind].map(s => `<a class="${rec(`${d.id}:${s}`).done ? 'done' : ''}" href="#${d.id}" aria-label="${STEP[s][0]}"></a>`).join('')}</div>`;

async function viewToday(main, token) {
  const at = whereAmI(await getProgram()), n = at.week?.n;
  const week = n ? await loadWeek(n) : null;
  if (token !== view) return;
  const placed = ['efset', 'writing', 'vocab'].some(k => rec('w0:' + k).done);
  const started = Object.keys(state.steps).some(k => /^w[1-9]\d*d\d:/.test(k));
  const next = at.day && week ? week.days.find(d => d.id === at.day.id) : null, due = dueCards().length, minutes = state.time[today()] || 0;
  const num = next ? week.days.indexOf(next) + 1 : 0, xp = state.game.xp[today()] || 0, retake = next?.kind === 'boss' && dayDone(next);
  // темп: новое занятие — одно в календарный день; следующий можно открыть, но «Сегодня» советует отдохнуть
  const rested = next && !doneSteps(next) && lessonOn(today());
  const after = at.last?.n || 0; // все собранные недели закрыты: дальше — следующая, когда её соберу
  const core = await getCore().catch(() => null), cnext = core ? coreNext(core) : null;
  if (token !== view) return;
  main.innerHTML = `<div class="head">${crumbs('./#courses', 'Мои курсы')}<h1>English</h1>
      <p class="lead">Сегодня <b class="clock" id="clock">${minutes}</b>&nbsp;мин. Цель дня — ${streakGoal()}: этого хватает, чтобы огонёк горел.</p></div>
    ${core ? `<section class="tile core-tile"><span class="eyebrow now">Основа${cnext ? ` · формула ${cnext.n} из ${core.lessons.length}` : ''}</span>
      ${cnext ? `<h2>${esc(cnext.title)}</h2><p class="muted">${esc(cnext.ru)}</p>${stepsBar(cnext)}
      <p class="small muted">${REQUIRED.core.map(s => `${rec(`${cnext.id}:${s}`).done ? '✓ ' : ''}${STEP[s][0]}`).join(' · ')}</p>
      <div class="row"><a class="btn btn-main" href="#${cnext.id}">${doneSteps(cnext) ? 'Продолжить' : 'Начать'}</a><a class="btn" href="#core">Все формулы</a></div>`
      : `<h2>Формулы пройдены</h2><p class="muted">Новые появятся, когда будут собраны. Пока — карточки, игра в слова и недели ниже.</p><div class="row"><a class="btn" href="#core">Все формулы</a></div>`}</section>` : ''}
    ${!placed && !started ? `<section class="tile"><span class="eyebrow now">Начни отсюда</span><h2>Неделя 0 · Точка отсчёта</h2>
      <p>Тест, три записи голоса, короткий текст и 40 слов. Так будет видно, откуда начинаешь и насколько вырастешь.</p>
      <div class="row"><a class="btn btn-main" href="#start">Замерить уровень</a><a class="btn" href="#w1d1">Сразу к неделе 1</a></div></section>` : ''}
    <div class="grid-2">${rested ? `<section class="tile"><span class="eyebrow">Занятие дня сделано</span><h2>Завтра: неделя ${n}, день ${num} · ${esc(next.title)}</h2>
      <p class="muted">Новое лучше ложится после сна. Сегодня — игра в слова, карточки и второй час.</p>
      <div class="row"><a class="btn btn-main" href="#play">${icon('bolt')} Играть в слова</a><a class="btn btn-link" href="#${next.id}">Всё равно открыть день ${num}</a></div></section>`
      : next ? `<section class="tile"><span class="eyebrow${placed || started ? ' now' : ''}">Неделя ${n} · день ${num} · ${KIND[next.kind]}</span><h2>${esc(next.title)}</h2>
      <p class="muted">${retake ? `Босс сдан на ${bossScore(week)} из 100 — нужно от 60. Пересдай, и откроется следующая неделя.` : esc(next.ru)}</p>${stepsBar(next)}
      <p class="small muted">${REQUIRED[next.kind].map(s => `${rec(`${next.id}:${s}`).done ? '✓ ' : ''}${STEP[s][0]}`).join(' · ')}</p>
      <div class="row"><a class="btn ${placed || started ? 'btn-main' : ''}" href="#${next.id}">${retake ? 'Пересдать босса' : doneSteps(next) ? 'Продолжить' : 'Начать'}</a><a class="btn" href="#week${n}">Вся неделя</a></div></section>`
      : after >= 32 ? `<section class="tile"><span class="eyebrow">32 недели пройдены</span><h2>Курс пройден</h2><p>Дальше — план к B2 из недели 32, карточки и разговоры второго часа.</p></section>`
      : `<section class="tile"><span class="eyebrow">Неделя ${after} пройдена</span><h2>Дальше — неделя ${after + 1}</h2><p>Она появится на сайте, когда будет собрана. Пока — карточки и сценарии ниже.</p></section>`}
      <section class="tile streak-tile" id="streak-tile">${streakTileHtml(streakState())}</section></div>
    ${thenNowDue() ? `<div class="note">${icon('mic')} <b>Новый месяц — «Тогда и сейчас».</b> Ответь голосом на те же три вопроса, что на неделе 0, и послушай, как изменилась речь. <a href="#progress">В «Прогресс»</a></div>` : ''}
    <div class="grid-2"><section class="tile"><div class="row"><h2>Слова</h2><span class="spacer"></span><span class="badge ${xp >= GOAL ? 'ok' : 'now'}">${goalText(xp)}</span></div>
      <div class="meter"><span style="width:${Math.min(100, Math.round(xp / GOAL * 100))}%"></span></div>
      <p class="small muted">Игра даёт новые слова уроков, IDE и Git и возвращает знакомые, когда их пора повторить.</p>
      <div class="row"><a class="btn" href="#play">${icon('bolt')} Играть</a><a class="btn btn-link" href="#words">Все слова</a></div></section>
    <section class="tile"><div class="row"><h2>Карточки</h2><span class="spacer"></span><span class="badge ${due ? 'now' : 'ok'}">${due ? `${due} на сегодня` : 'всё повторено'}</span></div>
      <p class="small muted">Фразы из уроков и твои ошибки возвращаются через 1, 3, 7, 14 и 30 дней.</p>
      <div class="row"><a class="btn" href="#cards">${icon('recall')} Повторить</a></div></section></div>
    <section class="tile"><h2>Второй час: поездка и работа</h2><p class="small muted">Разговор с ИИ по ситуации, после него разбор.</p>
      ${['Поездка', 'Работа'].map(g => `<div class="stack"><span class="eyebrow">${g}</span><div class="row sit-list">${Object.entries(PRACTICE).filter(([, p]) => p.group === g).map(([id, p]) => `<a class="btn btn-sm" href="#practice-${id}">${p.title}</a>`).join('')}</div></div>`).join('')}</section>`;
}

/* неделя из программы, если она собрана; иначе — на карту (там видно, что в ней будет) */
async function readyWeek(n) {
  const w = weeksOf(await getProgram()).find(x => x.n === n);
  if (!w?.ready) { location.hash = 'map'; return null; }
  return { info: w, week: await loadWeek(n) };
}
const weekReady = n => !!programData && weeksOf(programData).some(w => w.n === n && w.ready);

async function viewWeek(main, token, n) {
  const got = await readyWeek(n);
  if (!got || token !== view) return;
  const { week } = got;
  main.innerHTML = `<div class="head">${crumbs('#map', 'Карта')}<span class="eyebrow">Мир ${worldOf(n)} · ${esc(WORLD_NAMES[worldOf(n) - 1])}</span><h1>Неделя ${n} · ${esc(week.title)}</h1></div>
    ${week.days.map((d, i) => `<section class="tile"><div class="row"><span class="eyebrow">День ${i + 1} · ${KIND[d.kind]}</span><span class="spacer"></span>
      <span class="badge ${dayDone(d) ? 'ok' : ''}">${dayDone(d) ? 'сделано' : `${doneSteps(d)} из ${REQUIRED[d.kind].length}`}</span></div>
      <h2>${esc(d.title)}</h2><p class="muted">${esc(d.ru)}</p><div class="row"><a class="btn" href="#${d.id}">Открыть</a></div></section>`).join('')}
    <div class="row">${n > 1 && weekReady(n - 1) ? `<a class="btn" href="#week${n - 1}">${icon('left')} Неделя ${n - 1}</a>` : ''}<span class="spacer"></span>${weekReady(n + 1) ? `<a class="btn" href="#week${n + 1}">Неделя ${n + 1} ${icon('right')}</a>` : ''}</div>`;
}

async function viewDay(main, token, n, i) {
  const got = await readyWeek(n);
  if (!got || token !== view) return;
  const { week } = got, d = week.days[i - 1];
  if (!d) { location.hash = 'week' + n; return; }
  ctx = { week, day: d };
  const prev = week.days[i - 2], minutes = REQUIRED[d.kind].reduce((sum, s) => sum + STEP[s][1], 0);
  const before = i === 1 && n > 1 ? weeksOf(programData).find(w => w.n === n - 1) : null; // первый день недели: закрыта ли прошлая
  main.innerHTML = `<div class="head">${crumbs('#week' + n, 'Неделя ' + n)}<span class="eyebrow">День ${i} · ${KIND[d.kind]} · около ${minutes} минут</span><h1>${esc(d.title)}</h1>
      <p class="lead">${tx(d.ru)}</p><div class="steps-bar" id="bar"></div></div>
    ${prev && !dayDone(prev) ? `<div class="note warn">Сначала закончи <a href="#${prev.id}">день ${i - 1}</a>: темы недели идут по порядку и опираются друг на друга.</div>` : ''}
    ${before?.ready && !weekClosed(before) ? `<div class="note warn">Неделя ${n - 1} ещё не закрыта: <a href="#week${n - 1}">доделай её</a> и сдай босса хотя бы на 60. Новые темы опираются на прошлые.</div>` : ''}
    ${REQUIRED[d.kind].map((s, k) => `<section class="tile step" id="st-${s}"><div class="step-head"><span class="step-num">${k + 1}</span><h2>${STEP[s][0]}</h2><span class="spacer"></span><span class="small muted">${STEP[s][1]} мин</span></div><div class="stack" id="body-${s}"></div></section>`).join('')}
    <div class="row">${i > 1 ? `<a class="btn" href="#w${n}d${i - 1}">Предыдущий день</a>` : n > 1 && weekReady(n - 1) ? `<a class="btn" href="#week${n - 1}">Неделя ${n - 1}</a>` : ''}<span class="spacer"></span>${i < week.days.length ? `<a class="btn btn-main" href="#w${n}d${i + 1}">Следующий день</a>` : weekReady(n + 1) ? `<a class="btn btn-main" href="#w${n + 1}d1">Неделя ${n + 1} ${icon('right')}</a>` : ''}</div>`;
  for (const s of REQUIRED[d.kind]) BUILD[d.kind === 'boss' && s === 'listen' ? 'bossListen' : s](d, week, byId('body-' + s), `${d.id}:${s}`);
  paintProgress();
}

/* ---------- «Основа»: формулы по одной в день, с лестницей заданий ---------- */
let coreData = null;
const getCore = () => content('core').then(c => (coreData = c));
const coreDone = c => c.lessons.filter(dayDone).length;
const coreNext = c => c.lessons.find(d => !dayDone(d)) || null;
async function viewCore(main, token) {
  const core = await getCore();
  if (token !== view) return;
  const next = coreNext(core);
  main.innerHTML = `<div class="head">${crumbs('#today', 'Сегодня')}<span class="eyebrow">Свой метод</span><h1>Основа</h1>
      <p class="lead">${esc(core.lead)}</p></div>
    <section class="tile"><h2>Как это работает</h2>
      <ol class="how"><li><b>Формула.</b> Одно правило речи по-русски — со схемой, где слова встают на места.</li>
        <li><b>Слова.</b> Десять слов, которые сразу ставишь в формулу. Без списков «на потом».</li>
        <li><b>Лестница.</b> Узнать → подставить → собрать → сказать самому. Нужно 80%, иначе формула не засчитывается. Ошибки сами идут в карточки.</li>
        <li><b>Речь.</b> Фразы вслух, разговор с ИИ, который говорит только тем, что ты уже знаешь, и пара своих предложений.</li></ol>
      <p class="small muted">Одно занятие — около 45 минут. Пропуск ничего не ломает: открой следующую формулу, когда будет время.</p></section>
    <section class="tile"><div class="row"><h2>Формулы</h2><span class="spacer"></span><span class="badge ${coreDone(core) === core.lessons.length ? 'ok' : ''}">пройдено ${coreDone(core)} из ${core.lessons.length}</span></div>
      <div class="stack">${core.lessons.map((d, i) => {
        const finished = dayDone(d), steps = doneSteps(d), prev = core.lessons[i - 1], locked = prev && !dayDone(prev) && !steps;
        return `<a class="core-row${finished ? ' done' : ''}${d === next ? ' now' : ''}${locked ? ' locked' : ''}" href="#${d.id}"><span class="core-n">${finished ? icon('check') : d.n}</span>
          <span class="core-t"><b>${esc(d.title)}</b><span class="small muted">${esc(d.ru)}</span></span>
          <span class="small muted">${finished ? 'сделано' : steps ? `${steps} из ${REQUIRED.core.length}` : ''}</span></a>`;
      }).join('')}</div>
      <p class="small muted">Дальше формулы появятся по мере того, как ты проходишь эти: сначала — как выйдет у тебя, потом — следующие.</p></section>
    ${next ? `<div class="row"><a class="btn btn-main" href="#${next.id}">${doneSteps(next) ? 'Продолжить' : 'Начать'} · формула ${next.n}</a></div>` : ''}`;
}
async function viewCoreDay(main, token, n) {
  const core = await getCore();
  if (token !== view) return;
  const d = core.lessons.find(x => x.n === n);
  if (!d) { location.hash = 'core'; return; }
  ctx = { week: { title: core.title, lang: 'ru', credit: '' }, day: d };
  const prev = core.lessons[n - 2], next = core.lessons[n], minutes = REQUIRED.core.reduce((sum, s) => sum + stepMin(d, s), 0);
  main.innerHTML = `<div class="head">${crumbs('#core', 'Основа')}<span class="eyebrow">Формула ${n} из ${core.lessons.length} · около ${minutes} минут</span><h1>${esc(d.title)}</h1>
      <p class="lead">${tx(d.ru)}</p><div class="steps-bar" id="bar"></div></div>
    ${prev && !dayDone(prev) ? `<div class="note warn">Сначала закончи <a href="#${prev.id}">формулу ${n - 1}</a>: эта опирается на неё.</div>` : ''}
    ${REQUIRED.core.map((s, k) => `<section class="tile step" id="st-${s}"><div class="step-head"><span class="step-num">${k + 1}</span><h2>${STEP[s][0]}</h2><span class="spacer"></span><span class="small muted">${stepMin(d, s)} мин</span></div><div class="stack" id="body-${s}"></div></section>`).join('')}
    <div class="row">${prev ? `<a class="btn" href="#${prev.id}">Предыдущая формула</a>` : `<a class="btn" href="#core">Все формулы</a>`}<span class="spacer"></span>${next ? `<a class="btn btn-main" href="#${next.id}">Следующая формула</a>` : ''}</div>`;
  for (const s of REQUIRED.core) BUILD[s](d, ctx.week, byId('body-' + s), `${d.id}:${s}`);
  paintProgress();
}

async function viewStart(main, token) {
  const w0 = await content('w00');
  if (token !== view) return;
  ctx = null;
  main.innerHTML = `<div class="head">${crumbs('#today', 'Сегодня')}<span class="eyebrow">Неделя 0</span><h1>Точка отсчёта</h1>
      <p class="lead">Три вечера или один длинный. Не готовься и не подглядывай: нужен настоящий уровень.</p></div>
    <section class="tile"><h2>1. Тест EF SET</h2><p>Чтение и аудирование, 50 минут, бесплатно. Потом впиши балл (0–100).</p>
      <div class="row"><a class="btn" href="${esc(w0.efset.url)}" target="_blank" rel="noopener">Открыть тест</a></div>
      <label class="field">Балл<input type="number" id="efset" min="0" max="100" inputmode="numeric" value="${rec('w0:efset').score ?? ''}"></label>
      <div class="row"><button class="btn btn-sm" data-act="saveEfset">Сохранить балл</button></div></section>
    <section class="tile"><h2>2. Три записи голоса</h2><p class="small muted">По минуте на вопрос. ИИ разберёт каждый ответ, а на 32-й неделе ответишь на те же вопросы и сравнишь.</p>
      ${w0.speaking.map(q => `<div class="stack"><div class="line">${sayLine(q.en)}<span><b>${esc(q.en)}</b> <span class="muted">${esc(q.ru)}</span></span></div>
        <details><summary>Начала фраз</summary><p class="small">${q.help.map(esc).join(' · ')}</p></details>
        ${voiceHtml('w0:' + q.id, { kind: 'free', task: q.en, seconds: q.seconds, label: 'Записать ответ' })}</div>`).join('')}</section>
    <section class="tile"><h2>3. Письмо</h2><div id="w0-write" class="stack"></div></section>
    <section class="tile"><h2>4. Сорок слов</h2><p class="small muted">Из списка разговорной лексики <a href="${esc(w0.vocab_source.url)}" target="_blank" rel="noopener">${esc(w0.vocab_source.name)}</a>. Не угадывай: «не знаю» честнее.</p><div id="vocab" class="stack"></div></section>
    <section class="tile" id="w0-result"></section>`;
  paintVoices(main);
  writings['w0:writing'] = { writing: w0.writing };
  byId('w0-write').innerHTML = `<p>${esc(w0.writing.ru)}</p><p class="small muted">Тема: <i>${esc(w0.writing.task)}</i></p>
    <textarea id="text-w0:writing" data-input="write" data-key="w0:writing" maxlength="3000" lang="en" spellcheck="false">${esc(rec('w0:writing').draft || '')}</textarea>
    <span class="small muted" id="count-w0:writing"></span>
    <div class="row"><button class="btn" data-act="placement" data-needs-words="w0:writing">Оценить уровень письма</button></div><div id="w0-feedback" class="stack"></div>`;
  countWrite('w0:writing');
  ctx = { w0 };
  paintPlacement();
}
function efLevel(score, bands) { return bands.find(([top]) => score <= top)?.[1] || 'C1'; }
function vocabEstimate(w0, ans) {
  const share = w0.vocab_bands.map((band, b) => {
    const items = w0.vocab.map((v, i) => [v, i]).filter(([v]) => v.b === b);
    let right = 0, wrong = 0;
    for (const [v, i] of items) { if (ans[i] === v.a) right++; else if (ans[i] >= 0) wrong++; }
    return Math.max(0, (right - wrong / 2) / items.length);
  });
  const core = 100 * Math.min(1, share[0] + 0.3); // первые 100 слов — служебные
  return Math.round(core + w0.vocab_bands.reduce((sum, band, b) => sum + share[b] * (band.to - band.from + 1), 0));
}
function paintVocab() {
  const w0 = ctx.w0, el = byId('vocab'), r = rec('w0:vocab'), ans = r.ans || {};
  if (!el) return;
  const i = w0.vocab.findIndex((_, k) => ans[k] === undefined);
  if (i < 0) {
    el.innerHTML = `<div class="note ok">Ты знаешь примерно <b>${r.estimate}</b> из ${w0.vocab_source.size}&nbsp;${plural(w0.vocab_source.size, 'слова', 'слов', 'слов')} разговорного ядра (оценка по 40 словам).</div>
      <div class="row"><button class="btn btn-sm" data-act="vocabAgain">Пройти заново</button></div>`;
    return;
  }
  const v = w0.vocab[i];
  el.innerHTML = `<div class="flash"><span class="small muted">${i + 1} из ${w0.vocab.length}</span><div class="big">${esc(v.w)}</div>
    <div class="row">${v.opts.map((o, j) => `<button class="btn" data-act="vocab" data-i="${i}" data-j="${j}">${esc(o)}</button>`).join('')}<button class="btn btn-link" data-act="vocab" data-i="${i}" data-j="-1">не знаю</button></div></div>`;
}
function paintPlacement() {
  paintVocab();
  const w0 = ctx.w0, result = rec('w0:writing').result, feedback = byId('w0-feedback'), summary = byId('w0-result');
  if (!summary) return;
  feedback.innerHTML = result ? `<div class="note ok">Уровень письма: <b>${esc(result.level)}</b>. ${esc(result.comment)}</div>
    <p class="small"><b>Сильное:</b> ${result.strengths.map(esc).join('; ')}</p><p class="small"><b>Слабое:</b> ${result.weaknesses.map(esc).join('; ')}</p>${result.mistakes.map(fixHtml).join('')}` : '';
  const ef = rec('w0:efset').score, vocab = rec('w0:vocab').estimate;
  const levels = [ef !== undefined ? efLevel(ef, w0.efset.bands) : null, result?.level].filter(Boolean);
  const order = ['A0', 'A1', 'A2', 'B1', 'B2', 'C1'];
  const low = levels.sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
  summary.innerHTML = `<h2>Итог замера</h2>
    <div class="chips"><span class="chip">EF SET: ${ef !== undefined ? `${ef} · ${efLevel(ef, w0.efset.bands)}` : '—'}</span><span class="chip">Письмо: ${result ? esc(result.level) : '—'}</span><span class="chip">Слова: ${vocab ? `≈${vocab} из ${w0.vocab_source.size}` : '—'}</span></div>
    ${low ? `<p>${order.indexOf(low) <= 1 ? 'Начинай с недели 1 и чаще бери второй час.' : low === 'A2' ? 'Начинай с недели 1; первый мир можно пройти вдвое быстрее.' : 'По плану тебе сразу в мир 4 — скажи, и соберу его раньше.'}</p>` : '<p class="muted">Пройди тест и письмо — здесь появится, с чего начинать.</p>'}
    <div class="row"><a class="btn btn-main" href="#w1d1">К неделе 1</a></div>`;
}

/* ---------- карта: то же дерево, что у Python-курса (mapBody в index.html) ----------
   Ствол — неделя 0, миры и недели по порядку. Слева от недели — её занятия, справа — опора недели. Линии рисует mapDraw. */
const pad2 = n => String(n).padStart(2, '0');
const mapSide = (arr, c) => arr.length ? `<div class="rt-side ${c}${arr.length > 5 ? ' many' : ''}">${arr.join('')}</div>` : '';
function mapDay(d, i) {
  const done = dayDone(d), part = !done && doneSteps(d) > 0;
  return `<a class="rt-node rt-sub mt-do${done ? ' done' : part ? ' part' : ''}" href="#${d.id}"><span class="mt-k">${done ? icon('check') : d.kind === 'boss' ? icon('swords') : i + 1}</span><span class="nm">${esc(d.kind === 'lesson' ? d.title : `${KIND[d.kind]}: ${d.title}`)}</span></a>`;
}
const planned = text => `<span class="rt-node rt-sub out"><span class="nm">${esc(text)}</span></span>`;
const plainMd = v => String(v || '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_]/g, '');
/* собранная неделя — её дни, темы и звук из программы (build.py кладёт план недели); несобранная — что в ней будет */
function mapWeek(w, cur) {
  const item = k => plainMd(w.items.find(x => x.k === k)?.v || '');
  let left, right, done = 0, total = 6;
  if (w.ready && w.days?.length) {
    left = w.days.map(mapDay);
    done = w.days.filter(dayDone).length; total = w.days.length;
    right = [...(w.topics || []), ...(w.sound ? [`Звук: ${w.sound}`] : [])].map(t => `<span class="rt-node rt-sub"><span class="nm">${esc(t)}</span></span>`);
  } else {
    left = item('Видео').replace(/^VOA\s*/, '').split(/,\s*(?=\d)/).filter(Boolean).map(x => planned('Урок ' + x.trim()));
    right = ['Опора', 'Звук'].map(k => item(k) && planned(`${k}: ${item(k)}`)).filter(Boolean);
  }
  const full = done === total;
  return `<div class="rt-row" id="week-${w.n}"><button class="rt-node rt-topic mt-week${full ? ' done' : ''}${cur ? ' cur' : ''}" type="button" data-act="mapWeek" data-week="${w.n}" aria-label="Неделя ${w.n}: ${esc(w.title)}.${w.ready ? ` Сделано ${done} из ${total}.` : ' Ещё не собрана.'}${cur ? ' Текущая неделя.' : ''}">${cur ? `<span class="mt-here">${icon('pin')} Ты здесь</span>` : ''}<span class="mt-n">${full ? icon('check') : pad2(w.n)}</span><span class="nm"><b>${esc(w.title)}</b><small>${w.ready ? `${done}/${total} занятий` : 'соберу позже'}</small></span></button><div class="rt-kids">${mapSide(left, 'l')}${mapSide(right, 'r')}</div></div>`;
}
function mapWorld(p, curWeek) {
  const [a, b] = WORLD_WEEKS[p.n - 1] || [p.weeks[0]?.n, p.weeks.at(-1)?.n], won = worldsPassed() >= p.n;
  const done = p.weeks.reduce((sum, w) => sum + (w.ready && w.days ? w.days.filter(dayDone).length : 0), 0);
  const total = p.weeks.reduce((sum, w) => sum + (w.days?.length || 6), 0);
  return `<div class="mt-world-wrap" style="--wc:var(--w${p.n})"><div class="rt-row solo" id="world-${p.n}"><div class="rt-node rt-topic mt-world"><span class="mt-emb">${icon('w' + p.n)}</span><span class="nm"><small>Мир ${p.n} · недели ${a}–${b}${p.level ? ' · ' + esc(p.level) : ''}</small><b>${esc(p.title)}</b><small>После него: ${esc(plainMd(p.can))}</small></span><span class="ct">${done}/${total}</span></div></div>
    ${p.weeks.map(w => mapWeek(w, w.n === curWeek)).join('')}
    <div class="rt-row solo"><div class="rt-node rt-topic mt-gate${won ? ' done' : ''}"><span class="mt-n">${icon(won ? 'crown' : 'swords')}</span><span class="nm"><b>Ворота мира ${p.n}</b><small>${won ? `пройдены — звание «${esc(EN_RANKS[p.n])}»` : esc(plainMd(p.gate))}</small></span></div></div></div>`;
}
function week0Row() {
  const parts = [['efset', 'Тест EF SET'], ['q1', 'Три записи голоса'], ['writing', 'Письмо и уровень'], ['vocab', 'Сорок слов']];
  const done = k => k === 'q1' ? ['q1', 'q2', 'q3'].every(q => rec('w0:' + q).done) : !!rec('w0:' + k).done, all = parts.every(([k]) => done(k));
  return `<div class="rt-row" id="week-0"><a class="rt-node rt-topic mt-week${all ? ' done' : ''}" href="#start"><span class="mt-n">${all ? icon('check') : '00'}</span><span class="nm"><b>Точка отсчёта</b><small>Неделя 0 · ${parts.filter(([k]) => done(k)).length}/4</small></span></a>
    <div class="rt-kids">${mapSide(parts.map(([k, t], i) => `<a class="rt-node rt-sub mt-do${done(k) ? ' done' : ''}" href="#start"><span class="mt-k">${done(k) ? icon('check') : i + 1}</span><span class="nm">${t}</span></a>`), 'l')}</div></div>`;
}
async function viewMap(main, token) {
  const program = await getProgram();
  if (token !== view) return;
  ctx = { program };
  const at = whereAmI(program), curWeek = at.week?.n ?? (at.last?.n || 0) + 1;
  main.innerHTML = `<header class="view-head"><span class="eyebrow">${icon('map')} 32 недели · 6 миров · уроки VOA Let's Learn English</span><h1>Карта курса</h1>
      <p class="lead">Один путь от знакомства до свободного разговора. Ствол — миры и недели по порядку. Слева от недели — её занятия, справа — опора недели: грамматика, звук, English в IDE. Пунктир — недели, которые соберу дальше.</p></header>
    <div class="stack rtv"><div class="rm-legend"><span><i class="rt-lg w"></i>неделя</span><span><i class="rt-lg ls"></i>занятие</span><span><i class="rt-lg"></i>тема недели</span><span><i class="rt-lg d"></i>сделано</span><span><i class="rt-lg o"></i>ещё не собрано</span></div>
      <div class="rt mt" id="rtTree" aria-label="Карта курса"><svg class="rt-lines" aria-hidden="true"><path class="sp"/><path class="br"/></svg><div class="rt-title"><b>English</b><small>32 недели · 6 миров</small></div>
        ${week0Row()}${program.worlds.map(p => mapWorld(p, curWeek)).join('')}</div></div>`;
  mapDraw(); // сразу, потом — когда допишутся шрифты и раскладка
  requestAnimationFrame(mapDraw);
  document.fonts?.ready.then(mapDraw);
  setTimeout(mapDraw, 400);
}
function curve(pts) {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let k = 1; k < pts.length; k++) { const [x0, y0] = pts[k - 1], [x1, y1] = pts[k], my = (y1 - y0) / 2; d += `C${x0.toFixed(1)} ${(y0 + my).toFixed(1)} ${x1.toFixed(1)} ${(y1 - my).toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`; }
  return d;
}
/* линии карты — как rmDraw в index.html: ствол через узлы недель и ветки к занятиям и темам */
function mapDraw() {
  const wrap = byId('rtTree');
  if (!wrap) return;
  const svg = wrap.querySelector('.rt-lines'), box = wrap.getBoundingClientRect();
  if (!box.width) return;
  const R = el => { const r = el.getBoundingClientRect(); return { l: r.left - box.left, r: r.right - box.left, t: r.top - box.top, b: r.bottom - box.top, cx: r.left - box.left + r.width / 2, cy: r.top - box.top + r.height / 2 }; };
  const wide = getComputedStyle(wrap).getPropertyValue('--rt-wide').trim() === '1', f = v => v.toFixed(1), spine = [];
  let br = '';
  const title = R(wrap.querySelector('.rt-title'));
  spine.push([title.cx, title.b]);
  for (const row of wrap.querySelectorAll('.rt-row')) {
    const t = R(row.querySelector('.rt-topic'));
    spine.push([t.cx, t.cy]);
    if (!wide) continue;
    for (const side of row.querySelectorAll('.rt-side')) {
      const left = side.classList.contains('l'), x1 = left ? t.l : t.r;
      for (const el of side.classList.contains('many') ? [side] : side.querySelectorAll('.rt-node')) {
        const c = R(el), x2 = left ? c.r : c.l, mx = (x1 + x2) / 2;
        br += `M${f(x1)} ${f(t.cy)}C${f(mx)} ${f(t.cy)} ${f(mx)} ${f(c.cy)} ${f(x2)} ${f(c.cy)}`;
      }
    }
  }
  svg.setAttribute('width', f(box.width)); svg.setAttribute('height', f(box.height)); svg.setAttribute('viewBox', `0 0 ${f(box.width)} ${f(box.height)}`);
  svg.querySelector('.sp').setAttribute('d', curve(spine));
  svg.querySelector('.br').setAttribute('d', br);
}
let mapRaf = 0;
addEventListener('resize', () => { cancelAnimationFrame(mapRaf); mapRaf = requestAnimationFrame(() => { if (byId('rtTree')) mapDraw(); }); });
/* неделя на карте: собранная открывается, у остальных — что в ней будет (из english/PLAN.md) */
function weekSheet(n) {
  const w = ctx?.program?.worlds.flatMap(p => p.weeks).find(x => x.n === n);
  if (!w) return;
  if (w.ready) { location.hash = 'week' + n; return; }
  openDialog('weekDialog', `<div class="sheet-head"><div class="t"><span class="eyebrow">${icon('map')} Неделя ${n} · соберу позже</span><h2 id="weekTitle">${esc(w.title)}</h2></div><button class="icon-btn" type="button" data-close="weekDialog" aria-label="Закрыть">${icon('x')}</button></div>
    <div class="sheet-body stack"><dl class="plan-dl">${w.items.map(it => `<dt>${esc(it.k)}</dt><dd>${md(it.v)}</dd>`).join('')}</dl>
      <p class="small muted">Неделя появится в том же подробном виде, что и неделя 1, когда до неё дойдёшь.</p></div>`);
}

function viewCards(main) {
  const all = Object.values(state.cards);
  main.innerHTML = `<div class="head"><h1>Карточки</h1><p class="lead">Сначала скажи вслух по-английски, потом проверь себя.</p></div>
    <section class="tile"><div id="flash"></div></section>
    <section class="tile"><h2>Своя фраза</h2><p class="small muted">То, что захотелось сказать по-английски, но не получилось.</p>
      <label class="field">По-английски<input type="text" id="own-en" maxlength="200" lang="en"></label>
      <label class="field">По-русски<input type="text" id="own-ru" maxlength="200" data-enter="ownCard"></label>
      <div class="row"><button class="btn btn-sm" data-act="ownCard">Добавить</button></div></section>
    <section class="tile"><h2>Все карточки · ${all.length}</h2>${all.length ? all.sort((a, b) => a.due.localeCompare(b.due)).slice(0, 100).map(c =>
      `<div class="line">${sayLine(c.en)}<span class="spacer">${esc(c.en)} <span class="muted">— ${esc(c.ru)}</span></span><span class="small muted">${fmtDay(c.due)}</span></div>`).join('') : '<p class="muted">Карточки появятся после первого занятия.</p>'}</section>`;
  startFlash('flash', dueCards().slice(0, 30).map(([id]) => id));
}

/* Счётчики «Прогресса»: слушание и речь (всего и за 7 дней), слов в минуту в свободной речи (три последних ответа против трёх первых),
   ошибок на 100 слов в письме — по первым черновикам, до исправлений (три последних против трёх первых). */
const avgOf = xs => xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null;
function counters() {
  const s = state.stats || {}, since = addDays(today(), -6);
  const sum = (m, from = '') => Object.entries(m || {}).reduce((a, [d, v]) => a + (d >= from ? v : 0), 0);
  const talks = Object.values(state.recs).filter(r => !r.gone && r.check?.wpm > 0)
    .sort((a, b) => String(a.at).localeCompare(String(b.at)) || (a.upd || 0) - (b.upd || 0)).map(r => r.check.wpm);
  const texts = Object.values(state.steps).filter(r => r.marks?.text && countWords(r.marks.text) >= 15)
    .sort((a, b) => (a.upd || 0) - (b.upd || 0)).map(r => r.marks.issues.length / countWords(r.marks.text) * 100);
  const round = (x, k = 1) => x === null ? null : Math.round(x * k) / k;
  return { listen: sum(s.listen), listen7: sum(s.listen, since), speak: sum(s.speak), speak7: sum(s.speak, since),
    wpm: round(avgOf(talks.slice(-3))), wpm0: talks.length > 3 ? round(avgOf(talks.slice(0, 3))) : null,
    err: round(avgOf(texts.slice(-3)), 10), err0: texts.length > 3 ? round(avgOf(texts.slice(0, 3)), 10) : null, talks: talks.length, texts: texts.length };
}
const fmtSpan = sec => sec >= 5400 ? `${String(Math.round(sec / 360) / 10).replace('.', ',')} ч` : `${Math.round(sec / 60)} мин`;
function countersHtml() {
  const c = counters(), num = x => x === null ? '—' : String(x).replace('.', ',');
  return `<section class="tile"><h2>Счётчики</h2>
    <div class="sk-stats"><div><b class="num">${fmtSpan(c.listen)}</b><span>слушание · за 7 дней ${fmtSpan(c.listen7)}</span></div>
      <div><b class="num">${fmtSpan(c.speak)}</b><span>речь · за 7 дней ${fmtSpan(c.speak7)}</span></div>
      <div><b class="num">${num(c.wpm)}</b><span>слов в минуту${c.wpm0 !== null ? ` · в начале ${num(c.wpm0)}` : ''}</span></div>
      <div><b class="num">${num(c.err)}</b><span>ошибок на 100 слов${c.err0 !== null ? ` · в начале ${num(c.err0)}` : ''}</span></div></div>
    <p class="small muted">Слушание — видео и аудио уроков и озвучка фраз и диалогов. Речь — записи голосом и сказанное в разговорах. Слов в минуту — по свободным ответам голосом с разбором ИИ (${c.talks}), ошибки — по первым черновикам письма до исправлений (${c.texts}): три последних против трёх первых.</p></section>`;
}
/* «Тогда и сейчас»: раз в месяц — те же три вопроса, что на неделе 0 (запись then:ГГГГ-ММ:q1), рядом с прежними ответами */
const monthKey = (d = today()) => d.slice(0, 7);
const monthName = m => new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(m + '-15T12:00:00Z')).replace(/\s*г\.$/, '');
const thenMonths = q => [...new Set(Object.keys(state.recs).filter(k => k.startsWith('then:') && k.endsWith(':' + q) && voiceMeta(k)).map(k => k.split(':')[1]))].sort();
const answerFacts = key => { const c = voiceMeta(key)?.check; return c ? [c.words ? `${c.words} ${plural(c.words, 'слово', 'слова', 'слов')}` : '', c.wpm ? `${c.wpm} в минуту` : ''].filter(Boolean).join(', ') : ''; };
function thenNowHtml(w0) {
  const m = monthKey();
  return `<section class="tile" id="then-now"><h2>Тогда и сейчас</h2><p class="small muted">Раз в месяц отвечай голосом на те же три вопроса, что на неделе 0, и слушай записи рядом: сколько слов, как быстро и как свободно. На 32-й неделе — финальное сравнение.</p>
    ${w0.speaking.map(q => {
      const past = thenMonths(q.id).filter(x => x !== m), first = answerFacts('w0:' + q.id);
      return `<div class="stack then-q"><div class="line">${sayLine(q.en)}<span><b>${esc(q.en)}</b> <span class="muted">${esc(q.ru)}</span></span></div>
        <div class="chips">${voiceMeta('w0:' + q.id) ? `<span class="chip">Неделя 0${first ? ': ' + esc(first) : ''}</span>` : ''}${past.map(x => `<span class="chip">${esc(monthName(x))}${answerFacts(`then:${x}:${q.id}`) ? ': ' + esc(answerFacts(`then:${x}:${q.id}`)) : ''}</span>`).join('')}</div>
        <details><summary>Прежние записи</summary><div class="stack"><b class="small">Неделя 0</b><div class="stack" id="vo-w0:${q.id}"></div>${past.map(x => `<b class="small">${esc(monthName(x))}</b><div class="stack" id="vo-then:${x}:${q.id}"></div>`).join('')}</div></details>
        <b class="small">${esc(monthName(m))}</b>${voiceHtml(`then:${m}:${q.id}`, { kind: 'free', task: q.en, seconds: q.seconds, label: 'Ответить в этом месяце' })}</div>`;
    }).join('')}</section>`;
}
/* на «Сегодня»: новый месяц — пора записать «Тогда и сейчас» (после недели 0 и не раньше, чем через три недели от начала) */
const thenNowDue = () => !!voiceMeta('w0:q1') && dayDiff(today(), state.start || today()) >= 21 && !['q1', 'q2', 'q3'].some(q => voiceMeta(`then:${monthKey()}:${q}`));

async function viewProgress(main, token) {
  const [p, w0] = await Promise.all([getProgram(), content('w00')]);
  const ready = weeksOf(p).filter(w => w.ready && w.days), days = ready.flatMap(w => w.days);
  if (token !== view) return;
  const week7 = [...Array(7)].map((_, k) => addDays(today(), k - 6)), top = Math.max(60, ...week7.map(d => state.time[d] || 0));
  const total = Object.values(state.time).reduce((a, b) => a + b, 0), errors = Object.values(state.errors).sort((a, b) => b.upd - a.upd);
  const learned = Object.values(state.words).filter(w => w.m >= 3).length, s = streakState();
  main.innerHTML = `<div class="head"><h1>Прогресс</h1><p class="lead">Всего ${Math.round(total / 6) / 10} ч · серия ${s.cur} ${plural(s.cur, 'день', 'дня', 'дней')} · занятий ${days.filter(dayDone).length} из ${days.length} · слов выучено ${learned}</p></div>
    <section class="tile" id="streak"><div class="row"><h2>Серия дней</h2><span class="spacer"></span><span class="badge ${s.doneToday ? 'ok' : 'now'}">${s.doneToday ? 'огонёк дня горит' : `сегодня ${s.minutes} из ${s.goal} мин`}</span></div>
      <div class="chips"><span class="chip">Сейчас ${s.cur}</span><span class="chip">Рекорд ${s.best}</span><span class="chip">Дней с огоньком ${s.total}</span></div>
      ${streakCalendar(s)}
      <p class="small muted">Огонёк дня загорается, когда за день набрано ${s.goal} минут английского на сайте или сделано занятие недели. Один выходной в неделю серию не обрывает (кружок с рамкой), два пропуска подряд или второй за 7 дней — серия с нуля.</p>
      <div class="row"><span class="small">Цель дня:</span>${[15, 30, 45, 60].map(n => `<button class="btn btn-sm ${s.goal === n ? 'btn-main' : ''}" data-act="setGoal" data-n="${n}">${n} мин</button>`).join('')}</div>
      <div class="row"><span class="small">Занимался вне сайта — подкаст, разговор, сериал?</span>${[10, 15, 30].map(n => `<button class="btn btn-sm" data-act="addMinutes" data-n="${n}">+${n} мин</button>`).join('')}</div></section>
    <section class="tile"><h2>Минуты за неделю</h2><div class="bars">${week7.map(d => `<div><span style="height:${Math.round((state.time[d] || 0) / top * 70)}px"></span>${state.time[d] || 0}<br>${fmtDay(d)}</div>`).join('')}</div></section>
    ${countersHtml()}
    ${thenNowHtml(w0)}
    <section class="tile"><h2>Голосовые</h2><div class="stack" id="recs"><p class="small muted">Загружаю…</p></div></section>
    <section class="tile"><h2>Банк ошибок · ${errors.length}</h2>${errors.length ? errors.slice(0, 30).map(fixHtml).join('') : '<p class="muted">Ошибки из разговоров и писем появятся здесь.</p>'}</section>
    <section class="tile"><h2>Голос озвучки</h2><label class="field">Скорость: <b id="rate-value">${state.settings.rate}</b><input type="range" min="0.6" max="1.1" step="0.05" value="${state.settings.rate}" data-input="rate"></label>
      <div class="row"><button class="btn btn-sm" data-act="say" data-text="Nice to meet you. Where are you from?">Прослушать пример</button></div></section>`;
  paintVoices(main);
  w0.speaking.forEach(q => { paintVoice('w0:' + q.id); thenMonths(q.id).forEach(x => paintVoice(`then:${x}:${q.id}`)); });
  paintRecordings();
}
async function paintRecordings() {
  const el = byId('recs');
  if (!el) return;
  const local = await audioAll(), got = REMOTE ? await api('/api/en/audio') : null, remote = got?.ok ? got.data : null;
  if (!byId('recs')) return;
  const items = new Map(local.map(([key, v]) => [key, { key, at: v.at, sec: v.seconds, size: v.blob?.size || 0, srv: !!v.synced }]));
  for (const x of remote?.items || []) items.set(x.key, { key: x.key, at: items.get(x.key)?.at || x.saved_at.slice(0, 10), sec: x.seconds, size: x.size, srv: true });
  const list = [...items.values()].filter(x => !state.recs[x.key]?.gone).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const mb = n => (n / 1048576).toFixed(1);
  el.innerHTML = `${remote ? `<p class="small">${remote.items.length} ${plural(remote.items.length, 'запись', 'записи', 'записей')} · ${mb(remote.used)} МБ из ${mb(remote.quota)} МБ</p>
      <div class="meter"><span style="width:${remote.quota ? Math.min(100, Math.round(remote.used / remote.quota * 100)) : 100}%"></span></div>` : ''}
    ${list.length ? list.slice(0, 60).map(x => `<div class="line"><span class="spacer">${esc(voiceLabel(x.key))}<br><span class="small muted">${x.at ? fmtDay(x.at) : ''} · ${x.sec || '?'} с · ${Math.max(1, Math.round(x.size / 1024))} КБ</span></span>
      <button class="btn btn-sm btn-link" data-act="delVoice" data-key="${esc(x.key)}">Удалить</button></div>`).join('') : '<p class="muted">Записей пока нет.</p>'}`;
}

async function viewWords(main, token) {
  const b = await wordBank();
  if (token !== view) return;
  ctx = null;
  const ids = [...b.all.keys()], learned = ids.filter(id => wstat(id).m >= 3).length, due = ids.filter(isDue).length;
  const xp = state.game.xp[today()] || 0, lvl = 1 + Math.floor(learned / 25), into = learned % 25, best = state.game.best, daily = state.game.set.daily;
  main.innerHTML = `<div class="head"><h1>Слова</h1><p class="lead">Уровень ${lvl} · выучено ${learned} из ${ids.length} · сегодня ${goalText(xp)}</p></div>
    <section class="tile"><span class="eyebrow">До уровня ${lvl + 1} — ${25 - into} ${plural(25 - into, 'слово', 'слова', 'слов')}</span><div class="meter"><span style="width:${into * 4}%"></span></div>
      <div class="row"><a class="btn btn-main btn-big" href="#play">${icon('bolt')} Играть</a><span class="small muted">${due ? `${due} ${plural(due, 'слово', 'слова', 'слов')} пора повторить` : 'Повторять пока нечего'} · новых сегодня ${newToday()} из ${daily}</span></div>
      <div class="row"><a class="btn" href="#blitz">Блиц 60 секунд${best.blitz ? ` · рекорд ${best.blitz}` : ''}</a><a class="btn" href="#pairs">Пары на время${best.pairs ? ` · рекорд ${best.pairs} с` : ''}</a></div>
      <p class="small muted">Слово проходит пять ступеней: узнать → выбрать → на слух → по буквам → написать и сказать. Выученное — с третьей ступени; повторы через 1, 2, 4, 8 и 16 дней.</p></section>
    <section class="tile"><h2>Настройки</h2><div class="row"><span class="small">Новых слов в день:</span>${[5, 10, 15, 20].map(n => `<button class="btn btn-sm ${daily === n ? 'btn-main' : ''}" data-act="gDaily" data-n="${n}">${n}</button>`).join('')}</div>
      <label class="small check"><input type="checkbox" data-input="gSound"${state.game.set.sound !== false ? ' checked' : ''}> Звуки игры</label></section>
    <section class="tile"><h2>Наборы</h2><div class="week-list">${b.packs.map(p => {
      const done = p.ids.filter(id => wstat(id).m >= 3).length;
      return `<details><summary>${esc(p.title)} <span class="badge ${done === p.ids.length ? 'ok' : ''}">${done} из ${p.ids.length}</span></summary>
        <div class="stack">${p.ids.map(id => wordLine(b.all.get(id))).join('')}</div><div class="row"><a class="btn btn-sm" href="#pack-${esc(p.id)}">Играть этот набор</a></div></details>`;
    }).join('')}</div></section>`;
}

async function viewPlay(main, token, mode, pack = null) {
  const b = await wordBank();
  if (token !== view) return;
  ctx = null;
  const title = mode === 'blitz' ? 'Блиц' : mode === 'pairs' ? 'Пары' : pack ? b.packs.find(p => p.id === pack)?.title || 'Набор' : 'Игра в слова';
  main.innerHTML = `<div class="head">${crumbs('#words', 'Слова')}<h1>${esc(title)}</h1></div><section class="tile"><div id="game" class="game-host"></div></section>
    <p class="small muted">На компьютере: цифры 1–4 — варианты ответа, Enter — дальше.</p>`;
  await startGame({ mode, pack });
}

function viewPractice(main, id) {
  const p = PRACTICE[id];
  if (!p) { location.hash = 'today'; return; }
  ctx = null;
  main.innerHTML = `<div class="head">${crumbs('#today', 'Сегодня')}<span class="eyebrow">${p.group}</span><h1>${p.title}</h1></div><section class="tile"><div class="stack" id="body-practice"></div></section>`;
  (p.standup ? standupShell : talkShell)(byId('body-practice'), 'practice:' + id, p);
}

/* ---------- переходы ---------- */
let view = 0;
function stopAll() {
  dialogRun++;
  synth?.cancel(); quiet();
  if (listening) { listening.stop = true; listening.r.abort(); }
  if (recorder?.state === 'recording') recorder.stop();
  if (game?.timer) clearInterval(game.timer);
  try { game?.rec?.abort(); } catch (e) { /* уже остановлено */ }
  game = null;
}
async function render() {
  const token = ++view, route = location.hash.slice(1) || 'today', main = byId('main');
  stopAll();
  drawTabs(route);
  // занятия и тексты — колонкой для чтения, как разбор дня у Python-курса; обзорные страницы — во всю ширину
  main.classList.toggle('reading', /^(w\d+d\d|c\d+|start|practice-.+|week\d+|cards)$/.test(route));
  const day = route.match(/^w(\d+)d(\d)$/), coreDay = route.match(/^c(\d+)$/);
  try {
    if (day) await viewDay(main, token, +day[1], +day[2]);
    else if (coreDay) await viewCoreDay(main, token, +coreDay[1]);
    else if (route === 'core') await viewCore(main, token);
    else if (route === 'start') await viewStart(main, token);
    else if (route === 'map' || route === 'program') await viewMap(main, token);
    else if (route === 'cards') viewCards(main);
    else if (route === 'progress') await viewProgress(main, token);
    else if (route === 'words') await viewWords(main, token);
    else if (route === 'play' || route === 'blitz' || route === 'pairs') await viewPlay(main, token, route === 'play' ? 'learn' : route);
    else if (route.startsWith('pack-')) await viewPlay(main, token, 'pack', route.slice(5));
    else if (route.startsWith('practice-')) viewPractice(main, route.slice(9));
    else if (/^week\d+$/.test(route)) await viewWeek(main, token, +route.slice(4));
    else await viewToday(main, token);
  } catch (e) {
    console.error(e);
    if (token === view) main.innerHTML = '<div class="note bad">Не получилось открыть страницу. Проверь интернет и обнови.</div>';
  }
  checkDayGoal(); // минуты могли прийти с другого устройства
  paintStreak();
}

/* ---------- действия ---------- */
const ACTS = {
  say: el => say(el.dataset.text, { slow: !!el.dataset.slow, who: Number(el.dataset.who || 0) }),
  toRu: el => translateTask(el),
  jump: el => byId('st-' + el.dataset.step)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
  done: el => { markDone(el.dataset.key); painters[el.dataset.key]?.(); if (ctx?.day?.kind === 'boss') painters[ctx.day.id + ':grade']?.(); },
  choose: el => { const k = el.dataset.key; setRec(k, { ans: { ...(rec(k).ans || {}), [el.dataset.i]: Number(el.dataset.j) } }); ladderMiss(k, Number(el.dataset.i)); painters[k]?.(); bossReady(); },
  checkDict: el => {
    const k = el.dataset.key, input = byId(`d-${k}-${el.dataset.i}`);
    if (!input.value.trim()) { toast('Напиши, что слышишь.'); return; }
    setRec(k, { dict: { ...(rec(k).dict || {}), [el.dataset.i]: { typed: input.value.trim() } } });
    painters[k]?.();
    bossReady();
  },
  rate: el => {
    const video = el.closest('.step').querySelector('video');
    video.playbackRate = Number(el.dataset.rate);
    $$('[data-rate]', el.parentElement).forEach(b => b.classList.toggle('btn-main', b === el));
  },
  record: el => record(el.dataset.key, el, Number(el.dataset.seconds), seconds => {
    if (el.dataset.key.startsWith('w0:q')) setRec(el.dataset.key, { done: true, at: today(), seconds });
    if (el.dataset.fluency) {
      const k = el.dataset.fluency, took = { ...(rec(k).took || {}), [el.dataset.i]: seconds };
      setRec(k, { took });
      if (Object.keys(took).length >= Number(el.dataset.total)) markDone(k);
    }
  }),
  drillPick: el => { const s = drills[el.dataset.drill]; s.answer = Number(el.dataset.j); if (s.answer === s.current.i) s.ok++; paintDrill(el.dataset.drill); },
  drillNext: el => { const id = el.dataset.drill, s = drills[id]; s.round++; delete s.current; delete s.answer; paintDrill(id); if (s.current) say(s.current.pair[s.current.i]); },
  drillRestart: el => { const s = drills[el.dataset.drill]; Object.assign(s, { round: 0, ok: 0 }); delete s.current; delete s.answer; paintDrill(el.dataset.drill); },
  flashShow: el => { flashes[el.dataset.flash].shown = true; paintFlash(el.dataset.flash); const c = state.cards[flashes[el.dataset.flash].queue[0]]; if (c) say(c.en); },
  flashYes: el => answerFlash(el.dataset.flash, true),
  flashNo: el => answerFlash(el.dataset.flash, false),
  hint: el => { const field = byId('say-' + el.dataset.key); field.value = el.dataset.text.replace(/\s*…\s*$/, ' '); field.focus(); },
  mic: el => dictate(byId(el.dataset.field || 'say-' + el.dataset.key), el),
  loadVoice: async el => {
    el.disabled = true; el.textContent = 'Загружаю…';
    if (!(await fetchAudio(el.dataset.key))) toast('Запись не загрузилась. Проверь интернет.');
    paintVoice(el.dataset.key);
  },
  checkVoice: el => checkVoice(el.dataset.key, el),
  typeVoice: el => {
    const k = el.dataset.key, text = byId('vt-' + k)?.value.trim();
    if (!text) { toast(canListen() ? 'Нажми «Сказать» и повтори то же самое.' : 'Продиктуй то же самое в поле через микрофон клавиатуры.'); return; }
    if (listening) { listening.stop = true; listening.r.stop(); }
    setVoice(k, { heard: text.slice(0, 4000), check: null });
    checkVoice(k, el);
  },
  delVoice: async el => {
    const k = el.dataset.key;
    if (!confirm(`Удалить запись «${voiceLabel(k)}»?`)) return;
    if (REMOTE) {
      const r = await api('/api/en/audio/' + encodeURIComponent(k), { method: 'DELETE' });
      if (!r.ok) { toast(errorText(r)); return; }
    }
    await audioDel(k);
    setVoice(k, { gone: true, srv: false, heard: '', check: null });
    paintRecordings();
  },
  gramTile: el => {
    const k = el.dataset.key, i = Number(el.dataset.i), t = (gramTasks[k] || ctx.day.grammar.tasks)[i], id = `${k}:${i}`;
    const picked = [...(orders[id] || []), Number(el.dataset.k)];
    if (picked.length < t.words.length) { orders[id] = picked; painters[k]?.(); return; }
    const tiles = tilesFor(t, id), words = picked.map(n => tiles[n][0]), ok = words.join(' ').toLowerCase() === t.words.join(' ').toLowerCase();
    delete orders[id];
    setRec(k, { ans: { ...(rec(k).ans || {}), [i]: { text: words.join(' ') + (t.end || '.'), ok } } });
    beep(ok);
    ladderMiss(k, i);
    painters[k]?.();
  },
  gramUntile: el => {
    const id = el.dataset.id, list = orders[id] || [];
    list.splice(Number(el.dataset.n), 1);
    orders[id] = list;
    painters[id.split(':').slice(0, 2).join(':')]?.();
  },
  gramType: el => {
    const k = el.dataset.key, i = Number(el.dataset.i), t = (gramTasks[k] || ctx.day.grammar.tasks)[i], text = byId(`g-${k}-${i}`)?.value.trim();
    if (!text) { toast('Напиши перевод по-английски.'); return; }
    const ok = t.accept.some(x => normEn(x) === normEn(text));
    setRec(k, { ans: { ...(rec(k).ans || {}), [i]: { text, ok } } });
    beep(ok);
    ladderMiss(k, i);
    painters[k]?.();
  },
  ladderRetry: el => { // переделать только ошибки: верные ответы остаются
    const k = el.dataset.key, tasks = gramTasks[k] || [], ans = { ...(rec(k).ans || {}) };
    tasks.forEach((t, i) => { const a = ans[i]; if (t.type === 'choose' ? a !== t.a : !a?.ok) delete ans[i]; });
    setRec(k, { ans });
    painters[k]?.();
  },
  gramAgain: el => { setRec(el.dataset.key, { ans: {} }); painters[el.dataset.key]?.(); },
  numSay: el => { const s = numsState[el.dataset.key], t = s?.tasks[s.i]; if (t) say(t.say, { slow: !!el.dataset.slow }); },
  numPick: el => answerNumber(el.dataset.key, el.dataset.v),
  numCheck: el => {
    const v = byId('num-in')?.value.trim();
    if (!v) { toast('Напиши, что услышал.'); return; }
    answerNumber(el.dataset.key, v);
  },
  numNext: el => {
    const k = el.dataset.key, s = numsState[k], cfg = ctx.day.numbers;
    s.i++; s.answer = null; s.right = false;
    if (s.i >= cfg.rounds) { setRec(k, { best: Math.max(rec(k).best || 0, s.ok) }); markDone(k); }
    paintNumbers(k, cfg);
    if (s.i < cfg.rounds) say(s.tasks[s.i].say);
  },
  numRestart: el => {
    const k = el.dataset.key, cfg = ctx.day.numbers;
    numsState[k] = { tasks: Array.from({ length: cfg.rounds }, () => numberTask(cfg.names, cfg.kinds)), i: 0, ok: 0, answer: null };
    paintNumbers(k, cfg);
    say(numsState[k].tasks[0].say);
  },
  gStart: el => startGame({ mode: el.dataset.mode || 'learn', pack: el.dataset.pack || null, step: el.dataset.step || null }),
  gPick: el => pickGame(Number(el.dataset.k)),
  gDontKnow: () => { if (game && !game.answered) { game.pick = -1; answerGame(false); } },
  gNext: () => nextGame(),
  gTile: el => {
    const g = game, t = g?.queue[g.i];
    if (!t || g.answered) return;
    g.built.push(Number(el.dataset.k));
    const word = g.b.all.get(t.id).en.toLowerCase();
    if (g.built.length < word.length) { paintGame(); return; }
    g.typed = g.built.map(k => t.letters[k]).join('');
    answerGame(g.typed === word);
  },
  gUntile: el => { if (!game || game.answered) return; game.built.splice(Number(el.dataset.n), 1); paintGame(); },
  gCheck: () => typeGame(),
  gSpeak: () => speakGame(),
  gNoMic: () => { const g = game; if (!g || g.answered) return; g.queue[g.i] = makeTask(g.b, g.queue[g.i].id, 'type'); paintGame(); },
  gAgain: () => { const g = game; if (g) startGame({ mode: g.mode, pack: g.pack, step: g.step }); },
  gMore: () => startGame({ mode: 'learn', more: 5 }),
  gBlitzGo: () => blitzGo(),
  gPair: el => tapPair(el.dataset.side, el.dataset.id),
  gDaily: el => { state.game.set = { ...state.game.set, daily: Number(el.dataset.n), upd: Date.now() }; save(); render(); refreshDialogs(); },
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
  mapWeek: el => weekSheet(Number(el.dataset.week)),
  addMinutes: el => {
    const d = today(), n = Number(el.dataset.n);
    state.time[d] = (state.time[d] || 0) + n;
    save();
    toast(`Добавлено ${n} мин — сегодня ${state.time[d]}.`);
    render();
  },
  send: el => send(el.dataset.key),
  translate: el => { const ru = el.closest('.bubble').querySelector('.ru'); ru.hidden = !ru.hidden; },
  restartTalk: el => { if (sending[el.dataset.key] !== undefined) return; resetRec(el.dataset.key); paintTalk(el.dataset.key); paintProgress(); },
  report: el => report(el.dataset.key, el),
  writeMark: el => writeMark(el.dataset.key, el),
  writeFinal: el => writeFinal(el.dataset.key, el),
  restartWrite: el => { const k = el.dataset.key; resetRec(k); byId('text-' + k).value = ''; paintWrite(k); paintProgress(); },
  playDialog: el => playDialog(ctx.day.listening.lines, !!el.dataset.slow),
  playLines: el => { const x = ctx?.week?.days.find(y => y.id === el.dataset.day); if (x) playDialog(x.transcript, !!el.dataset.slow); },
  gradeBoss: el => gradeBoss(el),
  retakeBoss: () => { for (const s of REQUIRED.boss) resetRec(`${ctx.day.id}:${s}`); resetRec(ctx.day.id + ':complete'); render(); },
  saveEfset: () => {
    const value = Number(byId('efset').value);
    if (byId('efset').value === '' || !(value >= 0 && value <= 100)) { toast('Балл EF SET — число от 0 до 100.'); return; }
    setRec('w0:efset', { score: Math.round(value), done: true, at: today() });
    paintPlacement();
  },
  placement: async el => {
    const text = byId('text-w0:writing').value.trim();
    const data = await ai('placement', { text, efset: rec('w0:efset').score ?? null }, el);
    if (!data) return;
    setRec('w0:writing', { draft: text, result: data, done: true, at: today() });
    data.mistakes.forEach(m => addError(m, 'w0'));
    if (ctx?.w0) paintPlacement();
  },
  vocab: el => {
    const ans = { ...(rec('w0:vocab').ans || {}), [el.dataset.i]: Number(el.dataset.j) };
    const done = Object.keys(ans).length >= ctx.w0.vocab.length;
    setRec('w0:vocab', { ans, ...(done ? { done: true, at: today(), estimate: vocabEstimate(ctx.w0, ans) } : {}) });
    paintPlacement();
  },
  vocabAgain: () => { resetRec('w0:vocab'); paintPlacement(); },
  ownCard: () => {
    const en = byId('own-en').value.trim(), ru = byId('own-ru').value.trim();
    if (!en || !ru) { toast('Нужны обе строки.'); return; }
    if (!addCard(en, ru, 'own')) { toast('Такая карточка уже есть.'); return; }
    toast('Добавлено. Вернётся завтра.');
    viewCards(byId('main'));
  }
};
function bossReady() { if (ctx?.day?.kind === 'boss') painters[ctx.day.id + ':grade']?.(); }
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
    unlockSpeech(); // после действия: если оно само ничего не озвучило (и после любого касания — для игры по ссылке)
  });
  document.addEventListener('input', e => {
    const el = e.target.closest('[data-input]');
    if (!el) return;
    if (el.dataset.input === 'write') { setRec(el.dataset.key, { draft: el.value }); countWrite(el.dataset.key); }
    if (el.dataset.input === 'gSound') { state.game.set = { ...state.game.set, sound: el.checked, upd: Date.now() }; save(); }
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
    else if (el.dataset.enter === 'checkDict') el.parentElement.querySelector('[data-act="checkDict"]')?.click();
    else ACTS[el.dataset.enter]?.(el);
  });
  /* игра с клавиатуры: 1–4 — варианты, Enter — дальше */
  document.addEventListener('keydown', e => {
    if (!game || game.over || !byId('game') || e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, textarea, #focusFab')) return;
    const t = game.queue?.[game.i];
    if (/^[1-4]$/.test(e.key) && t?.opts && !game.answered) { e.preventDefault(); pickGame(Number(e.key) - 1); }
    else if (e.key === 'Enter' && !e.target.closest('button, a') && game.answered && !game.answered.ok && game.mode !== 'blitz') { e.preventDefault(); nextGame(); }
  });
  addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
  addEventListener('online', () => { push(); flushAudio(); prefsSync(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { pull(); prefsSync(); } else { flushStats(); push(); } });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  getProgram().catch(() => {}); // «где я» для карточки на «Моих курсах» (summary) — не дожидаясь «Сегодня»
  render();
  window.StepFocus?.init({ course: 'en', today, user: () => LOGIN, online: () => REMOTE && !!AUTH?.token,
    api: (path, o) => api(path, o), credit: focusCredit, toast: text => toast(text), hosts: FOCUS_HOSTS, context: tutorContext });
  applyTheme(readUi().theme); // строка состояния телефона — в цвет темы, как на главной
  prefsSync();
  pull().then(flushAudio); // голосовые, которые не успели уйти на сервер, — после записей курса
}

if (REMOTE && !AUTH?.token) toLogin();
else boot();
