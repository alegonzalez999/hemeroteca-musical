/**
 * Arrastrar elementos entre zonas (columnas de prioridad del To-Do).
 *
 * Pointer events con delegación en `root`, así sobrevive a re-renders del contenido.
 * Drag vs click:
 *  - Mouse / lápiz: es arrastre si se mueve más de MOVE px con el botón apretado.
 *  - Touch: hay que mantener apretado HOLD ms sin moverse; si el dedo se mueve antes,
 *    es un scroll normal (las listas son largas en el celu y no queremos bloquearlo).
 *    Una vez agarrado, se cancela el scroll mientras dure el arrastre.
 *  - Si no hubo arrastre, se llama `onTap` (abrir para editar).
 *
 * Mientras se arrastra se mueve un clon con transform (no layout) y la zona bajo el
 * puntero se marca con `.is-over`. Costo: un elementFromPoint por pointermove, nada más.
 */
const MOVE = 6;
const HOLD = 260;

export interface DragOptions {
  item: string;
  zone: string;
  onDrop(item: HTMLElement, zone: HTMLElement): void;
  onTap(item: HTMLElement): void;
}

export function dragBetween(root: HTMLElement, opts: DragOptions): () => void {
  let start: { x: number; y: number; id: number; el: HTMLElement; touch: boolean } | null = null;
  let ghost: HTMLElement | null = null;
  let over: HTMLElement | null = null;
  let holdTimer = 0;
  let dx = 0;
  let dy = 0;

  const zoneAt = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest(opts.zone) as HTMLElement | null) ?? null;

  const begin = (x: number, y: number) => {
    if (!start) return;
    const r = start.el.getBoundingClientRect();
    dx = x - r.left;
    dy = y - r.top;
    ghost = start.el.cloneNode(true) as HTMLElement;
    ghost.classList.add('drag-ghost');
    Object.assign(ghost.style, { width: `${r.width}px`, left: '0', top: '0', transform: `translate(${r.left}px, ${r.top}px)` });
    document.body.append(ghost);
    start.el.classList.add('is-dragging');
    root.classList.add('is-drag-active');
    navigator.vibrate?.(15);
  };

  const move = (x: number, y: number) => {
    if (!ghost) return;
    ghost.style.transform = `translate(${x - dx}px, ${y - dy}px) rotate(-2deg)`;
    const z = zoneAt(x, y);
    if (z !== over) {
      over?.classList.remove('is-over');
      z?.classList.add('is-over');
      over = z;
    }
  };

  const end = (drop: boolean) => {
    clearTimeout(holdTimer);
    const el = start?.el;
    const target = over;
    const wasDragging = !!ghost;
    ghost?.remove();
    ghost = null;
    over?.classList.remove('is-over');
    over = null;
    el?.classList.remove('is-dragging');
    root.classList.remove('is-drag-active');
    start = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    if (!el || !drop) return;
    if (wasDragging) {
      if (target && !target.contains(el)) opts.onDrop(el, target);
    } else {
      opts.onTap(el);
    }
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || start) return;
    const el = (e.target as HTMLElement).closest(opts.item) as HTMLElement | null;
    if (!el || !root.contains(el)) return;
    // Los links dentro de la tarjeta no navegan en modo edición: la tarjeta entera es el control.
    e.preventDefault();
    start = { x: e.clientX, y: e.clientY, id: e.pointerId, el, touch: e.pointerType === 'touch' };
    // Los listeners globales viven solo mientras dura el gesto: nada queda colgado al cambiar de vista.
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    if (start.touch) holdTimer = window.setTimeout(() => begin(start!.x, start!.y), HOLD);
  };

  const onMove = (e: PointerEvent) => {
    if (!start || e.pointerId !== start.id) return;
    const far = Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE;
    if (!ghost) {
      if (!far) return;
      if (start.touch) return end(false); // se movió antes del "mantener apretado": era scroll
      begin(e.clientX, e.clientY);
    }
    move(e.clientX, e.clientY);
  };

  const onUp = (e: PointerEvent) => {
    if (start && e.pointerId === start.id) end(true);
  };
  const onCancel = (e: PointerEvent) => {
    if (start && e.pointerId === start.id) end(false);
  };
  // Con el dedo, una vez agarrada la tarjeta, el navegador no debe scrollear.
  const onTouchMove = (e: TouchEvent) => {
    if (ghost) e.preventDefault();
  };
  const onClick = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest(opts.item)) e.preventDefault();
  };

  root.addEventListener('pointerdown', onDown);
  root.addEventListener('touchmove', onTouchMove, { passive: false });
  root.addEventListener('click', onClick);
  return () => {
    end(false);
    root.removeEventListener('pointerdown', onDown);
    root.removeEventListener('touchmove', onTouchMove);
    root.removeEventListener('click', onClick);
  };
}
