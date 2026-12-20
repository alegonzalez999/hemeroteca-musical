/**
 * Modelo de datos relacional de la hemeroteca.
 *
 * Reglas:
 * - Cada entidad tiene un `id` único y estable (slug con prefijo: art-, ven-, evt-, cd-, todo-, ph-, vid-).
 *   No cambies un id una vez usado: es la clave de todos los cruces y de las posiciones
 *   guardadas en la mesa de fotos.
 * - Las relaciones son siempre por id (artistId, venueId, eventId). Nada se duplica:
 *   "shows por artista", "near-misses", "pila por venue", etc. se CALCULAN en
 *   `engine/crossref.ts`, nunca se cargan a mano.
 * - Fechas en ISO 8601 (`YYYY-MM-DD`), que además ordenan bien como strings.
 */

export type ID = string;
export type ISODate = string;

/** Referencia a un archivo de imagen. `src` puede ser:
 *  - ruta relativa a /public (ej. `media/private/2018/festival/ticket.webp`)
 *  - `ph:Texto` → placeholder SVG generado en el cliente (solo para el dataset de ejemplo)
 *  - URL absoluta (https:, data:) */
export interface Media {
  src: string;
  /** Miniatura liviana opcional para grillas/mesa (recomendado ≤ 600px de lado). */
  thumb?: string;
  caption?: string;
  notes?: string;
  credit?: string;
}

export interface Photo extends Media {
  id: ID;
  takenAt?: ISODate;
}

/**
 * Video de un recital. Dos orígenes:
 *  - `clip`: archivo corto del celular guardado en R2 (`src` = `media/events/<id>/<hash>.mp4`).
 *    `poster` es un cuadro del video ya comprimido como imagen (lo genera el editor).
 *  - `youtube`: link a YouTube (idealmente "no listado"). Se guarda solo el id del video
 *    (11 caracteres) y, si el link lo traía, el segundo de inicio.
 */
interface VideoBase {
  id: ID;
  caption?: string;
  takenAt?: ISODate;
}
export interface ClipVideo extends VideoBase {
  kind: 'clip';
  src: string;
  poster?: string;
  /** Duración en segundos (redondeada), para mostrarla sin descargar el video. */
  duration?: number;
}
export interface YoutubeVideo extends VideoBase {
  kind: 'youtube';
  youtubeId: string;
  start?: number;
}
export type Video = ClipVideo | YoutubeVideo;

/** Valor especial de `LiveEvent.cover`: usar la imagen de la entrada como portada. */
export const COVER_TICKET = 'entrada';

export type ArtistStatus = 'activo' | 'en-pausa' | 'separado' | 'desconocido';

export interface Artist {
  id: ID;
  name: string;
  country?: string;
  genres?: string[];
  status: ArtistStatus;
  notes?: string;
}

export type VenueKind = 'estadio' | 'club' | 'teatro' | 'predio' | 'otro';

export interface Venue {
  id: ID;
  name: string;
  city: string;
  country: string;
  lat: number;
  lng: number;
  kind: VenueKind;
  capacity?: number;
  /** Foto del lugar vacío (o render). Si falta se dibuja un escenario 3D en CSS. */
  emptyImage?: Media;
  notes?: string;
}

/** Estado de una banda dentro del line-up de un evento, desde MI punto de vista. */
export type SlotStatus = 'visto' | 'no-visto' | 'ignorado';

export interface LineupSlot {
  artistId: ID;
  status: SlotStatus;
  /** Día del festival (ISO) si dura más de uno. */
  day?: ISODate;
  stage?: string;
  /** Hora aproximada, `HH:MM`. */
  time?: string;
  notes?: string;
}

export type TicketKind = 'fisico' | 'pulsera' | 'digital';

export interface Ticket {
  kind: TicketKind;
  image?: Media;
  price?: number;
  currency?: string;
  seller?: string;
  sector?: string;
  notes?: string;
}

export type EventType = 'recital' | 'festival';

export interface LiveEvent {
  id: ID;
  type: EventType;
  title: string;
  date: ISODate;
  endDate?: ISODate;
  venueId: ID;
  /** Etapa personal ("Facultad", "Primer laburo"…). Sirve para el filtro de contexto. */
  lifeStage?: string;
  /** Con quién fui, cómo llegué, qué pasaba en ese momento. */
  context?: string;
  ticket?: Ticket;
  photos: Photo[];
  /** Opcional: los datos viejos no lo traen. */
  videos?: Video[];
  /** Imagen de la postal en el listado: id de una foto, id de un video (usa su cuadro
   *  o la miniatura de YouTube) o `'entrada'`. Si falta se elige sola: primera foto →
   *  primer video → entrada. Ver `eventCover()` en engine/cover.ts. */
  cover?: ID;
  lineup: LineupSlot[];
}

export type CdFormat = 'CD' | 'CD+DVD' | '2xCD' | 'Box' | 'Single';

export interface Track {
  n: number;
  title: string;
  /** `m:ss` */
  duration?: string;
}

export interface Cd {
  id: ID;
  artistId: ID;
  title: string;
  year: number;
  format: CdFormat;
  label?: string;
  catalogNumber?: string;
  edition?: string;
  /** Dónde/cómo lo conseguí. */
  origin?: string;
  /** Fecha en que entró a la colección: clave para detectar descubrimientos tardíos. */
  acquiredAt?: ISODate;
  images: {
    front?: Media;
    back?: Media;
    booklet?: Media[];
  };
  tracklist: Track[];
  notes?: string;
}

export type TodoPriority = 'antes-de-morir' | 'me-gustaria' | 'si-se-da';

export interface TodoItem {
  id: ID;
  artistId: ID;
  priority: TodoPriority;
  addedAt: ISODate;
  notes?: string;
  /** Vínculo manual opcional. Si falta, el motor busca el primer show visto
   *  posterior a `addedAt` y marca el ítem como cumplido automáticamente. */
  fulfilledByEventId?: ID;
  /** Imagen de referencia propia (opcional). Si falta, la ficha usa la carátula de un
   *  CD de la banda (Discoteca o "a buscar"). */
  image?: Media;
}

/**
 * CD que quiero conseguir (la lista para llevar a la disquería). Pasa a "conseguido"
 * solo cuando entra a la colección un CD del mismo artista con el mismo título
 * (sin importar mayúsculas ni tildes), o el que se vincule a mano con `cdId`.
 * Reusa las prioridades del To-Do con otra etiqueta (WISH_PRIORITY_LABEL).
 */
export interface WishCd {
  id: ID;
  artistId: ID;
  title: string;
  year?: number;
  priority: TodoPriority;
  addedAt: ISODate;
  /** Qué edición busco ("la nacional", "no el remaster", "con el DVD"…). */
  edition?: string;
  notes?: string;
  /** Vínculo manual con el CD de la colección, si el título no coincide. */
  cdId?: ID;
  /** Carátula de referencia. Al comprarlo se reusa como portada del CD en la Discoteca. */
  cover?: Media;
}

export interface Dataset {
  artists: Artist[];
  venues: Venue[];
  events: LiveEvent[];
  cds: Cd[];
  todo: TodoItem[];
  wishlist: WishCd[];
}

export const COLLECTIONS = ['artists', 'venues', 'events', 'cds', 'todo', 'wishlist'] as const;
export type CollectionName = (typeof COLLECTIONS)[number];
/** Colecciones agregadas después de la v1: si el archivo no existe todavía, cuentan como lista vacía. */
export const OPTIONAL_COLLECTIONS: readonly CollectionName[] = ['wishlist'];

export const PRIORITY_LABEL: Record<TodoPriority, string> = {
  'antes-de-morir': 'Sí o sí antes de morir',
  'me-gustaria': 'Me gustaría ver',
  'si-se-da': 'Si tengo la oportunidad',
};

export const WISH_PRIORITY_LABEL: Record<TodoPriority, string> = {
  'antes-de-morir': 'Lo compro sí o sí',
  'me-gustaria': 'Me gustaría tenerlo',
  'si-se-da': 'Si aparece a buen precio',
};

export const SLOT_LABEL: Record<SlotStatus, string> = {
  visto: 'Vista',
  'no-visto': 'No vista',
  ignorado: 'Ignorada',
};

export const STATUS_LABEL: Record<ArtistStatus, string> = {
  activo: 'En actividad',
  'en-pausa': 'En pausa',
  separado: 'Separada',
  desconocido: 'Sin datos',
};

export const TICKET_LABEL: Record<TicketKind, string> = {
  fisico: 'Entrada física',
  pulsera: 'Pulsera',
  digital: 'Entrada digital',
};
