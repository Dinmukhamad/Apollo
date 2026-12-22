export type SaveState =
  | { status: 'saved' | 'saving' }
  | { status: 'offline'; error: string }    // нет связи или сервер спит: повторяем сами
  | { status: 'rejected'; error: string }   // сервер не принял: ждём следующей правки
  | { status: 'conflict' };                 // правили в другой вкладке: решает человек

export type SaveResult = { revision: number } | { error: string; status: number };
export interface Latest<T> { revision: number; value: T }

interface Options<T> {
  key: string;
  revision: number;
  save: (patch: Partial<T> & { revision: number }) => Promise<SaveResult>;
  /** Нынешняя версия с сервера: нужна, когда номер версии не совпал. */
  load: () => Promise<Latest<T> | null>;
}

const PREFIX = 'apollo_draft_';
const DELAY = 800, RETRY = 5000;
const open = new Map<string, { flush: () => Promise<boolean> }>(); // у кого есть несохранённое

const works = new Set<Promise<boolean>>(); // правки без черновика: порядок уроков, удаление и возврат

/** Досылает всё несохранённое. false — что-то сохранить не удалось. */
export async function flushAll(): Promise<boolean> {
  return (await Promise.all([...works, ...[...open.values()].map((s) => s.flush())])).every(Boolean);
}
/** Правка уже отправляется: публикация, выход и открытие страниц её дождутся. */
export function track(work: Promise<boolean>) {
  works.add(work);
  void work.finally(() => works.delete(work));
}
export const working = () => works.size > 0;
/** При выходе из аккаунта на устройстве не остаётся чужих черновиков. */
export function forgetDrafts() {
  open.clear();
  try { for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key); } catch { /* хранилище закрыто */ }
}

/** Сравнение данных JSON: порядок полей не важен. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && same(a[k as never], b[k as never]));
}

const matches = <T extends object>(patch: Partial<T>, value: T) => Object.entries(patch).every(([k, v]) => same(v, value[k as keyof T]));

/**
 * Автосохранение: собирает правки и отправляет их через паузу, по одному запросу за раз.
 * Неотправленное лежит ещё и в браузере: закрытая вкладка или обрыв связи ничего не теряют (restore).
 */
export class Autosave<T extends object> {
  state: SaveState = { status: 'saved' };
  private revision: number;
  private pending: Partial<T> = {};
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<boolean> | null = null;
  private listeners = new Set<() => void>();
  private closing = false;

  constructor(private readonly options: Options<T>) { this.revision = options.revision; }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getState = () => this.state;
  get dirty() { return Object.keys(this.pending).length > 0 || this.running !== null; }

  /** Несохранённое из браузера. Если с тех пор на сервере всё изменилось — конфликт: выбирает человек. server — что лежит на сервере. */
  restore(server: T): Partial<T> | null {
    const kept = this.kept();
    if (!kept) return null;
    if (matches(kept.patch, server)) { this.keep(); return null; }
    this.pending = kept.patch;
    this.state = { status: kept.revision === this.revision ? 'saving' : 'conflict' };
    return kept.patch;
  }

  /** Страница открылась: досылаем восстановленное. */
  start() {
    this.closing = false;
    if (!Object.keys(this.pending).length) return;
    open.set(this.options.key, this);
    if (this.state.status !== 'conflict') this.schedule();
  }

  change(patch: Partial<T>) {
    this.pending = { ...this.pending, ...patch };
    this.keep();
    open.set(this.options.key, this);
    if (this.state.status !== 'conflict') this.schedule();
  }

  flush = async (): Promise<boolean> => {
    clearTimeout(this.timer);
    if (this.state.status === 'conflict') return false;
    if (this.running) await this.running;
    if (!Object.keys(this.pending).length) return true;
    if (this.running) return this.flush(); // пока ждали, отправку начал кто-то другой
    this.running = this.send();
    const ok = await this.running;
    this.running = null;
    if (ok && Object.keys(this.pending).length) return this.flush();
    if (ok) { this.set({ status: 'saved' }); this.finish(); }
    return ok;
  };

  /** Конфликт: оставить свою версию поверх чужой. */
  async keepMine(): Promise<boolean> {
    const latest = await this.options.load();
    if (!latest) return false;
    this.revision = latest.revision;
    this.set({ status: 'saving' });
    return this.flush();
  }
  /** Конфликт: забыть свои правки. */
  discard() {
    clearTimeout(this.timer);
    this.pending = {};
    this.keep();
    this.finish();
  }
  /** Страница закрывается: досылаем, что осталось. */
  close() {
    this.closing = true;
    void this.flush();
  }

  private schedule(delay = DELAY) {
    clearTimeout(this.timer);
    if (delay === DELAY) this.set({ status: 'saving' });
    this.timer = setTimeout(() => void this.flush(), delay);
  }

  private async send(): Promise<boolean> {
    const patch = this.pending;
    this.pending = {};
    let result = await this.options.save({ ...patch, revision: this.revision });
    if ('error' in result && result.status === 409) {
      // Ответ на прошлый запрос мог потеряться по дороге: тогда на сервере уже лежит ровно то, что мы отправляем.
      const latest = await this.options.load();
      if (latest && matches(patch, latest.value)) result = { revision: latest.revision };
    }
    if ('revision' in result) {
      this.revision = result.revision;
      this.keep();
      return true;
    }
    this.pending = { ...patch, ...this.pending };
    this.keep();
    if (result.status === 409) this.set({ status: 'conflict' });
    else if (result.status >= 400 && result.status < 500 && result.status !== 429 && result.status !== 401) this.set({ status: 'rejected', error: result.error });
    else {
      this.set({ status: 'offline', error: result.error });
      if (!this.closing) this.schedule(RETRY);
    }
    return false;
  }

  private finish() {
    if (open.get(this.options.key) === this) open.delete(this.options.key);
  }
  private kept() {
    try { return JSON.parse(localStorage.getItem(PREFIX + this.options.key) ?? 'null') as { revision: number; patch: Partial<T> } | null; } catch { return null; }
  }
  private keep() {
    try {
      const key = PREFIX + this.options.key;
      if (Object.keys(this.pending).length) localStorage.setItem(key, JSON.stringify({ revision: this.revision, patch: this.pending }));
      else localStorage.removeItem(key);
    } catch { /* места нет: правки остаются в памяти и на сервере */ }
  }
  private set(state: SaveState) {
    this.state = state;
    for (const fn of this.listeners) fn();
  }
}
