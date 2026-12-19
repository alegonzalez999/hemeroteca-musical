#!/usr/bin/env node
// Comprime fotos, entradas y carátulas y las sube a R2, actualizando los JSON.
//
//   npm run media -- <destino> <archivos o carpetas...> [--local] [--dry-run]
//
// Destinos:
//   evt-ID            fotos del recital/festival (se agregan a la mesa de fotos)
//   evt-ID:ticket     imagen de la entrada, pulsera o captura (1 archivo)
//   cd-ID:front       portada            cd-ID:back      contratapa
//   cd-ID:booklet     páginas del librillo (en orden de nombre de archivo)
//   ven-ID            foto del venue vacío (1 archivo)
//
// Ejemplos:
//   npm run media -- evt-2018-03-festival-ejemplo media-raw/2018-festival/
//   npm run media -- evt-2018-03-festival-ejemplo:ticket ~/Escaneos/pulsera.jpg
//   npm run media -- cd-spoon-hot-thoughts:front tapa.jpg
//
// Qué hace con cada imagen:
//   - Corrige la orientación (EXIF) y la achica a 1600 px de lado mayor, WebP calidad 80
//     (unos 200–400 KB contra 3–8 MB del original), más una miniatura de 480 px (~30 KB).
//   - Borra TODOS los metadatos, incluido el GPS. Solo conserva la fecha de la toma (takenAt).
//   - Nombra los archivos con un hash del contenido: volver a correr el script con las
//     mismas fotos no duplica nada, y el navegador puede cachearlas para siempre.
// Los originales no se tocan: guardalos en media-raw/ (ignorada por git) o en tu backup.
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { loadDataset, localStore, r2Store } from './lib/store.mjs';
import { validateDataset } from '../src/data/validate.ts';

const FULL = { size: 1600, quality: 80 };
const THUMB = { size: 480, quality: 70 };
const EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff', '.gif']);

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const [target, ...inputs] = args.filter((a) => !a.startsWith('--'));
if (!target || !inputs.length || flags.has('--help')) {
  console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
  process.exit(target ? 0 : 1);
}
const dry = flags.has('--dry-run');
const store = flags.has('--local') ? localStore() : r2Store();

const [recordId, slot = ''] = target.split(':');
const files = inputs.flatMap(expand).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
if (!files.length) fail('No encontré imágenes (jpg, png, webp, avif, tif). Si son HEIC del iPhone, exportalas como JPG primero.');

const { data, etags, missing } = await loadDataset(store);
if (missing.length === 5) fail(`No hay datos en ${store.name}. Cargá algo desde el editor o subí tu dataset con "npm run r2 -- push-data".`);
const before = new Set(validateDataset(data));

let collection;
let record;
if (recordId.startsWith('evt-')) {
  collection = 'events';
  record = data.events.find((e) => e.id === recordId);
  if (slot && slot !== 'ticket') fail(`Para eventos el destino es "${recordId}" (fotos) o "${recordId}:ticket".`);
} else if (recordId.startsWith('cd-')) {
  collection = 'cds';
  record = data.cds.find((c) => c.id === recordId);
  if (!['front', 'back', 'booklet'].includes(slot)) fail('Para discos usá cd-ID:front, cd-ID:back o cd-ID:booklet.');
} else if (recordId.startsWith('ven-')) {
  collection = 'venues';
  record = data.venues.find((v) => v.id === recordId);
} else fail(`Destino desconocido: ${target}`);
if (!record) fail(`No existe "${recordId}" en ${store.name}. Crealo primero desde el editor.`);
const single = slot === 'ticket' || slot === 'front' || slot === 'back' || collection === 'venues';
if (single && files.length > 1) fail(`"${target}" lleva una sola imagen y pasaste ${files.length}.`);

console.log(`${dry ? '[simulación] ' : ''}${files.length} imagen(es) → ${target} en ${store.name}`);
let totalIn = 0;
let totalOut = 0;
const media = [];
for (const file of files) {
  const buf = readFileSync(file);
  const hash = createHash('sha256').update(buf).digest('hex').slice(0, 10);
  const dir = `media/${collection}/${recordId}`;
  const key = `${dir}/${hash}.webp`;
  const thumbKey = `${dir}/${hash}-thumb.webp`;
  const meta = await sharp(buf).metadata();
  const takenAt = exifDate(meta.exif);

  const img = sharp(buf, { failOn: 'none' }).rotate(); // rotate() aplica la orientación EXIF; sin withMetadata() no se copia ningún metadato
  const full = await img.clone().resize(FULL.size, FULL.size, { fit: 'inside', withoutEnlargement: true }).webp({ quality: FULL.quality }).toBuffer();
  const thumb = await img.clone().resize(THUMB.size, THUMB.size, { fit: 'inside', withoutEnlargement: true }).webp({ quality: THUMB.quality }).toBuffer();
  totalIn += buf.length;
  totalOut += full.length + thumb.length;

  const already = !dry && (await store.exists(key));
  if (!dry && !already) {
    await store.putFile(key, full, 'image/webp');
    await store.putFile(thumbKey, thumb, 'image/webp');
  }
  console.log(`  ${basename(file)}  ${kb(buf.length)} → ${kb(full.length)} + miniatura ${kb(thumb.length)}${takenAt ? `  (${takenAt})` : ''}${already ? '  [ya estaba subida]' : ''}`);
  media.push({ hash, src: key, thumb: thumbKey, takenAt, name: basename(file, extname(file)) });
}

// --- Actualizar el registro ---
let added = 0;
if (collection === 'events' && !slot) {
  const short = recordId.replace(/^evt-/, '');
  for (const m of media) {
    const id = `ph-${short}-${m.hash}`;
    if (record.photos.some((p) => p.id === id)) continue;
    record.photos.push({ id, src: m.src, thumb: m.thumb, ...(m.takenAt ? { takenAt: m.takenAt } : {}) });
    added++;
  }
} else if (slot === 'ticket') {
  record.ticket = { kind: record.ticket?.kind ?? 'fisico', ...record.ticket, image: { ...record.ticket?.image, src: media[0].src, thumb: media[0].thumb } };
  added = 1;
} else if (collection === 'cds') {
  record.images ??= {};
  if (slot === 'booklet') {
    record.images.booklet ??= [];
    for (const m of media) {
      if (record.images.booklet.some((b) => b.src === m.src)) continue;
      record.images.booklet.push({ src: m.src, thumb: m.thumb });
      added++;
    }
  } else {
    record.images[slot] = { ...record.images[slot], src: media[0].src, thumb: media[0].thumb };
    added = 1;
  }
} else if (collection === 'venues') {
  record.emptyImage = { ...record.emptyImage, src: media[0].src, thumb: media[0].thumb };
  added = 1;
}

const newErrors = validateDataset(data).filter((e) => !before.has(e));
if (newErrors.length) fail('El cambio dejaría datos inconsistentes:\n  ' + newErrors.join('\n  '));

if (!dry && added) await store.putJson(`data/${collection}.json`, data[collection], etags[collection]);
console.log(`\n${dry ? '[simulación] ' : ''}${kb(totalIn)} originales → ${kb(totalOut)} subidos (${Math.round((1 - totalOut / totalIn) * 100)}% menos). ${added} cambio(s) en ${collection}.json.`);

// ---------------------------------------------------------------------------

function expand(p) {
  const st = statSync(p, { throwIfNoEntry: false });
  if (!st) fail(`No existe: ${p}`);
  if (st.isDirectory()) return readdirSync(p).map((f) => join(p, f)).filter((f) => EXTS.has(extname(f).toLowerCase()));
  return EXTS.has(extname(p).toLowerCase()) ? [p] : [];
}

/**
 * Fecha de la toma desde el bloque EXIF crudo. Las fechas EXIF son texto
 * "YYYY:MM:DD HH:MM:SS"; DateTimeOriginal es la más vieja de las que aparecen
 * (las otras son de edición), así que nos quedamos con la mínima.
 */
function exifDate(exif) {
  if (!exif) return undefined;
  const found = [...exif.toString('latin1').matchAll(/(\d{4}):(\d{2}):(\d{2}) \d{2}:\d{2}:\d{2}/g)]
    .map((m) => `${m[1]}-${m[2]}-${m[3]}`)
    .filter((d) => d > '1900' && !d.startsWith('0000'));
  return found.sort()[0];
}

function kb(n) {
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
}

function fail(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}
