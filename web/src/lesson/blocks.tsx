import { lazy, Suspense, useState, type ReactNode } from 'react';
import { fileUrl, type Block, type Doc, type FileInfo, type Lesson } from '../api/client';
import { Icon } from '../ui/icons';
import { LANGUAGES, size } from './labels';
import { parseVideo } from './video';

/* Урок глазами ученика. Страница строится из данных по видам узлов; разметка преподавателя как HTML сюда не попадает. */
const Highlighted = lazy(() => import('./code'));

type Node = NonNullable<Doc['content']>[number];
type Flow = Extract<Node, { type: 'callout' }>['content'][number];
type Inline = NonNullable<Extract<Node, { type: 'paragraph' }>['content']>[number];

function inline(nodes: Inline[] = []): ReactNode[] {
  return nodes.map((node, i) => {
    if (node.type === 'hardBreak') return <br key={i} />;
    let out: ReactNode = node.text;
    for (const mark of node.marks ?? []) {
      if (mark.type === 'link') {
        if (/^(https?:\/\/|mailto:)/i.test(mark.attrs.href)) out = <a href={mark.attrs.href} target="_blank" rel="noopener noreferrer nofollow">{out}</a>;
      } else if (mark.type === 'bold') out = <strong>{out}</strong>;
      else if (mark.type === 'italic') out = <em>{out}</em>;
      else out = <code>{out}</code>;
    }
    return <span key={i}>{out}</span>;
  });
}

function flow(nodes: (Node | Flow)[] = []): ReactNode[] {
  return nodes.map((node, i) => {
    switch (node.type) {
      case 'paragraph': return <p key={i}>{node.content?.length ? inline(node.content) : <br />}</p>;
      case 'heading': return node.attrs.level === 2 ? <h2 key={i}>{inline(node.content)}</h2> : <h3 key={i}>{inline(node.content)}</h3>;
      case 'bulletList': return <ul key={i}>{node.content.map((item, n) => <li key={n}>{flow(item.content)}</li>)}</ul>;
      case 'orderedList': return <ol key={i}>{node.content.map((item, n) => <li key={n}>{flow(item.content)}</li>)}</ol>;
      case 'codeBlock': return <Code key={i} code={(node.content ?? []).map((t) => t.text).join('')} language={node.attrs.language ?? ''} />;
      case 'callout': return (
        <aside key={i} className={`callout callout-${node.attrs.kind}`}><p className="callout-title">{node.attrs.kind === 'tip' ? 'Совет' : 'Важно'}</p>{flow(node.content)}</aside>
      );
      case 'table': return <Table key={i} rows={node.content} />;
    }
  });
}

/** Широкое содержимое прокручивается внутри себя, в том числе с клавиатуры. */
function Scroll({ label, children }: { label: string; children: ReactNode }) {
  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- без фокуса область не прокрутить с клавиатуры
  return <div className="scroll" role="region" aria-label={label} tabIndex={0}>{children}</div>;
}

function Table({ rows }: { rows: Extract<Node, { type: 'table' }>['content'] }) {
  return (
    <Scroll label="Таблица"><table><tbody>
      {rows.map((row, r) => (
        <tr key={r}>{row.content.map((cell, c) => (cell.type === 'tableHeader'
          ? <th key={c} scope={r === 0 ? 'col' : 'row'}>{flow(cell.content)}</th>
          : <td key={c}>{flow(cell.content)}</td>))}</tr>
      ))}
    </tbody></table></Scroll>
  );
}

function Code({ code, language }: { code: string; language: string }) {
  const name = LANGUAGES[language as keyof typeof LANGUAGES];
  return (
    <div className="codeblock">
      {language && <p className="codeblock-title" translate="no">{name}</p>}
      <Scroll label={language ? `Код: ${name}` : 'Код'}><pre translate="no"><code><Suspense fallback={code}><Highlighted code={code} language={language} /></Suspense></code></pre></Scroll>
    </div>
  );
}

function VideoPlayer({ url, title }: { url: string; title: string }) {
  const [open, setOpen] = useState(false);
  const video = parseVideo(url);
  if (!video) return <p className="note">Видео не открывается: ссылка не подходит.</p>;
  return (
    <figure className="video">
      <div className="video-frame">
        {open ? (
          // адрес страницы нужен плееру YouTube, а весь остальной сайт его наружу не передаёт
          <iframe src={video.embed} title={title || 'Видео'} allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-popups allow-presentation" />
        ) : (
          <button type="button" onClick={() => setOpen(true)}>
            <span className="video-play"><Icon name="play" /></span>
            <span><b>{title || 'Видео'}</b><small>Смотреть на {video.service}</small></span>
          </button>
        )}
      </div>
      <figcaption><a href={url} target="_blank" rel="noopener noreferrer">Открыть на {video.service}</a></figcaption>
    </figure>
  );
}

export function Picture({ file, alt, lazy = true }: { file: FileInfo; alt: string; lazy?: boolean }) {
  return <img src={fileUrl(file)} alt={alt} width={file.width ?? undefined} height={file.height ?? undefined} loading={lazy ? 'lazy' : undefined} decoding="async" />;
}

function BlockView({ block, files }: { block: Block; files: Record<string, FileInfo> }) {
  switch (block.type) {
    case 'text': return <div className="prose">{flow(block.doc.content)}</div>;
    case 'video': return <VideoPlayer url={block.url ?? ''} title={block.title ?? ''} />;
    case 'image': {
      const file = files[block.file_id ?? ''];
      if (!file) return <p className="note">Картинка не загружена.</p>;
      return <figure className="picture"><Picture file={file} alt={block.alt ?? ''} />{block.caption && <figcaption>{block.caption}</figcaption>}</figure>;
    }
    case 'file': {
      const file = files[block.file_id ?? ''];
      if (!file) return <p className="note">Файл не загружен.</p>;
      return (
        <a className="download" href={fileUrl(file)} download={file.name}>
          <Icon name="file" /><span><b>{block.title || file.name}</b><small>{block.title ? `${file.name}, ` : ''}{size(file.size)}</small></span><Icon name="download" />
        </a>
      );
    }
  }
}

export function LessonView({ lesson }: { lesson: Lesson }) {
  return (
    <article className="lesson">
      <header><h1>{lesson.title}</h1>{lesson.goal && <p className="lead">{lesson.goal}</p>}</header>
      {lesson.blocks.map((block) => <BlockView key={block.id} block={block} files={lesson.files} />)}
    </article>
  );
}

