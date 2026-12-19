import { YOUTUBE_ID } from './data/validate';

/**
 * Links de YouTube → { id, start }. Acepta lo que uno copia del celu o la compu:
 *   https://youtu.be/ID?t=95            (botón Compartir)
 *   https://www.youtube.com/watch?v=ID&t=1m35s
 *   https://m.youtube.com/watch?v=ID · music.youtube.com · /shorts/ID · /live/ID · /embed/ID
 *   youtube-nocookie.com/embed/ID?start=95
 * o directamente el id de 11 caracteres. Devuelve null si no es un video de YouTube.
 */
export function parseYoutube(input: string): { id: string; start?: number } | null {
  const text = input.trim();
  if (YOUTUBE_ID.test(text)) return { id: text };
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = url.pathname.split('/')[1] ?? null;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else {
      const m = /^\/(?:shorts|live|embed|v)\/([^/?#]+)/.exec(url.pathname);
      id = m?.[1] ?? null;
    }
  }
  if (!id || !YOUTUBE_ID.test(id)) return null;
  const start = parseStart(url.searchParams.get('t') ?? url.searchParams.get('start') ?? '');
  return start ? { id, start } : { id };
}

/** "95", "95s", "1m35s", "1h2m3s" → segundos. */
export function parseStart(t: string): number | undefined {
  if (!t) return undefined;
  if (/^\d+s?$/.test(t)) return Number.parseInt(t, 10) || undefined;
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
  if (!m || !m[0]) return undefined;
  const s = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return s || undefined;
}

/**
 * Reproductor embebido en modo "privacidad mejorada" (youtube-nocookie.com: no deja
 * cookies hasta que le das play). Se crea recién al tocar la tapa: ver views/videos.ts.
 */
export function youtubeEmbedUrl(id: string, start?: number): string {
  const q = new URLSearchParams({ autoplay: '1', rel: '0', modestbranding: '1', playsinline: '1' });
  if (start) q.set('start', String(start));
  return `https://www.youtube-nocookie.com/embed/${id}?${q}`;
}

export const youtubeWatchUrl = (id: string, start?: number) => `https://www.youtube.com/watch?v=${id}${start ? `&t=${start}s` : ''}`;
