// Acceso al almacenamiento para los scripts: R2 (por la API compatible con S3) o la
// carpeta local public/ (modo --local, sin internet ni credenciales).
//
// Credenciales de R2 en .env (ver .env.example y docs/cloudflare.md):
//   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
import { AwsClient } from 'aws4fetch';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

if (existsSync('.env')) process.loadEnvFile('.env');

export const COLLECTIONS = ['artists', 'venues', 'events', 'cds', 'todo', 'wishlist'];
/** Agregadas después de la v1: si faltan, cuentan como lista vacía. */
export const OPTIONAL_COLLECTIONS = ['wishlist'];

/** @typedef {{ name: string, getJson(key: string): Promise<{ value: any, etag: string | null } | null>, putJson(key: string, value: any, etag?: string | null): Promise<void>, putFile(key: string, body: Buffer, type: string): Promise<void>, exists(key: string): Promise<boolean> }} Store */

/** @returns {Store} */
export function r2Store() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = process.env;
  const bucket = process.env.R2_BUCKET || 'hemeroteca-musical';
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) {
    throw new Error('Faltan R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY en .env (o usá --local).');
  }
  const aws = new AwsClient({ accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, service: 's3', region: 'auto' });
  const base = `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${bucket}/`;
  const url = (key) => base + key.split('/').map(encodeURIComponent).join('/');

  return {
    name: `R2 (${bucket})`,
    async getJson(key) {
      const res = await aws.fetch(url(key));
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`R2 GET ${key}: ${res.status} ${await res.text()}`);
      return { value: await res.json(), etag: res.headers.get('etag') };
    },
    async putJson(key, value, etag) {
      const headers = { 'content-type': 'application/json; charset=utf-8' };
      // Si alguien guardó desde el editor mientras corría el script, R2 rechaza (412) en vez de pisar.
      if (etag) headers['if-match'] = etag;
      const res = await aws.fetch(url(key), { method: 'PUT', headers, body: JSON.stringify(value, null, 2) + '\n' });
      if (res.status === 412) throw new Error(`${key} cambió mientras corría el script. Volvé a correrlo (no duplica nada).`);
      if (!res.ok) throw new Error(`R2 PUT ${key}: ${res.status} ${await res.text()}`);
    },
    async putFile(key, body, type) {
      const res = await aws.fetch(url(key), { method: 'PUT', headers: { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' }, body });
      if (!res.ok) throw new Error(`R2 PUT ${key}: ${res.status} ${await res.text()}`);
    },
    async exists(key) {
      const res = await aws.fetch(url(key), { method: 'HEAD' });
      return res.ok;
    },
  };
}

/**
 * Modo local: las imágenes van a public/media/… y los JSON a public/data/private/.
 * Sirve para trabajar sin conexión con `npm run dev`; después se sube todo con
 * `npm run r2 -- push-data` y `npm run r2 -- push-media`.
 * @returns {Store}
 */
export function localStore(root = 'public') {
  const path = (key) => join(root, key.startsWith('data/') ? key.replace(/^data\//, 'data/private/') : key);
  return {
    name: `local (${root}/)`,
    async getJson(key) {
      const p = path(key);
      return existsSync(p) ? { value: JSON.parse(readFileSync(p, 'utf8')), etag: null } : null;
    },
    async putJson(key, value) {
      const p = path(key);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, JSON.stringify(value, null, 2) + '\n');
    },
    async putFile(key, body) {
      const p = path(key);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, body);
    },
    async exists(key) {
      return existsSync(path(key));
    },
  };
}

export async function loadDataset(store) {
  const entries = await Promise.all(COLLECTIONS.map(async (c) => [c, await store.getJson(`data/${c}.json`)]));
  const missing = entries.filter(([c, v]) => !v && !OPTIONAL_COLLECTIONS.includes(c)).map(([c]) => c);
  return {
    missing,
    data: Object.fromEntries(entries.map(([c, v]) => [c, v?.value ?? []])),
    etags: Object.fromEntries(entries.map(([c, v]) => [c, v?.etag ?? null])),
  };
}
