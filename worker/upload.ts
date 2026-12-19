/**
 * Subida de imágenes desde el editor: POST /admin/api/upload?key=media/...
 *
 * El navegador ya comprimió la imagen (src/editor/images.ts); acá solo se valida y
 * se guarda en R2. NO toca los JSON: la referencia a la foto se agrega cuando el
 * formulario guarda el registro (así una subida sin "Guardar" no deja datos rotos,
 * como mucho un archivo huérfano de unos cientos de KB).
 */

/** Tope por archivo. Una foto de 1600 px en WebP ronda 200–500 KB; JPEG algo más. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

// media/<colección>/<id del registro>/<hash>[-thumb].<ext> — lo mismo que genera `npm run media`.
const KEY = /^media\/(events|cds|venues)\/((?:evt|cd|ven)-[a-z0-9-]{1,120})\/([a-f0-9]{10})(-thumb)?\.(webp|jpg)$/;
const PREFIX = { events: 'evt-', cds: 'cd-', venues: 'ven-' } as const;
const TYPES = { webp: 'image/webp', jpg: 'image/jpeg' } as const;

export function checkUploadKey(key: string): { ok: true; contentType: string } | { ok: false; error: string } {
  const m = KEY.exec(key);
  if (!m) return { ok: false, error: 'Ruta de imagen inválida' };
  const [, coll, id, , , ext] = m as unknown as [string, keyof typeof PREFIX, string, string, string, keyof typeof TYPES];
  if (!id.startsWith(PREFIX[coll])) return { ok: false, error: 'La carpeta no coincide con el tipo de registro' };
  return { ok: true, contentType: TYPES[ext] };
}

/** Firma real del archivo: no alcanza con el content-type que manda el cliente. */
export function sniffImage(bytes: Uint8Array): 'image/webp' | 'image/jpeg' | null {
  if (bytes.length > 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
