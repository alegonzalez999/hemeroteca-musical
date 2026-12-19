import { COLLECTIONS, type Dataset } from './schema';

export type DataSource = 'private' | 'sample';

/**
 * Carga el dataset en tiempo de ejecución (fetch), NO en tiempo de build.
 *
 * Orden de búsqueda:
 *   1. `public/data/private/*.json`  → tus datos reales (ignorado por git).
 *   2. `public/data/sample/*.json`   → dataset de ejemplo versionado.
 *
 * Con `VITE_DATA_SOURCE=sample` (lo usa `build:public` / el workflow de Pages)
 * ni siquiera se intenta leer la carpeta privada.
 *
 * Por qué fetch y no `import`: así los datos privados nunca quedan embebidos en
 * el bundle JS. Si la carpeta no está en el servidor, simplemente no existen.
 */
export async function loadDataset(): Promise<{ data: Dataset; source: DataSource }> {
  const forced = import.meta.env.VITE_DATA_SOURCE as string | undefined;
  if (forced !== 'sample') {
    const priv = await tryLoad('data/private');
    if (priv) return { data: priv, source: 'private' };
  }
  const sample = await tryLoad('data/sample');
  if (!sample) throw new Error('No se pudo cargar ni data/private ni data/sample');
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
        if (!res.ok || !type.includes('json')) throw new Error(`${dir}/${name}.json no disponible`);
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
