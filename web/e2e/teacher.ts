import { crc32, deflateSync } from 'node:zlib';
import type { APIRequestContext } from '@playwright/test';
import { API, admin, expect } from './helpers';

/** Картинка нужного размера одним цветом. */
export function png(width: number, height: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([255, 159, 10]))]);
  const rows = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', rows), chunk('IEND', Buffer.alloc(0))]);
}

const text = (words: string) => ({ id: crypto.randomUUID(), type: 'text', doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] } });

/** Курс преподавателя прямо через API: сам конструктор проверяет course.spec.ts. */
export class Teacher {
  slug = '';
  id = '';
  lessons: string[] = [];
  private module = '';
  private constructor(private request: APIRequestContext, private token: string, private ip: string, readonly title: string) {}

  async api(method: string, path: string, data?: object) {
    const r = await this.request.fetch(`${API}/api/v1${path}`, { method, data, headers: { Authorization: `Bearer ${this.token}`, 'x-forwarded-for': this.ip } });
    expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBe(true);
    return await r.json() as Record<string, never> & { id: string; slug: string; revision: number };
  }
  async lesson(title: string, body: string, image?: string) {
    const { id } = await this.api('POST', `/teach/modules/${this.module}/lessons`, { title });
    await this.write(id, { blocks: [text(body), ...(image ? [{ id: crypto.randomUUID(), type: 'image', file_id: image, alt: 'Схема', caption: '' }] : [])] });
    this.lessons.push(id);
    return id;
  }
  async write(id: string, patch: object) {
    const { revision } = await this.api('GET', `/teach/lessons/${id}`);
    await this.api('PATCH', `/teach/lessons/${id}`, { revision, ...patch });
  }
  async image(png: Buffer) {
    const { id } = await this.api('POST', `/teach/courses/${this.id}/files`, { name: 'схема.png', size: png.length, kind: 'image', width: 1, height: 1 });
    await this.api('PUT', `/teach/files/${id}/chunks/0`, png);
    return id;
  }
  async publish() { this.slug = (await this.api('POST', `/teach/courses/${this.id}/publish`)).slug; }

  static async course(request: APIRequestContext, ip: string, title: string) {
    const { token } = await admin(request, ip);
    const t = new Teacher(request, token, ip, title);
    await t.api('PATCH', '/me', { name: 'Марат Ахметов' });
    t.id = (await t.api('POST', '/teach/courses', { title })).id;
    const { revision } = await t.api('GET', `/teach/courses/${t.id}`);
    await t.api('PATCH', `/teach/courses/${t.id}`, { revision, summary: 'Первые программы за две недели.', category: 'programming', level: 'beginner', hours: 12, outcomes: ['Писать программы'] });
    t.module = (await t.api('POST', `/teach/courses/${t.id}/modules`, { title: 'Первые шаги' })).id;
    await t.lesson('Переменные', 'Переменная хранит значение.');
    await t.lesson('Условия', 'Условие выбирает путь.');
    await t.lesson('Циклы', 'Цикл повторяет действие.');
    await t.publish();
    return t;
  }
}
