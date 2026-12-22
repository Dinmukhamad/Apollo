export const LANGUAGES = {
  '': 'Без подсветки', python: 'Python', sql: 'SQL', bash: 'Bash', json: 'JSON', javascript: 'JavaScript', html: 'HTML', css: 'CSS',
} as const;
export const CATEGORIES = {
  '': 'Не выбрана', programming: 'Программирование', data: 'Данные и аналитика', languages: 'Языки', design: 'Дизайн', business: 'Бизнес',
  science: 'Наука', other: 'Другое',
} as const;
export const LEVELS = { '': 'Не выбран', beginner: 'С нуля', intermediate: 'Средний', advanced: 'Продвинутый' } as const;
export const COURSE_LANGUAGES = { ru: 'Русский', kk: 'Қазақша', en: 'English' } as const;

const rules = new Intl.PluralRules('ru');
/** plural(5, 'урок', 'урока', 'уроков') → «5 уроков» */
export function plural(n: number, one: string, few: string, many: string) {
  const form = rules.select(n);
  return `${n} ${form === 'one' ? one : form === 'few' ? few : many}`;
}
export function size(bytes: number) {
  const mb = bytes / 1024 / 1024;
  return mb >= 1 ? `${mb.toLocaleString('ru', { maximumFractionDigits: 1 })} МБ` : `${Math.max(1, Math.round(bytes / 1024))} КБ`;
}
export function when(iso: string) {
  return new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}
