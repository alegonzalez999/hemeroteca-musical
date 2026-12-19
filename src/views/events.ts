import { h } from '../dom';
import { photoTable } from '../components/photoTable';
import { openModal } from '../components/modal';
import { mediaUrl } from '../media';
import { slotBadge } from '../engine/crossref';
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
    let lastYear = '';
    list.replaceChildren(
      ...shown.flatMap((e) => {
        const y = year(e.date);
        const out: HTMLElement[] = [];
        if (y !== lastYear) out.push(h('h2', { class: 'timeline__year' }, y));
        lastYear = y;
        out.push(eventCard(ctx, e));
        return out;
      }),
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

/** Cuántas fotos se apilan en la postal. Más no aporta y suma descargas. */
const FAN_MAX = 3;

/**
 * Postal del listado: texto a la izquierda (siempre legible) y a la derecha un
 * abanico de hasta 3 copias apiladas que se despliegan con hover/foco (en táctil
 * quedan algo abiertas de entrada, porque no hay hover).
 *
 * La inclinación sale del hash del id: es estable entre visitas (no "baila" al
 * filtrar) y no necesita guardarse en ningún lado.
 */
function eventCard(ctx: ViewCtx, e: LiveEvent) {
  const venue = ctx.index.venues.get(e.venueId);
  const seen = e.lineup.filter((s) => s.status === 'visto').length;
  const late = e.lineup.filter((s) => slotBadge(ctx.index, e, s)?.later.length).length;
  const r = rng(hash(e.id));
  const tilt = (r() * 2 - 1) * 1.6; // ±1,6°
  const nudge = (r() * 2 - 1) * 4; // ±4 px en vertical
  const fan = e.photos.slice(0, FAN_MAX);
  return h(
    'a',
    { class: 'postal', href: `#/recitales/${e.id}`, style: { '--tilt': `${tilt.toFixed(2)}deg`, '--nudge': `${nudge.toFixed(1)}px` } },
    h(
      'div',
      { class: 'postal__text' },
      h('div', { class: 'postal__meta' }, chip(e.type === 'festival' ? 'Festival' : 'Recital', e.type), h('time', { datetime: e.date }, fmtShort(e.date))),
      h('strong', { class: 'postal__title' }, e.title),
      h('span', { class: 'postal__venue' }, venue ? `${venue.name} · ${venue.city}` : ''),
      e.type === 'festival' ? h('span', { class: 'postal__extra' }, `${seen}/${e.lineup.length} vistas`, late ? ` · ${late} desc. tardío${late > 1 ? 's' : ''}` : '') : null,
    ),
    fan.length
      ? h(
          'div',
          { class: 'postal__fan', style: { '--n': String(fan.length) }, 'aria-hidden': 'true' },
          fan.map((p, k) =>
            h('img', { src: mediaUrl(p.thumb ?? p.src), alt: '', loading: 'lazy', decoding: 'async', style: { '--k': String(k), '--r': `${((r() * 2 - 1) * 5).toFixed(1)}deg` } }),
          ),
          e.photos.length > FAN_MAX ? h('span', { class: 'postal__more' }, `+${e.photos.length - FAN_MAX}`) : null,
        )
      : h('div', { class: 'postal__stamp', 'aria-hidden': 'true' }, h('span', null, year(e.date))),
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
    LAYERS.map(([k, label]) => h('a', { role: 'tab', class: 'tab', href: `#/recitales/${e.id}?capa=${k}`, 'aria-selected': String(k === layer) }, label)),
  );

  const body =
    layer === 'fotos'
      ? photoTable({ photos: e.photos, storageKey: e.id })
      : layer === 'contexto'
        ? contextLayer(e)
        : layer === 'entrada'
          ? ticketLayer(e)
          : lineupLayer(ctx, e);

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
