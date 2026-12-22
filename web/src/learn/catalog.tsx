import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, call, type CatalogCard } from '../api/client';
import { CATEGORIES, LEVELS, plural } from '../lesson/labels';
import { Button, Field, Loading, Select, Status, useLoad, useTitle } from '../ui/kit';
import { useSession } from '../session';
import { CourseCards } from './cards';

const TOPICS = { ...CATEGORIES, '': 'Все темы' };
const GRADES = { ...LEVELS, '': 'Любой' };
const SORTS = { new: 'Сначала новые', popular: 'Популярные', title: 'По названию' } as const;
const STEP = 24;
const known = <T extends string>(options: Record<T, string>, value: string | null, fallback: T) => (value !== null && value in options ? value as T : fallback);

/** Поиск и фильтры живут в адресе: ссылкой можно поделиться, а «Назад» возвращает к тому же списку. */
export default function CatalogPage() {
  const [params, setParams] = useSearchParams();
  const { state } = useSession();
  const q = (params.get('q') ?? '').slice(0, 100);
  const category = known(TOPICS, params.get('category'), '' as CatalogCard['category']);
  const level = known(GRADES, params.get('level'), '' as CatalogCard['level']);
  const sort = known(SORTS, params.get('sort'), 'new');
  const filtered = Boolean(q || category || level);
  const place = [q, category, level, sort].join('\n');
  const [more, setMore] = useState({ place, limit: STEP });
  const limit = more.place === place ? more.limit : STEP;

  const { data, error, busy, reload } = useLoad(useCallback(
    () => call(api.GET('/api/v1/catalog', { params: { query: { q, category, level, sort, limit } } })), [q, category, level, sort, limit]), true);
  useTitle('Каталог');

  const set = useCallback((name: string, value: string) => setParams((now) => {
    const next = new URLSearchParams(now);
    if (value) next.set(name, value); else next.delete(name);
    return next;
  }, { replace: true, preventScrollReset: true }), [setParams]);

  return (
    <div className="page wide">
      <h1>Каталог</h1>
      <search className="filters">
        <Search value={q} onChange={(value) => set('q', value)} />
        <Select label="Тема" value={category} options={TOPICS} onChange={(v) => set('category', v)} />
        <Select label="Уровень" value={level} options={GRADES} onChange={(v) => set('level', v)} />
        <Select label="Порядок" value={sort} options={SORTS} onChange={(v) => set('sort', v === 'new' ? '' : v)} />
      </search>
      {!data ? <Loading error={error} retry={reload} /> : (
        <div className="results" aria-busy={busy}>
          <p className={filtered ? 'note' : 'sr-only'} role="status">{data.total ? `Найдено: ${plural(data.total, 'курс', 'курса', 'курсов')}` : 'Ничего не нашлось'}</p>
          {data.courses.length > 0 ? <CourseCards courses={data.courses} />
            : filtered ? <div className="empty"><p>По этому запросу курсов нет. Попробуй другое слово или убери фильтры.</p><Button onClick={() => setParams({}, { replace: true })}>Показать все курсы</Button></div>
            : <div className="empty"><p>Первый курс ещё готовится. Загляни сюда позже.</p>{state.status === 'user' && state.user.role !== 'student' && <Link className="btn btn-secondary" to="/teach">Создать курс</Link>}</div>}
          {data.total > data.courses.length && <Button busy={busy} onClick={() => setMore({ place, limit: limit + STEP })}>Показать ещё</Button>}
        </div>
      )}
      {data && error && <Status tone="bad">{error}</Status>}
    </div>
  );
}

/** Ищет сам, когда человек перестал печатать. */
function Search({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(value);
  const [from, setFrom] = useState(value);
  if (from !== value) { setFrom(value); if (text.trim() !== value) setText(value); } // адрес сменился не отсюда
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Field label="Поиск" name="q" type="search" value={text} maxLength={100} autoComplete="off" enterKeyHint="search" placeholder="Название, тема или автор"
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => onChange(next.trim()), 350);
      }}
      onKeyDown={(e) => { if (e.key === 'Enter') { clearTimeout(timer.current); onChange(text.trim()); } }} />
  );
}
