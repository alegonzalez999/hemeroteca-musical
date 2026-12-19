import { h } from '../dom';
import { mediaUrl } from '../media';
import type { Photo, Video } from '../data/schema';
import { videoImage } from '../engine/cover';
import { youtubeEmbedUrl, youtubeWatchUrl } from '../youtube';
import { clamp, hash, rng } from '../util';
import { openModal } from './modal';
import { prefersReducedMotion } from '../motion';

/**
 * Mesa de fotos estilo corcho.
 *
 * Estado e interacción
 * --------------------
 * - Cada foto guarda su posición como FRACCIÓN del tamaño de la mesa (x, y ∈ [0,1])
 *   + rotación + z. Así el layout sobrevive a cambios de tamaño de ventana y a
 *   rotar el celular. Se persiste en localStorage por mesa (`storageKey`).
 * - Durante el arrastre NO tocamos left/top (eso fuerza layout en cada frame):
 *   aplicamos `transform: translate3d()` en un requestAnimationFrame y recién al
 *   soltar convertimos el desplazamiento a left/top en %. Un único reflow por gesto.
 * - Drag vs click: el gesto empieza como "click potencial". Solo pasa a drag cuando
 *   el puntero se mueve más que un umbral (5px mouse, 10px touch/lápiz, porque el
 *   dedo tiembla). Si se suelta sin superar el umbral → abre el modal.
 * - z-index: cualquier pointerdown trae la foto al frente (contador monotónico).
 *   El orden se guarda, así lo que quedó arriba sigue arriba al volver.
 * - Pointer events + setPointerCapture: un solo código para mouse, touch y lápiz;
 *   `touch-action: none` en cada foto evita que el navegador haga scroll/zoom
 *   mientras arrastrás, pero el fondo de la mesa sigue scrolleando normal.
 * - Accesibilidad: cada foto es un <button>. Enter/Espacio abre, flechas mueven.
 * - Videos: son una polaroid más (misma mesa, mismo arrastre). En la mesa muestran la
 *   tapa con un ▶; al abrirlos, la polaroid ampliada trae el reproductor en lugar de la
 *   foto. El video recién se pide al abrir (nada se descarga mientras está en la mesa)
 *   y se corta solo al cerrar, porque el <dialog> se saca del DOM.
 */

export interface TablePhoto extends Photo {
  /** Contexto opcional para el modal cuando la mesa mezcla varios eventos. */
  subtitle?: string;
  href?: string;
  /** Si está, la polaroid es un video: `src` es su tapa (puede faltar). */
  video?: Video;
}

/** Un video como polaroid de la mesa: la imagen es la tapa del clip o la miniatura de YouTube. */
export function videoAsPhoto(v: Video): TablePhoto {
  const img = videoImage(v) ?? '';
  return { id: v.id, src: img, caption: v.caption, takenAt: v.takenAt, video: v };
}

interface Pos {
  x: number;
  y: number;
  r: number;
  z: number;
}

interface Options {
  photos: TablePhoto[];
  storageKey: string;
}

const STORE_PREFIX = 'hemeroteca:mesa:';

export function photoTable({ photos, storageKey }: Options): HTMLElement {
  const key = STORE_PREFIX + storageKey;
  let positions: Record<string, Pos> = load(key);
  let zTop = Math.max(0, ...Object.values(positions).map((p) => p.z));

  let shuffleTimer = 0;
  const board = h('div', { class: 'mesa', role: 'list', 'aria-label': 'Mesa de fotos' });
  const els = new Map<string, HTMLButtonElement>();

  const scatter = (p: TablePhoto, i: number): Pos => {
    // Pila "natural": todas cerca del centro, con dispersión y rotación leve
    // determinísticas por id → la primera vez siempre se ve igual.
    const r = rng(hash(p.id));
    return {
      x: clamp(0.5 + (r() - 0.5) * 0.55 - 0.1, 0.02, 0.78),
      y: clamp(0.45 + (r() - 0.5) * 0.5 - 0.1, 0.02, 0.72),
      r: (r() - 0.5) * 14, // ±7°
      z: i + 1,
    };
  };

  const apply = (el: HTMLElement, pos: Pos) => {
    el.style.left = `${pos.x * 100}%`;
    el.style.top = `${pos.y * 100}%`;
    el.style.zIndex = String(pos.z);
    el.style.transform = `rotate(${pos.r}deg)`;
  };

  const save = () => localStorage.setItem(key, JSON.stringify(positions));

  photos.forEach((p, i) => {
    positions[p.id] ??= scatter(p, i);
    zTop = Math.max(zTop, positions[p.id].z);
    const label = p.caption ?? (p.video ? 'Video' : 'Foto');
    const el = h(
      'button',
      { class: `mesa__foto${p.video ? ' mesa__foto--video' : ''}`, role: 'listitem', type: 'button', 'aria-label': p.video ? `Video: ${label}` : label, dataset: { id: p.id } },
      p.src
        ? h('img', {
            src: mediaUrl(p.thumb ?? p.src),
            alt: p.caption ?? '',
            loading: 'lazy',
            decoding: 'async',
            draggable: 'false',
            referrerpolicy: p.video?.kind === 'youtube' ? 'no-referrer' : null,
            // Sin red a YouTube (o tapa borrada): queda el "fotograma" vacío con el ▶.
            onerror: p.video ? (e: Event) => (e.target as HTMLElement).replaceWith(h('span', { class: 'mesa__sin-tapa' })) : null,
          })
        : h('span', { class: 'mesa__sin-tapa' }),
      p.video ? h('span', { class: 'mesa__play', 'aria-hidden': 'true' }, '▶') : null,
      p.caption ? h('span', { class: 'mesa__epigrafe epigrafe' }, p.caption) : null,
    );
    apply(el, positions[p.id]);
    attachGestures(el, p);
    els.set(p.id, el);
    board.append(el);
  });

  function attachGestures(el: HTMLButtonElement, p: TablePhoto) {
    let g: { id: number; sx: number; sy: number; dx: number; dy: number; dragging: boolean; threshold: number; raf: number } | null = null;

    const bringToFront = () => {
      positions[p.id].z = ++zTop;
      el.style.zIndex = String(zTop);
    };

    const paint = () => {
      if (!g) return;
      g.raf = 0;
      el.style.transform = `translate3d(${g.dx}px, ${g.dy}px, 0) rotate(${positions[p.id].r}deg) scale(1.04)`;
    };

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || g) return;
      el.setPointerCapture(e.pointerId);
      g = { id: e.pointerId, sx: e.clientX, sy: e.clientY, dx: 0, dy: 0, dragging: false, threshold: e.pointerType === 'mouse' ? 5 : 10, raf: 0 };
      bringToFront();
    });

    el.addEventListener('pointermove', (e) => {
      if (!g || e.pointerId !== g.id) return;
      g.dx = e.clientX - g.sx;
      g.dy = e.clientY - g.sy;
      if (!g.dragging && Math.hypot(g.dx, g.dy) > g.threshold) {
        g.dragging = true;
        el.classList.add('is-dragging');
      }
      if (g.dragging && !g.raf) g.raf = requestAnimationFrame(paint);
    });

    const end = (e: PointerEvent, cancelled: boolean) => {
      if (!g || e.pointerId !== g.id) return;
      const gesture = g;
      g = null;
      if (gesture.raf) cancelAnimationFrame(gesture.raf);
      el.classList.remove('is-dragging');
      if (gesture.dragging && !cancelled) {
        const rect = board.getBoundingClientRect();
        const pos = positions[p.id];
        pos.x = clamp(pos.x + gesture.dx / rect.width, -0.05, 0.92);
        pos.y = clamp(pos.y + gesture.dy / rect.height, -0.05, 0.9);
        save();
      }
      apply(el, positions[p.id]);
      // "Asentar" la foto sobre la mesa: la escala vuelve de 1.04 a 1 con un rebote corto.
      // Usa la propiedad individual `scale`, que compone con el `transform` inline sin pisarlo.
      if (gesture.dragging && !prefersReducedMotion()) {
        el.animate([{ scale: '1.04' }, { scale: '0.985', offset: 0.6 }, { scale: '1' }], { duration: 260, easing: 'ease-out' });
      }
      if (!gesture.dragging && !cancelled) openPhoto(p, positions[p.id]?.r ?? 0);
    };
    el.addEventListener('pointerup', (e) => end(e, false));
    el.addEventListener('pointercancel', (e) => end(e, true));

    // Teclado: el click sintético de Enter/Espacio llega con detail === 0.
    // Los clicks de puntero ya se resolvieron en pointerup, así que los ignoramos.
    el.addEventListener('click', (e) => {
      if (e.detail === 0) openPhoto(p, positions[p.id]?.r ?? 0);
    });
    el.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 0.08 : 0.02;
      const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      const mv = d[e.key];
      if (!mv) return;
      e.preventDefault();
      const pos = positions[p.id];
      pos.x = clamp(pos.x + mv[0], -0.05, 0.92);
      pos.y = clamp(pos.y + mv[1], -0.05, 0.9);
      bringToFront();
      apply(el, pos);
      save();
    });
  }

  const relayout = (fn: (p: TablePhoto, i: number) => Pos) => {
    // Mezclar/Ordenar: las fotos se deslizan a su nuevo lugar en vez de saltar.
    // La transición de left/top/transform vive en `.mesa.is-shuffling` y se apaga
    // al terminar para que no interfiera con el arrastre (que pinta por rAF).
    if (!prefersReducedMotion()) {
      board.classList.add('is-shuffling');
      clearTimeout(shuffleTimer);
      shuffleTimer = window.setTimeout(() => board.classList.remove('is-shuffling'), 650);
    }
    photos.forEach((p, i) => {
      positions[p.id] = fn(p, i);
      apply(els.get(p.id)!, positions[p.id]);
    });
    zTop = photos.length;
    save();
  };

  const toolbar = h(
    'div',
    { class: 'toolbar' },
    h('button', { class: 'btn', type: 'button', onclick: () => relayout((p, i) => ({ ...scatter({ ...p, id: p.id + Math.random() }, i) })) }, 'Mezclar'),
    h(
      'button',
      {
        class: 'btn',
        type: 'button',
        onclick: () => {
          const cols = Math.ceil(Math.sqrt(photos.length * 1.6));
          const rows = Math.ceil(photos.length / cols);
          relayout((p, i) => ({ x: 0.02 + ((i % cols) / cols) * 0.95, y: 0.03 + (Math.floor(i / cols) / rows) * 0.9, r: (rng(hash(p.id))() - 0.5) * 4, z: i + 1 }));
        },
      },
      'Desplegar',
    ),
    h(
      'button',
      {
        class: 'btn btn--ghost',
        type: 'button',
        onclick: () => {
          localStorage.removeItem(key);
          positions = {};
          relayout(scatter);
        },
      },
      'Restablecer pila',
    ),
    h('span', { class: 'toolbar__hint' }, 'Arrastrá para desapilar · click o Enter para ampliar · flechas para mover'),
  );

  return h('section', { class: 'mesa-wrap' }, toolbar, photos.length ? board : h('p', { class: 'empty' }, 'Todavía no hay fotos ni videos cargados para este evento.'));
}

/**
 * Ampliación: la MISMA polaroid de la mesa, en grande (marco de papel, borde inferior
 * ancho y epígrafe), con la inclinación que tenía sobre la mesa reducida a la mitad.
 * La imagen va completa (contain), sin el recorte 4:3 de la miniatura.
 */
function openPhoto(p: TablePhoto, rot: number) {
  openModal(
    p.caption ?? 'Foto',
    { variant: 'polaroid', style: { '--rot': `${(rot / 2).toFixed(2)}deg` } },
    h(
      'figure',
      { class: 'polaroid' },
      p.video ? player(p.video) : h('img', { src: mediaUrl(p.src), alt: p.caption ?? '', decoding: 'async' }),
      h(
        'figcaption',
        { class: 'polaroid__pie' },
        h('strong', { class: 'polaroid__epigrafe epigrafe' }, p.caption ?? '\u00a0'),
        p.subtitle ? h('div', { class: 'polaroid__sub' }, p.href ? h('a', { href: p.href }, p.subtitle) : p.subtitle) : null,
        p.notes ? h('p', { class: 'polaroid__notes' }, p.notes) : null,
        p.credit ? h('small', { class: 'polaroid__sub' }, `Foto: ${p.credit}`) : null,
        p.video?.kind === 'youtube'
          ? h('small', { class: 'polaroid__sub' }, h('a', { href: youtubeWatchUrl(p.video.youtubeId, p.video.start), target: '_blank', rel: 'noopener noreferrer' }, 'Ver en YouTube ↗'))
          : null,
      ),
    ),
  );
}

/**
 * Reproductor dentro de la polaroid ampliada. Abrir ya es "querer verlo", así que
 * arranca solo (si el navegador lo permite; si no, queda en pausa con los controles).
 * YouTube va por youtube-nocookie.com, que no deja cookies hasta que se reproduce.
 */
function player(v: Video): HTMLElement {
  if (v.kind === 'youtube') {
    return h('iframe', {
      class: 'polaroid__media polaroid__media--yt',
      src: youtubeEmbedUrl(v.youtubeId, v.start),
      title: v.caption || 'Video de YouTube',
      allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
      allowfullscreen: true,
      referrerpolicy: 'strict-origin-when-cross-origin',
    });
  }
  return h('video', {
    class: 'polaroid__media',
    src: mediaUrl(v.src),
    poster: v.poster ? mediaUrl(v.poster) : null,
    controls: true,
    autoplay: true,
    playsinline: true,
    preload: 'metadata',
  });
}

function load(key: string): Record<string, Pos> {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Record<string, Pos>) : {};
  } catch {
    return {};
  }
}
