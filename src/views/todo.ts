import { h } from '../dom';
import { dragBetween } from '../components/dragBetween';
import { PRIORITY_LABEL, WISH_PRIORITY_LABEL, type ID, type Media, type TodoPriority } from '../data/schema';
import { saveChanges, SaveError, sessionOnce } from '../editor/api';
import { go } from '../router';
import type { TodoResolved, WishResolved } from '../engine/crossref';
import { mediaUrl } from '../media';
import { eventCover } from '../engine/cover';
import { norm } from '../util';
import { artistLink, pageHead, type ViewCtx } from './shared';

/**
 * To-Do con dos listas: bandas para ver en vivo y CDs a buscar.
 *
 * La de CDs está pensada para sacarla en una disquería con el celular: filas compactas
 * en vez de fichas, buscador arriba (se filtra mientras escribís) y los que ya tenés
 * ocultos por defecto. El estado de los filtros vive en el módulo: sobrevive a ir y
 * volver de una ficha sin ensuciar la URL.
 *
 * Editar: un solo botón discreto arriba (solo con sesión) que activa el modo edición.
 * En ese modo, tocar una ficha la abre en el editor y arrastrarla a otra columna le
 * cambia la prioridad al instante (se guarda sola; si falla, vuelve a su lugar).
 */

type View = 'bandas' | 'cds';
const state = { showDone: true, showGot: false, q: '', editing: false };
const ORDER: TodoPriority[] = ['antes-de-morir', 'me-gustaria', 'si-se-da'];

export function todoView(ctx: ViewCtx, query: URLSearchParams, keepImages = false): HTMLElement {
  // Cada vez que se entra al To-Do se vuelve a sortear la imagen de las bandas con
  // varios CDs; al alternar el modo edición se conservan para que no "salten".
  if (!keepImages) imageCache.clear();
  const view: View = query.get('ver') === 'cds' ? 'cds' : 'bandas';
  const tab = (v: View, label: string, n: number) =>
    h('a', { class: 'tab', href: v === 'cds' ? '#/todo?ver=cds' : '#/todo', role: 'tab', 'aria-selected': String(view === v) }, label, h('span', { class: 'muted' }, ` (${n})`));

  const pendingBands = ctx.index.todo.filter((t) => t.status !== 'cumplido').length;
  const pendingCds = ctx.index.wishlist.filter((w) => !w.got).length;
  const doneBands = ctx.index.todo.length - pendingBands;

  const root: HTMLElement = h(
    'div',
    null,
    h(
      'div',
      { class: 'todo-head' },
      pageHead(
        'To-Do',
        view === 'cds'
          ? `${pendingCds} por conseguir. Un CD pasa a “ya lo tenés” solo cuando lo cargás en la Discoteca.`
          : `${doneBands} de ${ctx.index.todo.length} cumplidos. Un ítem pasa a “cumplido” solo cuando cargás un recital donde viste a la banda.`,
      ),
      h('div', { class: 'todo-actions' }, addLink(view), editToggle(() => root.replaceWith(todoView(ctx, query, true)))),
    ),
    h('nav', { class: 'tabs', role: 'tablist' }, tab('bandas', 'Bandas para ver', pendingBands), tab('cds', 'CDs a buscar', pendingCds)),
    state.editing ? editBar() : null,
    view === 'cds' ? cdsList(ctx) : bandsBoard(ctx),
  );
  return root;
}

// ---------------------------------------------------------------------------
// Modo edición
// ---------------------------------------------------------------------------

const status = h('span', { class: 'todo-edit__status small', 'aria-live': 'polite' });

function editToggle(rerender: () => void) {
  const b = h(
    'button',
    {
      type: 'button',
      class: 'edit-link',
      hidden: true,
      'aria-pressed': String(state.editing),
      onclick: () => {
        state.editing = !state.editing;
        rerender();
      },
    },
    state.editing ? '✓ listo' : '✎ editar',
  );
  sessionOnce().then((s) => {
    if (s.state === 'in') b.hidden = false;
    else state.editing = false;
  });
  return b;
}

function editBar() {
  status.textContent = '';
  return h(
    'div',
    { class: 'todo-edit' },
    h('span', { class: 'muted small' }, 'Tocá una ficha para editarla o arrastrala a otra prioridad', h('span', { class: 'todo-edit__touch' }, ' (en el celu, mantenela apretada un instante)'), '.'),
    status,
  );
}

/** "+ agregar" siempre a mano (con sesión), fuera del modo edición. */
function addLink(view: View) {
  const a = h('a', { class: 'edit-link', hidden: true, href: `#/editar?tipo=${view === 'cds' ? 'buscar' : 'todo'}` }, view === 'cds' ? '+ agregar CD' : '+ agregar banda');
  sessionOnce().then((s) => {
    if (s.state === 'in') a.hidden = false;
  });
  return a;
}

/**
 * Cambio de prioridad optimista: se mueve en pantalla ya y se guarda en segundo plano.
 * El registro de `ctx.data` es el mismo objeto que referencia el índice de cruces,
 * así que alcanza con cambiarle la prioridad y volver a dibujar.
 */
async function movePriority<T extends { id: string; priority: TodoPriority }>(collection: 'todo' | 'wishlist', rec: T, to: TodoPriority, render: () => void) {
  const from = rec.priority;
  if (from === to) return;
  rec.priority = to;
  render();
  status.textContent = 'Guardando…';
  try {
    await saveChanges({ upsert: { [collection]: [rec] } });
    status.textContent = 'Guardado ✓';
  } catch (err) {
    rec.priority = from;
    render();
    const extra = err instanceof SaveError && err.problems.length ? `: ${err.problems.join('; ')}` : '';
    status.textContent = `No se pudo guardar (${(err as Error).message}${extra}). Volvió a su lugar.`;
  }
}

function enableEditing(root: HTMLElement, kind: 'todo' | 'buscar', find: (id: string) => { id: string; priority: TodoPriority } | undefined, collection: 'todo' | 'wishlist', render: () => void) {
  if (!state.editing) return;
  root.classList.add('is-editing');
  dragBetween(root, {
    item: '[data-id]',
    zone: '[data-priority]',
    onTap: (el) => go(`#/editar?tipo=${kind}&id=${encodeURIComponent(el.dataset.id!)}`),
    onDrop: (el, zone) => {
      const rec = find(el.dataset.id!);
      if (rec) void movePriority(collection, rec, zone.dataset.priority as TodoPriority, render);
    },
  });
}

// ---------------------------------------------------------------------------
// Bandas para ver
// ---------------------------------------------------------------------------

function bandsBoard(ctx: ViewCtx) {
  const cols = h('div', { class: 'todo-cols' });
  const render = () =>
    cols.replaceChildren(
      ...ORDER.map((p) => {
        const items = ctx.index.todo
          .filter((t) => t.item.priority === p && (state.showDone || t.status !== 'cumplido'))
          .sort((a, b) => rank(a) - rank(b) || a.artist.name.localeCompare(b.artist.name));
        return h('section', { class: `todo-col todo-col--${p}`, 'data-priority': p }, h('h2', null, PRIORITY_LABEL[p], h('span', { class: 'muted' }, ` (${items.length})`)), items.length ? items.map((t) => card(ctx, t)) : h('p', { class: 'muted' }, 'Nada por acá.'));
      }),
    );
  render();
  enableEditing(cols, 'todo', (id) => ctx.data.todo.find((t) => t.id === id), 'todo', render);
  return h(
    'div',
    null,
    h('div', { class: 'filters' }, h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.showDone, onchange: (e: Event) => ((state.showDone = (e.target as HTMLInputElement).checked), render()) }), 'Mostrar cumplidos')),
    cols,
  );
}

const rank = (t: TodoResolved) => ({ pendiente: 0, improbable: 1, cumplido: 2 })[t.status];

/**
 * Ficha mínima: banda y nota. El estado no se escribe; un cumplido solo se ve atenuado.
 * La fecha de alta no se muestra: solo sirve para que cuenten los recitales posteriores.
 */
function card(ctx: ViewCtx, t: TodoResolved) {
  return h(
    'article',
    { class: `todo-card todo-card--${t.status}`, 'data-id': t.item.id, title: t.status === 'cumplido' && t.fulfilledBy ? `Cumplido: ${t.fulfilledBy.title}` : undefined },
    art(t.item.image ?? artistImage(ctx, t.artist.id)),
    h('div', { class: 'todo-card__head' }, artistLink(ctx, t.artist.id)),
    t.item.notes ? h('p', { class: 'small' }, t.item.notes) : null,
  );
}

const imageCache = new Map<ID, Media | null>();

/**
 * Imagen de referencia para una banda, por estética primero las carátulas:
 *  1. la portada de un CD suyo de la Discoteca (al azar si hay varios),
 *  2. la carátula de un CD suyo en "a buscar",
 *  3. la portada de un recital donde la vi (foto → video → entrada), el más reciente.
 * Siempre la miniatura (liviana). Se recuerda por banda mientras dure la vista.
 */
function artistImage(ctx: ViewCtx, artistId: ID): Media | undefined {
  if (imageCache.has(artistId)) return imageCache.get(artistId) ?? undefined;
  const ai = ctx.index.artists.get(artistId);
  const fronts = (ai?.cds ?? []).flatMap((c) => (c.images.front ? [c.images.front] : []));
  const wish = ctx.data.wishlist.find((w) => w.artistId === artistId && w.cover)?.cover;
  const live = [...(ai?.shows ?? [])]
    .sort((a, b) => b.event.date.localeCompare(a.event.date))
    .map((s) => eventCover(s.event))
    .find(Boolean);
  const m = (fronts.length ? fronts[Math.floor(Math.random() * fronts.length)] : undefined) ?? wish ?? (live ? { src: live.src } : undefined);
  imageCache.set(artistId, m ?? null);
  return m;
}

/** Fondo decorativo de la ficha: ocupa el costado derecho y se desvanece hacia el texto. */
function art(m: Media | undefined) {
  return m ? h('img', { class: 'card-art', src: mediaUrl(m.thumb ?? m.src), alt: '', loading: 'lazy', decoding: 'async', draggable: false }) : null;
}

// ---------------------------------------------------------------------------
// CDs a buscar
// ---------------------------------------------------------------------------

function cdsList(ctx: ViewCtx) {
  const list = h('div', { class: 'wish' });
  const render = () => {
    const q = norm(state.q.trim());
    const match = (w: WishResolved) => !q || norm(`${w.artist.name} ${w.item.title}`).includes(q);
    const groups = ORDER.map((p) => {
      const items = ctx.index.wishlist
        .filter((w) => w.item.priority === p && (state.showGot || !w.got) && match(w))
        .sort((a, b) => Number(!!a.got) - Number(!!b.got) || a.artist.name.localeCompare(b.artist.name) || a.item.title.localeCompare(b.item.title));
      // En modo edición se muestran las tres secciones aunque estén vacías: son destino de arrastre.
      if (!items.length && !state.editing) return null;
      return h(
        'section',
        { class: `wish__group wish__group--${p}`, 'data-priority': p },
        h('h2', null, WISH_PRIORITY_LABEL[p], h('span', { class: 'muted' }, ` (${items.length})`)),
        items.length ? h('ul', null, items.map((w) => row(ctx, w))) : h('p', { class: 'muted small' }, 'Soltá acá para mover.'),
      );
    }).filter(Boolean) as HTMLElement[];
    list.replaceChildren(
      ...(groups.length
        ? groups
        : [h('p', { class: 'muted' }, ctx.index.wishlist.length ? 'Nada coincide con la búsqueda.' : 'Todavía no anotaste CDs para buscar.')]),
    );
  };
  render();
  enableEditing(list, 'buscar', (id) => ctx.data.wishlist.find((w) => w.id === id), 'wishlist', render);
  return h(
    'div',
    null,
    h(
      'div',
      { class: 'filters' },
      h(
        'label',
        { class: 'grow' },
        'Buscar',
        h('input', {
          type: 'search',
          value: state.q,
          placeholder: 'Banda o disco',
          autocomplete: 'off',
          oninput: (e: Event) => {
            state.q = (e.target as HTMLInputElement).value;
            render();
          },
        }),
      ),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.showGot, onchange: (e: Event) => ((state.showGot = (e.target as HTMLInputElement).checked), render()) }), 'Mostrar los que ya tengo'),
    ),
    list,
  );
}

function row(ctx: ViewCtx, w: WishResolved) {
  const extra = [w.item.edition, w.item.notes].filter(Boolean).join(' · ');
  return h(
    'li',
    { class: `wish__row${w.got ? ' wish__row--got' : ''}`, 'data-id': w.item.id },
    art(w.item.cover ?? w.got?.images.front ?? artistImage(ctx, w.artist.id)),
    h('div', { class: 'wish__main' }, h('strong', null, artistLink(ctx, w.artist.id)), h('span', { class: 'wish__title' }, w.item.title, w.item.year ? h('span', { class: 'muted' }, ` (${w.item.year})`) : null)),
    extra ? h('div', { class: 'wish__extra muted small' }, extra) : null,
    w.got ? h('div', { class: 'small' }, '✔ ', h('a', { href: `#/cds/${w.got.id}` }, 'Ya lo tenés')) : null,
  );
}
