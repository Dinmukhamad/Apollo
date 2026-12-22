import { Link } from 'react-router';
import type { CatalogCard, FileInfo } from '../api/client';
import { Picture } from '../lesson/blocks';
import { LEVELS, plural } from '../lesson/labels';
import { Peak } from '../ui/icons';

export function Cover({ file }: { file: FileInfo | null | undefined }) {
  return <div className="thumb">{file ? <Picture file={file} alt="" /> : <Peak />}</div>;
}

export function CourseCards({ courses, level = 'h2' }: { courses: CatalogCard[]; level?: 'h2' | 'h3' }) {
  const Title = level;
  return (
    <ul className="shelf">
      {courses.map((c) => (
        <li key={c.id} className="shelf-item">
          <Cover file={c.cover} />
          <div>
            <Title><Link to={`/courses/${c.slug}`}>{c.title}</Link></Title>
            <p>{c.summary}</p>
            <small>{[plural(c.lessons, 'урок', 'урока', 'уроков'), c.hours && plural(c.hours, 'час', 'часа', 'часов'), c.level && LEVELS[c.level].toLowerCase()]
              .filter(Boolean).join(', ')}{c.author && <span>{c.author}</span>}</small>
          </div>
        </li>
      ))}
    </ul>
  );
}
