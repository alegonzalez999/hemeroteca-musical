import { h } from '../dom';
import { closeAnimated, openModal } from '../components/modal';
import { captureFrame, fmtDuration } from './videos';

/**
 * Elegir el fotograma de tapa de un clip: el video en pausa con una barra para
 * recorrerlo cuadro a cuadro (más ±1 cuadro con botones o las flechas del teclado),
 * y "Usar este cuadro". Devuelve la imagen ya comprimida, o null si se cancela.
 *
 * `src` puede ser el blob: local de un clip recién elegido o la URL /media/ de uno
 * ya subido: como es el mismo dominio, el canvas puede leer sus píxeles.
 *
 * Trade-off: buscar un cuadro exacto obliga al navegador a decodificar desde el
 * keyframe anterior; con clips de celu (un keyframe por segundo) tarda ~50–200 ms
 * por salto. Por eso la barra pide el cuadro recién al soltar o, mientras se
 * arrastra, como mucho uno a la vez (`seeking`).
 */
export function pickFrame(src: string, startAt = 1): Promise<Blob | null> {
  return new Promise((resolve) => {
    const STEP = 1 / 30;
    const video = h('video', { class: 'frame-picker__video', src, muted: true, playsinline: true, preload: 'auto' });
    video.muted = true;
    const range = h('input', { type: 'range', min: 0, max: 1, step: 'any', value: 0, 'aria-label': 'Momento del video', class: 'frame-picker__range' });
    const time = h('span', { class: 'frame-picker__time' }, '0:00');
    const msg = h('p', { class: 'ed-error', 'aria-live': 'polite' });
    let wanted: number | null = null;
    let settled = false;

    const seek = (t: number) => {
      const max = video.duration || 0;
      t = Math.max(0, Math.min(max - 0.01, t));
      range.value = String(t);
      time.textContent = `${fmtDuration(Math.floor(t))}.${String(Math.floor((t % 1) * 10))}`;
      if (video.seeking) wanted = t; // ya hay una búsqueda en curso: la próxima va al último valor
      else video.currentTime = t;
    };
    video.addEventListener('seeked', () => {
      if (wanted != null) {
        const t = wanted;
        wanted = null;
        video.currentTime = t;
      }
    });
    video.addEventListener('loadedmetadata', () => {
      range.max = String(video.duration);
      seek(Math.min(startAt, video.duration / 3));
    });
    video.addEventListener('error', () => (msg.textContent = 'Este navegador no puede leer el video. Probá desde otro (Chrome o Safari).'));
    range.addEventListener('input', () => seek(Number(range.value)));
    const nudge = (d: number) => seek(video.currentTime + d);

    const finish = (blob: Blob | null) => {
      if (settled) return;
      settled = true;
      resolve(blob);
      closeAnimated(dlg);
    };

    const use = h('button', {
      type: 'button',
      class: 'btn btn--primary',
      onclick: async () => {
        try {
          finish(await captureFrame(video));
        } catch (err) {
          msg.textContent = (err as Error).message;
        }
      },
    }, 'Usar este cuadro');

    const dlg = openModal(
      'Elegí la tapa del video',
      h(
        'div',
        {
          class: 'frame-picker',
          onkeydown: (e: KeyboardEvent) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault();
              nudge((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : STEP));
            }
          },
        },
        video,
        h('div', { class: 'frame-picker__bar' },
          h('button', { type: 'button', class: 'btn btn--ghost', 'aria-label': 'Cuadro anterior', onclick: () => nudge(-STEP) }, '◀'),
          range,
          h('button', { type: 'button', class: 'btn btn--ghost', 'aria-label': 'Cuadro siguiente', onclick: () => nudge(STEP) }, '▶'),
          time,
        ),
        h('p', { class: 'muted small' }, 'Mové la barra hasta el momento que quieras de tapa. Con las flechas avanzás de a un cuadro (Shift: de a un segundo).'),
        msg,
        h('div', { class: 'ed-actions' }, use, h('button', { type: 'button', class: 'btn', onclick: () => finish(null) }, 'Cancelar')),
      ),
    );
    dlg.addEventListener('close', () => {
      video.removeAttribute('src');
      video.load();
      if (!settled) {
        settled = true;
        resolve(null);
      }
    });
    range.focus();
  });
}
