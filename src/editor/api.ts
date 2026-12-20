import type { ChangeSet } from '../data/changes';

const base = import.meta.env.BASE_URL;

export type Session = { state: 'in'; email: string } | { state: 'out' } | { state: 'forbidden'; message: string } | { state: 'unavailable'; message: string };

/**
 * ¿Hay sesión de editor? `/admin/*` está detrás de Cloudflare Access: sin sesión,
 * Access responde con un redirect a su pantalla de login (que fetch no puede seguir
 * entre orígenes), así que lo pedimos con `redirect: 'manual'` y lo tomamos como "afuera".
 */
export async function getSession(): Promise<Session> {
  try {
    const res = await fetch(`${base}admin/api/me`, { redirect: 'manual', credentials: 'same-origin', cache: 'no-store' });
    if (res.type === 'opaqueredirect' || res.status === 401) return { state: 'out' };
    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('json')) return { state: 'unavailable', message: 'El editor solo funciona en la versión publicada en Cloudflare (o con `npm run dev:cf`).' };
    const body = (await res.json()) as { email?: string; error?: string };
    if (res.ok && body.email) return { state: 'in', email: body.email };
    if (res.status === 403) return { state: 'forbidden', message: body.error ?? 'Esta cuenta no puede editar.' };
    return { state: 'unavailable', message: body.error ?? `Error ${res.status}` };
  } catch {
    return { state: 'unavailable', message: 'No hay servidor de edición (estás en local con `npm run dev` o en la demo estática).' };
  }
}

let cached: Promise<Session> | undefined;
/**
 * Lo mismo que getSession pero se consulta una sola vez por carga de página. Lo usan
 * las fichas públicas para mostrar el botón "Editar" solo a quien puede editar,
 * sin pegarle a /admin en cada navegación.
 */
export const sessionOnce = () => (cached ??= getSession());

export class SaveError extends Error {
  constructor(message: string, readonly problems: string[] = []) {
    super(message);
  }
}

export async function saveChanges(changes: ChangeSet): Promise<void> {
  const res = await fetch(`${base}admin/api/save`, {
    method: 'POST',
    redirect: 'manual',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(changes),
  });
  if (res.type === 'opaqueredirect') throw new SaveError('Se venció la sesión. Volvé a ingresar y guardá de nuevo.');
  const body = (await res.json().catch(() => ({}))) as { error?: string; problems?: string[] };
  if (!res.ok) throw new SaveError(body.error ?? `Error ${res.status}`, body.problems ?? []);
}

/** Sube una imagen ya comprimida. Idempotente: el nombre lleva el hash del original. */
export async function uploadImage(key: string, blob: Blob): Promise<void> {
  const res = await fetch(`${base}admin/api/upload?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    redirect: 'manual',
    credentials: 'same-origin',
    headers: { 'content-type': blob.type },
    body: blob,
  });
  if (res.type === 'opaqueredirect') throw new SaveError('Se venció la sesión. Volvé a ingresar y guardá de nuevo.');
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new SaveError(`No se pudo subir una imagen: ${body.error ?? `error ${res.status}`}`);
}

export const loginUrl = () => `${base}admin/login`;
export const logoutUrl = () => `${base}admin/logout`;

/**
 * Sube un clip de video. Usa XMLHttpRequest (y no fetch) porque es lo único que
 * informa el avance de una SUBIDA: con 90 MB por datos móviles hace falta ver el %.
 * XHR sigue los redirects solo: si la sesión de Access venció, el redirect a otro
 * dominio termina en error de red, que se informa como tal.
 */
export function uploadVideo(key: string, blob: Blob, onProgress: (fraction: number) => void): Promise<void> {
  return new Promise((ok, fail) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${base}admin/api/upload?key=${encodeURIComponent(key)}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('content-type', blob.type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let body: { error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText) as { error?: string };
      } catch {
        /* respuesta no JSON (p. ej. la pantalla de login de Access) */
      }
      if (xhr.status >= 200 && xhr.status < 300 && !body.error) ok();
      else if (xhr.responseURL && !xhr.responseURL.includes('/admin/api/upload')) fail(new SaveError('Se venció la sesión. Volvé a ingresar y guardá de nuevo.'));
      else fail(new SaveError(`No se pudo subir un video: ${body.error ?? `error ${xhr.status}`}`));
    };
    xhr.onerror = () => fail(new SaveError('Se cortó la subida del video (¿conexión o sesión vencida?). Probá de nuevo: lo que ya subió no se duplica.'));
    xhr.send(blob);
  });
}

/** Pide al Worker que copie a R2 una imagen enlazada a Deezer/Bandcamp. Devuelve la clave. */
export async function importExternalImage(req: { url: string; collection: 'cds' | 'wishlist'; id: string; thumb: boolean }): Promise<string> {
  const res = await fetch(`${base}admin/api/import-image`, {
    method: 'POST',
    redirect: 'manual',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (res.type === 'opaqueredirect') throw new SaveError('Se venció la sesión. Volvé a ingresar y probá de nuevo.');
  const body = (await res.json().catch(() => ({}))) as { error?: string; key?: string };
  if (!res.ok || !body.key) throw new SaveError(body.error ?? `Error ${res.status}`);
  return body.key;
}
