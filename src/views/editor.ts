import '../styles/editor.css';
import { externalCoversPanel } from '../editor/externalCovers';
import { ticketBatchPanel } from '../editor/ticketBatch';
import { h } from '../dom';
import type { ChangeSet } from '../data/changes';
import type { Artist, ArtistStatus, Cd, CdFormat, EventType, LineupSlot, LiveEvent, Photo, SlotStatus, Ticket, TicketKind, TodoItem, TodoPriority, Venue, VenueKind, Video, WishCd } from '../data/schema';
import { COVER_TICKET, PRIORITY_LABEL, SLOT_LABEL, STATUS_LABEL, TICKET_LABEL, WISH_PRIORITY_LABEL } from '../data/schema';
import { coverField } from '../editor/coverField';
import { newVideoId, videosField } from '../editor/videoFields';
import { coverOptions } from '../engine/cover';
import { getSession, loginUrl, logoutUrl, saveChanges, SaveError, type Session } from '../editor/api';
import { compact, formatTracklist, parseTracklist, uniqueId } from '../editor/model';
import { photosField, singleImageField, type Progress } from '../editor/imageFields';
import { go } from '../router';
import { buildIndex } from '../engine/crossref';
import { norm } from '../util';
import { pageHead, type ViewCtx } from './shared';

/**
 * Editor de recitales/festivales, discos, pendientes (To-Do) y CDs a buscar.
 *
 * Estado: cada formulario es DOM nativo (inputs con `name`) y se lee recién al
 * guardar. No hay store intermedio: menos código y nada que sincronizar.
 * Al guardar se arma un ChangeSet (registro + artistas/venues nuevos que haga
 * falta crear) y el Worker lo aplica y valida contra todo el dataset.
 * Después recargamos la página: el índice de cruces se reconstruye con los datos nuevos.
 *
 * Imágenes: fotos del recital, entrada y tapas de discos se eligen acá mismo. Se
 * comprimen en el navegador al elegirlas y se suben a R2 recién al guardar
 * (ver editor/imageFields.ts). Para cargas masivas (un festival con 200 fotos)
 * sigue estando `npm run media`, que comprime en la compu y es más rápido.
 */

type Kind = 'evento' | 'cd' | 'todo' | 'buscar';

const FORMATS: CdFormat[] = ['CD', 'CD+DVD', '2xCD', 'Box', 'Single'];
const VENUE_KINDS: VenueKind[] = ['club', 'teatro', 'estadio', 'predio', 'otro'];
const NEW = '__nuevo__';

export function editorView(appCtx: ViewCtx, query: URLSearchParams): HTMLElement {
  // En Cloudflare con R2 todavía vacío la app muestra el ejemplo, pero lo primero que
  // guardes arranca un archivo nuevo: el editor no debe ofrecer artistas/venues del ejemplo.
  const ctx = appCtx.source === 'sample' && import.meta.env.VITE_DATA_SOURCE === 'api' ? emptyCtx() : appCtx;
  const tipo = query.get('tipo');
  const kind: Kind = tipo === 'cd' || tipo === 'todo' || tipo === 'buscar' ? tipo : 'evento';
  const editId = query.get('id') ?? '';

  const status = h('div', { class: 'ed-session', role: 'status' }, 'Verificando sesión…');
  const body = h('div', { class: 'ed-body' });

  const tab = (k: Kind, label: string) =>
    h('a', { class: 'tab', href: `#/editar?tipo=${k}`, 'aria-selected': String(kind === k), role: 'tab' }, label);

  const existing =
    kind === 'cd'
      ? [...ctx.data.cds].sort((a, b) => a.title.localeCompare(b.title)).map((c) => [c.id, `${artistName(ctx, c.artistId)} — ${c.title} (${c.year})`])
      : kind === 'todo'
        ? ctx.data.todo.map((t) => [t.id, `${artistName(ctx, t.artistId)} · ${PRIORITY_LABEL[t.priority]}`]).sort((a, b) => a[1].localeCompare(b[1]))
        : kind === 'buscar'
          ? ctx.data.wishlist.map((w) => [w.id, `${artistName(ctx, w.artistId)} — ${w.title} · ${WISH_PRIORITY_LABEL[w.priority]}`]).sort((a, b) => a[1].localeCompare(b[1]))
          : [...ctx.data.events].sort((a, b) => b.date.localeCompare(a.date)).map((e) => [e.id, `${e.date} · ${e.title}`]);

  const picker = h(
    'select',
    { 'aria-label': 'Editar uno existente', onchange: (e: Event) => go(`#/editar?tipo=${kind}${(e.target as HTMLSelectElement).value ? '&id=' + encodeURIComponent((e.target as HTMLSelectElement).value) : ''}`) },
    h('option', { value: '' }, { cd: '➕ Disco nuevo', todo: '➕ Banda nueva para ver', buscar: '➕ CD nuevo para buscar', evento: '➕ Recital o festival nuevo' }[kind]),
    existing.map(([id, label]) => h('option', { value: id, selected: id === editId }, label)),
  );

  const form =
    kind === 'cd'
      ? cdForm(ctx, ctx.data.cds.find((c) => c.id === editId), ctx.data.wishlist.find((w) => w.id === query.get('desde')))
      : kind === 'todo'
        ? todoForm(ctx, ctx.data.todo.find((t) => t.id === editId))
        : kind === 'buscar'
          ? wishForm(ctx, ctx.data.wishlist.find((w) => w.id === editId))
          : eventForm(ctx, ctx.data.events.find((e) => e.id === editId));
  body.append((kind === 'cd' ? externalCoversPanel(ctx) : kind === 'evento' ? ticketBatchPanel(ctx) : null) ?? '', h('div', { class: 'ed-picker' }, picker), form);

  getSession().then((s) => renderSession(status, form, s));

  return h(
    'section',
    { class: 'editor' },
    pageHead('Cargar y editar', 'Los cambios se validan contra todo el archivo antes de guardarse. Cada guardado deja una copia de respaldo.'),
    status,
    h('nav', { class: 'tabs', role: 'tablist' }, tab('evento', 'Recital / festival'), tab('cd', 'Disco'), tab('todo', 'Banda para ver'), tab('buscar', 'CD a buscar')),
    body,
  );
}

function emptyCtx(): ViewCtx {
  const data = { artists: [], venues: [], events: [], cds: [], todo: [], wishlist: [] };
  return { data, index: buildIndex(data), source: 'api' };
}

function renderSession(el: HTMLElement, form: HTMLFormElement, s: Session) {
  const submit = form.querySelector<HTMLButtonElement>('button[type=submit]');
  if (s.state === 'in') {
    el.replaceChildren('Editando como ', h('strong', null, s.email), ' · ', h('a', { href: logoutUrl() }, 'Salir'));
    return;
  }
  if (submit) submit.disabled = true;
  if (s.state === 'out') {
    el.replaceChildren(h('a', { class: 'btn btn--primary', href: loginUrl() }, 'Ingresar con Google'), h('span', { class: 'muted small' }, ' para poder guardar.'));
  } else {
    el.replaceChildren(h('span', { class: s.state === 'forbidden' ? 'ed-error' : 'muted' }, s.message));
  }
}

// ---------------------------------------------------------------------------
// Helpers de formulario
// ---------------------------------------------------------------------------

function field(label: string, control: HTMLElement, opts: { wide?: boolean; hint?: string } = {}) {
  return h('label', { class: `ed-field${opts.wide ? ' ed-field--wide' : ''}` }, h('span', null, label), control, opts.hint ? h('small', { class: 'muted' }, opts.hint) : null);
}

/** Como field() pero sin <label>: para controles compuestos (con botones o su propio label adentro). */
function group(label: string, control: HTMLElement, opts: { wide?: boolean } = {}) {
  return h('div', { class: `ed-field${opts.wide ? ' ed-field--wide' : ''}`, role: 'group', 'aria-label': label }, h('span', null, label), control);
}

function input(name: string, value: string | number | undefined, attrs: Record<string, unknown> = {}) {
  return h('input', { name, value: value ?? '', ...attrs });
}

function select<T extends string>(name: string, options: readonly T[] | [T, string][], value?: string) {
  return h(
    'select',
    { name },
    options.map((o) => {
      const [v, label] = Array.isArray(o) ? o : [o, o];
      return h('option', { value: v, selected: v === value }, label);
    }),
  );
}

function textarea(name: string, value: string | undefined, rows = 3) {
  const t = h('textarea', { name, rows });
  t.value = value ?? '';
  return t;
}

const val = (form: HTMLFormElement | HTMLElement, name: string) => ((form.querySelector(`[name="${name}"]`) as HTMLInputElement | null)?.value ?? '').trim();
const num = (s: string) => (s === '' ? undefined : Number(s));

function artistName(ctx: ViewCtx, id: string) {
  return ctx.index.artists.get(id)?.artist.name ?? id;
}

function artistDatalist(ctx: ViewCtx) {
  return h('datalist', { id: 'ed-artists' }, [...ctx.data.artists].sort((a, b) => a.name.localeCompare(b.name)).map((a) => h('option', { value: a.name })));
}

/**
 * Resuelve un nombre escrito a un artista: si existe (sin importar mayúsculas ni
 * tildes) usa su id; si no, crea uno nuevo y lo agrega a `created`.
 */
function resolveArtist(ctx: ViewCtx, name: string, created: Artist[], taken: Set<string>): string {
  const key = norm(name);
  const hit = ctx.data.artists.find((a) => norm(a.name) === key) ?? created.find((a) => norm(a.name) === key);
  if (hit) return hit.id;
  const id = uniqueId('art', name, taken);
  taken.add(id);
  created.push({ id, name, status: 'desconocido' });
  return id;
}

function allIds(ctx: ViewCtx): Set<string> {
  const d = ctx.data;
  return new Set([...d.artists, ...d.venues, ...d.events, ...d.cds, ...d.todo].map((r) => r.id));
}

/** Botón de guardado + zona de mensajes + borrar en dos pasos (sin diálogos nativos). */
function actions(onDelete?: () => Promise<void>) {
  const msg = h('div', { class: 'ed-msg', 'aria-live': 'polite' });
  const del = onDelete
    ? h('button', {
        type: 'button',
        class: 'btn btn--ghost ed-delete',
        onclick: async (e: Event) => {
          const b = e.currentTarget as HTMLButtonElement;
          if (!b.dataset.armed) {
            b.dataset.armed = '1';
            b.textContent = '¿Seguro? Tocá de nuevo para borrar';
            return;
          }
          b.disabled = true;
          try {
            await onDelete();
          } catch (err) {
            showError(msg, err);
            b.disabled = false;
          }
        },
      }, 'Borrar')
    : null;
  return { msg, bar: h('div', { class: 'ed-actions' }, h('button', { type: 'submit', class: 'btn btn--primary' }, 'Guardar'), del, msg) };
}

function showError(msg: HTMLElement, err: unknown) {
  const problems = err instanceof SaveError ? err.problems : [];
  msg.replaceChildren(h('p', { class: 'ed-error' }, String((err as Error).message ?? err)));
  if (problems.length) msg.append(h('ul', { class: 'ed-error' }, problems.map((p) => h('li', null, p))));
}

/**
 * `build` valida lo sincrónico primero (tira Error con un mensaje para el usuario)
 * y después sube las imágenes nuevas; recién con todo arriba se guarda el JSON.
 */
async function submitChanges(form: HTMLFormElement, msg: HTMLElement, build: (progress: Progress) => Promise<{ changes: ChangeSet; goTo: string }>) {
  const btn = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  if (btn.disabled) return;
  btn.disabled = true;
  const progress: Progress = (text) => msg.replaceChildren(h('p', { class: 'muted' }, text));
  progress('Preparando…');
  try {
    const built = await build(progress);
    progress('Guardando…');
    await saveChanges(built.changes);
    location.hash = built.goTo;
    location.reload(); // reconstruye el índice de cruces con los datos nuevos
  } catch (err) {
    showError(msg, err);
    btn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Disco
// ---------------------------------------------------------------------------

/** `from`: CD a buscar que se acaba de comprar. Precarga sus datos y reusa su carátula. */
function cdForm(ctx: ViewCtx, cd?: Cd, from?: WishCd): HTMLFormElement {
  const front = singleImageField('cds', cd?.images.front ?? from?.cover, 'Portada');
  const back = singleImageField('cds', cd?.images.back, 'Contratapa');
  const { msg, bar } = actions(
    cd
      ? async () => {
          await saveChanges({ delete: { cds: [cd.id] } });
          location.hash = '#/cds';
          location.reload();
        }
      : undefined,
  );

  const form = h(
    'form',
    { class: 'ed-form', novalidate: false },
    artistDatalist(ctx),
    h(
      'fieldset',
      null,
      h('legend', null, cd ? `Editando “${cd.title}”` : from ? `Lo compraste: “${from.title}”` : 'Disco nuevo'),
      field('Artista', input('artist', cd ? artistName(ctx, cd.artistId) : from ? artistName(ctx, from.artistId) : '', { list: 'ed-artists', required: true, autocomplete: 'off' }), { hint: 'Si no existe, se crea.' }),
      field('Título', input('title', cd?.title ?? from?.title, { required: true }), from ? { hint: 'Dejalo igual para que salga solo de “CDs a buscar”.' } : {}),
      field('Año de edición', input('year', cd?.year ?? from?.year, { type: 'number', min: 1900, max: 2100, required: true })),
      field('Formato', select('format', FORMATS, cd?.format)),
      field('Sello', input('label', cd?.label)),
      field('Nº de catálogo', input('catalogNumber', cd?.catalogNumber)),
      field('Edición', input('edition', cd?.edition ?? from?.edition, { placeholder: 'Ej: reedición 2014, digipak' })),
      field('Origen', input('origin', cd?.origin, { placeholder: 'Dónde o cómo lo conseguiste' })),
      field('Fecha en que lo conseguiste', input('acquiredAt', cd?.acquiredAt, { type: 'date' }), { hint: 'Sirve para detectar descubrimientos tardíos.' }),
      field('Tracklist', textarea('tracklist', cd ? formatTracklist(cd.tracklist) : '', 8), { wide: true, hint: 'Un tema por línea. Ej: “1. Hot Thoughts 3:44”' }),
      field('Notas', textarea('notes', cd?.notes), { wide: true }),
    ),
    h(
      'fieldset',
      null,
      h('legend', null, 'Tapas'),
      h('div', { class: 'ed-grid' }, group('Portada', front.el), group('Contratapa', back.el)),
      h('p', { class: 'muted small' }, 'Las páginas del librillo, por ahora, con el script de fotos (npm run media).'),
    ),
    bar,
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submitChanges(form, msg, async (progress) => {
      const created: Artist[] = [];
      const taken = allIds(ctx);
      const artistId = resolveArtist(ctx, val(form, 'artist'), created, taken);
      const title = val(form, 'title');
      const record: Cd = compact({
        id: cd?.id ?? uniqueId('cd', `${val(form, 'artist')} ${title}`, taken),
        artistId,
        title,
        year: Number(val(form, 'year')),
        format: val(form, 'format') as CdFormat,
        label: val(form, 'label'),
        catalogNumber: val(form, 'catalogNumber'),
        edition: val(form, 'edition'),
        origin: val(form, 'origin'),
        acquiredAt: val(form, 'acquiredAt'),
        images: {},
        tracklist: parseTracklist(val(form, 'tracklist')),
        notes: val(form, 'notes'),
      });
      // Imágenes al final: solo se suben si todo lo demás validó.
      const images: Cd['images'] = { ...cd?.images };
      // Si viene de "CDs a buscar", el vínculo manual garantiza que salga de la lista aunque cambies el título.
      const linkWish = from && !from.cdId ? [{ ...from, cdId: record.id }] : [];
      const f = await front.collect(record.id, progress);
      const b = await back.collect(record.id, progress);
      if (f) images.front = f;
      else delete images.front;
      if (b) images.back = b;
      else delete images.back;
      record.images = images; // compact() no debe sacar el objeto de imágenes
      return { changes: { upsert: { ...(created.length ? { artists: created } : {}), cds: [record], ...(linkWish.length ? { wishlist: linkWish } : {}) } }, goTo: `#/cds/${record.id}` };
    });
  });
  return form;
}

// ---------------------------------------------------------------------------
// Pendiente (To-Do)
// ---------------------------------------------------------------------------

const PRIORITIES = Object.entries(PRIORITY_LABEL) as [TodoPriority, string][];
const ARTIST_STATUSES = Object.entries(STATUS_LABEL) as [ArtistStatus, string][];
const AUTO = '';

/** Fecha local (no UTC) en ISO: a las 22 h en Argentina `toISOString()` ya da mañana. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Un pendiente por banda (lo exige validate.ts). El "cumplido" lo calcula el motor de
 * cruces con el primer recital visto después de `addedAt`; el vínculo manual es solo
 * para forzar uno distinto. El estado de actividad vive en el artista, no en el ítem:
 * si se cambia acá, se guarda en el artista (y se ve también en su página).
 */
function todoForm(ctx: ViewCtx, item?: TodoItem): HTMLFormElement {
  const image = singleImageField('todo', item?.image, 'Imagen');
  const artist = item ? ctx.data.artists.find((a) => a.id === item.artistId) : undefined;
  const events = [...ctx.data.events].sort((a, b) => b.date.localeCompare(a.date));
  const { msg, bar } = actions(
    item
      ? async () => {
          await saveChanges({ delete: { todo: [item.id] } });
          location.hash = '#/todo';
          location.reload();
        }
      : undefined,
  );

  const form = h(
    'form',
    { class: 'ed-form' },
    artistDatalist(ctx),
    h(
      'fieldset',
      null,
      h('legend', null, item ? `Editando pendiente: ${artistName(ctx, item.artistId)}` : 'Pendiente nuevo'),
      field('Banda / artista', input('artist', item ? artistName(ctx, item.artistId) : '', { list: 'ed-artists', required: true, autocomplete: 'off' }), { hint: 'Si no existe, se crea.' }),
      field('Prioridad', select('priority', PRIORITIES, item?.priority ?? 'me-gustaria')),
      field('Estado de la banda', select('artistStatus', ARTIST_STATUSES, artist?.status ?? 'desconocido'), { hint: 'Se guarda en la ficha del artista.' }),
      field('Anotado el', input('addedAt', item?.addedAt ?? today(), { type: 'date', required: true }), { hint: 'Solo cuentan como “cumplido” los recitales posteriores a esta fecha.' }),
      field(
        'Cumplido con',
        select('fulfilledBy', [[AUTO, 'Automático (primer recital donde la vi)'], ...events.map((e): [string, string] => [e.id, `${e.date} · ${e.title}`])], item?.fulfilledByEventId ?? AUTO),
        { wide: true, hint: 'Dejalo en automático salvo que quieras vincular un recital puntual.' },
      ),
      field('Notas', textarea('notes', item?.notes), { wide: true }),
    ),
    h(
      'fieldset',
      null,
      h('legend', null, 'Imagen (opcional)'),
      group('Imagen', image.el),
      h('p', { class: 'muted small' }, 'Si no subís ninguna, la ficha usa la carátula de un CD de la banda (de la Discoteca o de los CDs a buscar).'),
    ),
    bar,
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submitChanges(form, msg, async (progress) => {
      const created: Artist[] = [];
      const taken = allIds(ctx);
      const name = val(form, 'artist');
      const artistId = resolveArtist(ctx, name, created, taken);
      const dup = ctx.data.todo.find((t) => t.artistId === artistId && t.id !== item?.id);
      if (dup) throw new Error(`${artistName(ctx, artistId)} ya está en el To-Do. Editá ese pendiente en vez de crear otro.`);

      const status = val(form, 'artistStatus') as ArtistStatus;
      const artists: Artist[] = created.map((a) => ({ ...a, status }));
      const current = ctx.data.artists.find((a) => a.id === artistId);
      if (current && current.status !== status) artists.push({ ...current, status });

      const record: TodoItem = compact({
        id: item?.id ?? uniqueId('todo', name, taken),
        artistId,
        priority: val(form, 'priority') as TodoPriority,
        addedAt: val(form, 'addedAt'),
        notes: val(form, 'notes'),
        fulfilledByEventId: val(form, 'fulfilledBy'),
      });
      const img = await image.collect(record.id, progress);
      if (img) record.image = img;
      return { changes: { upsert: { ...(artists.length ? { artists } : {}), todo: [record] } }, goTo: '#/todo' };
    });
  });
  return form;
}

// ---------------------------------------------------------------------------
// CD a buscar
// ---------------------------------------------------------------------------

const WISH_PRIORITIES = Object.entries(WISH_PRIORITY_LABEL) as [TodoPriority, string][];

/**
 * Pasa a "ya lo tenés" solo cuando se carga en la Discoteca un CD del mismo artista y
 * título. Si el título no coincide (otra edición, un compilado), se vincula a mano.
 */
function wishForm(ctx: ViewCtx, item?: WishCd): HTMLFormElement {
  const cover = singleImageField('wishlist', item?.cover, 'Carátula');
  const cds = [...ctx.data.cds].sort((a, b) => artistName(ctx, a.artistId).localeCompare(artistName(ctx, b.artistId)) || a.title.localeCompare(b.title));
  const { msg, bar } = actions(
    item
      ? async () => {
          await saveChanges({ delete: { wishlist: [item.id] } });
          location.hash = '#/todo?ver=cds';
          location.reload();
        }
      : undefined,
  );

  const form = h(
    'form',
    { class: 'ed-form' },
    artistDatalist(ctx),
    h(
      'fieldset',
      null,
      h('legend', null, item ? `Editando “${item.title}”` : 'CD nuevo para buscar'),
      field('Artista', input('artist', item ? artistName(ctx, item.artistId) : '', { list: 'ed-artists', required: true, autocomplete: 'off' }), { hint: 'Si no existe, se crea.' }),
      field('Disco', input('title', item?.title, { required: true })),
      field('Año', input('year', item?.year, { type: 'number', min: 1900, max: 2100 })),
      field('Prioridad', select('priority', WISH_PRIORITIES, item?.priority ?? 'me-gustaria')),
      field('Qué edición', input('edition', item?.edition, { placeholder: 'Ej: la nacional, no el remaster' }), { wide: true }),
      field('Notas', textarea('notes', item?.notes, 2), { wide: true, hint: 'Lo que te sirva en la disquería: precio máximo, dónde lo viste…' }),
      field('Anotado el', input('addedAt', item?.addedAt ?? today(), { type: 'date', required: true })),
      field(
        'Ya lo tengo',
        select('cdId', [[AUTO, 'Automático (si cargo ese disco en la Discoteca)'], ...cds.map((c): [string, string] => [c.id, `${artistName(ctx, c.artistId)} — ${c.title}`])], item?.cdId ?? AUTO),
        { wide: true, hint: 'Vinculalo a mano solo si el título de tu CD no coincide.' },
      ),
    ),
    h(
      'fieldset',
      null,
      h('legend', null, 'Carátula'),
      group('Carátula', cover.el),
      h('p', { class: 'muted small' }, 'Sirve de referencia en la lista y, cuando lo compres, pasa como portada a la Discoteca.'),
    ),
    item && !item.cdId
      ? h('p', null, h('a', { class: 'btn', href: `#/editar?tipo=cd&desde=${encodeURIComponent(item.id)}` }, '✔ Lo compré: pasarlo a la Discoteca'))
      : null,
    bar,
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submitChanges(form, msg, async (progress) => {
      const created: Artist[] = [];
      const taken = allIds(ctx);
      const name = val(form, 'artist');
      const artistId = resolveArtist(ctx, name, created, taken);
      const title = val(form, 'title');
      const record: WishCd = compact({
        id: item?.id ?? uniqueId('want', `${name} ${title}`, taken),
        artistId,
        title,
        year: num(val(form, 'year')),
        priority: val(form, 'priority') as TodoPriority,
        addedAt: val(form, 'addedAt'),
        edition: val(form, 'edition'),
        notes: val(form, 'notes'),
        cdId: val(form, 'cdId'),
      });
      const img = await cover.collect(record.id, progress);
      if (img) record.cover = img;
      return { changes: { upsert: { ...(created.length ? { artists: created } : {}), wishlist: [record] } }, goTo: '#/todo?ver=cds' };
    });
  });
  return form;
}

// ---------------------------------------------------------------------------
// Recital / festival
// ---------------------------------------------------------------------------

function eventForm(ctx: ViewCtx, ev?: LiveEvent): HTMLFormElement {
  const { msg, bar } = actions(
    ev
      ? async () => {
          // Si algún To-Do apunta a este evento, el Worker rechaza el borrado y explica por qué.
          await saveChanges({ delete: { events: [ev.id] } });
          location.hash = '#/recitales';
          location.reload();
        }
      : undefined,
  );

  // --- Venue: elegir uno existente o crear uno nuevo ---
  const venues = [...ctx.data.venues].sort((a, b) => a.name.localeCompare(b.name));
  const venueSel = h(
    'select',
    { name: 'venueId', required: true },
    h('option', { value: '' }, 'Elegí un venue…'),
    venues.map((v) => h('option', { value: v.id, selected: v.id === ev?.venueId }, `${v.name} (${v.city})`)),
    h('option', { value: NEW }, '➕ Venue nuevo…'),
  );
  const newVenue = h(
    'div',
    { class: 'ed-grid ed-sub', hidden: true },
    field('Nombre del venue', input('v_name', '')),
    field('Ciudad', input('v_city', '')),
    field('País', input('v_country', 'Argentina')),
    field('Tipo', select('v_kind', VENUE_KINDS)),
    field('Coordenadas', input('v_coords', '', { placeholder: '-34.5887, -58.4369' }), { hint: 'En Google Maps: clic derecho sobre el lugar → copiar las coordenadas.' }),
    field('Capacidad', input('v_capacity', '', { type: 'number', min: 0 })),
  );
  venueSel.addEventListener('change', () => (newVenue.hidden = venueSel.value !== NEW));

  // --- Line-up: filas dinámicas ---
  const rows = h('div', { class: 'ed-lineup' });
  // Fecha del evento como día por defecto de cada banda: las filas nuevas la traen
  // ya puesta y, si cambiás la fecha, se actualiza en las filas vacías o que todavía
  // tenían la fecha anterior (las que editaste a mano a otro día no se tocan).
  let eventDate = ev?.date ?? '';
  const addRow = (s?: LineupSlot) => rows.append(lineupRow(ctx, s, eventDate));
  (ev?.lineup.length ? ev.lineup : [undefined]).forEach((s) => addRow(s));
  const syncDays = (next: string) => {
    for (const day of rows.querySelectorAll<HTMLInputElement>('input[name="s_day"]')) if (!day.value || day.value === eventDate) day.value = next;
    eventDate = next;
  };

  // --- Etapas ya usadas, para autocompletar ---
  const stages = [...new Set(ctx.data.events.map((e) => e.lifeStage).filter(Boolean))] as string[];
  const t = ev?.ticket;

  // --- Imágenes y videos ---
  // La portada de la postal depende de los tres campos: cada uno avisa cuando cambia.
  // (`refreshCover` arranca vacío porque los campos ya avisan mientras se construyen.)
  let refreshCover = () => {};
  const changed = () => refreshCover();
  const photos = photosField(ev?.photos ?? [], changed);
  const videos = videosField(ev?.videos ?? [], changed);
  const ticketKind = select<string>('t_kind', [['', 'Sin datos'], ...(Object.entries(TICKET_LABEL) as [TicketKind, string][])], t?.kind);
  // Elegir una foto de entrada sin tipo marcado asume "entrada física" (se puede cambiar).
  const ticketImg = singleImageField(
    'events',
    t?.image,
    'Entrada',
    () => {
      if (!ticketKind.value) ticketKind.value = 'fisico';
    },
    changed,
  );
  const cover = coverField(ev?.cover, () => {
    const ticketSrc = ticketImg.previewSrc();
    return [...photos.coverChoices(), ...videos.coverChoices(), ...(ticketSrc ? [{ token: COVER_TICKET, src: ticketSrc, label: 'Entrada' }] : [])];
  });
  refreshCover = cover.refresh;
  refreshCover();

  const form = h(
    'form',
    { class: 'ed-form' },
    artistDatalist(ctx),
    h('datalist', { id: 'ed-stages' }, stages.map((s) => h('option', { value: s }))),
    h(
      'fieldset',
      null,
      h('legend', null, ev ? `Editando “${ev.title}”` : 'Recital o festival nuevo'),
      field('Tipo', select<EventType>('type', [['recital', 'Recital'], ['festival', 'Festival']], ev?.type)),
      field('Título', input('title', ev?.title, { required: true, placeholder: 'Ej: Spoon en Niceto' })),
      field('Fecha', input('date', ev?.date, { type: 'date', required: true, onchange: (e: Event) => syncDays((e.target as HTMLInputElement).value) })),
      field('Hasta (festivales de varios días)', input('endDate', ev?.endDate, { type: 'date' })),
      field('Venue', venueSel),
      newVenue,
      field('Etapa', input('lifeStage', ev?.lifeStage, { list: 'ed-stages', placeholder: 'Ej: Facultad' })),
      field('Contexto', textarea('context', ev?.context, 4), { wide: true, hint: 'Con quién fuiste, cómo llegaste, qué pasaba en ese momento.' }),
    ),
    h('fieldset', null, h('legend', null, 'Fotos'), photos.el),
    h('fieldset', null, h('legend', null, 'Videos'), videos.el),
    h(
      'fieldset',
      null,
      h('legend', null, 'Line-up'),
      h('p', { class: 'muted small' }, 'Marcá qué bandas viste y cuáles no: las no vistas alimentan los near-misses y los descubrimientos tardíos.'),
      rows,
      h('button', { type: 'button', class: 'btn', onclick: () => addRow() }, '+ Agregar banda'),
    ),
    h(
      'fieldset',
      null,
      h('legend', null, 'Entrada'),
      h(
        'div',
        { class: 'ed-grid' },
        field('Tipo', ticketKind),
        field('Precio', input('t_price', t?.price, { type: 'number', min: 0, step: 'any' })),
        field('Moneda', input('t_currency', t?.currency ?? 'ARS', { maxlength: 4 })),
        field('Vendedor', input('t_seller', t?.seller)),
        field('Sector', input('t_sector', t?.sector)),
        field('Notas', input('t_notes', t?.notes)),
      ),
      group('Imagen (entrada, pulsera o captura)', ticketImg.el, { wide: true }),
    ),
    h('fieldset', null, h('legend', null, 'Imagen de la postal'), cover.el),
    bar,
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submitChanges(form, msg, async (progress) => {
      const taken = allIds(ctx);
      const createdArtists: Artist[] = [];
      const createdVenues: Venue[] = [];

      let venueId = val(form, 'venueId');
      if (venueId === NEW) {
        const name = val(form, 'v_name');
        const coords = val(form, 'v_coords').split(/[,\s]+/).filter(Boolean).map(Number);
        if (!name || !val(form, 'v_city')) throw new Error('El venue nuevo necesita nombre y ciudad.');
        if (coords.length !== 2 || coords.some((n) => !Number.isFinite(n))) throw new Error('Coordenadas del venue: pegá “latitud, longitud”, por ejemplo -34.5887, -58.4369.');
        venueId = uniqueId('ven', name, taken);
        taken.add(venueId);
        createdVenues.push(
          compact({ id: venueId, name, city: val(form, 'v_city'), country: val(form, 'v_country') || 'Argentina', lat: coords[0], lng: coords[1], kind: val(form, 'v_kind') as VenueKind, capacity: num(val(form, 'v_capacity')) }),
        );
      }
      if (!venueId) throw new Error('Elegí un venue.');

      const lineup: LineupSlot[] = [];
      for (const row of rows.querySelectorAll<HTMLElement>('.ed-slot')) {
        const name = val(row, 's_artist');
        if (!name) continue;
        lineup.push(
          compact({
            artistId: resolveArtist(ctx, name, createdArtists, taken),
            status: val(row, 's_status') as SlotStatus,
            day: val(row, 's_day'),
            stage: val(row, 's_stage'),
            time: val(row, 's_time'),
            notes: (row.querySelector('[name=s_notes]') as HTMLInputElement).dataset.keep, // se conservan las notas existentes
          }),
        );
      }
      if (!lineup.length) throw new Error('Agregá al menos una banda al line-up.');

      const tKind = val(form, 't_kind') as TicketKind | '';
      if (!tKind && ticketImg.hasImage()) throw new Error('Elegí el tipo de entrada (física, pulsera o digital) o quitá la imagen.');

      const date = val(form, 'date');
      const title = val(form, 'title');
      const id = ev?.id ?? uniqueId('evt', `${date} ${title}`, taken);

      // Con todo validado, recién ahora se suben las imágenes (ya con el id definitivo).
      const photoList = await photos.collect(id, progress);
      const videoList = await videos.collect(id, progress);
      const image = tKind ? await ticketImg.collect(id, progress) : undefined;
      const ticket: Ticket | undefined = tKind
        ? compact({ kind: tKind, image, price: num(val(form, 't_price')), currency: val(form, 't_currency'), seller: val(form, 't_seller'), sector: val(form, 't_sector'), notes: val(form, 't_notes') })
        : undefined;
      const coverId = resolveCover(cover.value(), id, photoList, videoList, ticket);

      const record: LiveEvent = compact({
        id,
        type: val(form, 'type') as EventType,
        title,
        date,
        endDate: val(form, 'endDate'),
        venueId,
        lifeStage: val(form, 'lifeStage'),
        context: val(form, 'context'),
        ticket,
        photos: photoList,
        videos: videoList.length ? videoList : undefined,
        cover: coverId,
        lineup,
      });

      const upsert: ChangeSet['upsert'] = { events: [record] };
      if (createdArtists.length) upsert.artists = createdArtists;
      if (createdVenues.length) upsert.venues = createdVenues;
      return { changes: { upsert }, goTo: `#/recitales/${record.id}` };
    });
  });
  return form;
}

/**
 * Token de portada elegido en el formulario → id definitivo (o undefined = automática).
 * Las fotos y videos nuevos todavía no tenían id al elegirlos: se arma igual que en
 * su `collect`. Si lo elegido no quedó en el registro (se quitó), vuelve a automática.
 */
function resolveCover(token: string, recordId: string, photos: Photo[], videos: Video[], ticket?: Ticket): string | undefined {
  if (!token) return undefined;
  const short = recordId.replace(/^evt-/, '');
  const id = token.startsWith('new-ph:') ? `ph-${short}-${token.slice(7)}` : token.startsWith('new-') ? newVideoId(short, token) : token;
  return coverOptions({ photos, videos, ticket }).some((o) => o.id === id) ? id : undefined;
}

function lineupRow(ctx: ViewCtx, s?: LineupSlot, defaultDay = ''): HTMLElement {
  const notes = h('input', { type: 'hidden', name: 's_notes', dataset: s?.notes ? { keep: s.notes } : {} });
  const row = h(
    'div',
    { class: 'ed-slot' },
    field('Banda', input('s_artist', s ? artistName(ctx, s.artistId) : '', { list: 'ed-artists', autocomplete: 'off' })),
    field('Estado', select<SlotStatus>('s_status', Object.entries(SLOT_LABEL) as [SlotStatus, string][], s?.status ?? 'visto')),
    field('Día', input('s_day', s ? s.day : defaultDay, { type: 'date' })),
    field('Escenario', input('s_stage', s?.stage)),
    field('Hora', input('s_time', s?.time, { type: 'time' })),
    notes,
    h('button', { type: 'button', class: 'btn btn--ghost ed-slot__rm', 'aria-label': 'Quitar banda', onclick: () => row.remove() }, '✕'),
  );
  return row;
}
