import { h } from '../dom';
import type { Media, Photo } from '../data/schema';
import { mediaUrl } from '../media';
import { uploadImage } from './api';
import { compressImage, kb, mediaKeys, type Compressed } from './images';
import type { CoverChoice } from './videoFields';

/**
 * Campos de imagen del editor.
 *
 * Estado/interacción:
 *  - Al elegir archivos se comprimen YA (de a uno, en una cola) y se muestra la
 *    vista previa con el ahorro logrado. Todavía no se sube nada.
 *  - Recién al tocar "Guardar" se suben a R2 (cuando ya existe el id definitivo
 *    del registro) y después se guarda el JSON con las referencias. Si la subida
 *    falla, el registro no se toca.
 *  - Quitar una foto ya guardada solo saca la referencia del registro; el archivo
 *    queda en R2 (es barato y permite deshacer restaurando el respaldo de history/).
 */

type Collection = 'events' | 'cds' | 'venues' | 'wishlist' | 'todo';
export type Progress = (text: string) => void;

interface Pending {
  c: Compressed;
  name: string;
  caption: HTMLInputElement;
}

/** Cola de compresión: una foto a la vez para no reventar la memoria del celu. */
function queue() {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    add<T>(job: () => Promise<T>): Promise<T> {
      const run = tail.then(job, job);
      tail = run.catch(() => undefined);
      return run;
    },
    idle: () => tail,
  };
}

async function uploadOne(collection: Collection, recordId: string, c: Compressed) {
  const keys = mediaKeys(collection, recordId, c);
  await uploadImage(keys.src, c.full);
  await uploadImage(keys.thumb, c.thumb);
  return keys;
}

// ---------------------------------------------------------------------------
// Fotos del recital (varias)
// ---------------------------------------------------------------------------

export function photosField(existing: Photo[], onChange: () => void = () => {}) {
  const q = queue();
  const pending: Pending[] = [];
  const removed = new Set<string>();
  const captions = new Map<string, HTMLInputElement>();
  const errors = h('div', { class: 'ed-msg', 'aria-live': 'polite' });
  const grid = h('ul', { class: 'ed-photos' });

  const known = () => new Set([...existing.map((p) => p.src), ...pending.map((p) => p.c.hash)]);

  for (const p of existing) {
    const cap = h('input', { value: p.caption ?? '', placeholder: 'Epígrafe', 'aria-label': 'Epígrafe' });
    captions.set(p.id, cap);
    const li: HTMLLIElement = h(
      'li',
      { class: 'ed-photo' },
      h('img', { src: mediaUrl(p.thumb ?? p.src), alt: '', loading: 'lazy', decoding: 'async' }),
      cap,
      h('button', {
        type: 'button',
        class: 'btn btn--ghost ed-photo__rm',
        'aria-label': 'Quitar foto',
        onclick: (e: Event) => {
          const gone = !removed.has(p.id);
          if (gone) removed.add(p.id);
          else removed.delete(p.id);
          li.classList.toggle('is-removed', gone);
          (e.currentTarget as HTMLButtonElement).textContent = gone ? '↺' : '✕';
          (e.currentTarget as HTMLButtonElement).setAttribute('aria-label', gone ? 'Volver a incluir' : 'Quitar foto');
          onChange();
        },
      }, '✕'),
    );
    grid.append(li);
  }

  const picker = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'ed-file' });
  picker.addEventListener('change', () => {
    const files = [...(picker.files ?? [])];
    picker.value = ''; // permite volver a elegir los mismos archivos
    errors.replaceChildren();
    for (const file of files) {
      const li = h('li', { class: 'ed-photo is-busy' }, h('div', { class: 'ed-photo__ph' }, 'Comprimiendo…'));
      grid.append(li);
      q.add(() => compressImage(file))
        .then((c) => {
          const isDup = known().has(c.hash) || existing.some((p) => p.src.includes(`/${c.hash}.`));
          if (isDup) {
            URL.revokeObjectURL(c.preview);
            li.remove();
            errors.append(h('p', { class: 'muted small' }, `“${file.name}” ya estaba en este recital.`));
            return;
          }
          const caption = h('input', { placeholder: 'Epígrafe', 'aria-label': 'Epígrafe' });
          const item: Pending = { c, name: file.name, caption };
          pending.push(item);
          li.classList.remove('is-busy');
          li.classList.add('is-new');
          li.replaceChildren(
            h('img', { src: c.preview, alt: '' }),
            caption,
            h('small', { class: 'ed-photo__info' }, `${kb(c.originalBytes)} → ${kb(c.full.size + c.thumb.size)}`),
            h('button', {
              type: 'button',
              class: 'btn btn--ghost ed-photo__rm',
              'aria-label': 'Descartar foto',
              onclick: () => {
                pending.splice(pending.indexOf(item), 1);
                URL.revokeObjectURL(c.preview);
                li.remove();
                onChange();
              },
            }, '✕'),
          );
          onChange();
        })
        .catch((err) => {
          li.remove();
          errors.append(h('p', { class: 'ed-error' }, (err as Error).message));
        });
    }
  });

  const el = h(
    'div',
    { class: 'ed-photos-wrap' },
    grid,
    h('label', { class: 'btn ed-file-btn' }, '+ Agregar fotos', picker),
    h('small', { class: 'muted' }, 'Se achican en tu navegador a 1600 px (sin GPS ni metadatos) y se suben al guardar.'),
    errors,
  );

  /** Para elegir portada: fotos guardadas (sin las quitadas) y nuevas (token `new-ph:<hash>`). */
  function coverChoices(): CoverChoice[] {
    return [
      ...existing.filter((p) => !removed.has(p.id)).map((p, i) => ({ token: p.id, src: mediaUrl(p.thumb ?? p.src), label: p.caption || `Foto ${i + 1}` })),
      ...pending.map((p) => ({ token: `new-ph:${p.c.hash}`, src: p.c.preview, label: p.caption.value || p.name })),
    ];
  }

  /** Sube lo nuevo y devuelve la lista final de fotos del registro. */
  async function collect(recordId: string, progress: Progress): Promise<Photo[]> {
    await q.idle();
    const out: Photo[] = existing
      .filter((p) => !removed.has(p.id))
      .map((p) => {
        const caption = captions.get(p.id)!.value.trim();
        const { caption: _old, ...rest } = p;
        return caption ? { ...rest, caption } : rest;
      });
    const short = recordId.replace(/^evt-/, '');
    for (const [i, p] of pending.entries()) {
      progress(`Subiendo fotos ${i + 1}/${pending.length}…`);
      const keys = await uploadOne('events', recordId, p.c);
      const caption = p.caption.value.trim();
      out.push({ id: `ph-${short}-${p.c.hash}`, ...keys, ...(p.c.takenAt ? { takenAt: p.c.takenAt } : {}), ...(caption ? { caption } : {}) });
    }
    return out;
  }

  return { el, collect, coverChoices };
}

// ---------------------------------------------------------------------------
// Una sola imagen (entrada, portada…)
// ---------------------------------------------------------------------------

/** `onChange` se llama cada vez que cambia la imagen mostrada (elegida, quitada, o al armar el campo). */
export function singleImageField(collection: Collection, current: Media | undefined, label: string, onPick?: () => void, onChange?: () => void) {
  const q = queue();
  let next: Compressed | undefined;
  let cleared = false;
  const preview = h('div', { class: 'ed-single__img' });
  const info = h('small', { class: 'muted' });
  const errors = h('div', { class: 'ed-msg', 'aria-live': 'polite' });

  const show = () => {
    const src = next ? next.preview : !cleared && current ? mediaUrl(current.thumb ?? current.src) : '';
    preview.replaceChildren(src ? h('img', { src, alt: label }) : h('span', { class: 'muted small' }, 'Sin imagen'));
    clear.hidden = !src;
    onChange?.();
    info.textContent = next ? `${kb(next.originalBytes)} → ${kb(next.full.size + next.thumb.size)} · se sube al guardar` : '';
  };

  const picker = h('input', { type: 'file', accept: 'image/*', class: 'ed-file' });
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (!file) return;
    errors.replaceChildren();
    preview.replaceChildren(h('span', { class: 'muted small' }, 'Comprimiendo…'));
    q.add(() => compressImage(file))
      .then((c) => {
        if (next) URL.revokeObjectURL(next.preview);
        next = c;
        cleared = false;
        onPick?.();
        show();
      })
      .catch((err) => {
        errors.append(h('p', { class: 'ed-error' }, (err as Error).message));
        show();
      });
  });

  const clear = h('button', {
    type: 'button',
    class: 'btn btn--ghost',
    onclick: () => {
      if (next) URL.revokeObjectURL(next.preview);
      next = undefined;
      cleared = true;
      show();
    },
  }, 'Quitar');

  const el = h(
    'div',
    { class: 'ed-single' },
    preview,
    h('div', { class: 'ed-single__ctrl' }, h('label', { class: 'btn ed-file-btn' }, current ? 'Cambiar imagen' : 'Elegir imagen', picker), clear, info, errors),
  );
  show();

  /** Devuelve la Media final (undefined si se quitó o nunca hubo). */
  async function collect(recordId: string, progress: Progress): Promise<Media | undefined> {
    await q.idle();
    if (next) {
      progress(`Subiendo ${label.toLowerCase()}…`);
      const keys = await uploadOne(collection, recordId, next);
      return { ...(cleared ? {} : current), ...keys };
    }
    return cleared ? undefined : current;
  }

  /** ¿Hay (o va a haber) imagen? Sirve para validar antes de subir nada. */
  const hasImage = () => !!next || (!cleared && !!current);
  /** URL de la vista previa actual ('' si no hay imagen). */
  const previewSrc = () => (next ? next.preview : !cleared && current ? mediaUrl(current.thumb ?? current.src) : '');

  return { el, collect, hasImage, previewSrc };
}
