export interface Video { service: 'YouTube' | 'Vimeo'; embed: string }

const YOUTUBE = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'www.youtube-nocookie.com']);

/** Ссылка на ролик → адрес плеера. Только сервисы из списка; такой же разбор на сервере — server/blocks.py, parse_video. */
export function parseVideo(text: string): Video | null {
  let url: URL;
  try { url = new URL(text.trim()); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const path = url.pathname.split('/').filter(Boolean);
  if (YOUTUBE.has(url.hostname) || url.hostname === 'youtu.be') {
    const id = url.hostname === 'youtu.be' ? path[0]
      : path[0] === 'watch' ? url.searchParams.get('v')
      : ['embed', 'shorts', 'live'].includes(path[0] ?? '') ? path[1] : null;
    return id && /^[\w-]{11}$/.test(id) ? { service: 'YouTube', embed: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0` } : null;
  }
  if (['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'].includes(url.hostname)) {
    const rest = path[0] === 'video' ? path.slice(1) : path;
    const key = rest[1] ?? url.searchParams.get('h') ?? '';
    if (!/^\d{1,12}$/.test(rest[0] ?? '') || (key && !/^[0-9a-f]{6,20}$/.test(key))) return null;
    return { service: 'Vimeo', embed: `https://player.vimeo.com/video/${rest[0]}?autoplay=1&dnt=1${key ? `&h=${key}` : ''}` };
  }
  return null;
}
