/** Hash FNV-1a de 32 bits: estable entre sesiones, sirve como semilla. */
export function hash(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** PRNG determinístico (mulberry32): misma foto → misma rotación inicial siempre. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

const dateFmt = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortFmt = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

export const fmtDate = (iso: string) => dateFmt.format(new Date(iso + 'T00:00:00Z'));
export const fmtShort = (iso: string) => shortFmt.format(new Date(iso + 'T00:00:00Z'));
export const year = (iso: string) => iso.slice(0, 4);

export function fmtRange(from: string, to?: string) {
  return to && to !== from ? `${fmtDate(from)} – ${fmtDate(to)}` : fmtDate(from);
}

export const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
