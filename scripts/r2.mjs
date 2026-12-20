#!/usr/bin/env node
// Sincroniza el dataset entre tu máquina y R2.
//
//   npm run r2 -- push-data [carpeta] [--force]   sube los JSON (por defecto public/data/private)
//   npm run r2 -- pull-data [carpeta]             baja los JSON de R2 (backup / trabajo local)
//   npm run r2 -- push-media                      sube public/media/** (lo que generó `media --local`)
//
// push-data valida el dataset antes de subir y no pisa datos que ya estén en R2 salvo con --force.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { COLLECTIONS, OPTIONAL_COLLECTIONS, loadDataset, r2Store } from './lib/store.mjs';
import { validateDataset } from '../src/data/validate.ts';

const [cmd, dirArg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const force = process.argv.includes('--force');
const r2 = r2Store();

if (cmd === 'push-data') {
  const dir = dirArg ?? 'public/data/private';
  const data = Object.fromEntries(COLLECTIONS.map((c) => {
    const p = join(dir, `${c}.json`);
    if (!existsSync(p)) {
      if (OPTIONAL_COLLECTIONS.includes(c)) return [c, []];
      fail(`Falta ${p} (tienen que estar todos los archivos; si no usás uno, dejalo como []).`);
    }
    return [c, JSON.parse(readFileSync(p, 'utf8'))];
  }));
  const errors = validateDataset(data);
  if (errors.length) fail('El dataset tiene problemas, corregilos antes de subir:\n  ' + errors.join('\n  '));
  const remote = await loadDataset(r2);
  if (remote.missing.length < COLLECTIONS.length - OPTIONAL_COLLECTIONS.length && !force) {
    fail('R2 ya tiene datos. Si querés reemplazarlos con los locales, bajá un backup primero (pull-data a otra carpeta) y repetí con --force.');
  }
  for (const c of COLLECTIONS) await r2.putJson(`data/${c}.json`, data[c]);
  console.log(`✔ Subidos ${COLLECTIONS.length} archivos desde ${dir} a ${r2.name}.`);
} else if (cmd === 'pull-data') {
  const dir = dirArg ?? 'public/data/private';
  const { data, missing } = await loadDataset(r2);
  if (missing.length === COLLECTIONS.length - OPTIONAL_COLLECTIONS.length) fail(`No hay datos en ${r2.name}.`);
  mkdirSync(dir, { recursive: true });
  for (const c of COLLECTIONS) writeFileSync(join(dir, `${c}.json`), JSON.stringify(data[c], null, 2) + '\n');
  console.log(`✔ Bajados a ${dir}.`);
} else if (cmd === 'push-media') {
  const root = 'public';
  const files = walk(join(root, 'media'));
  let n = 0;
  for (const f of files) {
    const key = relative(root, f).split(sep).join('/');
    if (await r2.exists(key)) continue;
    await r2.putFile(key, readFileSync(f), CONTENT_TYPES[extname(f).toLowerCase()] ?? 'application/octet-stream');
    n++;
  }
  console.log(`✔ ${n} archivo(s) nuevos subidos (${files.length - n} ya estaban).`);
} else {
  console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
  process.exit(1);
}

const CONTENT_TYPES = { '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.mp4': 'video/mp4', '.webm': 'video/webm' };

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function fail(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}
