import { h } from '../dom';
import { mediaUrl } from '../media';
import { PRIORITY_LABEL, SLOT_LABEL, STATUS_LABEL } from '../data/schema';
import type { ArtistIndex } from '../engine/crossref';
import { fmtShort, norm } from '../util';
import { chip, lateLink, pageHead, type ViewCtx } from './shared';

const state = { q: '' };

export function artistsList(ctx: ViewCtx): HTMLElement {
  const all = [...ctx.index.artists.values()].sort((a, b) => a.artist.name.localeCompare(b.artist.name));
  const ul = h('ul', { class: 'artist-list' });
  const render = () => {
    const q = norm(state.q);
    ul.replaceChildren(
      ...all
        .filter((a) => !q || norm(a.artist.name).includes(q))
        .map((a) =>
          h(
            'li',
            null,
            h('a', { href: `#/artista/${a.artist.id}` }, a.artist.name),
            h('span', { class: 'chips' }, a.shows.length ? chip(`${a.shows.length} vista${a.shows.length > 1 ? 's' : ''}`, 'visto') : null, a.nearMisses.length ? chip(`${a.nearMisses.length} near-miss`, 'no-visto') : null, a.cds.length ? chip(`${a.cds.length} CD`) : null, a.todo ? chip('To-Do', a.todo.status) : null),
          ),
        ),
    );
  };
  render();
  return h(
    'div',
    null,
    pageHead('Artistas', 'Cada ficha cruza shows, near-misses, CDs y To-Do.'),
    h('div', { class: 'filters' }, h('label', { class: 'grow' }, 'Buscar', h('input', { type: 'search', value: state.q, oninput: (e: Event) => ((state.q = (e.target as HTMLInputElement).value), render()) }))),
    ul,
  );
}

export function artistPage(ctx: ViewCtx, id: string): HTMLElement {
  const ai = ctx.index.artists.get(id);
  if (!ai) return h('p', { class: 'empty' }, 'Artista no encontrado.');
  const a = ai.artist;
  return h(
    'article',
    { class: 'artist-page' },
    h('a', { href: '#/artistas', class: 'back' }, '← Artistas'),
    pageHead(a.name, [a.country, a.genres?.join(', '), STATUS_LABEL[a.status]].filter(Boolean).join(' · ')),
    a.notes ? h('p', { class: 'prose' }, a.notes) : null,
    h(
      'div',
      { class: 'artist-grid' },
      section('Shows vistos', ai.shows.length, ai.shows.map((s) => h('li', null, h('a', { href: `#/recitales/${s.event.id}` }, `${fmtShort(s.slot.day ?? s.event.date)} — ${s.event.title}`), venueOf(ctx, s.event.venueId)))),
      section(
        'Near-misses',
        ai.nearMisses.length,
        ai.nearMisses.map((n) =>
          h(
            'li',
            null,
            h('a', { href: `#/recitales/${n.event.id}?capa=lineup` }, `${fmtShort(n.slot.day ?? n.event.date)} — ${n.event.title}`),
            ' ',
            chip(SLOT_LABEL[n.slot.status], n.slot.status),
            n.slot.notes ? h('div', { class: 'muted small' }, n.slot.notes) : null,
            n.later.length ? h('div', { class: 'small' }, chip('Descubrimiento tardío', 'late'), ' ', n.later.map((l, i) => [i ? ' → ' : '', lateLink(l)])) : null,
          ),
        ),
      ),
      section(
        'En la discoteca',
        ai.cds.length,
        ai.cds.map((c) => h('li', { class: 'mini-cd' }, h('img', { src: mediaUrl(c.images.front?.thumb ?? c.images.front?.src ?? 'ph:' + c.title), alt: '', loading: 'lazy' }), h('a', { href: `#/cds/${c.id}` }, `${c.title} (${c.year})`))),
      ),
      todoBox(ai),
    ),
    h('h2', null, 'Línea de tiempo personal'),
    ai.timeline.length
      ? h('ol', { class: 'tl' }, ai.timeline.map((t) => h('li', { class: `tl__item tl__item--${t.kind}` }, h('time', null, fmtShort(t.date)), h('a', { href: t.href }, t.label))))
      : h('p', { class: 'muted' }, 'Sin eventos todavía.'),
  );
}

function section(title: string, n: number, items: HTMLElement[]) {
  return h('section', { class: 'card' }, h('h2', null, title, h('span', { class: 'muted' }, ` (${n})`)), items.length ? h('ul', { class: 'plain' }, items) : h('p', { class: 'muted' }, '—'));
}

function venueOf(ctx: ViewCtx, id: string) {
  const v = ctx.index.venues.get(id);
  return v ? h('div', { class: 'muted small' }, h('a', { href: `#/venues/${v.id}` }, v.name)) : null;
}

function todoBox(ai: ArtistIndex) {
  const t = ai.todo;
  return h(
    'section',
    { class: 'card' },
    h('h2', null, 'To-Do'),
    t
      ? h(
          'div',
          null,
          h('p', null, chip(t.status === 'cumplido' ? 'Cumplido' : t.status === 'improbable' ? 'Improbable' : 'Pendiente', t.status), ' ', PRIORITY_LABEL[t.item.priority]),
          t.fulfilledBy ? h('p', { class: 'small' }, 'Cumplido en ', h('a', { href: `#/recitales/${t.fulfilledBy.id}` }, t.fulfilledBy.title), t.auto ? ' (automático)' : '') : null,
          t.status === 'improbable' ? h('p', { class: 'small muted' }, 'La banda figura como separada.') : null,
          t.item.notes ? h('p', { class: 'small' }, t.item.notes) : null,
        )
      : h('p', { class: 'muted' }, 'No está en la lista.'),
  );
}
