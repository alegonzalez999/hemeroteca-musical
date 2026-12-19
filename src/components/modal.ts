import { h, type Child } from '../dom';

/**
 * Modal sobre <dialog> nativo: trae foco atrapado, Esc para cerrar y ::backdrop
 * sin JS extra. Se cierra también con click en el fondo.
 */
export function openModal(title: string, ...content: Child[]): HTMLDialogElement {
  const dlg = h(
    'dialog',
    { class: 'modal', 'aria-label': title },
    h('header', { class: 'modal__head' }, h('h2', null, title), h('button', { class: 'btn btn--ghost', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕')),
    h('div', { class: 'modal__body' }, content),
  );
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close(); // click en el backdrop
  });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}
