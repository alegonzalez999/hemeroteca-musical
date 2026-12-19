import { h } from '../dom';
import type { LiveEvent, Video } from '../data/schema';
import { youtubeThumb } from '../engine/cover';
import { mediaUrl } from '../media';
import { fmtDuration } from '../editor/videos';
import { hash, rng } from '../util';
import { youtubeEmbedUrl, youtubeWatchUrl } from '../youtube';

/**
 * Capa "Videos" de la ficha: cada video es una tele/VHS apoyada en la mesa, con el
 * epígrafe manuscrito abajo.
 *
 * Rendimiento (lo que más pesa en toda la app):
 *  - Clips de R2: <video preload="none"> con la tapa (poster) ya guardada. No se
 *    descarga NADA del video hasta tocar play; después el navegador pide pedazos
 *    (Range) y el Worker contesta 206, así se puede adelantar sin bajar todo.
 *  - YouTube: "fachada". Se muestra la miniatura y recién al tocarla se crea el
 *    <iframe> de youtube-nocookie.com. Un iframe de YouTube carga ~1 MB de JS:
 *    con 5 videos en la ficha serían 5 MB antes de mirar ninguno.
 *  - Al reproducir uno se pausan los demás clips (en el celu, dos videos con sonido
 *    a la vez es un caos).
 */
export function videosLayer(e: LiveEvent): HTMLElement {
  const videos = e.videos ?? [];
  if (!videos.length) return h('p', { class: 'empty' }, 'Todavía no hay videos cargados para este evento.');
  const grid = h('div', { class: 'videos' }, videos.map((v) => videoCard(v)));
  grid.addEventListener(
    'play',
    (ev) => {
      for (const other of grid.querySelectorAll('video')) if (other !== ev.target) other.pause();
    },
    true, // `play` no burbujea: se escucha en captura
  );
  return grid;
}

function videoCard(v: Video): HTMLElement {
  const tilt = ((rng(hash(v.id))() * 2 - 1) * 1.2).toFixed(2);
  const screen = v.kind === 'clip' ? clipPlayer(v) : youtubeFacade(v.youtubeId, v.start, v.caption);
  return h(
    'figure',
    { class: 'vhs', style: { '--tilt': `${tilt}deg` } },
    h('div', { class: 'vhs__screen' }, screen),
    h(
      'figcaption',
      { class: 'vhs__pie' },
      h('span', { class: 'epigrafe' }, v.caption || '\u00a0'),
      h(
        'small',
        { class: 'vhs__meta' },
        v.kind === 'youtube'
          ? h('a', { href: youtubeWatchUrl(v.youtubeId, v.start), target: '_blank', rel: 'noopener noreferrer' }, 'Ver en YouTube ↗')
          : [v.duration ? fmtDuration(v.duration) : null, v.duration && v.takenAt ? ' · ' : null, v.takenAt ?? null],
      ),
    ),
  );
}

function clipPlayer(v: Extract<Video, { kind: 'clip' }>) {
  return h('video', {
    src: mediaUrl(v.src),
    poster: v.poster ? mediaUrl(v.poster) : null,
    controls: true,
    preload: 'none',
    playsinline: true,
    'aria-label': v.caption || 'Video del recital',
  });
}

function youtubeFacade(id: string, start: number | undefined, caption?: string) {
  const btn = h(
    'button',
    { type: 'button', class: 'yt-facade', 'aria-label': `Reproducir${caption ? `: ${caption}` : ' video de YouTube'}` },
    h('img', {
      src: youtubeThumb(id),
      alt: '',
      loading: 'lazy',
      decoding: 'async',
      referrerpolicy: 'no-referrer',
      onerror: (ev: Event) => ((ev.target as HTMLElement).hidden = true), // sin red a YouTube: queda la tele negra con ▶
    }),
    h('span', { class: 'yt-facade__play', 'aria-hidden': 'true' }, '▶'),
  );
  btn.addEventListener('click', () => {
    const frame = h('iframe', {
      src: youtubeEmbedUrl(id, start),
      title: caption || 'Video de YouTube',
      allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
      allowfullscreen: true,
      referrerpolicy: 'strict-origin-when-cross-origin',
    });
    btn.replaceWith(frame);
    frame.focus();
  });
  return btn;
}
