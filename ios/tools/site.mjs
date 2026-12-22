// Loads the Python-course logic of the site (index.html) into a Node vm with a do-nothing browser,
// so tests can call the site's own validate(), merge3(), signature() and other pure functions.
// The site is not changed: the script is read from index.html as it is.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function siteScript(file = path.join(ROOT, 'index.html')) {
  const html = fs.readFileSync(file, 'utf8');
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const main = blocks.find(b => b.includes('const CURRICULUM') && b.includes('function validate('));
  if (!main) throw new Error('index.html: main script with CURRICULUM and validate() not found');
  return main;
}

/* a value that absorbs any use: property, call, new, iteration, string conversion */
function stub(name = 'stub') {
  const fn = function () {};
  return new Proxy(fn, {
    get(_, key) {
      if (key === Symbol.toPrimitive) return () => '';
      if (key === Symbol.iterator) return function* () {};
      if (key === 'then') return () => {}; // a promise that never settles
      if (key === 'length') return 0;
      return stub(name + '.' + String(key));
    },
    set() { return true; },
    apply() { return stub(name + '()'); },
    construct() { return stub('new ' + name); },
    has() { return true; },
  });
}

export function loadSite({ file, clock = { now: null }, web = false, script = null } = {}) {
  const store = new Map();
  const localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
    clear: () => store.clear(),
    key: i => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  };
  const RealDate = Date;
  // clock.now (ISO string or null) can be changed between calls: today() of the site follows it
  const FixedDate = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(clock.now ?? RealDate.now()); }
    static now() { return clock.now ? new RealDate(clock.now).getTime() : RealDate.now(); }
  };
  const document = stub('document');
  const window = {};
  const ctx = {
    console, localStorage, sessionStorage: localStorage, document, window,
    navigator: { userAgent: 'node', onLine: false, serviceWorker: undefined, clipboard: stub('clipboard') },
    // web: the site as served over https, with Python in a worker (PY_OK) and the AI (aiOk) — for the rules of lessons
    location: web ? { protocol: 'https:', hash: '', href: 'https://apollo.test/', pathname: '/', host: 'apollo.test', origin: 'https://apollo.test', replace() {}, reload() {} }
      : { protocol: 'file:', hash: '', href: 'file:///index.html', pathname: '/index.html', replace() {}, reload() {} },
    history: { replaceState() {}, pushState() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, requestIdleCallback: () => 0,
    fetch: () => new Promise(() => {}), addEventListener() {}, removeEventListener() {}, confirm: () => true, alert() {},
    getComputedStyle: () => stub('style'), getSelection: () => stub('selection'),
    Date: FixedDate, Intl, Math, JSON, Promise, Map, Set, WeakMap, Proxy, Reflect, Symbol, Error, TypeError,
    URL, URLSearchParams, Blob: class {}, Worker: web ? class { postMessage() {} terminate() {} } : undefined, WebAssembly: web ? {} : undefined,
    IntersectionObserver: class { observe() {} disconnect() {} }, ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} }, performance: { now: () => 0 },
    AbortController, TextEncoder, TextDecoder, crypto: globalThis.crypto, structuredClone,
  };
  Object.assign(window, ctx);
  ctx.window = window; ctx.self = window; ctx.globalThis = window;
  for (const k of Object.keys(ctx)) window[k] = ctx[k];
  const context = vm.createContext(window);
  const errors = [];
  try {
    vm.runInContext(script ?? siteScript(file), context, { filename: script ? 'english.js' : 'index.html' });
  } catch (e) {
    errors.push(e);
  }
  const pick = names => vm.runInContext(`({${names.join(',')}})`, context);
  return { context, errors, pick, run: src => vm.runInContext(src, context), localStorage, clock };
}
