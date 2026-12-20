import './styles/main.css';
import { h } from './dom';
import { loadDataset } from './data/load';
import { validateDataset } from './data/validate';
import { buildIndex } from './engine/crossref';
import { parseHash } from './router';
import { stagger, swapView } from './motion';
import '@fontsource/bebas-neue/latin-400.css';
import '@fontsource/zilla-slab/latin-400.css';
import '@fontsource/zilla-slab/latin-700.css';
import '@fontsource/courier-prime/latin-400.css';
import '@fontsource/courier-prime/latin-700.css';
import '@fontsource/caveat/latin-500.css';
import type { ViewCtx } from './views/shared';
import { eventDetail, eventsList } from './views/events';
import { mesaView } from './views/mesa';
import { venueDetail, venuesList } from './views/venues';
import { cdsView } from './views/cds';
import { todoView } from './views/todo';
import { artistPage, artistsList } from './views/artist';

const NAV = [
  ['recitales', 'Recitales'],
  ['mesa', 'Mesa de fotos'],
  ['venues', 'Venues'],
  ['cds', 'CDs'],
  ['todo', 'To-Do'],
  ['artistas', 'Artistas'],
  ['editar', 'Cargar'],
] as const;

async function start() {
  const app = document.getElementById('app')!;
  const { data, source } = await loadDataset();
  const errors = validateDataset(data);
  if (errors.length) console.warn('Problemas en el dataset:', errors);
  const ctx: ViewCtx = { index: buildIndex(data), data, source };

  const nav = h('nav', { class: 'nav', 'aria-label': 'Secciones' }, NAV.map(([k, label]) => h('a', { href: `#/${k}`, dataset: { k } }, label)));
  const main = h('main', { id: 'main', tabindex: '-1' });
  const banner = [
    source === 'sample'
      ? h('div', { class: 'banner' }, import.meta.env.VITE_DATA_SOURCE === 'api' ? 'Todavía no hay datos propios en R2: estás viendo el dataset de ejemplo. Cargá el primero desde “Cargar”.' : 'Estás viendo el dataset de ejemplo. Cargá tus datos en public/data/private/ (ver README).')
      : null,
    errors.length ? h('details', { class: 'banner banner--warn' }, h('summary', null, `${errors.length} problema(s) en los datos`), h('ul', null, errors.map((e) => h('li', null, e)))) : null,
  ];
  app.replaceChildren(h('header', { class: 'top' }, h('a', { class: 'brand', href: '#/recitales' }, 'Hemeroteca', h('small', { class: 'brand__sub' }, 'musical · archivo personal')), nav), h('div', null, banner), main);

  // Selectores de lo que "entra" escalonado al montar una vista.
  const ENTER = '.page-head, .filters, .toolbar, .tabs, .timeline__year, .pila > .postal, .cd, .slot, .todo-card, .card, .venue-list > li, .artist-list > li, .stack > li, .tl__item, .ticket, .layer > .facts, .mesa__foto';
  let lastPath = '';

  const render = () => {
    const { path, query } = parseHash();
    // En CDs el id solo abre un modal sobre la misma grilla: cuenta como la misma vista.
    const pathKey = path[0] === 'cds' ? 'cds' : path.join('/');
    // Mismo path con otra query = cambio de capa/pestaña dentro de una ficha:
    // no hacemos transición de página ni scroll al tope, solo entra la capa nueva.
    const sameView = pathKey === lastPath;
    lastPath = pathKey;
    const [section = 'recitales', id] = path;
    document.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach((d) => d.close());
    nav.querySelectorAll('a').forEach((a) => a.toggleAttribute('aria-current', (a as HTMLElement).dataset.k === (section === 'artista' ? 'artistas' : section)));
    let view: HTMLElement;
    switch (section) {
      case 'recitales':
        view = id ? eventDetail(ctx, id, query) : eventsList(ctx);
        break;
      case 'mesa':
        view = mesaView(ctx, query);
        break;
      case 'venues':
        view = id ? venueDetail(ctx, id) : venuesList(ctx);
        break;
      case 'cds':
        view = cdsView(ctx, id);
        break;
      case 'todo':
        view = todoView(ctx, query);
        break;
      case 'artistas':
        view = artistsList(ctx);
        break;
      case 'artista':
        view = artistPage(ctx, id ?? '');
        break;
      case 'editar':
        view = lazyEditor(ctx, query);
        break;
      default:
        view = h('p', { class: 'empty' }, 'Sección inexistente. ', h('a', { href: '#/recitales' }, 'Ir a Recitales'));
    }
    const mount = () => {
      main.replaceChildren(view);
      if (sameView) stagger(main, '.layer > :not(.lineup-day, .mesa-wrap), .layer .lineup-day > :not(.lineup), .layer .slot, .layer .toolbar, .layer .mesa__foto');
      else {
        stagger(main, ENTER);
        window.scrollTo(0, 0);
      }
    };
    if (sameView) mount();
    else swapView(mount);
  };

  window.addEventListener('hashchange', render);
  render();
}

start().catch((err) => {
  console.error(err);
  document.getElementById('app')!.replaceChildren(h('p', { class: 'empty' }, `No se pudo iniciar: ${String(err)}`));
});

/**
 * El editor (formularios, compresión de imágenes, subidas, su CSS) es casi la mitad
 * del código y solo lo usa quien carga datos: se baja aparte la primera vez que se
 * entra a "Cargar" y queda en caché del navegador para las siguientes.
 */
function lazyEditor(ctx: ViewCtx, query: URLSearchParams): HTMLElement {
  // Contenedor fijo (no un placeholder a reemplazar): así funciona aunque el módulo
  // llegue antes de que la vista esté montada en la página.
  const slot = h('div', null, h('p', { class: 'muted' }, 'Abriendo el editor…'));
  import('./views/editor')
    .then((m) => slot.replaceChildren(m.editorView(ctx, query)))
    .catch(() => slot.replaceChildren(h('p', { class: 'empty' }, 'No se pudo abrir el editor. Revisá la conexión y recargá la página.')));
  return slot;
}
