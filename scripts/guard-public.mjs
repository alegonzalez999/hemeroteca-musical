// Se ejecuta después de `vite build` en `npm run build:public`.
// Vite copia TODO /public a /dist, incluidas las carpetas privadas si existen en tu
// máquina. Este guard las borra del build y falla si algo privado sobrevive.
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const DIST = 'dist';
const PRIVATE = ['data/private', 'media/private'];

for (const p of PRIVATE) {
  const full = join(DIST, p);
  if (existsSync(full)) {
    rmSync(full, { recursive: true, force: true });
    console.log(`guard: eliminado ${full} del build público`);
  }
}

const leaks = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (/private/i.test(name)) leaks.push(full);
    if (statSync(full).isDirectory()) walk(full);
  }
};
walk(DIST);

if (leaks.length) {
  console.error('guard: el build público contiene rutas privadas:\n  ' + leaks.join('\n  '));
  process.exit(1);
}
console.log('guard: build público OK (sin data/private ni media/private)');
