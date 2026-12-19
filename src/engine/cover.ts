import { COVER_TICKET, type LiveEvent, type Video } from '../data/schema';

/**
 * Imagen de portada de un evento (la de la postal del listado).
 *
 * Orden: la elegida a mano en el editor (`cover`) → primera foto → primer video
 * con imagen (cuadro del clip o miniatura de YouTube) → imagen de la entrada.
 * Devuelve rutas de MINIATURA cuando las hay: la postal es chica y el listado
 * puede tener cientos.
 */
export interface Cover {
  /** Para pasar por mediaUrl(). */
  src: string;
  from: 'foto' | 'video' | 'entrada';
}

export function eventCover(e: LiveEvent): Cover | undefined {
  const candidates = coverOptions(e);
  return (e.cover ? candidates.find((c) => c.id === e.cover) : undefined) ?? candidates[0];
}

export interface CoverOption extends Cover {
  /** El valor que se guarda en `LiveEvent.cover`. */
  id: string;
  label: string;
}

/** Todo lo que puede ser portada, en el orden en que se elige solo. Lo usa el editor. */
export function coverOptions(e: Pick<LiveEvent, 'photos' | 'videos' | 'ticket'>): CoverOption[] {
  const out: CoverOption[] = [];
  e.photos.forEach((p, i) => out.push({ id: p.id, src: p.thumb ?? p.src, from: 'foto', label: p.caption || `Foto ${i + 1}` }));
  (e.videos ?? []).forEach((v, i) => {
    const src = videoImage(v);
    if (src) out.push({ id: v.id, src, from: 'video', label: v.caption || `Video ${i + 1}` });
  });
  const t = e.ticket?.image;
  if (t) out.push({ id: COVER_TICKET, src: t.thumb ?? t.src, from: 'entrada', label: 'Entrada' });
  return out;
}

/** Imagen fija de un video: el cuadro guardado del clip o la miniatura de YouTube. */
export function videoImage(v: Video): string | undefined {
  return v.kind === 'clip' ? v.poster : youtubeThumb(v.youtubeId);
}

export const youtubeThumb = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
