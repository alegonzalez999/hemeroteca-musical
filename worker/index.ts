/**
 * Worker de la hemeroteca en Cloudflare.
 *
 *   /                      → la app estática (dist/), servida por Workers Static Assets
 *   GET  /api/data/:c.json → colecciones JSON guardadas en R2 (lectura pública)
 *   GET  /media/*          → fotos, entradas y carátulas guardadas en R2 (con caché en el borde);
 *                            los clips de video se sirven por rangos (Range → 206), sin caché
 *   /admin/*               → protegido por Cloudflare Access (login con Google)
 *     GET  /admin/login    → después del login de Access vuelve al editor
 *     GET  /admin/api/me   → quién soy (lo usa el editor para saber si puede guardar)
 *     POST /admin/api/save → aplica un lote de cambios validado (ver src/data/changes.ts)
 *     POST /admin/api/upload?key=media/... → guarda una imagen ya comprimida o un clip de video
 *     POST /admin/api/import-image → copia a R2 una carátula enlazada a Deezer/Bandcamp
 *
 * Layout del bucket R2:
 *   data/<coleccion>.json              ← el dataset vivo
 *   history/<coleccion>/<fecha>.json   ← copia anterior a cada guardado (backup automático)
 *   media/...                          ← imágenes (las sube el editor o `npm run media`)
 */
import { COLLECTIONS, OPTIONAL_COLLECTIONS, type CollectionName, type Dataset } from '../src/data/schema';
import { applyChanges, parseChangeSet } from '../src/data/changes';
import { authenticate, type AccessEnv } from './access';
import { importImage, parseImportRequest } from './importImage';
import { checkUploadKey, contentRange, MAX_UPLOAD_BYTES, MAX_VIDEO_BYTES, sniffImage, sniffVideo } from './upload';

export interface Env extends AccessEnv {
  ASSETS: Fetcher;
  BUCKET: R2Bucket;
}

const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    try {
      if (path.startsWith('/api/data/') && req.method === 'GET') return await getData(path.slice('/api/data/'.length), req, env);
      if (path.startsWith('/media/') && (req.method === 'GET' || req.method === 'HEAD')) return await getMedia(path.slice(1), req, env, ctx);

      if (path === '/admin' || path.startsWith('/admin/')) {
        if (path === '/admin/logout') return Response.redirect(`${url.origin}/cdn-cgi/access/logout`, 302);
        const who = await authenticate(req, env);
        if ('error' in who) return json({ error: who.error }, who.status);
        if (path === '/admin' || path === '/admin/login') return Response.redirect(`${url.origin}/#/editar`, 302);
        if (path === '/admin/api/me' && req.method === 'GET') return json({ email: who.email });
        if (path === '/admin/api/save' && req.method === 'POST') return await save(req, env, who.email);
        if (path === '/admin/api/upload' && req.method === 'POST') return await upload(req, env, who.email);
        if (path === '/admin/api/import-image' && req.method === 'POST') return await importExternal(req, env);
        return json({ error: 'No existe' }, 404);
      }

      return env.ASSETS.fetch(req);
    } catch (err) {
      console.error(err);
      return json({ error: 'Error interno', detail: String((err as Error).message ?? err) }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

// ---------- Lectura de datos ----------

async function getData(file: string, req: Request, env: Env): Promise<Response> {
  const name = file.replace(/\.json$/, '');
  if (!(COLLECTIONS as readonly string[]).includes(name)) return json({ error: 'Colección desconocida' }, 404);
  const obj = await env.BUCKET.get(`data/${name}.json`, { onlyIf: req.headers });
  if (!obj) return json({ error: 'Sin datos en R2' }, 404);
  const headers = new Headers({ etag: obj.httpEtag, 'cache-control': 'no-cache', 'content-type': 'application/json; charset=utf-8' });
  if (!('body' in obj)) return new Response(null, { status: 304, headers }); // If-None-Match coincidió
  return new Response(obj.body, { headers });
}

// ---------- Imágenes ----------

async function getMedia(key: string, req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (key.includes('..') || key.includes('//')) return new Response('Ruta inválida', { status: 400 });
  if (/\.(mp4|webm)$/.test(key)) return getVideo(key, req, env);

  // Caché del borde: cada imagen sale de R2 una vez por datacenter y después se sirve de ahí.
  const cache = caches.default;
  const cacheKey = new Request(new URL(req.url).toString(), { method: 'GET' });
  const hit = await cache.match(cacheKey);
  if (hit) return req.method === 'HEAD' ? new Response(null, hit) : hit;

  const obj = await env.BUCKET.get(key);
  if (!obj) return new Response('No encontrada', { status: 404 });
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  // Los nombres que genera `npm run media` llevan un hash del contenido: nunca cambian.
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  const res = new Response(obj.body, { headers });
  ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return req.method === 'HEAD' ? new Response(null, { headers }) : res;
}

/**
 * Videos: el <video> pide el archivo por pedazos (Range) para arrancar rápido y poder
 * adelantar; Safari directamente no reproduce si no recibe 206. R2 entiende el header
 * Range solo. No pasan por la caché del borde: la Cache API no guarda respuestas 206 y
 * meter 90 MB enteros para servir de a pedazos no vale la pena en un archivo personal.
 */
async function getVideo(key: string, req: Request, env: Env): Promise<Response> {
  let obj: R2ObjectBody | R2Object | null;
  try {
    obj = await env.BUCKET.get(key, { range: req.headers.has('If-Range') ? undefined : req.headers, onlyIf: req.headers });
  } catch (err) {
    if (String((err as Error).message).endsWith('(10039)')) {
      const head = await env.BUCKET.head(key);
      if (!head) return new Response('No encontrado', { status: 404 });
      return new Response('Rango inválido', { status: 416, headers: { 'content-range': `bytes */${head.size}` } });
    }
    throw err;
  }
  if (!obj) return new Response('No encontrado', { status: 404 });
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  headers.set('accept-ranges', 'bytes');
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  if (!('body' in obj)) return new Response(null, { status: 304, headers });
  const range = contentRange(obj.range as Parameters<typeof contentRange>[0], obj.size);
  if (range) headers.set('content-range', range);
  if (req.method === 'HEAD') return new Response(null, { status: range ? 206 : 200, headers });
  return new Response(obj.body, { status: range ? 206 : 200, headers });
}

// ---------- Escritura ----------

const sameOrigin = (req: Request) => {
  const origin = req.headers.get('Origin');
  return !origin || origin === new URL(req.url).origin;
};

async function upload(req: Request, env: Env, email: string): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: 'Origen no permitido' }, 403);
  const key = new URL(req.url).searchParams.get('key') ?? '';
  const check = checkUploadKey(key);
  if (!check.ok) return json({ error: check.error }, 400);
  // Un form HTML cross-site no puede mandar image/*: esto también cierra la puerta al CSRF.
  if ((req.headers.get('content-type') ?? '') !== check.contentType) return json({ error: `Se espera ${check.contentType}` }, 415);
  if (check.video) return uploadVideo(req, env, email, key, check.contentType);
  const declared = Number(req.headers.get('content-length') ?? 0);
  if (declared > MAX_UPLOAD_BYTES) return json({ error: 'La imagen pesa demasiado (máx. 4 MB ya comprimida)' }, 413);

  const body = new Uint8Array(await req.arrayBuffer());
  if (body.byteLength > MAX_UPLOAD_BYTES) return json({ error: 'La imagen pesa demasiado (máx. 4 MB ya comprimida)' }, 413);
  if (sniffImage(body) !== check.contentType) return json({ error: 'El archivo no es la imagen que dice ser' }, 415);

  // El nombre lleva el hash del original: si ya está, es la misma foto y no se reescribe.
  if (await env.BUCKET.head(key)) return json({ ok: true, key, existed: true });
  await env.BUCKET.put(key, body, {
    httpMetadata: { contentType: check.contentType },
    customMetadata: { uploadedBy: email, uploadedAt: new Date().toISOString() },
  });
  return json({ ok: true, key, existed: false });
}

/**
 * Un clip puede pesar ~90 MB: NO se lee entero en memoria (un Worker tiene 128 MB).
 * El cuerpo va directo del request a R2 (pipe nativo, casi sin CPU) y después se
 * leen 16 bytes de lo guardado para confirmar que es un video de verdad.
 */
async function uploadVideo(req: Request, env: Env, email: string, key: string, contentType: string): Promise<Response> {
  const declared = Number(req.headers.get('content-length') ?? NaN);
  if (!Number.isFinite(declared) || declared <= 0) return json({ error: 'Falta el tamaño del archivo (Content-Length)' }, 411);
  if (declared > MAX_VIDEO_BYTES) return json({ error: 'El video pesa demasiado (máx. 95 MB). Recortalo o subilo a YouTube.' }, 413);
  if (!req.body) return json({ error: 'Archivo vacío' }, 400);
  if (await env.BUCKET.head(key)) return json({ ok: true, key, existed: true });

  const { readable, writable } = new FixedLengthStream(declared);
  const [, put] = await Promise.all([
    req.body.pipeTo(writable),
    env.BUCKET.put(key, readable, {
      httpMetadata: { contentType },
      customMetadata: { uploadedBy: email, uploadedAt: new Date().toISOString() },
    }),
  ]);
  const head = await env.BUCKET.get(key, { range: { offset: 0, length: 16 } });
  const first = head && 'body' in head ? new Uint8Array(await head.arrayBuffer()) : new Uint8Array();
  if (!put || sniffVideo(first) !== contentType) {
    await env.BUCKET.delete(key);
    return json({ error: 'El archivo no es un video MP4/MOV o WebM' }, 415);
  }
  return json({ ok: true, key, existed: false });
}

async function importExternal(req: Request, env: Env): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: 'Origen no permitido' }, 403);
  const parsed = parseImportRequest(await req.json().catch(() => null));
  if (typeof parsed === 'string') return json({ error: parsed }, 400);
  const r = await importImage(parsed, env.BUCKET);
  return 'key' in r ? json({ ok: true, key: r.key }) : json({ error: r.error }, r.status);
}

async function save(req: Request, env: Env, email: string): Promise<Response> {
  // Anti-CSRF: además de la cookie de Access, exigimos JSON y mismo origen.
  if (!sameOrigin(req)) return json({ error: 'Origen no permitido' }, 403);
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return json({ error: 'Se espera JSON' }, 415);

  let changes;
  try {
    changes = parseChangeSet(await req.json());
  } catch (err) {
    return json({ error: (err as Error).message }, 400);
  }

  // Leemos todas las colecciones con su etag para detectar escrituras concurrentes.
  const current = await Promise.all(COLLECTIONS.map((c) => env.BUCKET.get(`data/${c}.json`)));
  const missing = COLLECTIONS.filter((c, i) => !current[i] && !OPTIONAL_COLLECTIONS.includes(c));
  const required = COLLECTIONS.length - OPTIONAL_COLLECTIONS.length;
  if (missing.length && missing.length < required) {
    return json({ error: `Faltan colecciones en R2: ${missing.join(', ')}. Subí el dataset completo con "npm run r2 -- push-data".` }, 409);
  }
  const fresh = missing.length === required; // bucket vacío: arrancamos de cero

  const before = {} as Dataset;
  const texts = {} as Record<CollectionName, string>;
  for (const [i, c] of COLLECTIONS.entries()) {
    texts[c] = current[i] ? await current[i]!.text() : '[]';
    (before as unknown as Record<string, unknown>)[c] = JSON.parse(texts[c]);
  }

  const result = applyChanges(before, changes);
  if (result.newErrors.length) return json({ error: 'El cambio deja datos inconsistentes', problems: result.newErrors }, 422);

  // Si arrancamos de cero se escriben todas; si no, solo las que cambiaron.
  const toWrite = fresh ? [...COLLECTIONS] : result.touched;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');

  // Orden de COLLECTIONS: artistas y venues antes que eventos/CDs/To-Do. Si una escritura
  // fallara a mitad de camino, como mucho queda un artista o venue nuevo sin usar,
  // nunca un disco apuntando a un artista que no existe.
  for (const c of COLLECTIONS) {
    if (!toWrite.includes(c)) continue;
    const i = COLLECTIONS.indexOf(c);
    const prev = current[i];
    if (prev) await env.BUCKET.put(`history/${c}/${stamp}.json`, texts[c], { httpMetadata: { contentType: 'application/json' } });
    const body = JSON.stringify(result.data[c], null, 2) + '\n';
    const put = await env.BUCKET.put(`data/${c}.json`, body, {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
      customMetadata: { editedBy: email, editedAt: new Date().toISOString() },
      ...(prev ? { onlyIf: { etagMatches: prev.etag } } : {}),
    });
    if (!put) return json({ error: `"${c}" cambió mientras guardabas (¿otra pestaña o el script de fotos?). Recargá y probá de nuevo.` }, 409);
  }

  return json({ ok: true, touched: toWrite });
}
