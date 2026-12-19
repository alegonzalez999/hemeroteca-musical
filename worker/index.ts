/**
 * Worker de la hemeroteca en Cloudflare.
 *
 *   /                      → la app estática (dist/), servida por Workers Static Assets
 *   GET  /api/data/:c.json → colecciones JSON guardadas en R2 (lectura pública)
 *   GET  /media/*          → fotos, entradas y carátulas guardadas en R2 (con caché en el borde)
 *   /admin/*               → protegido por Cloudflare Access (login con Google)
 *     GET  /admin/login    → después del login de Access vuelve al editor
 *     GET  /admin/api/me   → quién soy (lo usa el editor para saber si puede guardar)
 *     POST /admin/api/save → aplica un lote de cambios validado (ver src/data/changes.ts)
 *     POST /admin/api/upload?key=media/... → guarda una imagen ya comprimida por el navegador
 *
 * Layout del bucket R2:
 *   data/<coleccion>.json              ← el dataset vivo
 *   history/<coleccion>/<fecha>.json   ← copia anterior a cada guardado (backup automático)
 *   media/...                          ← imágenes (las sube el editor o `npm run media`)
 */
import { COLLECTIONS, type CollectionName, type Dataset } from '../src/data/schema';
import { applyChanges, parseChangeSet } from '../src/data/changes';
import { authenticate, type AccessEnv } from './access';
import { checkUploadKey, MAX_UPLOAD_BYTES, sniffImage } from './upload';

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

  // Leemos las 5 colecciones con su etag para detectar escrituras concurrentes.
  const current = await Promise.all(COLLECTIONS.map((c) => env.BUCKET.get(`data/${c}.json`)));
  const missing = COLLECTIONS.filter((_, i) => !current[i]);
  if (missing.length && missing.length < COLLECTIONS.length) {
    return json({ error: `Faltan colecciones en R2: ${missing.join(', ')}. Subí el dataset completo con "npm run r2 -- push-data".` }, 409);
  }
  const fresh = missing.length === COLLECTIONS.length; // bucket vacío: arrancamos de cero

  const before = {} as Dataset;
  const texts = {} as Record<CollectionName, string>;
  for (const [i, c] of COLLECTIONS.entries()) {
    texts[c] = current[i] ? await current[i]!.text() : '[]';
    (before as unknown as Record<string, unknown>)[c] = JSON.parse(texts[c]);
  }

  const result = applyChanges(before, changes);
  if (result.newErrors.length) return json({ error: 'El cambio deja datos inconsistentes', problems: result.newErrors }, 422);

  // Si arrancamos de cero se escriben las 5; si no, solo las que cambiaron.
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
