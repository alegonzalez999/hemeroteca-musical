/**
 * Utilidades de movimiento. Todo lo animado de la app pasa por acá o por CSS,
 * y ambos respetan `prefers-reduced-motion`.
 */

const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');

export function prefersReducedMotion(): boolean {
  return !!reduced?.matches;
}

/** Tope de escalonado: más allá de ~14 ítems el retraso se siente como lentitud. */
const MAX_STAGGER = 14;

/**
 * Marca los ítems de una vista recién montada para que entren escalonados
 * (clase `.enter` + variable `--i`). Solo se usa al cambiar de vista: los
 * re-render por filtros/búsqueda crean nodos nuevos sin `.enter` y no se animan,
 * así tipear en el buscador no hace "bailar" la grilla.
 */
export function stagger(root: ParentNode, selector: string) {
  if (prefersReducedMotion()) return;
  let i = 0;
  root.querySelectorAll<HTMLElement>(selector).forEach((el) => {
    // Solo lo que está cerca del viewport: lo de abajo aparece sin retraso.
    el.style.setProperty('--i', String(Math.min(i++, MAX_STAGGER)));
    el.classList.add('enter');
    el.addEventListener('animationend', () => el.classList.remove('enter'), { once: true });
  });
}

type VTDocument = Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };

/**
 * Cambio de vista con View Transitions API cuando existe (Chrome/Edge/Safari 18+,
 * Firefox reciente). Sin soporte o con reduced-motion, aplica el cambio directo;
 * la entrada escalonada por CSS sigue funcionando igual.
 */
export function swapView(update: () => void) {
  const d = document as VTDocument;
  if (!d.startViewTransition || prefersReducedMotion() || document.hidden) return update();
  d.startViewTransition(update);
}
