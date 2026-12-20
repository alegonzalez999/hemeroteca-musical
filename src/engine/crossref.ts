import type { Artist, Cd, Dataset, ID, ISODate, LineupSlot, LiveEvent, TodoItem, Venue, WishCd } from '../data/schema';
import { norm } from '../util';

/**
 * Motor de cruces.
 *
 * Toma el dataset normalizado y construye, una sola vez al cargar, todos los
 * índices derivados. Es una función pura (sin DOM) y se testea con Vitest.
 * Costo: O(eventos × line-up + cds + todo); para miles de registros es instantáneo,
 * así que no vale la pena cachear ni hacer nada incremental.
 */

export interface ShowRef {
  event: LiveEvent;
  slot: LineupSlot;
}

export type LateDiscovery =
  | { kind: 'cd'; date: ISODate; cd: Cd }
  | { kind: 'show'; date: ISODate; event: LiveEvent };

/** Una banda que estaba en el line-up de un evento al que fui, pero no vi. */
export interface NearMiss {
  event: LiveEvent;
  slot: LineupSlot;
  /** Lo que pasó DESPUÉS con esa banda: CDs comprados o shows vistos. Si no está vacío,
   *  es un "descubrimiento tardío". */
  later: LateDiscovery[];
}

export type TodoStatus = 'pendiente' | 'cumplido' | 'improbable';

export interface TodoResolved {
  item: TodoItem;
  artist: Artist;
  status: TodoStatus;
  fulfilledBy?: LiveEvent;
  /** true si el vínculo lo dedujo el motor (no estaba cargado a mano). */
  auto: boolean;
}

/** CD a buscar, ya cruzado con la colección. */
export interface WishResolved {
  item: WishCd;
  artist: Artist;
  /** El CD de la colección que lo cumple (por vínculo manual o mismo artista + título). */
  got?: Cd;
  auto: boolean;
}

export type TimelineKind = 'show' | 'near-miss' | 'cd' | 'todo-alta' | 'todo-cumplido';

export interface TimelineEntry {
  date: ISODate;
  kind: TimelineKind;
  label: string;
  /** Hash de destino (#/...) */
  href: string;
}

export interface ArtistIndex {
  artist: Artist;
  shows: ShowRef[];
  nearMisses: NearMiss[];
  cds: Cd[];
  todo?: TodoResolved;
  timeline: TimelineEntry[];
}

export interface CrossIndex {
  artists: Map<ID, ArtistIndex>;
  venues: Map<ID, Venue>;
  events: Map<ID, LiveEvent>;
  cds: Map<ID, Cd>;
  /** Eventos ordenados cronológicamente (ascendente). */
  eventsSorted: LiveEvent[];
  /** Pila de shows por venue, del más reciente al más viejo. */
  venueStacks: Map<ID, LiveEvent[]>;
  /** Todos los near-misses que después se convirtieron en CD o show. */
  lateDiscoveries: NearMiss[];
  todo: TodoResolved[];
  wishlist: WishResolved[];
}

const byDate = <T extends { date: ISODate }>(a: T, b: T) => a.date.localeCompare(b.date);
/** Fecha efectiva de un slot: el día del festival si está, si no la fecha del evento. */
export const slotDate = (e: LiveEvent, s: LineupSlot): ISODate => s.day ?? e.date;

export function buildIndex(ds: Dataset): CrossIndex {
  const venues = new Map(ds.venues.map((v) => [v.id, v]));
  const events = new Map(ds.events.map((e) => [e.id, e]));
  const cds = new Map(ds.cds.map((c) => [c.id, c]));
  const eventsSorted = [...ds.events].sort(byDate);

  const artists = new Map<ID, ArtistIndex>(
    ds.artists.map((a) => [a.id, { artist: a, shows: [], nearMisses: [], cds: [], timeline: [] }]),
  );

  // 1) Shows vistos y near-misses, recorriendo los line-ups en orden cronológico.
  for (const event of eventsSorted) {
    for (const slot of event.lineup) {
      const ai = artists.get(slot.artistId);
      if (!ai) continue; // referencia rota: la reporta validateDataset
      if (slot.status === 'visto') ai.shows.push({ event, slot });
      else ai.nearMisses.push({ event, slot, later: [] });
    }
  }

  // 2) CDs por artista (por año de edición).
  for (const cd of ds.cds) artists.get(cd.artistId)?.cds.push(cd);
  for (const ai of artists.values()) ai.cds.sort((a, b) => a.year - b.year);

  // 3) Descubrimientos tardíos: para cada near-miss, CDs adquiridos y shows vistos
  //    estrictamente después de la fecha en que me lo perdí.
  const lateDiscoveries: NearMiss[] = [];
  for (const ai of artists.values()) {
    for (const nm of ai.nearMisses) {
      const missedOn = slotDate(nm.event, nm.slot);
      for (const cd of ai.cds) {
        if (cd.acquiredAt && cd.acquiredAt > missedOn) nm.later.push({ kind: 'cd', date: cd.acquiredAt, cd });
      }
      for (const s of ai.shows) {
        const d = slotDate(s.event, s.slot);
        if (d > missedOn) nm.later.push({ kind: 'show', date: d, event: s.event });
      }
      nm.later.sort(byDate);
      if (nm.later.length) lateDiscoveries.push(nm);
    }
  }
  lateDiscoveries.sort((a, b) => a.event.date.localeCompare(b.event.date));

  // 4) To-Do: vínculo manual > primer show visto desde que lo anoté > estado de la banda.
  const todo: TodoResolved[] = [];
  for (const item of ds.todo) {
    const ai = artists.get(item.artistId);
    if (!ai) continue;
    todo.push((ai.todo = resolveTodo(item, ai, events)));
  }

  // 4b) CDs a buscar: vínculo manual > mismo artista y mismo título en la colección.
  const wishlist: WishResolved[] = [];
  for (const item of ds.wishlist ?? []) {
    const ai = artists.get(item.artistId);
    if (!ai) continue;
    const manual = item.cdId ? cds.get(item.cdId) : undefined;
    const key = titleKey(item.title);
    const got = manual ?? ai.cds.find((c) => titleKey(c.title) === key);
    wishlist.push({ item, artist: ai.artist, got, auto: !manual && !!got });
  }

  // 5) Pila por venue (más reciente arriba).
  const venueStacks = new Map<ID, LiveEvent[]>(ds.venues.map((v) => [v.id, []]));
  for (const e of eventsSorted) venueStacks.get(e.venueId)?.unshift(e);

  // 6) Línea de tiempo personal por artista.
  for (const ai of artists.values()) ai.timeline = buildTimeline(ai);

  return { artists, venues, events, cds, eventsSorted, venueStacks, lateDiscoveries, todo, wishlist };
}

/** Para comparar títulos: sin tildes, mayúsculas ni signos ("Kill 'Em All" = "kill em all"). */
const titleKey = (t: string) => norm(t).replace(/['’´`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

function resolveTodo(item: TodoItem, ai: ArtistIndex, events: Map<ID, LiveEvent>): TodoResolved {
  const base = { item, artist: ai.artist };
  if (item.fulfilledByEventId) {
    const ev = events.get(item.fulfilledByEventId);
    if (ev) return { ...base, status: 'cumplido', fulfilledBy: ev, auto: false };
  }
  const first = ai.shows.find((s) => slotDate(s.event, s.slot) >= item.addedAt);
  if (first) return { ...base, status: 'cumplido', fulfilledBy: first.event, auto: true };
  return { ...base, status: ai.artist.status === 'separado' ? 'improbable' : 'pendiente', auto: false };
}

function buildTimeline(ai: ArtistIndex): TimelineEntry[] {
  const t: TimelineEntry[] = [];
  for (const s of ai.shows) {
    t.push({ date: slotDate(s.event, s.slot), kind: 'show', label: `Visto en ${s.event.title}`, href: `#/recitales/${s.event.id}` });
  }
  for (const nm of ai.nearMisses) {
    t.push({
      date: slotDate(nm.event, nm.slot),
      kind: 'near-miss',
      label: `Me lo perdí en ${nm.event.title}${nm.slot.notes ? ` (${nm.slot.notes})` : ''}`,
      href: `#/recitales/${nm.event.id}?capa=lineup`,
    });
  }
  for (const cd of ai.cds) {
    if (cd.acquiredAt) t.push({ date: cd.acquiredAt, kind: 'cd', label: `Entró a la colección: ${cd.title}`, href: `#/cds/${cd.id}` });
  }
  if (ai.todo) {
    t.push({ date: ai.todo.item.addedAt, kind: 'todo-alta', label: 'Anotado en el To-Do', href: '#/todo' });
    if (ai.todo.fulfilledBy) {
      t.push({ date: ai.todo.fulfilledBy.date, kind: 'todo-cumplido', label: 'To-Do cumplido', href: `#/recitales/${ai.todo.fulfilledBy.id}` });
    }
  }
  // Mismo día: el orden lógico es alta → near-miss → show → cumplido → cd.
  const order: TimelineKind[] = ['todo-alta', 'near-miss', 'show', 'todo-cumplido', 'cd'];
  return t.sort((a, b) => a.date.localeCompare(b.date) || order.indexOf(a.kind) - order.indexOf(b.kind));
}

/** Estado de un slot para pintar el line-up: near-miss "tardío" si después hubo CD/show. */
export function slotBadge(index: CrossIndex, event: LiveEvent, slot: LineupSlot): NearMiss | undefined {
  if (slot.status === 'visto') return undefined;
  return index.artists.get(slot.artistId)?.nearMisses.find((n) => n.event.id === event.id && n.slot === slot);
}
