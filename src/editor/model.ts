import type { Track } from '../data/schema';
import { norm } from '../util';

/** "Él Mató a un Policía Motorizado" → "el-mato-a-un-policia-motorizado" */
export function slugify(text: string, max = 48): string {
  return (
    norm(text)
      .replace(/&/g, ' y ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, max)
      .replace(/-+$/g, '') || 'sin-nombre'
  );
}

/**
 * Arma un id con prefijo que no choque con los existentes. Los ids son la clave
 * de todos los cruces: una vez creado, el editor nunca lo cambia (aunque después
 * edites el título).
 */
export function uniqueId(prefix: string, base: string, taken: Set<string>): string {
  const root = `${prefix}-${slugify(base)}`;
  if (!taken.has(root)) return root;
  for (let i = 2; ; i++) {
    const id = `${root}-${i}`;
    if (!taken.has(id)) return id;
  }
}

/**
 * Tracklist en texto libre, una línea por tema. Acepta:
 *   "1. Hot Thoughts 3:44"   "Hot Thoughts - 3:44"   "02 Shotgun"
 * El número de la línea manda si no viene escrito.
 */
export function parseTracklist(text: string): Track[] {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.map((line, i) => {
    let rest = line;
    let n = i + 1;
    const num = rest.match(/^(\d{1,3})\s*[.)\-–]?\s+/);
    if (num) {
      n = Number(num[1]);
      rest = rest.slice(num[0].length);
    }
    let duration: string | undefined;
    const dur = rest.match(/\s*[-–(]?\s*(\d{1,2}:\d{2})\)?\s*$/);
    if (dur && dur.index! > 0) {
      duration = dur[1];
      rest = rest.slice(0, dur.index).trim();
    }
    return duration ? { n, title: rest, duration } : { n, title: rest };
  });
}

export function formatTracklist(tracks: Track[]): string {
  return tracks.map((t) => `${t.n}. ${t.title}${t.duration ? ' ' + t.duration : ''}`).join('\n');
}

/** Quita claves vacías ("" / undefined / listas vacías opcionales) antes de guardar. */
export function compact<T extends object>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v))) continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) continue;
    out[k] = v;
  }
  return out as T;
}
