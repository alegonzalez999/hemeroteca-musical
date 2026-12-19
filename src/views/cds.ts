import { h } from '../dom';
import { openModal } from '../components/modal';
import { mediaUrl } from '../media';
import type { Cd, Media } from '../data/schema';
import { fmtDate, norm } from '../util';
import { artistLink, editorOnly, pageHead, type ViewCtx } from './shared';

const state = { q: '', sort: 'artista' as 'artista' | 'año' | 'adquirido' };

export function cdsView(ctx: ViewCtx, openId?: string): HTMLElement {
  const all = [...ctx.index.cds.values()];
  const grid = h('div', { class: 'cd-grid' });
  const name = (c: Cd) => ctx.index.artists.get(c.artistId)?.artist.name ?? '';

  const render = () => {
    const q = norm(state.q);
    const list = all
      .filter((c) => !q || norm(`${c.title} ${name(c)} ${c.label ?? ''}`).includes(q))
      .sort((a, b) =>
        state.sort === 'año' ? a.year - b.year : state.sort === 'adquirido' ? (b.acquiredAt ?? '').localeCompare(a.acquiredAt ?? '') : name(a).localeCompare(name(b)) || a.year - b.year,
      );
    grid.replaceChildren(
      ...list.map((c) =>
        h(
          'a',
          { class: 'cd', href: `#/cds/${c.id}` },
          h('span', { class: 'cd__sleeve' }, h('img', { src: mediaUrl(c.images.front?.thumb ?? c.images.front?.src ?? 'ph:' + c.title), alt: '', loading: 'lazy', decoding: 'async' })),
          h('strong', null, c.title),
          h('span', { class: 'muted' }, `${name(c)} · ${c.year}`),
        ),
      ),
    );
  };
  render();

  // La ficha se abre por URL (#/cds/:id) → linkeable desde la página de artista y timeline.
  if (openId) queueMicrotask(() => openCd(ctx, openId));

  return h(
    'div',
    null,
    pageHead('Discoteca', `${all.length} discos`),
    h(
      'div',
      { class: 'filters' },
      h('label', { class: 'grow' }, 'Buscar', h('input', { type: 'search', value: state.q, placeholder: 'Disco, banda, sello…', oninput: (e: Event) => ((state.q = (e.target as HTMLInputElement).value), render()) })),
      h(
        'label',
        null,
        'Orden',
        h(
          'select',
          { onchange: (e: Event) => ((state.sort = (e.target as HTMLSelectElement).value as typeof state.sort), render()) },
          (['artista', 'año', 'adquirido'] as const).map((o) => h('option', { value: o, selected: state.sort === o }, o === 'adquirido' ? 'Últimos adquiridos' : o[0].toUpperCase() + o.slice(1))),
        ),
      ),
    ),
    grid,
  );
}

function openCd(ctx: ViewCtx, id: string) {
  const c = ctx.index.cds.get(id);
  if (!c) return;
  const ai = ctx.index.artists.get(c.artistId);
  const imgs: [string, Media][] = [
    ...(c.images.front ? [['Portada', c.images.front] as [string, Media]] : []),
    ...(c.images.back ? [['Contraportada', c.images.back] as [string, Media]] : []),
    ...(c.images.booklet ?? []).map((m, i) => [`Librillo ${i + 1}`, m] as [string, Media]),
  ];
  const big = h('img', { class: 'cd-detail__img', alt: '', decoding: 'async', src: imgs[0] ? mediaUrl(imgs[0][1].src) : mediaUrl('ph:' + c.title) });
  const thumbs = h(
    'div',
    { class: 'cd-detail__thumbs', role: 'tablist' },
    imgs.map(([label, m], i) =>
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          'aria-selected': String(i === 0),
          onclick: (e: Event) => {
            big.src = mediaUrl(m.src);
            // Reinicia el fundido de la imagen grande en cada cambio de cara.
            big.classList.remove('is-swapping');
            void big.offsetWidth;
            big.classList.add('is-swapping');
            thumbs.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(b === e.currentTarget)));
          },
        },
        label,
      ),
    ),
  );
  const shows = ai?.shows ?? [];
  const dlg = openModal(
    `${c.title} — ${ai?.artist.name ?? ''}`,
    h(
      'div',
      { class: 'cd-detail' },
      h('div', null, big, thumbs),
      h(
        'div',
        null,
        h(
          'dl',
          { class: 'facts' },
          h('dt', null, 'Artista'),
          h('dd', null, artistLink(ctx, c.artistId)),
          h('dt', null, 'Año'),
          h('dd', null, String(c.year)),
          h('dt', null, 'Formato'),
          h('dd', null, c.format),
          c.label ? [h('dt', null, 'Sello'), h('dd', null, c.label + (c.catalogNumber ? ` (${c.catalogNumber})` : ''))] : null,
          c.edition ? [h('dt', null, 'Edición'), h('dd', null, c.edition)] : null,
          c.origin ? [h('dt', null, 'Origen'), h('dd', null, c.origin)] : null,
          c.acquiredAt ? [h('dt', null, 'Lo tengo desde'), h('dd', null, fmtDate(c.acquiredAt))] : null,
          c.notes ? [h('dt', null, 'Notas'), h('dd', null, c.notes)] : null,
          shows.length ? [h('dt', null, 'En vivo'), h('dd', null, shows.map((s, i) => [i ? ', ' : '', h('a', { href: `#/recitales/${s.event.id}` }, s.event.date.slice(0, 4))]))] : null,
        ),
        h('h3', null, 'Tracklist'),
        c.tracklist.length
          ? h('ol', { class: 'tracklist' }, c.tracklist.map((t) => h('li', { value: String(t.n) }, t.title, t.duration ? h('span', { class: 'muted' }, ` ${t.duration}`) : null)))
          : h('p', { class: 'muted' }, 'Sin tracklist cargado.'),
        editorOnly(`#/editar?tipo=cd&id=${encodeURIComponent(c.id)}`, '✎ Editar disco'),
      ),
    ),
  );
  // Cerrar la ficha vuelve a la grilla sin dejar el id en la URL.
  dlg.addEventListener('close', () => {
    if (location.hash === `#/cds/${id}`) history.replaceState(null, '', '#/cds');
  });
}
