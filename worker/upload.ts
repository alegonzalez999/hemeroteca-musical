/**
 * Subida de imágenes y clips de video desde el editor: POST /admin/api/upload?key=media/...
 *
 * El navegador ya comprimió la imagen (src/editor/images.ts); acá solo se valida y
 * se guarda en R2. NO toca los JSON: la referencia a la foto se agrega cuando el
 * formulario guarda el registro (así una subida sin "Guardar" no deja datos rotos,
 * como mucho un archivo huérfano de unos cientos de KB).
 */

/** Tope por archivo. Una foto de 1600 px en WebP ronda 200–500 KB; JPEG algo más. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

// media/<colección>/<id del registro>/<hash>[-thumb].<ext> — lo mismo que genera `npm run media`.
const KEY = /^media\/(events|cds|venues|wishlist|todo)\/((?:evt|cd|ven|want|todo)-[a-z0-9-]{1,120})\/([a-f0-9]{10})(-thumb)?\.(webp|jpg)$/;
const PREFIX = { events: 'evt-', cds: 'cd-', venues: 'ven-', wishlist: 'want-', todo: 'todo-' } as const;
const TYPES = { webp: 'image/webp', jpg: 'image/jpeg' } as const;

/**
 * Clips de video del celular. El plan gratis de Cloudflare corta cualquier request de
 * más de 100 MB (decimales), así que el tope queda un poco abajo. El cliente avisa antes
 * de intentar subir; esto es la red de seguridad.
 */
export const MAX_VIDEO_BYTES = 95 * 1000 * 1000;

// Solo recitales tienen videos. MP4 cubre también los .mov del iPhone (mismo contenedor
// ISO-BMFF): se guardan como video/mp4 para que Chrome y Firefox los reproduzcan.
const VIDEO_KEY = /^media\/events\/(evt-[a-z0-9-]{1,120})\/([a-f0-9]{10})\.(mp4|webm)$/;
const VIDEO_TYPES = { mp4: 'video/mp4', webm: 'video/webm' } as const;

export type UploadKind = { ok: true; contentType: string; video: boolean } | { ok: false; error: string };

export function checkUploadKey(key: string): UploadKind {
  const v = VIDEO_KEY.exec(key);
  if (v) return { ok: true, contentType: VIDEO_TYPES[v[3] as keyof typeof VIDEO_TYPES], video: true };
  const m = KEY.exec(key);
  if (!m) return { ok: false, error: 'Ruta de archivo inválida' };
  const [, coll, id, , , ext] = m as unknown as [string, keyof typeof PREFIX, string, string, string, keyof typeof TYPES];
  if (!id.startsWith(PREFIX[coll])) return { ok: false, error: 'La carpeta no coincide con el tipo de registro' };
  return { ok: true, contentType: TYPES[ext], video: false };
}

/** Firma de los primeros bytes de un video: `ftyp` en el byte 4 (MP4/MOV) o la cabecera EBML (WebM). */
export function sniffVideo(bytes: Uint8Array): 'video/mp4' | 'video/webm' | null {
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp') return 'video/mp4';
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  return null;
}

/** Content-Range para una lectura parcial de R2 (o null si se manda el archivo entero). */
export function contentRange(range: R2RangeLike | undefined, size: number): string | null {
  if (!range || size <= 0) return null;
  let start: number, length: number;
  if ('suffix' in range && typeof range.suffix === 'number') {
    length = Math.min(range.suffix, size);
    start = size - length;
  } else {
    start = 'offset' in range && typeof range.offset === 'number' ? range.offset : 0;
    length = 'length' in range && typeof range.length === 'number' ? Math.min(range.length, size - start) : size - start;
  }
  if (length <= 0 || (start === 0 && length >= size)) return null;
  return `bytes ${start}-${start + length - 1}/${size}`;
}

type R2RangeLike = { offset?: number; length?: number } | { suffix: number };

/** Firma real del archivo: no alcanza con el content-type que manda el cliente. */
export function sniffImage(bytes: Uint8Array): 'image/webp' | 'image/jpeg' | null {
  if (bytes.length > 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
