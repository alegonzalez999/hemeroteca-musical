import { h } from '../dom';
import type { Cd, Media, WishCd } from '../data/schema';
import type { ViewCtx } from '../views/shared';
import { importExternalImage, saveChanges } from './api';

/**
 * Herramienta de una sola vez: las carátulas que se cargaron enlazadas a Deezer o
 * Bandcamp se copian a R2 (las baja el Worker) y los CDs pasan a apuntar a la copia.
 * Así no dependen de que esos sitios mantengan la URL ni permitan el enlace directo,
 * y se sirven desde la caché del borde como el resto de las fotos.
 */
const EXTERNAL = /^https:\/\/(cdn-images\.dzcdn\.net|e-cdns-images\.dzcdn\.net|f4\.bcbits\.com)\//;
export const isExternal = (src: string | undefined) => !!src && EXTERNAL.test(src);
const needsCopy = (m: Media | undefined) => !!m && (isExternal(m.src) || isExternal(m.thumb));

type Target = { collection: 'cds'; record: Cd } | { collection: 'wishlist'; record: WishCd };

export function pendingTargets(ctx: ViewCtx): Target[] {
  const out: Target[] = [];
  for (const c of ctx.data.cds) {
    const imgs = [c.images.front, c.images.back, ...(c.images.booklet ?? [])];
    if (imgs.some(needsCopy)) out.push({ collection: 'cds', record: c });
  }
  for (const w of ctx.data.wishlist) if (needsCopy(w.cover)) out.push({ collection: 'wishlist', record: w });
  return out;
}

async function copyMedia(m: Media, collection: 'cds' | 'wishlist', id: string): Promise<Media> {
  const out: Media = { ...m };
  if (isExternal(m.src)) out.src = await importExternalImage({ url: m.src, collection, id, thumb: false });
  if (isExternal(m.thumb)) out.thumb = await importExternalImage({ url: m.thumb!, collection, id, thumb: true });
  return out;
}

async function copyTarget(t: Target): Promise<Cd | WishCd> {
  const id = t.record.id;
  if (t.collection === 'wishlist') {
    const w = t.record;
    return w.cover && needsCopy(w.cover) ? { ...w, cover: await copyMedia(w.cover, 'wishlist', id) } : w;
  }
  const c = t.record;
  const fix = async (m: Media | undefined) => (m && needsCopy(m) ? copyMedia(m, 'cds', id) : m);
  const images: Cd['images'] = { ...c.images, front: await fix(c.images.front), back: await fix(c.images.back) };
  if (c.images.booklet) images.booklet = await Promise.all(c.images.booklet.map((m) => fix(m) as Promise<Media>));
  for (const k of ['front', 'back'] as const) if (!images[k]) delete images[k];
  return { ...c, images };
}

/** Panel del editor. No aparece si no queda nada enlazado afuera. */
export function externalCoversPanel(ctx: ViewCtx): HTMLElement | null {
  const targets = pendingTargets(ctx);
  if (!targets.length) return null;
  const msg = h('p', { class: 'muted small', 'aria-live': 'polite' }, `${targets.length} ${targets.length === 1 ? 'disco tiene' : 'discos tienen'} la carátula enlazada a Deezer o Bandcamp. Copiarlas a tu R2 las deja a salvo si esos sitios cambian algo.`);
  const btn = h('button', { type: 'button', class: 'btn' }, 'Copiar carátulas a R2') as HTMLButtonElement;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    const done: Target[] = [];
    const failed: string[] = [];
    for (const [i, t] of targets.entries()) {
      msg.textContent = `Copiando ${i + 1} de ${targets.length}: ${t.record.title}…`;
      try {
        const rec = await copyTarget(t);
        done.push({ collection: t.collection, record: rec } as Target);
      } catch (err) {
        failed.push(`${t.record.title} (${(err as Error).message})`);
      }
    }
    if (!done.length) {
      msg.textContent = `No se pudo copiar ninguna: ${failed.join('; ')}`;
      btn.disabled = false;
      return;
    }
    msg.textContent = 'Guardando…';
    try {
      const cds = done.filter((t) => t.collection === 'cds').map((t) => t.record as Cd);
      const wishlist = done.filter((t) => t.collection === 'wishlist').map((t) => t.record as WishCd);
      await saveChanges({ upsert: { ...(cds.length ? { cds } : {}), ...(wishlist.length ? { wishlist } : {}) } });
      msg.textContent = `Listo: ${done.length} copiadas a R2.${failed.length ? ` No se pudieron copiar: ${failed.join('; ')}.` : ''} Recargando…`;
      setTimeout(() => location.reload(), failed.length ? 6000 : 1200);
    } catch (err) {
      msg.textContent = `Se copiaron las imágenes pero no se pudo guardar: ${(err as Error).message}. Probá de nuevo (no se duplican).`;
      btn.disabled = false;
    }
  });
  return h('div', { class: 'ed-tool' }, msg, btn);
}
