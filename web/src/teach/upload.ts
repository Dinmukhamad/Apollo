import { api, call, type FileInfo, type Result } from '../api/client';
import { size } from '../lesson/labels';

const MAX_SIDE = 2000;
const MB = 1024 * 1024;
export const LIMITS = { image: 5 * MB, file: 20 * MB } as const;
export const ACCEPT = {
  image: 'image/png,image/jpeg,image/webp,image/gif',
  file: '.pdf,.docx,.xlsx,.pptx,.zip,.txt,.md,.csv,.py,.sql,.json,.ipynb',
} as const;

interface Ready { data: Blob; name: string; width?: number; height?: number }

const encode = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.85));

/** Фото с телефона весит мегабайты и хранит место съёмки. Уменьшаем и пересохраняем: место съёмки при этом исчезает. */
async function prepareImage(file: File): Promise<Ready | null> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { return null; }
  const { width, height } = bitmap;
  const keep = file.type === 'image/gif' || (file.type === 'image/png' && file.size < MB && Math.max(width, height) <= MAX_SIDE);
  if (keep) return { data: file, name: file.name, width, height };
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // Safari не умеет сохранять WebP и отдаёт PNG: тогда берём прежний вид файла
  let data = await encode(canvas, 'image/webp');
  if (data?.type !== 'image/webp') data = await encode(canvas, file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png');
  if (!data) return null;
  const name = `${file.name.replace(/\.[^.]*$/, '') || 'картинка'}.${data.type.split('/')[1]!.replace('jpeg', 'jpg')}`;
  return { data, name, width: canvas.width, height: canvas.height };
}

/** Отправляет файл частями. progress — от 0 до 1. */
export async function upload(course: string, file: File, kind: 'image' | 'file', progress: (done: number) => void): Promise<Result<FileInfo>> {
  const fail = (error: string) => ({ error, status: 0 });
  if (!file.size) return fail('Файл пустой.');
  const ready: Ready | null = kind === 'image' ? await prepareImage(file) : { data: file, name: file.name };
  if (!ready) return fail('Картинка не открывается. Подойдут PNG, JPEG, WebP и GIF.');
  const { data, name, width, height } = ready;
  if (data.size > LIMITS[kind]) return fail(`${kind === 'image' ? 'Картинка' : 'Файл'} весит ${size(data.size)}, а можно до ${size(LIMITS[kind])}.`);
  const made = await call(api.POST('/api/v1/teach/courses/{course_id}/files', {
    params: { path: { course_id: course } }, body: { name, size: data.size, kind, width: width ?? null, height: height ?? null },
  }));
  if (!made.data) return made;
  const { id, chunk, chunks } = made.data;
  for (let n = 0; n < chunks; n++) {
    const part = data.slice(n * chunk, (n + 1) * chunk);
    let sent = await sendPart(id, n, part);
    for (let tries = 0; !sent.data && (sent.status === 0 || sent.status >= 500) && tries < 3; tries++) {
      await new Promise((r) => setTimeout(r, 1500 * (tries + 1)));
      sent = await sendPart(id, n, part);
    }
    if (!sent.data) return sent;
    progress((n + 1) / chunks);
    if (sent.data.file) return { data: sent.data.file };
  }
  return fail('Файл не загрузился. Попробуй ещё раз.');
}

function sendPart(id: string, n: number, part: Blob) {
  return call(api.PUT('/api/v1/teach/files/{file_id}/chunks/{n}', {
    params: { path: { file_id: id, n } }, body: part as never, bodySerializer: () => part, headers: { 'Content-Type': 'application/octet-stream' },
  }));
}
