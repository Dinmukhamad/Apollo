import { EditorContent, useEditor, useEditorState, type Editor, type EditorOptions } from '@tiptap/react';
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { Doc } from '../api/client';
import { LANGUAGES } from '../lesson/labels';
import { Icon } from '../ui/icons';
import { toDoc, toLink, type Raw } from './document';
import { extensions } from './extensions';

/** Вставка из Word или со страницы: чужие стили убираем до разбора, иначе браузер сообщает о нарушении CSP.
    Уровней заголовков в уроке два: самый крупный занят названием урока. */
const tidy = (html: string) => html.replace(/<style[\s\S]*?<\/style>/gi, '')
  .replace(/<(\/?)h1\b/gi, '<$1h2').replace(/<(\/?)h[4-6]\b/gi, '<$1h3')
  .replace(/<[a-z][^>]*>/gi, (tag) => tag.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ''));

export function TextEditor({ doc, focus, onChange, onFiles }: { doc: Doc; focus: boolean; onChange: (doc: Doc) => void; onFiles: (files: File[]) => void }) {
  const filesRef = useRef(onFiles);
  useEffect(() => { filesRef.current = onFiles; });
  // Настройки одни и те же, пока редактор открыт: иначе он перенастраивался бы на каждую набранную букву.
  const [content] = useState(doc);
  const [autofocus] = useState(focus ? 'end' as const : false);
  const [editorProps] = useState<EditorOptions['editorProps']>(() => ({
    attributes: { class: 'prose', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Текст урока' },
    transformPastedHTML: tidy,
    handlePaste: (_, e) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (!files.length || e.clipboardData?.getData('text/plain')) return false; // Word кладёт рядом с текстом его снимок
      filesRef.current(files);
      return true;
    },
    handleDrop: (_, e) => (e as DragEvent).dataTransfer?.types.includes('Files') ?? false, // файлы принимает урок целиком
  }));
  const editor = useEditor({
    extensions,
    content,
    injectCSS: false, // стили — в styles.css: вставленные скриптом запрещает CSP
    autofocus,
    editorProps,
    onUpdate: ({ editor: now }) => onChange(toDoc(now.getJSON() as Raw)),
  });
  return <div className="text-editor"><Toolbar editor={editor} /><EditorContent editor={editor} /></div>;
}

function Toolbar({ editor }: { editor: Editor }) {
  const [linking, setLinking] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const now = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h2: e.isActive('heading', { level: 2 }), h3: e.isActive('heading', { level: 3 }), bold: e.isActive('bold'), italic: e.isActive('italic'),
      code: e.isActive('code'), link: e.isActive('link'), href: String(e.getAttributes('link').href ?? ''), bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'), block: e.isActive('codeBlock'), language: String(e.getAttributes('codeBlock').language ?? ''),
      tip: e.isActive('callout', { kind: 'tip' }), important: e.isActive('callout', { kind: 'important' }), table: e.isActive('table'),
      nested: e.isActive('table') || e.isActive('listItem') || e.isActive('callout'),
    }),
  });
  const run = () => editor.chain().focus();
  const callout = (kind: 'tip' | 'important') => {
    if (now[kind]) run().lift('callout').run();
    else if (now.tip || now.important) run().updateAttributes('callout', { kind }).run();
    else run().wrapIn('callout', { kind }).run();
  };
  /* Панель — одна остановка клавиши Tab, внутри неё ходят стрелками. */
  function arrows(e: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) || !(e.target instanceof HTMLButtonElement)) return;
    const all = [...bar.current!.querySelectorAll<HTMLButtonElement>('.tool')];
    const i = all.indexOf(e.target);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length;
    e.preventDefault();
    all.forEach((b, n) => { b.tabIndex = n === next ? 0 : -1; });
    all[next]?.focus();
  }
  const tool = (label: string, content: ReactNode, on: boolean | undefined, act: () => void, first = false) => (
    <button type="button" className="tool" aria-label={label} title={label} aria-pressed={on} tabIndex={first ? 0 : -1}
      onMouseDown={(e) => e.preventDefault()} onClick={act}>{content}</button>
  );
  return (
    <div className="toolbar">
      <div ref={bar} role="toolbar" aria-label="Оформление текста" className="tools" onKeyDown={arrows}>
        {tool('Заголовок H2', <b>H2</b>, now.h2, () => run().toggleHeading({ level: 2 }).run(), true)}
        {tool('Подзаголовок H3', <b>H3</b>, now.h3, () => run().toggleHeading({ level: 3 }).run())}
        {tool('Жирный', <b>Ж</b>, now.bold, () => run().toggleBold().run())}
        {tool('Курсив', <i>К</i>, now.italic, () => run().toggleItalic().run())}
        {tool('Код в строке', <Icon name="inlineCode" />, now.code, () => run().toggleCode().run())}
        {tool('Ссылка', <Icon name="link" />, now.link, () => setLinking(true))}
        {tool('Список', <Icon name="list" />, now.bullet, () => run().toggleBulletList().run())}
        {tool('Нумерованный список', <Icon name="ordered" />, now.ordered, () => run().toggleOrderedList().run())}
        {tool('Блок кода', <Icon name="code" />, now.block, () => run().toggleCodeBlock({ language: 'python' }).run())}
        {tool('Совет', <Icon name="tip" />, now.tip, () => callout('tip'))}
        {tool('Важно', <Icon name="warning" />, now.important, () => callout('important'))}
        {tool('Таблица', <Icon name="table" />, now.table, () => { if (!now.nested) run().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); })}
      </div>
      {linking && <LinkForm key={now.href} editor={editor} href={now.href} onClose={() => { setLinking(false); editor.commands.focus(); }} />}
      {now.block && (
        <label className="tool-row">Язык кода
          <select value={now.language in LANGUAGES ? now.language : ''} onChange={(e) => editor.commands.updateAttributes('codeBlock', { language: e.target.value || null })}>
            {Object.entries(LANGUAGES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        </label>
      )}
      {now.table && (
        <div className="tool-row" role="group" aria-label="Таблица">
          {([['Строка +', () => run().addRowAfter().run()], ['Столбец +', () => run().addColumnAfter().run()], ['Строка −', () => run().deleteRow().run()],
            ['Столбец −', () => run().deleteColumn().run()], ['Удалить таблицу', () => run().deleteTable().run()]] as const).map(([label, act]) => (
            <button key={label} type="button" className="tool-text" onMouseDown={(e) => e.preventDefault()} onClick={act}>{label}</button>))}
        </div>
      )}
    </div>
  );
}

function LinkForm({ editor, href, onClose }: { editor: Editor; href: string; onClose: () => void }) {
  const id = useId();
  const [error, setError] = useState('');
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = String(new FormData(e.currentTarget).get('href')).trim();
    const link = toLink(text);
    if (!link) return setError('Это не похоже на ссылку. Пример: https://example.com');
    const chain = editor.chain().focus().extendMarkRange('link');
    if (editor.state.selection.empty && !href) chain.insertContent({ type: 'text', text, marks: [{ type: 'link', attrs: { href: link } }] }).run();
    else chain.setLink({ href: link }).run();
    onClose();
  }
  return (
    <form className="tool-row" noValidate onSubmit={save}>
      <label htmlFor={id}>Адрес ссылки</label>
      <input id={id} name="href" type="url" defaultValue={href} maxLength={2000} autoComplete="off" aria-invalid={error ? true : undefined}
        ref={(el) => { if (el && !el.dataset.seen) { el.dataset.seen = '1'; el.focus(); } }} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }} />
      <button type="submit" className="tool-text">Готово</button>
      {href && <button type="button" className="tool-text" onClick={() => { editor.chain().focus().extendMarkRange('link').unsetLink().run(); onClose(); }}>Убрать</button>}
      <button type="button" className="tool-text" onClick={onClose}>Отмена</button>
      {error && <p className="note note-bad" role="alert">{error}</p>}
    </form>
  );
}
