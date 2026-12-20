import { COLLECTIONS, type CollectionName, type Dataset } from './schema';
import { validateDataset } from './validate';

/**
 * Un lote de cambios que manda el editor (o un script). Se aplica entero o no se
 * aplica: así un disco nuevo y su artista nuevo entran juntos, sin dejar
 * referencias colgadas.
 *
 *   { upsert: { artists: [ {...} ], cds: [ {...} ] }, delete: { todo: ['todo-x'] } }
 *
 * `upsert` reemplaza el registro con el mismo `id` (o lo agrega al final).
 */
export interface ChangeSet {
  upsert?: Partial<{ [K in CollectionName]: Dataset[K] }>;
  delete?: Partial<Record<CollectionName, string[]>>;
}

export interface ApplyResult {
  data: Dataset;
  /** Colecciones que cambiaron (solo esas se reescriben en R2). */
  touched: CollectionName[];
  /** Problemas de integridad que NO estaban antes del cambio. Si hay alguno, el lote se rechaza. */
  newErrors: string[];
}

export function isCollection(name: string): name is CollectionName {
  return (COLLECTIONS as readonly string[]).includes(name);
}

/** Valida la forma del lote (lo que llega por la red es `unknown`). */
export function parseChangeSet(body: unknown): ChangeSet {
  if (!body || typeof body !== 'object') throw new Error('El cuerpo tiene que ser un objeto JSON');
  const { upsert, delete: del } = body as Record<string, unknown>;
  const out: ChangeSet = {};
  if (upsert !== undefined) {
    if (!upsert || typeof upsert !== 'object') throw new Error('"upsert" tiene que ser un objeto');
    out.upsert = {};
    for (const [k, v] of Object.entries(upsert)) {
      if (!isCollection(k)) throw new Error(`Colección desconocida: ${k}`);
      if (!Array.isArray(v) || v.some((r) => !r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id)) {
        throw new Error(`upsert.${k} tiene que ser una lista de registros con "id"`);
      }
      (out.upsert as Record<string, unknown>)[k] = v;
    }
  }
  if (del !== undefined) {
    if (!del || typeof del !== 'object') throw new Error('"delete" tiene que ser un objeto');
    out.delete = {};
    for (const [k, v] of Object.entries(del)) {
      if (!isCollection(k)) throw new Error(`Colección desconocida: ${k}`);
      if (!Array.isArray(v) || v.some((id) => typeof id !== 'string')) throw new Error(`delete.${k} tiene que ser una lista de ids`);
      out.delete[k] = v;
    }
  }
  return out;
}

/** Función pura: no toca `before`. La usan el Worker (al guardar) y los tests. */
export function applyChanges(before: Dataset, changes: ChangeSet): ApplyResult {
  const data = { ...before } as Dataset;
  const touched = new Set<CollectionName>();

  for (const name of COLLECTIONS) {
    const ups = (changes.upsert?.[name] ?? []) as { id: string }[];
    const dels = new Set(changes.delete?.[name] ?? []);
    if (!ups.length && !dels.size) continue;

    const list = ((before[name] ?? []) as { id: string }[]).filter((r) => !dels.has(r.id));
    for (const rec of ups) {
      const i = list.findIndex((r) => r.id === rec.id);
      if (i >= 0) list[i] = rec;
      else list.push(rec);
    }
    (data as unknown as Record<string, unknown>)[name] = list;
    touched.add(name);
  }

  const prev = new Set(validateDataset(before));
  const newErrors = validateDataset(data).filter((e) => !prev.has(e));
  return { data, touched: [...touched], newErrors };
}
