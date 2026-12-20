import { COLLECTIONS, OPTIONAL_COLLECTIONS, type Dataset } from './schema';

export type DataSource = 'api' | 'private' | 'sample';

/**
 * Carga el dataset en tiempo de ejecución (fetch), NO en tiempo de build.
 *
 * Según `VITE_DATA_SOURCE`:
 *   - `api`    → `/api/data/*.json`, que el Worker de Cloudflare lee de R2 (build:cf).
 *                Si R2 todavía está vacío, cae al dataset de ejemplo.
 *   - `sample` → solo el dataset de ejemplo (build:public / demo).
 *   - `auto`   → `public/data/private/*.json` (tus datos en local) y si no, el ejemplo.
 *
 * Por qué fetch y no `import`: así los datos privados nunca quedan embebidos en
 * el bundle JS. Si la carpeta no está en el servidor, simplemente no existen.
 */
export async function loadDataset(): Promise<{ data: Dataset; source: DataSource }> {
  const forced = import.meta.env.VITE_DATA_SOURCE as string | undefined;
  if (forced === 'api') {
    const remote = await tryLoad('api/data');
    if (remote) return { data: remote, source: 'api' };
  } else if (forced !== 'sample') {
    const priv = await tryLoad('data/private');
    if (priv) return { data: priv, source: 'private' };
  }
  const sample = await tryLoad('data/sample');
  if (!sample) throw new Error('No se pudo cargar ningún dataset (ni R2, ni data/private, ni data/sample)');
  return { data: sample, source: 'sample' };
}

async function tryLoad(dir: string): Promise<Dataset | null> {
  const base = import.meta.env.BASE_URL;
  try {
    const parts = await Promise.all(
      COLLECTIONS.map(async (name) => {
        const res = await fetch(`${base}${dir}/${name}.json`, { cache: 'no-cache' });
        // El dev server de Vite puede devolver index.html (200) para rutas que no existen:
        // por eso además del status miramos el content-type.
        const type = res.headers.get('content-type') ?? '';
        if (!res.ok || !type.includes('json')) {
          // Una colección nueva que todavía no se creó no invalida el resto del dataset.
          if (OPTIONAL_COLLECTIONS.includes(name)) return [name, []] as const;
          throw new Error(`${dir}/${name}.json no disponible`);
        }
        return [name, await res.json()] as const;
      }),
    );
    const ds = Object.fromEntries(parts) as unknown as Dataset;
    for (const name of COLLECTIONS) if (!Array.isArray(ds[name])) return null;
    return ds;
  } catch {
    return null;
  }
}
