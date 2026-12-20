/**
 * Copia a R2 una imagen que hoy está enlazada a un sitio externo (carátulas que se
 * cargaron apuntando a Deezer o Bandcamp). La baja el Worker, no el navegador, así no
 * hay problemas de CORS, y la guarda con el mismo esquema de nombres que el editor:
 * `media/<colección>/<id>/<hash>[-thumb].<ext>` (hash = SHA-256 del contenido).
 *
 * Solo se aceptan hosts conocidos: no es un proxy abierto.
 */
import { checkUploadKey, MAX_UPLOAD_BYTES, sniffImage } from './upload';

export const IMPORT_HOSTS = ['cdn-images.dzcdn.net', 'e-cdns-images.dzcdn.net', 'f4.bcbits.com'] as const;

export interface ImportRequest {
  url: string;
  collection: 'cds' | 'wishlist';
  id: string;
  thumb: boolean;
}

export function parseImportRequest(body: unknown): ImportRequest | string {
  const b = body as Partial<ImportRequest> | null;
  if (!b || typeof b.url !== 'string' || typeof b.id !== 'string') return 'Faltan url o id';
  if (b.collection !== 'cds' && b.collection !== 'wishlist') return 'Colección no admitida';
  let u: URL;
  try {
    u = new URL(b.url);
  } catch {
    return 'URL inválida';
  }
  if (u.protocol !== 'https:' || !(IMPORT_HOSTS as readonly string[]).includes(u.hostname)) return `Host no admitido: ${u.hostname}`;
  return { url: u.toString(), collection: b.collection, id: b.id, thumb: !!b.thumb };
}

export async function contentHash(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...d.slice(0, 5)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function importKey(r: ImportRequest, hash: string, type: 'image/webp' | 'image/jpeg'): string {
  return `media/${r.collection}/${r.id}/${hash}${r.thumb ? '-thumb' : ''}.${type === 'image/webp' ? 'webp' : 'jpg'}`;
}

/** Baja, valida y guarda. Devuelve la clave en R2 (idempotente: si ya estaba, no la reescribe). */
export async function importImage(r: ImportRequest, bucket: R2Bucket): Promise<{ key: string } | { error: string; status: number }> {
  const res = await fetch(r.url, { redirect: 'follow', cf: { cacheTtl: 0 } } as RequestInit);
  if (!res.ok) return { error: `El sitio de origen respondió ${res.status}`, status: 502 };
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > MAX_UPLOAD_BYTES) return { error: 'La imagen es demasiado grande', status: 413 };
  const type = sniffImage(bytes);
  if (!type) return { error: 'El archivo de origen no es JPEG ni WebP', status: 415 };
  const key = importKey(r, await contentHash(bytes), type);
  const check = checkUploadKey(key);
  if (!check.ok) return { error: check.error, status: 400 };
  if (!(await bucket.head(key))) await bucket.put(key, bytes, { httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000, immutable' } });
  return { key };
}
