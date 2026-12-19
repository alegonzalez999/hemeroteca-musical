import { h } from '../dom';
import { photoTable, videoAsPhoto, type TablePhoto } from '../components/photoTable';
import { fmtShort } from '../util';
import { pageHead, type ViewCtx } from './shared';

/**
 * Vista global de la mesa: todas las fotos de todos los eventos, o las de uno.
 * Rendimiento: con cientos de fotos conviene cargar `thumb` (≤600px, webp/avif);
 * la mesa usa la miniatura y el modal recién pide el original.
 */
export function mesaView(ctx: ViewCtx, query: URLSearchParams): HTMLElement {
  const evId = query.get('evento') ?? '';
  const events = [...ctx.index.eventsSorted].reverse().filter((e) => e.photos.length || e.videos?.length);
  const count = (e: (typeof events)[number]) => e.photos.length + (e.videos?.length ?? 0);
  const pick = events.filter((e) => !evId || e.id === evId);
  const photos: TablePhoto[] = pick.flatMap((e) =>
    [...e.photos, ...(e.videos ?? []).map(videoAsPhoto)].map((p) => ({ ...p, subtitle: `${e.title} · ${fmtShort(e.date)}`, href: `#/recitales/${e.id}` })),
  );

  const selector = h(
    'label',
    null,
    'Evento ',
    h(
      'select',
      { onchange: (ev: Event) => (location.hash = `#/mesa${(ev.target as HTMLSelectElement).value ? '?evento=' + (ev.target as HTMLSelectElement).value : ''}`) },
      h('option', { value: '' }, `Todo (${events.reduce((n, e) => n + count(e), 0)})`),
      events.map((e) => h('option', { value: e.id, selected: e.id === evId }, `${fmtShort(e.date)} — ${e.title} (${count(e)})`)),
    ),
  );

  return h(
    'div',
    null,
    pageHead('Mesa de fotos', 'Las fotos quedan donde las dejes (se guarda en este navegador).'),
    h('div', { class: 'filters' }, selector),
    photoTable({ photos, storageKey: evId ? `mesa:${evId}` : 'mesa:todas' }),
  );
}
