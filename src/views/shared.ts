import { h } from '../dom';
import type { CrossIndex, LateDiscovery } from '../engine/crossref';
import type { Dataset, ID } from '../data/schema';
import type { DataSource } from '../data/load';
import { fmtShort } from '../util';
import { sessionOnce } from '../editor/api';

export interface ViewCtx {
  index: CrossIndex;
  /** Dataset crudo (lo usa el editor para armar los cambios). */
  data: Dataset;
  source: DataSource;
}

export function artistLink(ctx: ViewCtx, id: ID) {
  const a = ctx.index.artists.get(id)?.artist;
  return a ? h('a', { href: `#/artista/${id}`, class: 'artist-link' }, a.name) : h('span', { class: 'broken' }, id);
}

export function chip(text: string, kind = '') {
  return h('span', { class: `chip ${kind ? 'chip--' + kind : ''}` }, text);
}

export function lateLabel(l: LateDiscovery) {
  return l.kind === 'cd' ? `CD “${l.cd.title}” (${fmtShort(l.date)})` : `Visto en ${l.event.title} (${fmtShort(l.date)})`;
}

export function lateLink(l: LateDiscovery) {
  return h('a', { href: l.kind === 'cd' ? `#/cds/${l.cd.id}` : `#/recitales/${l.event.id}` }, lateLabel(l));
}

export function pageHead(title: string, ...sub: (Node | string | null)[]) {
  return h('header', { class: 'page-head' }, h('h1', null, title), sub.length ? h('p', { class: 'muted' }, sub) : null);
}

/**
 * Botón que solo ve quien tiene sesión de editor (login de Google vía Cloudflare
 * Access). Arranca oculto y aparece cuando /admin/api/me confirma la sesión; la
 * consulta se hace una vez por carga de página.
 */
export function editorOnly(href: string, label: string, extraClass = '') {
  const a = h('a', { class: `btn edit-btn ${extraClass}`.trim(), href, hidden: true }, label);
  sessionOnce().then((s) => {
    if (s.state === 'in') a.hidden = false;
  });
  return a;
}
