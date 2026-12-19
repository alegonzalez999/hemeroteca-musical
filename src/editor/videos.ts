/**
 * Preparación de clips de video EN EL NAVEGADOR, antes de subirlos a R2.
 *
 * No se recomprime el video: eso necesitaría ffmpeg.wasm (~30 MB de descarga y
 * minutos de CPU en un celu). Se sube tal cual sale de la cámara, con un tope de
 * 95 MB por archivo (límite de 100 MB por request del plan gratis de Cloudflare).
 * Un minuto en 1080p ronda 100–130 MB: el tope alcanza para ~40–60 s en 1080p o
 * ~2 min en 720p. Para temas o shows enteros está el link de YouTube.
 *
 * Lo que sí se hace acá:
 *  - Validar formato (firma real del archivo, no la extensión) y tamaño, y avisar ya.
 *  - Leer la duración y sacar un cuadro (a ~1 s) como imagen de tapa: así la ficha
 *    muestra algo sin descargar ni un byte del video (preload="none").
 *  - Nombre = hash del archivo, igual que las fotos: subir dos veces el mismo clip no lo
 *    duplica. Para no leer 90 MB en memoria solo para el hash, se usan el tamaño más
 *    los primeros 4 MB y el último 1 MB (en MP4 ahí están el encabezado y el índice).
 */
import { encode, sha256Hex, kb } from './images';

export const MAX_VIDEO_BYTES = 95 * 1000 * 1000;
export const POSTER = { size: 960, quality: 0.75 };

export interface PreparedClip {
  hash: string;
  ext: 'mp4' | 'webm';
  /** El archivo original, con el content-type que espera el Worker. */
  file: Blob;
  poster?: Blob;
  /** blob: de la tapa (o vacío si no se pudo sacar un cuadro). */
  preview: string;
  duration?: number;
  bytes: number;
}

export async function prepareClip(file: File): Promise<PreparedClip> {
  if (file.size > MAX_VIDEO_BYTES) {
    throw new Error(`“${file.name}” pesa ${kb(file.size)} y el máximo es 95 MB. Recortalo (en el celu: Editar → recortar) o subilo a YouTube como “no listado” y pegá el link.`);
  }
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const kind = videoKind(head);
  if (!kind) throw new Error(`“${file.name}” no es un video MP4, MOV o WebM.`);

  const hash = await clipHash(file);
  const type = kind === 'mp4' ? 'video/mp4' : 'video/webm';
  const blob = new Blob([file], { type });
  const frame = await grabFrame(blob).catch(() => undefined);
  return {
    hash,
    ext: kind,
    file: blob,
    poster: frame?.poster,
    preview: frame?.poster ? URL.createObjectURL(frame.poster) : '',
    duration: frame?.duration,
    bytes: file.size,
  };
}

export function videoKind(b: Uint8Array): 'mp4' | 'webm' | null {
  if (b.length >= 12 && String.fromCharCode(b[4], b[5], b[6], b[7]) === 'ftyp') return 'mp4';
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm';
  return null;
}

async function clipHash(file: Blob): Promise<string> {
  const head = await file.slice(0, 4 * 1024 * 1024).arrayBuffer();
  const tail = file.size > 5 * 1024 * 1024 ? await file.slice(file.size - 1024 * 1024).arrayBuffer() : new ArrayBuffer(0);
  const size = new TextEncoder().encode(String(file.size));
  return sha256Hex(await new Blob([size, head, tail]).arrayBuffer(), 10);
}

/**
 * Carga el video en un <video> fuera de pantalla, salta a ~1 s y copia ese cuadro.
 * Puede fallar si el navegador no decodifica el códec (p. ej. HEVC del iPhone en
 * Firefox): en ese caso el clip se sube igual, sin tapa.
 */
function grabFrame(blob: Blob): Promise<{ poster?: Blob; duration?: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    const done = (fn: () => void) => {
      clearTimeout(timer);
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
      fn();
    };
    const timer = setTimeout(() => done(() => reject(new Error('timeout'))), 15000);
    let duration: number | undefined;
    v.onloadedmetadata = () => {
      duration = Number.isFinite(v.duration) ? Math.round(v.duration) : undefined;
      v.currentTime = Math.min(1, (v.duration || 2) / 3);
    };
    v.onseeked = async () => {
      try {
        if (!v.videoWidth) throw new Error('sin imagen');
        const poster = await captureFrame(v);
        done(() => resolve({ poster, duration }));
      } catch {
        done(() => resolve({ duration }));
      }
    };
    v.onerror = () => done(() => (duration ? resolve({ duration }) : reject(new Error('no se pudo leer'))));
    v.src = url;
  });
}

/** Copia el cuadro que muestra ahora un <video> y lo comprime como imagen de tapa. */
export async function captureFrame(v: HTMLVideoElement): Promise<Blob> {
  if (!v.videoWidth) throw new Error('El navegador no puede mostrar este video (¿HEVC en Firefox?).');
  const bitmap = await createImageBitmap(v);
  try {
    return await encode(bitmap, POSTER.size, POSTER.quality);
  } finally {
    bitmap.close();
  }
}

export function fmtDuration(s?: number) {
  if (!s) return '';
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
