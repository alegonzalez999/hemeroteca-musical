import { hash } from './util';

/**
 * Resuelve el `src` de un Media a una URL usable en <img>.
 *  - `ph:Texto` → SVG generado (solo para el dataset de ejemplo; pesa ~1 KB y no
 *    requiere subir imágenes al repo).
 *  - URLs absolutas pasan tal cual.
 *  - Rutas relativas se resuelven contra BASE_URL (funciona en Pages y en local).
 */
export function mediaUrl(src: string): string {
  if (src.startsWith('ph:')) return placeholder(src.slice(3));
  if (/^(https?:|data:|blob:)/.test(src)) return src;
  return import.meta.env.BASE_URL + src.replace(/^\/+/, '');
}

const cache = new Map<string, string>();

export function placeholder(label: string, w = 800, h = 600): string {
  const key = `${label}|${w}|${h}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const hue = hash(label) % 360;
  const fs = Math.round(w / 16);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="hsl(${hue} 42% 38%)"/><stop offset="1" stop-color="hsl(${(hue + 50) % 360} 48% 16%)"/>` +
    `</linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>` +
    `<circle cx="${w * 0.78}" cy="${h * 0.25}" r="${h * 0.35}" fill="rgba(255,255,255,.06)"/>` +
    `<text x="50%" y="52%" fill="rgba(255,255,255,.88)" font-family="system-ui,sans-serif" font-size="${fs}" ` +
    `text-anchor="middle" dominant-baseline="middle">${escapeXml(label)}</text></svg>`;
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  cache.set(key, url);
  return url;
}

function escapeXml(t: string) {
  return t.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
}
