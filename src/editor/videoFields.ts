import { h } from '../dom';
import type { Video } from '../data/schema';
import { videoImage } from '../engine/cover';
import { mediaUrl } from '../media';
import { parseYoutube } from '../youtube';
import { uploadImage, uploadVideo } from './api';
import { kb, mediaKeys, sha256Hex } from './images';
import { pickFrame } from './framePicker';
import type { Progress } from './imageFields';
import { fmtDuration, prepareClip, type PreparedClip } from './videos';

/**
 * Campo "Videos" del formulario de recital: clips subidos (R2) y links de YouTube.
 *
 * Igual que las fotos: al elegir un clip se valida y se le saca la tapa enseguida,
 * pero recién se sube al tocar "Guardar". Los links de YouTube no suben nada.
 * Quitar un video ya guardado solo saca la referencia (el archivo queda en R2).
 *
 * `onChange` avisa a quien muestre opciones de portada (la postal) que cambió la lista.
 */

/** Opción de portada que ofrece este campo. `token` es el id, o `new-…` si todavía no se guardó. */
export interface CoverChoice {
  token: string;
  src: string;
  label: string;
}

type PendingClip = { kind: 'clip'; c: PreparedClip; caption: HTMLInputElement };
type PendingYt = { kind: 'youtube'; id: string; start?: number; caption: HTMLInputElement };

export function videosField(existing: Video[], onChange: () => void = () => {}) {
  const removed = new Set<string>();
  const captions = new Map<string, HTMLInputElement>();
  const pending: (PendingClip | PendingYt)[] = [];
  let busy: Promise<unknown> = Promise.resolve();
  const errors = h('div', { class: 'ed-msg', 'aria-live': 'polite' });
  const grid = h('ul', { class: 'ed-photos ed-videos' });

  /** Tapas elegidas a mano para clips YA guardados (id → imagen nueva). */
  const newPosters = new Map<string, { blob: Blob; preview: string }>();

  const picture = (img: string) => (img ? h('img', { src: img, alt: '' }) : h('div', { class: 'ed-photo__ph' }, '▶ sin tapa'));

  /**
   * Botón "Elegir tapa" de un clip. `videoSrc` es lo que se carga en el selector y
   * `apply` recibe la imagen elegida. Reemplaza la vista previa del mosaico.
   */
  const frameButton = (videoSrc: () => string, apply: (blob: Blob) => string) => {
    const btn: HTMLButtonElement = h('button', {
      type: 'button',
      class: 'btn btn--ghost ed-video__frame',
      onclick: async () => {
        const blob = await pickFrame(videoSrc());
        if (!blob) return;
        const preview = apply(blob);
        btn.closest('li')?.querySelector('img, .ed-photo__ph')?.replaceWith(picture(preview));
        onChange();
      },
    }, '🎞 Elegir tapa');
    return btn;
  };

  const tile = (img: string, badge: string, caption: HTMLInputElement, info: string, rm: HTMLButtonElement, extra = '', frame?: HTMLButtonElement) =>
    h(
      'li',
      { class: `ed-photo ed-video ${extra}` },
      picture(img),
      h('span', { class: 'ed-video__badge' }, badge),
      caption,
      info ? h('small', { class: 'ed-photo__info' }, info) : null,
      frame ?? null,
      rm,
    );

  for (const v of existing) {
    const cap = h('input', { value: v.caption ?? '', placeholder: 'Epígrafe', 'aria-label': 'Epígrafe' });
    captions.set(v.id, cap);
    const rm = h('button', { type: 'button', class: 'btn btn--ghost ed-photo__rm', 'aria-label': 'Quitar video' }, '✕');
    const img = videoImage(v);
    const frame =
      v.kind === 'clip'
        ? frameButton(
            () => mediaUrl(v.src),
            (blob) => {
              const old = newPosters.get(v.id);
              if (old) URL.revokeObjectURL(old.preview);
              const preview = URL.createObjectURL(blob);
              newPosters.set(v.id, { blob, preview });
              return preview;
            },
          )
        : undefined;
    const li = tile(img ? mediaUrl(img) : '', v.kind === 'youtube' ? 'YouTube' : `Clip ${fmtDuration(v.duration)}`.trim(), cap, '', rm, '', frame);
    rm.onclick = () => {
      const gone = !removed.has(v.id);
      if (gone) removed.add(v.id);
      else removed.delete(v.id);
      li.classList.toggle('is-removed', gone);
      rm.textContent = gone ? '↺' : '✕';
      rm.setAttribute('aria-label', gone ? 'Volver a incluir' : 'Quitar video');
      onChange();
    };
    grid.append(li);
  }

  const addPending = (item: PendingClip | PendingYt, img: string, badge: string, info: string) => {
    pending.push(item);
    const rm = h('button', { type: 'button', class: 'btn btn--ghost ed-photo__rm', 'aria-label': 'Descartar video' }, '✕');
    let local = '';
    const frame =
      item.kind === 'clip'
        ? frameButton(
            () => (local ||= URL.createObjectURL(item.c.file)),
            (blob) => {
              if (item.c.preview) URL.revokeObjectURL(item.c.preview);
              item.c.poster = blob;
              item.c.preview = URL.createObjectURL(blob);
              return item.c.preview;
            },
          )
        : undefined;
    const li = tile(img, badge, item.caption, info, rm, 'is-new', frame);
    rm.onclick = () => {
      pending.splice(pending.indexOf(item), 1);
      if (item.kind === 'clip' && item.c.preview) URL.revokeObjectURL(item.c.preview);
      if (local) URL.revokeObjectURL(local);
      li.remove();
      onChange();
    };
    grid.append(li);
    onChange();
  };

  // --- Clips del celu ---
  const picker = h('input', { type: 'file', accept: 'video/mp4,video/quicktime,video/webm,video/*', multiple: true, class: 'ed-file' });
  picker.addEventListener('change', () => {
    const files = [...(picker.files ?? [])];
    picker.value = '';
    errors.replaceChildren();
    for (const file of files) {
      const li = h('li', { class: 'ed-photo is-busy' }, h('div', { class: 'ed-photo__ph' }, 'Leyendo video…'));
      grid.append(li);
      // De a uno: cada clip se decodifica para sacar la tapa.
      const job = busy.then(() => prepareClip(file));
      busy = job.catch(() => undefined);
      job
        .then((c) => {
          li.remove();
          const dup = pending.some((p) => p.kind === 'clip' && p.c.hash === c.hash) || existing.some((v) => v.kind === 'clip' && v.src.includes(`/${c.hash}.`));
          if (dup) {
            errors.append(h('p', { class: 'muted small' }, `“${file.name}” ya estaba en este recital.`));
            return;
          }
          const caption = h('input', { placeholder: 'Epígrafe', 'aria-label': 'Epígrafe' });
          addPending({ kind: 'clip', c, caption }, c.preview, `Clip ${fmtDuration(c.duration)}`.trim(), kb(c.bytes));
        })
        .catch((err) => {
          li.remove();
          errors.append(h('p', { class: 'ed-error' }, (err as Error).message));
        });
    }
  });

  // --- Links de YouTube ---
  const ytInput = h('input', { type: 'url', placeholder: 'https://youtu.be/…', 'aria-label': 'Link de YouTube', class: 'ed-yt__input' });
  const addYt = () => {
    errors.replaceChildren();
    const parsed = parseYoutube(ytInput.value);
    if (!parsed) {
      errors.append(h('p', { class: 'ed-error' }, 'Ese link no parece un video de YouTube. Copiá el link desde “Compartir”.'));
      return;
    }
    const dup = pending.some((p) => p.kind === 'youtube' && p.id === parsed.id) || existing.some((v) => v.kind === 'youtube' && v.youtubeId === parsed.id && !removed.has(v.id));
    if (dup) {
      errors.append(h('p', { class: 'muted small' }, 'Ese video ya está en este recital.'));
      return;
    }
    ytInput.value = '';
    const caption = h('input', { placeholder: 'Epígrafe', 'aria-label': 'Epígrafe' });
    addPending({ kind: 'youtube', id: parsed.id, start: parsed.start, caption }, videoImage({ kind: 'youtube', id: '', youtubeId: parsed.id })!, 'YouTube', parsed.start ? `desde ${fmtDuration(parsed.start)}` : '');
  };
  ytInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault(); // no mandar el formulario
      addYt();
    }
  });

  const el = h(
    'div',
    { class: 'ed-photos-wrap' },
    grid,
    h(
      'div',
      { class: 'ed-video-add' },
      h('label', { class: 'btn ed-file-btn' }, '+ Subir clip', picker),
      h('div', { class: 'ed-yt' }, ytInput, h('button', { type: 'button', class: 'btn', onclick: addYt }, '+ Link de YouTube')),
    ),
    h('small', { class: 'muted' }, 'Clips cortos del celu (MP4, MOV o WebM, hasta 95 MB: ~1 min en 1080p). Temas o shows enteros: subilos a YouTube como “no listado” y pegá el link.'),
    errors,
  );

  /** Para elegir portada: lo que hay ahora (guardado y nuevo), sin lo quitado. */
  function coverChoices(): CoverChoice[] {
    const out: CoverChoice[] = [];
    existing.forEach((v, i) => {
      const img = newPosters.get(v.id)?.preview ?? (videoImage(v) && mediaUrl(videoImage(v)!));
      if (img && !removed.has(v.id)) out.push({ token: v.id, src: img, label: v.caption || `Video ${i + 1}` });
    });
    for (const p of pending) {
      if (p.kind === 'clip' && p.c.preview) out.push({ token: `new-clip:${p.c.hash}`, src: p.c.preview, label: p.caption.value || 'Clip nuevo' });
      if (p.kind === 'youtube') out.push({ token: `new-yt:${p.id}`, src: videoImage({ kind: 'youtube', id: '', youtubeId: p.id })!, label: p.caption.value || 'YouTube' });
    }
    return out;
  }

  /** Sube lo nuevo y devuelve la lista final de videos del registro. */
  async function collect(recordId: string, progress: Progress): Promise<Video[]> {
    await busy;
    const short = recordId.replace(/^evt-/, '');
    const out: Video[] = [];
    for (const v of existing) {
      if (removed.has(v.id)) continue;
      const caption = captions.get(v.id)!.value.trim();
      const { caption: _old, ...rest } = v;
      const next = (caption ? { ...rest, caption } : rest) as Video;
      const np = newPosters.get(v.id);
      if (np && next.kind === 'clip') {
        progress('Subiendo tapa del video…');
        next.poster = await uploadPoster(recordId, np.blob);
      }
      out.push(next);
    }
    const clips = pending.filter((p): p is PendingClip => p.kind === 'clip');
    let n = 0;
    for (const p of pending) {
      const caption = p.caption.value.trim();
      if (p.kind === 'youtube') {
        out.push({ id: newVideoId(short, `new-yt:${p.id}`), kind: 'youtube', youtubeId: p.id, ...(p.start ? { start: p.start } : {}), ...(caption ? { caption } : {}) });
        continue;
      }
      n++;
      const label = clips.length > 1 ? `Subiendo video ${n}/${clips.length}` : 'Subiendo video';
      const src = `media/events/${recordId}/${p.c.hash}.${p.c.ext}`;
      await uploadVideo(src, p.c.file, (f) => progress(`${label}… ${Math.round(f * 100)} %`));
      const poster = p.c.poster ? await uploadPoster(recordId, p.c.poster) : undefined;
      out.push({
        id: newVideoId(short, `new-clip:${p.c.hash}`),
        kind: 'clip',
        src,
        ...(poster ? { poster } : {}),
        ...(p.c.duration ? { duration: p.c.duration } : {}),
        ...(caption ? { caption } : {}),
      });
    }
    return out;
  }

  return { el, collect, coverChoices };
}

/**
 * La tapa se nombra con el hash de LA IMAGEN (no del video): si después elegís otro
 * cuadro, es otro archivo y no choca con la caché inmutable de /media/.
 */
async function uploadPoster(recordId: string, blob: Blob): Promise<string> {
  const hash = await sha256Hex(await blob.arrayBuffer(), 10);
  const key = mediaKeys('events', recordId, { hash, ext: blob.type === 'image/webp' ? 'webp' : 'jpg' }).src;
  await uploadImage(key, blob);
  return key;
}

/**
 * Id definitivo de un video nuevo a partir de su token de portada. Es determinístico
 * para que la portada elegida ANTES de guardar apunte al video correcto después.
 *   new-clip:<hash> → vid-<evento>-<hash>      new-yt:<id> → vid-<evento>-yt-<id>
 */
export function newVideoId(short: string, token: string): string {
  const [kind, value] = token.split(':');
  return kind === 'new-yt' ? `vid-${short}-yt-${value}` : `vid-${short}-${value}`;
}
