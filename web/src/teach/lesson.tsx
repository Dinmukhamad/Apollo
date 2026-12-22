import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { api, call, type Block, type FileInfo, type LessonDraft } from '../api/client';
import { Picture } from '../lesson/blocks';
import { size } from '../lesson/labels';
import { parseVideo } from '../lesson/video';
import { Icon } from '../ui/icons';
import { Field, IconButton, Loading, Status, TextArea, useLoad, useTitle } from '../ui/kit';
import { Autosave, flushAll } from './autosave';
import { useTeach } from './context';
import { emptyText, KINDS, newBlock, type Kind } from './document';
import { FilePicker } from './file-picker';
import { SaveStatus, useSaver } from './save-status';
import { TextEditor } from './text-editor';
import { upload } from './upload';

interface Value { title: string; goal: string; blocks: Block[] }
type Uploads = Record<string, { progress: number | null; error?: string }>;

export default function LessonPage() {
  const { lesson: id = '' } = useParams();
  const { data, error, reload } = useLoad(useCallback(async () => {
    await flushAll(); // правки этого же урока могли ещё не дойти
    return call(api.GET('/api/v1/teach/lessons/{lesson_id}', { params: { path: { lesson_id: id } } }));
  }, [id]));
  return data ? <LessonEditor key={`${data.id}:${data.revision}`} loaded={data} reload={reload} /> : <Loading error={error} retry={reload} />;
}

function LessonEditor({ loaded, reload }: { loaded: LessonDraft; reload: () => void }) {
  const { course, setCourse, notify } = useTeach();
  const { hash } = useLocation();
  const { id } = loaded;
  const [{ saver, first }] = useState(() => {
    const path = { params: { path: { lesson_id: id } } };
    const made = new Autosave<Value>({
      key: `lesson_${id}`, revision: loaded.revision,
      async save(patch) {
        const r = await call(api.PATCH('/api/v1/teach/lessons/{lesson_id}', { ...path, body: patch }));
        return r.data ?? r;
      },
      async load() {
        const r = await call(api.GET('/api/v1/teach/lessons/{lesson_id}', path));
        return r.data ? { revision: r.data.revision, value: { title: r.data.title, goal: r.data.goal, blocks: r.data.blocks } } : null;
      },
    });
    const server = { title: loaded.title, goal: loaded.goal, blocks: loaded.blocks };
    const value = { ...server, ...made.restore(server) };
    return { saver: made, first: { ...value, blocks: value.blocks.length ? value.blocks : [newBlock('text')] } };
  });
  useSaver(saver);
  const [title, setTitle] = useState(first.title);
  const [goal, setGoal] = useState(first.goal);
  const [blocks, setBlocks] = useState(first.blocks);
  const [files, setFiles] = useState(loaded.files);
  const [uploads, setUploads] = useState<Uploads>({});
  const [adding, setAdding] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null); // только что добавленный блок: в нём сразу стоит курсор
  const latest = useRef(first.blocks); // загрузка файла заканчивается позже, чем началась: ей нужен нынешний список
  useTitle(title);

  const touched = useCallback(() => setCourse((c) => (c.published_at && !c.changed ? { ...c, changed: true } : c)), [setCourse]);
  const change = useCallback((next: Block[]) => {
    latest.current = next;
    setBlocks(next);
    saver.change({ blocks: next.filter((b) => !emptyText(b) || next.length > 1) });
    touched();
  }, [saver, touched]);
  const patch = useCallback((blockId: string, fields: Partial<Block>) => {
    change(latest.current.map((b) => (b.id === blockId ? { ...b, ...fields } as Block : b)));
  }, [change]);

  function rename(value: string) {
    setTitle(value);
    if (!value.trim()) return;
    saver.change({ title: value });
    setCourse((c) => ({
      ...c, changed: c.published_at !== null,
      modules: c.modules.map((m) => ({ ...m, lessons: m.lessons.map((l) => (l.id === id ? { ...l, title: value.trim() } : l)) })),
    }));
  }
  function insert(kind: Kind, after: string | null) {
    const block = newBlock(kind);
    const at = after === null ? latest.current.length : latest.current.findIndex((b) => b.id === after) + 1;
    change([...latest.current.slice(0, at), block, ...latest.current.slice(at)]);
    setAdding(null);
    setFresh(block.id);
    return block.id;
  }
  function move(from: number, step: -1 | 1) {
    const next = [...latest.current];
    const other = next[from + step];
    if (!other) return;
    next[from + step] = next[from]!;
    next[from] = other;
    change(next);
    const moved = next[from + step]!.id;
    setTimeout(() => document.querySelector<HTMLElement>(`#block-${moved} [data-step="${step}"]`)?.focus());
  }
  function remove(at: number) {
    const gone = latest.current[at]!;
    const before = latest.current[at - 1]?.id ?? null;
    change(latest.current.filter((b) => b.id !== gone.id));
    document.getElementById('add-block')?.focus();
    notify(`Блок «${KINDS[gone.type]}» удалён.`, () => {
      const now = latest.current;
      const place = before === null ? 0 : now.findIndex((b) => b.id === before) + 1;
      if (!now.some((b) => b.id === gone.id)) change([...now.slice(0, place), gone, ...now.slice(place)]);
    });
  }
  const send = useCallback(async (blockId: string, file: File, kind: 'image' | 'file') => {
    const set = (state: Uploads[string]) => setUploads((u) => ({ ...u, [blockId]: state }));
    set({ progress: 0 });
    const r = await upload(course.id, file, kind, (progress) => set({ progress }));
    set({ progress: null, error: r.error });
    if (!r.data) return;
    const done: FileInfo = r.data;
    setFiles((f) => ({ ...f, [done.id]: done }));
    patch(blockId, { file_id: done.id });
  }, [course.id, patch]);
  function addFiles(list: File[], after: string | null) {
    let place = after;
    for (const file of list) {
      const kind = file.type.startsWith('image/') && file.type !== 'image/svg+xml' ? 'image' : 'file';
      place = insert(kind, place);
      void send(place, file, kind);
    }
  }
  const drop = useRef(addFiles);
  useEffect(() => { drop.current = addFiles; });
  useEffect(() => { // файл, отпущенный мимо, иначе открылся бы вместо страницы
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    const down = (e: DragEvent) => { if (e.dataTransfer?.files.length) { e.preventDefault(); drop.current([...e.dataTransfer.files], null); } };
    addEventListener('dragover', over);
    addEventListener('drop', down);
    return () => { removeEventListener('dragover', over); removeEventListener('drop', down); };
  }, []);
  useEffect(() => { // переход из списка замечаний прямо к блоку
    const target = hash && document.getElementById(decodeURIComponent(hash.slice(1)));
    if (target) { target.scrollIntoView({ block: 'center' }); target.focus({ preventScroll: true }); }
  }, [hash]);

  return (
    <div className="maker-page">
      <h1 className="sr-only">Урок: {title}</h1>
      <div className="maker-head">
        <SaveStatus saver={saver} onReload={reload} />
        <Link className="btn btn-secondary btn-small" to={`/teach/${course.id}/view/draft/${id}`}>Как видит ученик</Link>
      </div>
      <div className="lesson-title">
        <Field label="Название урока" name="title" maxLength={150} value={title} onChange={(e) => rename(e.target.value)} autoComplete="off"
          error={title.trim() ? null : 'У урока должно быть название.'} />
        <Field label="Цель урока" name="goal" maxLength={300} value={goal} hint="Что ученик сможет после урока. Можно не заполнять." autoComplete="off"
          onChange={(e) => { setGoal(e.target.value); saver.change({ goal: e.target.value }); touched(); }} />
      </div>
      {blocks.map((block, i) => (
        <section key={block.id} id={`block-${block.id}`} className="block" tabIndex={-1} aria-label={`Блок ${i + 1} из ${blocks.length}: ${KINDS[block.type]}`}>
          <div className="block-head">
            <span className="block-kind"><Icon name={block.type === 'video' ? 'play' : block.type} />{KINDS[block.type]}</span>
            <IconButton icon="up" label="Поднять блок" data-step="-1" aria-disabled={i === 0} onClick={() => move(i, -1)} />
            <IconButton icon="down" label="Опустить блок" data-step="1" aria-disabled={i === blocks.length - 1} onClick={() => move(i, 1)} />
            <IconButton icon="plus" label="Добавить блок ниже" aria-expanded={adding === block.id} onClick={() => setAdding(adding === block.id ? null : block.id)} />
            <IconButton icon="trash" label="Удалить блок" onClick={() => remove(i)} />
          </div>
          <BlockEditor block={block} fresh={fresh === block.id} file={files[(block as { file_id?: string | null }).file_id ?? '']} state={uploads[block.id]}
            onChange={(fields) => patch(block.id, fields)} onFile={(file, kind) => send(block.id, file, kind)} onFiles={(list) => addFiles(list, block.id)} />
          {adding === block.id && <Palette label="Добавить ниже" onPick={(kind) => insert(kind, block.id)} />}
        </section>
      ))}
      <div className="add-block" id="add-block" tabIndex={-1}><Palette label="Добавить блок" onPick={(kind) => insert(kind, null)} /></div>
    </div>
  );
}

function Palette({ label, onPick }: { label: string; onPick: (kind: Kind) => void }) {
  return (
    <div className="palette" role="group" aria-label={label}><span>{label}</span>
      {(Object.keys(KINDS) as Kind[]).map((kind) => (
        <button key={kind} type="button" className="btn btn-secondary btn-small" onClick={() => onPick(kind)}><Icon name={kind === 'video' ? 'play' : kind} />{KINDS[kind]}</button>
      ))}
    </div>
  );
}

function BlockEditor({ block, fresh, file, state, onChange, onFile, onFiles }: {
  block: Block; fresh: boolean; file?: FileInfo; state?: Uploads[string];
  onChange: (fields: Partial<Block>) => void; onFile: (file: File, kind: 'image' | 'file') => void; onFiles: (files: File[]) => void;
}) {
  if (block.type === 'text') return <TextEditor doc={block.doc} focus={fresh} onChange={(doc) => onChange({ doc })} onFiles={onFiles} />;
  if (block.type === 'video') {
    const video = parseVideo(block.url ?? '');
    return (
      <div className="block-fields">
        <Field label="Ссылка на видео" name="url" inputMode="url" maxLength={500} value={block.url ?? ''} autoComplete="off" onChange={(e) => onChange({ url: e.target.value })}
          error={block.url && !video ? 'Подойдёт ссылка на ролик YouTube или Vimeo.' : null} hint={video ? `${video.service}: ссылка подходит.` : 'Ролик с YouTube или Vimeo.'} />
        <Field label="Название видео" name="title" maxLength={200} value={block.title ?? ''} autoComplete="off" onChange={(e) => onChange({ title: e.target.value })} />
      </div>
    );
  }
  const kind = block.type;
  return (
    <div className="block-fields">
      {file && (kind === 'image'
        ? <div className="picture"><Picture file={file} alt={(block.type === 'image' && block.alt) || 'Загруженная картинка'} /></div>
        : <p className="file-name"><Icon name="file" />{file.name}, {size(file.size)}</p>)}
      <Status tone="bad">{state?.error}</Status>
      <div><FilePicker kind={kind} progress={state?.progress ?? null} onPick={(f) => onFile(f, kind)}
        label={file ? 'Заменить' : kind === 'image' ? 'Выбрать картинку' : 'Выбрать файл'} /></div>
      {!file && <p className="note">{kind === 'image' ? 'PNG, JPEG, WebP или GIF. Большое фото уменьшится само.' : 'PDF, документы Office, ZIP, текст и код, до 20 МБ.'}</p>}
      {block.type === 'image' ? (
        <>
          <TextArea label="Описание для тех, кто не видит картинку" rows={2} maxLength={500} value={block.alt ?? ''} hint="Коротко: что на ней важно для урока."
            onChange={(e) => onChange({ alt: e.target.value })} />
          <Field label="Подпись под картинкой" name="caption" maxLength={500} value={block.caption ?? ''} hint="Можно не заполнять." autoComplete="off"
            onChange={(e) => onChange({ caption: e.target.value })} />
        </>
      ) : (
        <Field label="Название файла для ученика" name="title" maxLength={200} value={block.title ?? ''} hint="Можно не заполнять: тогда видно имя файла." autoComplete="off"
          onChange={(e) => onChange({ title: e.target.value })} />
      )}
    </div>
  );
}
