import { h } from '../dom';
import { PRIORITY_LABEL, STATUS_LABEL, type TodoPriority } from '../data/schema';
import type { TodoResolved } from '../engine/crossref';
import { fmtShort } from '../util';
import { artistLink, chip, editorOnly, pageHead, type ViewCtx } from './shared';

const state = { showDone: true };
const ORDER: TodoPriority[] = ['antes-de-morir', 'me-gustaria', 'si-se-da'];

export function todoView(ctx: ViewCtx): HTMLElement {
  const cols = h('div', { class: 'todo-cols' });
  const render = () =>
    cols.replaceChildren(
      ...ORDER.map((p) => {
        const items = ctx.index.todo
          .filter((t) => t.item.priority === p && (state.showDone || t.status !== 'cumplido'))
          .sort((a, b) => rank(a) - rank(b) || a.artist.name.localeCompare(b.artist.name));
        return h('section', { class: `todo-col todo-col--${p}` }, h('h2', null, PRIORITY_LABEL[p], h('span', { class: 'muted' }, ` (${items.length})`)), items.length ? items.map((t) => card(ctx, t)) : h('p', { class: 'muted' }, 'Nada por acá.'));
      }),
    );
  render();
  const done = ctx.index.todo.filter((t) => t.status === 'cumplido').length;
  return h(
    'div',
    null,
    pageHead('To-Do', `${done} de ${ctx.index.todo.length} cumplidos. Un ítem pasa a “cumplido” solo cuando cargás un recital donde viste a la banda.`),
    h(
      'div',
      { class: 'filters' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.showDone, onchange: (e: Event) => ((state.showDone = (e.target as HTMLInputElement).checked), render()) }), 'Mostrar cumplidos'),
      editorOnly('#/editar?tipo=todo', '+ Agregar pendiente', 'btn--primary'),
    ),
    cols,
  );
}

const rank = (t: TodoResolved) => ({ pendiente: 0, improbable: 1, cumplido: 2 })[t.status];

function card(ctx: ViewCtx, t: TodoResolved) {
  return h(
    'article',
    { class: `todo-card todo-card--${t.status}` },
    h('div', { class: 'todo-card__head' }, artistLink(ctx, t.artist.id), chip(t.status === 'cumplido' ? 'Cumplido' : t.status === 'improbable' ? 'Improbable' : 'Pendiente', t.status)),
    h('div', { class: 'muted small' }, STATUS_LABEL[t.artist.status], ` · anotado ${fmtShort(t.item.addedAt)}`),
    t.fulfilledBy ? h('div', { class: 'small' }, '✔ ', h('a', { href: `#/recitales/${t.fulfilledBy.id}` }, `${t.fulfilledBy.title} (${fmtShort(t.fulfilledBy.date)})`), t.auto ? h('span', { class: 'muted' }, ' · vinculado automáticamente') : null) : null,
    t.item.notes ? h('p', { class: 'small' }, t.item.notes) : null,
    editorOnly(`#/editar?tipo=todo&id=${encodeURIComponent(t.item.id)}`, '✎ Editar'),
  );
}
