import { h } from '../dom';
import { photoTable, videoAsPhoto } from '../components/photoTable';
import { openModal } from '../components/modal';
import { mediaUrl } from '../media';
import { slotBadge } from '../engine/crossref';
import { eventCover } from '../engine/cover';
import { SLOT_LABEL, TICKET_LABEL, type LiveEvent } from '../data/schema';
import { fmtDate, fmtRange, fmtShort, hash, norm, rng, year } from '../util';
import { artistLink, chip, editorOnly, lateLink, pageHead, type ViewCtx } from './shared';

/* ---------- Listado cronológico con filtros ---------- */

// El estado de filtros vive en el módulo: se conserva al ir a una ficha y volver.
const filters = { type: '', year: '', stage: '', q: '' };

export function eventsList(ctx: ViewCtx): HTMLElement {
  const events = [...ctx.index.eventsSorted].reverse();
  const years = [...new Set(events.map((e) => year(e.date)))];
  const stages = [...new Set(events.map((e) => e.lifeStage).filter(Boolean))] as string[];
  const list = h('div', { class: 'timeline' });

  const render = () => {
    const q = norm(filters.q);
    const shown = events.filter(
      (e) =>
        (!filters.type || e.type === filters.type) &&
        (!filters.year || year(e.date) === filters.year) &&
        (!filters.stage || e.lifeStage === filters.stage) &&
        (!q ||
          norm(e.title).includes(q) ||
          norm(ctx.index.venues.get(e.venueId)?.name ?? '').includes(q) ||
          e.lineup.some((s) => norm(ctx.index.artists.get(s.artistId)?.artist.name ?? '').includes(q))),
    );
    // Una pila por año: el solapamiento se calcula dentro de cada pila.
    const byYear = new Map<string, LiveEvent[]>();
    for (const e of shown) {
      const y = year(e.date);
      if (!byYear.has(y)) byYear.set(y, []);
      byYear.get(y)!.push(e);
    }
    list.replaceChildren(
      ...[...byYear].flatMap(([y, evs]) => [
        h('h2', { class: 'timeline__year' }, y),
        h('div', { class: 'pila' }, evs.map((e, i) => eventCard(ctx, e, evs.length - i))),
      ]),
    );
    if (!shown.length) list.append(h('p', { class: 'empty' }, 'Ningún evento coincide con los filtros.'));
  };

  const select = (key: 'type' | 'year' | 'stage', label: string, opts: [string, string][]) =>
    h(
      'label',
      null,
      label,
      h(
        'select',
        {
          onchange: (e: Event) => {
            filters[key] = (e.target as HTMLSelectElement).value;
            render();
          },
        },
        h('option', { value: '' }, 'Todos'),
        opts.map(([v, t]) => h('option', { value: v, selected: filters[key] === v }, t)),
      ),
    );

  const bar = h(
    'div',
    { class: 'filters' },
    select('type', 'Tipo', [
      ['recital', 'Recitales'],
      ['festival', 'Festivales'],
    ]),
    select('year', 'Año', years.map((y) => [y, y])),
    stages.length ? select('stage', 'Etapa', stages.map((s) => [s, s])) : null,
    h(
      'label',
      { class: 'grow' },
      'Buscar',
      h('input', {
        type: 'search',
        placeholder: 'Banda, venue, título…',
        value: filters.q,
        oninput: (e: Event) => {
          filters.q = (e.target as HTMLInputElement).value;
          render();
        },
      }),
    ),
    editorOnly('#/editar?tipo=evento', '+ Cargar recital', 'btn--primary'),
  );

  render();
  return h('div', null, pageHead('Recitales y festivales', `${events.length} eventos · ${ctx.index.lateDiscoveries.length} descubrimientos tardíos`), bar, list);
}

/**
 * Postal del listado: foto arriba, datos abajo. Las postales de cada año forman
 * una pila: cada una tapa la parte de arriba (la foto) de la que tiene debajo, así
 * los datos de todas quedan a la vista y entran muchas más por pantalla. Al pasar
 * el mouse (o con foco de teclado) la postal sale de la pila y se ve completa.
 *
 * `z`: las de arriba de la lista van por encima, como una pila real sobre la mesa.
 * La inclinación sale del hash del id: estable entre visitas y al filtrar.
 */
function eventCard(ctx: ViewCtx, e: LiveEvent, z: number) {
  const venue = ctx.index.venues.get(e.venueId);
  const seen = e.lineup.filter((s) => s.status === 'visto').length;
  const late = e.lineup.filter((s) => slotBadge(ctx.index, e, s)?.later.length).length;
  const r = rng(hash(e.id));
  const tilt = (r() * 2 - 1) * 1.4; // ±1,4°
  const shift = (r() * 2 - 1) * 5; // ±5 px en horizontal
  const cover = eventCover(e);
  const nVideos = e.videos?.length ?? 0;
  const counts = [e.photos.length > 1 ? `${e.photos.length} fotos` : '', nVideos ? `▶ ${nVideos}` : ''].filter(Boolean).join(' · ');
  return h(
    'a',
    { class: 'postal', href: `#/recitales/${e.id}`, title: e.title, style: { '--tilt': `${tilt.toFixed(2)}deg`, '--shift': `${shift.toFixed(1)}px`, zIndex: String(z) } },
    h(
      'div',
      { class: 'postal__img' },
      cover
        ? h('img', {
            src: mediaUrl(cover.src),
            alt: '',
            loading: 'lazy',
            decoding: 'async',
            class: cover.from === 'entrada' ? 'is-ticket' : null,
            referrerpolicy: cover.src.startsWith('https:') ? 'no-referrer' : null,
          })
        : h('span', { class: 'postal__stamp' }, year(e.date)),
      counts ? h('span', { class: 'postal__count' }, counts) : null,
    ),
    h(
      'div',
      { class: 'postal__body' },
      h('div', { class: 'postal__meta' }, chip(e.type === 'festival' ? 'Festival' : 'Recital', e.type), h('time', { datetime: e.date }, fmtShort(e.date))),
      h('strong', { class: 'postal__title' }, e.title),
      h('span', { class: 'postal__venue' }, venue ? `${venue.name} · ${venue.city}` : ''),
      e.type === 'festival' ? h('span', { class: 'postal__venue' }, `${seen}/${e.lineup.length} bandas vistas`, late ? ` · ${late} descubrimiento${late > 1 ? 's' : ''} tardío${late > 1 ? 's' : ''}` : '') : null,
    ),
  );
}

/* ---------- Ficha por capas ---------- */

const LAYERS = [
  ['fotos', 'Fotos'],
  ['contexto', 'Año y contexto'],
  ['entrada', 'Entrada'],
  ['lineup', 'Venue y line-up'],
] as const;
type Layer = (typeof LAYERS)[number][0];

export function eventDetail(ctx: ViewCtx, id: string, query: URLSearchParams): HTMLElement {
  const e = ctx.index.events.get(id);
  if (!e) return h('p', { class: 'empty' }, 'Evento no encontrado. ', h('a', { href: '#/recitales' }, 'Volver al listado'));
  const venue = ctx.index.venues.get(e.venueId);
  const layer = (LAYERS.find(([k]) => k === query.get('capa'))?.[0] ?? 'fotos') as Layer;

  // La capa activa va en el hash (?capa=...) → se puede linkear y el "atrás" del navegador funciona.
  const tabs = h(
    'nav',
    { class: 'tabs', role: 'tablist', 'aria-label': 'Capas de la ficha' },
    LAYERS.map(([k, label]) =>
      h('a', { role: 'tab', class: 'tab', href: `#/recitales/${e.id}?capa=${k}`, 'aria-selected': String(k === layer) }, k === 'fotos' && e.videos?.length ? 'Fotos y videos' : label),
    ),
  );

  const layers: Record<Layer, () => HTMLElement> = {
    // Los videos son polaroids más de la mesa (la posición de cada uno se guarda igual).
    fotos: () => photoTable({ photos: [...e.photos, ...(e.videos ?? []).map(videoAsPhoto)], storageKey: e.id }),
    contexto: () => contextLayer(e),
    entrada: () => ticketLayer(e),
    lineup: () => lineupLayer(ctx, e),
  };
  const body = layers[layer]();

  return h(
    'article',
    { class: 'event-detail' },
    h(
      'div',
      { class: 'detail-bar' },
      h('a', { href: '#/recitales', class: 'back' }, '← Recitales'),
      editorOnly(`#/editar?tipo=evento&id=${encodeURIComponent(e.id)}`, '✎ Editar', 'btn--primary'),
    ),
    pageHead(e.title, fmtRange(e.date, e.endDate), venue ? ' · ' : '', venue ? h('a', { href: `#/venues/${venue.id}` }, `${venue.name}, ${venue.city}`) : null),
    tabs,
    h('div', { class: 'layer', role: 'tabpanel' }, body),
  );
}

function contextLayer(e: LiveEvent) {
  return h(
    'dl',
    { class: 'facts' },
    h('dt', null, 'Fecha'),
    h('dd', null, fmtRange(e.date, e.endDate)),
    h('dt', null, 'Año'),
    h('dd', null, year(e.date)),
    e.lifeStage ? [h('dt', null, 'Etapa'), h('dd', null, e.lifeStage)] : null,
    h('dt', null, 'Notas'),
    h('dd', { class: 'prose' }, e.context ?? h('span', { class: 'muted' }, 'Sin notas todavía.')),
  );
}

function ticketLayer(e: LiveEvent) {
  const t = e.ticket;
  if (!t) return h('p', { class: 'empty' }, 'No hay entrada cargada para este evento.');
  const img = t.image;
  return h(
    'div',
    { class: 'ticket' },
    img
      ? h(
          'button',
          { class: 'ticket__img', type: 'button', onclick: () => openModal(TICKET_LABEL[t.kind], h('img', { class: 'inspect-img', src: mediaUrl(img.src), alt: 'Entrada' })) },
          h('img', { src: mediaUrl(img.thumb ?? img.src), alt: TICKET_LABEL[t.kind], loading: 'lazy', decoding: 'async' }),
        )
      : h('div', { class: 'ticket__img ticket__img--empty' }, 'Sin imagen'),
    h(
      'dl',
      { class: 'facts' },
      h('dt', null, 'Tipo'),
      h('dd', null, TICKET_LABEL[t.kind]),
      t.price != null ? [h('dt', null, 'Precio'), h('dd', null, `${t.currency ?? ''} ${t.price.toLocaleString('es-AR')}`.trim())] : null,
      t.sector ? [h('dt', null, 'Sector'), h('dd', null, t.sector)] : null,
      t.seller ? [h('dt', null, 'Comprada en'), h('dd', null, t.seller)] : null,
      t.notes ? [h('dt', null, 'Notas'), h('dd', null, t.notes)] : null,
    ),
  );
}

function lineupLayer(ctx: ViewCtx, e: LiveEvent) {
  // Agrupa por día (festivales de varios días) y dentro por horario.
  const days = new Map<string, typeof e.lineup>();
  for (const s of e.lineup) {
    const d = s.day ?? e.date;
    if (!days.has(d)) days.set(d, []);
    days.get(d)!.push(s);
  }
  const legend = h(
    'p',
    { class: 'legend' },
    chip('Vista', 'visto'),
    chip('No vista / ignorada', 'no-visto'),
    chip('Descubrimiento tardío', 'late'),
  );
  return h(
    'div',
    null,
    legend,
    [...days.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, slots]) =>
        h(
          'section',
          { class: 'lineup-day' },
          days.size > 1 ? h('h3', null, fmtDate(day)) : null,
          h(
            'ul',
            { class: 'lineup' },
            [...slots]
              .sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''))
              .map((s) => {
                const nm = slotBadge(ctx.index, e, s);
                const late = !!nm?.later.length;
                return h(
                  'li',
                  { class: `slot slot--${s.status}${late ? ' slot--late' : ''}` },
                  h('div', { class: 'slot__name' }, artistLink(ctx, s.artistId)),
                  h('div', { class: 'slot__meta' }, [s.stage, s.time].filter(Boolean).join(' · ') || null, ' ', chip(SLOT_LABEL[s.status], s.status)),
                  s.notes ? h('div', { class: 'slot__notes' }, s.notes) : null,
                  late ? h('div', { class: 'slot__late' }, 'Después: ', nm!.later.map((l, i) => [i ? ' → ' : '', lateLink(l)])) : null,
                );
              }),
          ),
        ),
      ),
  );
}
