import { h, type Child } from '../dom';
import { prefersReducedMotion } from '../motion';

/**
 * Modal sobre <dialog> nativo: trae foco atrapado, Esc para cerrar y ::backdrop
 * sin JS extra. Se cierra también con click en el fondo.
 *
 * Apertura: animación CSS sobre `dialog[open]` (no necesita JS).
 * Cierre: el <dialog> desaparece de golpe al llamar close(), así que primero
 * ponemos `.is-closing`, esperamos el `animationend` y recién ahí cerramos.
 * Hay un timeout de seguridad por si la animación no corre (pestaña oculta,
 * reduced-motion, CSS no cargado) para que el modal nunca quede trabado.
 */
export interface ModalOptions {
  /** `polaroid`: sin panel ni cabecera, solo el contenido flotando sobre el fondo. */
  variant?: 'polaroid';
  style?: Record<string, string>;
}

export function openModal(title: string, ...rest: (Child | ModalOptions)[]): HTMLDialogElement {
  const opts = isOpts(rest[0]) ? (rest.shift() as ModalOptions) : {};
  const content = rest as Child[];
  const dlg = h(
    'dialog',
    { class: `modal${opts.variant ? ` modal--${opts.variant}` : ''}`, 'aria-label': title, style: opts.style },
    h('header', { class: 'modal__head' }, h('h2', null, title), h('button', { class: 'btn btn--ghost modal__close', 'aria-label': 'Cerrar', onclick: () => closeAnimated(dlg) }, '✕')),
    h('div', { class: 'modal__body' }, content),
  );
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) closeAnimated(dlg); // click en el backdrop
  });
  // Esc dispara `cancel`: lo frenamos para cerrar con animación.
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeAnimated(dlg);
  });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

function isOpts(x: unknown): x is ModalOptions {
  return !!x && typeof x === 'object' && !(x instanceof Node) && !Array.isArray(x);
}

export function closeAnimated(dlg: HTMLDialogElement) {
  if (!dlg.open || dlg.classList.contains('is-closing')) return;
  if (prefersReducedMotion()) return dlg.close();
  dlg.classList.add('is-closing');
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    dlg.classList.remove('is-closing');
    dlg.close();
  };
  dlg.addEventListener('animationend', (e) => e.target === dlg && finish());
  setTimeout(finish, 400);
}
