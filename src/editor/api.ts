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

export const loginUrl = () => `${base}admin/login`;
export const logoutUrl = () => `${base}admin/logout`;
