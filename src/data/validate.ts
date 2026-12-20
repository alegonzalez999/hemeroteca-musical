import { COVER_TICKET, type Dataset } from './schema';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * Chequeo de integridad referencial. No tira excepciones: devuelve la lista de
 * problemas para mostrarlos en pantalla (y en los tests). Un dataset con errores
 * igual se renderiza; los cruces simplemente ignoran las referencias rotas.
 */
export function validateDataset(ds: Dataset): string[] {
  const errors: string[] = [];
  const allIds = new Map<string, string>();

  const register = (coll: string, id: unknown) => {
    if (typeof id !== 'string' || !id) {
      errors.push(`${coll}: hay un registro sin id`);
      return;
    }
    const prev = allIds.get(id);
    if (prev) errors.push(`id duplicado "${id}" (en ${prev} y ${coll})`);
    else allIds.set(id, coll);
  };
  const date = (where: string, d: string | undefined) => {
    if (d !== undefined && !ISO.test(d)) errors.push(`${where}: fecha inválida "${d}" (usar YYYY-MM-DD)`);
  };

  ds.artists.forEach((a) => register('artists', a.id));
  ds.venues.forEach((v) => register('venues', v.id));
  ds.events.forEach((e) => {
    register('events', e.id);
    e.photos.forEach((p) => register(`events/${e.id}/photos`, p.id));
    (e.videos ?? []).forEach((v) => register(`events/${e.id}/videos`, v.id));
  });
  ds.cds.forEach((c) => register('cds', c.id));
  ds.todo.forEach((t) => register('todo', t.id));
  (ds.wishlist ?? []).forEach((w) => register('wishlist', w.id));

  const artistIds = new Set(ds.artists.map((a) => a.id));
  const venueIds = new Set(ds.venues.map((v) => v.id));
  const eventIds = new Set(ds.events.map((e) => e.id));

  for (const v of ds.venues) {
    if (!Number.isFinite(v.lat) || !Number.isFinite(v.lng)) errors.push(`venue ${v.id}: lat/lng inválidos`);
  }

  for (const e of ds.events) {
    date(`event ${e.id}`, e.date);
    date(`event ${e.id} (endDate)`, e.endDate);
    if (!venueIds.has(e.venueId)) errors.push(`event ${e.id}: venueId "${e.venueId}" no existe`);
    if (e.type === 'recital' && !e.lineup.some((s) => s.status === 'visto')) {
      errors.push(`event ${e.id}: un recital debería tener al menos una banda "visto"`);
    }
    for (const v of e.videos ?? []) {
      if (v.kind === 'youtube') {
        if (!YOUTUBE_ID.test(v.youtubeId ?? '')) errors.push(`event ${e.id} / video ${v.id}: id de YouTube inválido "${v.youtubeId}"`);
      } else if (v.kind === 'clip') {
        if (!v.src) errors.push(`event ${e.id} / video ${v.id}: clip sin archivo`);
      } else errors.push(`event ${e.id} / video ${(v as { id: string }).id}: tipo de video desconocido`);
      date(`event ${e.id} / video ${v.id} (takenAt)`, v.takenAt);
    }
    if (e.cover && e.cover !== COVER_TICKET) {
      const target = e.photos.some((p) => p.id === e.cover) || (e.videos ?? []).some((v) => v.id === e.cover && (v.kind === 'youtube' || !!v.poster));
      if (!target) errors.push(`event ${e.id}: la portada "${e.cover}" no es una foto ni un video con imagen de este evento`);
    } else if (e.cover === COVER_TICKET && !e.ticket?.image) {
      errors.push(`event ${e.id}: la portada es la entrada pero no hay imagen de entrada`);
    }
    const seen = new Set<string>();
    for (const s of e.lineup) {
      if (!artistIds.has(s.artistId)) errors.push(`event ${e.id}: artistId "${s.artistId}" no existe`);
      const key = `${s.artistId}|${s.day ?? ''}`;
      if (seen.has(key)) errors.push(`event ${e.id}: "${s.artistId}" repetido en el line-up`);
      seen.add(key);
      date(`event ${e.id} / ${s.artistId} (day)`, s.day);
    }
  }

  for (const c of ds.cds) {
    if (!artistIds.has(c.artistId)) errors.push(`cd ${c.id}: artistId "${c.artistId}" no existe`);
    date(`cd ${c.id} (acquiredAt)`, c.acquiredAt);
  }

  for (const t of ds.todo) {
    if (!artistIds.has(t.artistId)) errors.push(`todo ${t.id}: artistId "${t.artistId}" no existe`);
    date(`todo ${t.id}`, t.addedAt);
    if (t.fulfilledByEventId && !eventIds.has(t.fulfilledByEventId)) {
      errors.push(`todo ${t.id}: fulfilledByEventId "${t.fulfilledByEventId}" no existe`);
    }
  }
  const todoArtists = new Set<string>();
  for (const t of ds.todo) {
    if (todoArtists.has(t.artistId)) errors.push(`todo: "${t.artistId}" aparece más de una vez`);
    todoArtists.add(t.artistId);
  }

  const cdIds = new Set(ds.cds.map((c) => c.id));
  for (const w of ds.wishlist ?? []) {
    if (!artistIds.has(w.artistId)) errors.push(`wishlist ${w.id}: artistId "${w.artistId}" no existe`);
    if (!w.title?.trim()) errors.push(`wishlist ${w.id}: falta el título`);
    date(`wishlist ${w.id}`, w.addedAt);
    if (w.cdId && !cdIds.has(w.cdId)) errors.push(`wishlist ${w.id}: cdId "${w.cdId}" no existe`);
  }

  return errors;
}
