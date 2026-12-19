import './styles/main.css';
import './styles/editor.css';
import { h } from './dom';
import { loadDataset } from './data/load';
import { validateDataset } from './data/validate';
import { buildIndex } from './engine/crossref';
import { parseHash } from './router';
import type { ViewCtx } from './views/shared';
import { eventDetail, eventsList } from './views/events';
import { mesaView } from './views/mesa';
import { venueDetail, venuesList } from './views/venues';
import { cdsView } from './views/cds';
import { todoView } from './views/todo';
import { artistPage, artistsList } from './views/artist';
import { editorView } from './views/editor';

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
  app.replaceChildren(h('header', { class: 'top' }, h('a', { class: 'brand', href: '#/recitales' }, 'Hemeroteca'), nav), h('div', null, banner), main);

  const render = () => {
    const { path, query } = parseHash();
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
        view = todoView(ctx);
        break;
      case 'artistas':
        view = artistsList(ctx);
        break;
      case 'artista':
        view = artistPage(ctx, id ?? '');
        break;
      case 'editar':
        view = editorView(ctx, query);
        break;
      default:
        view = h('p', { class: 'empty' }, 'Sección inexistente. ', h('a', { href: '#/recitales' }, 'Ir a Recitales'));
    }
    main.replaceChildren(view);
    window.scrollTo(0, 0);
  };

  window.addEventListener('hashchange', render);
  render();
}

start().catch((err) => {
  console.error(err);
  document.getElementById('app')!.replaceChildren(h('p', { class: 'empty' }, `No se pudo iniciar: ${String(err)}`));
});
