import { h } from '../dom';
import type { LiveEvent } from '../data/schema';
import type { ViewCtx } from '../views/shared';
import { saveChanges, uploadImage } from './api';
import { compressImage, mediaKeys } from './images';
import { matchTickets } from './ticketMatch';

/**
 * Entradas en lote: se eligen varias imágenes cuyo nombre es el id del recital
 * (`evt-….webp`) y cada una queda como imagen de la entrada de ese recital.
 * Se procesan de a una (memoria del celu) y el JSON se guarda una sola vez al final.
 * Si algo falla se puede repetir: lo ya subido no se duplica (nombre = hash).
 */
export function ticketBatchPanel(ctx: ViewCtx): HTMLElement | null {
  const missing = ctx.data.events.filter((e) => !e.ticket?.image).length;
  if (!missing) return null;
  const msg = h('p', { class: 'muted small', 'aria-live': 'polite' }, `${missing} ${missing === 1 ? 'recital no tiene' : 'recitales no tienen'} imagen de entrada. Podés subir varias juntas si cada archivo se llama como el id del recital.`);
  const picker = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'ed-file' });
  const label = h('label', { class: 'btn ed-file-btn' }, 'Subir entradas en lote', picker);

  picker.addEventListener('change', async () => {
    const files = [...(picker.files ?? [])];
    picker.value = '';
    if (!files.length) return;
    const { ready, skipped, unknown } = matchTickets(files, ctx.data.events);
    const notes = [
      skipped.length ? `Ya tenían imagen: ${skipped.join(', ')}.` : '',
      unknown.length ? `Sin recital con ese nombre: ${unknown.join(', ')}.` : '',
    ].filter(Boolean).join(' ');
    if (!ready.length) {
      msg.textContent = `No hay nada para subir. ${notes}`;
      return;
    }
    picker.disabled = true;
    const done: LiveEvent[] = [];
    const failed: string[] = [];
    for (const [i, { file, event }] of ready.entries()) {
      msg.textContent = `Subiendo ${i + 1} de ${ready.length}: ${event.title}…`;
      try {
        const c = await compressImage(file);
        URL.revokeObjectURL(c.preview);
        const keys = mediaKeys('events', event.id, c);
        await uploadImage(keys.src, c.full);
        await uploadImage(keys.thumb, c.thumb);
        done.push({ ...event, ticket: { ...(event.ticket ?? { kind: 'fisico' }), image: keys } });
      } catch (err) {
        failed.push(`${event.title} (${(err as Error).message})`);
      }
    }
    const errors = failed.length ? ` No se pudieron subir: ${failed.join('; ')}.` : '';
    try {
      if (done.length) await saveChanges({ upsert: { events: done } });
      msg.textContent = `Listo: ${done.length} entradas cargadas.${errors} ${notes}`;
      if (done.length) setTimeout(() => location.reload(), errors || notes ? 6000 : 1200);
    } catch (err) {
      msg.textContent = `Se subieron las imágenes pero no se pudo guardar: ${(err as Error).message}. Probá de nuevo (no se duplican).`;
    }
    picker.disabled = false;
  });
  return h('div', { class: 'ed-tool' }, msg, label);
}
