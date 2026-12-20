/**
 * Compresión de imágenes EN EL NAVEGADOR, antes de subirlas a R2.
 *
 * Hace lo mismo que `npm run media` (scripts/media.mjs) para que las dos vías
 * produzcan archivos equivalentes:
 *   - Orientación EXIF aplicada (createImageBitmap con imageOrientation 'from-image').
 *   - Lado mayor 1600 px (calidad 0.8) + miniatura de 480 px (calidad 0.7).
 *   - Sin metadatos: un canvas re-codifica solo píxeles, así que el GPS y todo el
 *     EXIF se pierden. Solo rescatamos la fecha de la toma (takenAt) leyendo el EXIF a mano.
 *   - Nombre = primeros 10 hex del SHA-256 del ORIGINAL (igual que el script): subir
 *     dos veces la misma foto no la duplica.
 *
 * Formato: WebP. Safari no sabe codificar WebP desde canvas (devuelve PNG): en ese
 * caso caemos a JPEG, que pesa ~25 % más pero sigue siendo 10–20 veces menos que el original.
 *
 * Trade-off: comprimir en el celu tarda ~0,3–1 s por foto y usa RAM (una foto de 12 MP
 * decodificada ocupa ~48 MB). Por eso se procesan de a una, nunca en paralelo.
 */

export const FULL = { size: 1600, quality: 0.8 };
export const THUMB = { size: 480, quality: 0.7 };

export interface Compressed {
  hash: string;
  ext: 'webp' | 'jpg';
  full: Blob;
  thumb: Blob;
  takenAt?: string;
  /** URL local (blob:) de la miniatura, para la vista previa en el formulario. */
  preview: string;
  originalBytes: number;
}

export async function compressImage(file: File): Promise<Compressed> {
  const buf = await file.arrayBuffer();
  const hash = await sha256Hex(buf, 10);
  const takenAt = exifDate(new Uint8Array(buf, 0, Math.min(buf.byteLength, 256 * 1024)));

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([buf], { type: file.type }), { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`No pude leer “${file.name}”. Si es HEIC del iPhone, exportala como JPG (o en el iPhone: Ajustes → Cámara → Formatos → Más compatible).`);
  }
  try {
    const full = await encode(bitmap, FULL.size, FULL.quality);
    const ext = full.type === 'image/webp' ? 'webp' : 'jpg';
    const thumb = await encode(bitmap, THUMB.size, THUMB.quality, ext === 'webp' ? 'image/webp' : 'image/jpeg');
    return { hash, ext, full, thumb, takenAt, preview: URL.createObjectURL(thumb), originalBytes: buf.byteLength };
  } finally {
    bitmap.close();
  }
}

export async function encode(bitmap: ImageBitmap, max: number, quality: number, type = 'image/webp'): Promise<Blob> {
  const { w, h } = fitInside(bitmap.width, bitmap.height, max);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, 0, 0, w, h);
  let blob = await toBlob(canvas, type, quality);
  if (blob.type !== type) blob = await toBlob(canvas, 'image/jpeg', quality + 0.02); // Safari: sin encoder WebP
  canvas.width = canvas.height = 0; // libera la memoria del canvas ya
  return blob;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('El navegador no pudo comprimir la imagen.'))), type, quality));
}

/** Escala para que el lado mayor sea ≤ max, sin agrandar nunca. */
export function fitInside(w: number, h: number, max: number) {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

export async function sha256Hex(buf: ArrayBuffer, chars = 64): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, chars);
}

/**
 * Fecha de la toma desde los bytes crudos del EXIF (mismo criterio que el script:
 * las fechas EXIF son texto "YYYY:MM:DD HH:MM:SS" y DateTimeOriginal es la más vieja).
 */
export function exifDate(bytes: Uint8Array): string | undefined {
  let text = '';
  for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
  const found = [...text.matchAll(/(\d{4}):(\d{2}):(\d{2}) \d{2}:\d{2}:\d{2}/g)]
    .map((m) => `${m[1]}-${m[2]}-${m[3]}`)
    .filter((d) => d > '1900' && !d.startsWith('0000'));
  return found.sort()[0];
}

/** Claves en R2: mismas carpetas que `npm run media`. */
export function mediaKeys(collection: 'events' | 'cds' | 'venues' | 'wishlist' | 'todo', recordId: string, c: Pick<Compressed, 'hash' | 'ext'>) {
  const dir = `media/${collection}/${recordId}`;
  return { src: `${dir}/${c.hash}.${c.ext}`, thumb: `${dir}/${c.hash}-thumb.${c.ext}` };
}

export function kb(n: number) {
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
}
