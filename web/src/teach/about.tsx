import { useCallback, useState } from 'react';
import { api, call, type Course, type CoursePatch } from '../api/client';
import { Picture } from '../lesson/blocks';
import { CATEGORIES, COURSE_LANGUAGES, LEVELS } from '../lesson/labels';
import { Button, Field, Loading, Select, Status, TextArea, useLoad, useTitle } from '../ui/kit';
import { Autosave, flushAll } from './autosave';
import { useTeach } from './context';
import { FilePicker } from './file-picker';
import { SaveStatus, useSaver } from './save-status';
import { upload } from './upload';

type Fields = Required<Omit<{ [K in keyof CoursePatch]: NonNullable<CoursePatch[K]> }, 'revision' | 'hours' | 'cover_file_id'>> & { hours: number | null; cover_file_id: string | null };

const get = async (id: string) => { await flushAll(); return call(api.GET('/api/v1/teach/courses/{course_id}', { params: { path: { course_id: id } } })); };
const fields = (c: Course): Fields => ({
  title: c.title, summary: c.summary, description: c.description, category: c.category, level: c.level, language: c.language as Fields['language'],
  outcomes: c.outcomes, requirements: c.requirements, hours: c.hours, cover_file_id: c.cover?.id ?? null,
});

export default function AboutPage() {
  const { course } = useTeach();
  const { data, error, reload } = useLoad(useCallback(() => get(course.id), [course.id]));
  useTitle(`О курсе: ${course.title}`);
  return data ? <AboutForm key={`${data.id}:${data.revision}`} loaded={data} reload={reload} /> : <Loading error={error} retry={reload} />;
}

function AboutForm({ loaded, reload }: { loaded: Course; reload: () => void }) {
  const { setCourse } = useTeach();
  const { id } = loaded;
  const [{ saver, first }] = useState(() => {
    const made = new Autosave<Fields>({
      key: `course_${id}`, revision: loaded.revision,
      async save(patch) {
        const r = await call(api.PATCH('/api/v1/teach/courses/{course_id}', { params: { path: { course_id: id } }, body: patch }));
        return r.data ?? r;
      },
      async load() {
        const r = await call(api.GET('/api/v1/teach/courses/{course_id}', { params: { path: { course_id: id } } }));
        return r.data ? { revision: r.data.revision, value: fields(r.data) } : null;
      },
    });
    const server = fields(loaded);
    return { saver: made, first: { ...server, ...made.restore(server) } };
  });
  useSaver(saver);
  const [value, setValue] = useState(first);
  const [cover, setCover] = useState(loaded.cover);
  const [outcomes, setOutcomes] = useState(first.outcomes.join('\n'));
  const [progress, setProgress] = useState<number | null>(null);
  const [failure, setFailure] = useState('');

  function change(patch: Partial<Fields>) {
    setValue((v) => ({ ...v, ...patch }));
    if (patch.title !== undefined && !patch.title.trim()) return; // пустое название не отправляем: ждём, пока его допишут
    saver.change(patch);
    setCourse((c) => ({ ...c, title: patch.title?.trim() ?? c.title, changed: c.published_at !== null }));
  }
  async function pick(file: File) {
    setFailure('');
    setProgress(0);
    const r = await upload(id, file, 'image', setProgress);
    setProgress(null);
    if (!r.data) return setFailure(r.error);
    setCover(r.data);
    change({ cover_file_id: r.data.id });
  }
  return (
    <div className="maker-page">
      <div className="maker-head"><h1>О курсе</h1><SaveStatus saver={saver} onReload={reload} /></div>
      <div className="fields">
        <Field label="Название" name="title" maxLength={150} value={value.title} onChange={(e) => change({ title: e.target.value })}
          error={value.title.trim() ? null : 'У курса должно быть название.'} autoComplete="off" />
        <TextArea label="Коротко о курсе" rows={2} maxLength={300} value={value.summary} hint="Одно-два предложения. Их видно в каталоге."
          onChange={(e) => change({ summary: e.target.value })} />
        <div className="field"><p className="field-label">Обложка</p>
          {cover && <div className="cover"><Picture file={cover} alt="Нынешняя обложка" /></div>}
          <Status tone="bad">{failure}</Status>
          <p className="actions">
            <FilePicker kind="image" label={cover ? 'Заменить обложку' : 'Загрузить обложку'} progress={progress} onPick={pick} />
            {cover && progress === null && <Button onClick={() => { setCover(null); change({ cover_file_id: null }); }}>Убрать</Button>}
          </p>
        </div>
        <TextArea label="Полное описание" rows={6} maxLength={5000} value={value.description} onChange={(e) => change({ description: e.target.value })} />
        <TextArea label="Чему научит" rows={4} value={outcomes} hint="Каждый пункт с новой строки, до 12 пунктов."
          onChange={(e) => {
            const lines = e.target.value.split('\n').slice(0, 12).map((s) => s.slice(0, 200));
            setOutcomes(lines.join('\n'));
            change({ outcomes: lines.map((s) => s.trim()).filter(Boolean) });
          }} />
        <TextArea label="Что нужно знать заранее" rows={2} maxLength={2000} value={value.requirements} onChange={(e) => change({ requirements: e.target.value })} />
        <div className="fields-row">
          <Select label="Категория" value={value.category} options={CATEGORIES} onChange={(category) => change({ category })} />
          <Select label="Уровень" value={value.level} options={LEVELS} onChange={(level) => change({ level })} />
          <Select label="Язык курса" value={value.language} options={COURSE_LANGUAGES} onChange={(language) => change({ language })} />
          <Field label="Сколько часов займёт" name="hours" inputMode="numeric" autoComplete="off" value={value.hours ?? ''}
            onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, '').slice(0, 4)); change({ hours: n ? Math.min(n, 2000) : null }); }} />
        </div>
      </div>
    </div>
  );
}
