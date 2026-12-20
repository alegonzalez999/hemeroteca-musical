import { describe, expect, it } from 'vitest';
import artists from '../../public/data/sample/artists.json';
import venues from '../../public/data/sample/venues.json';
import events from '../../public/data/sample/events.json';
import cds from '../../public/data/sample/cds.json';
import todo from '../../public/data/sample/todo.json';
import wishlist from '../../public/data/sample/wishlist.json';
import type { Dataset } from '../data/schema';
import { validateDataset } from '../data/validate';
import { buildIndex } from './crossref';

const ds = { artists, venues, events, cds, todo, wishlist } as unknown as Dataset;

describe('dataset de ejemplo', () => {
  it('no tiene errores de integridad', () => {
    expect(validateDataset(ds)).toEqual([]);
  });
});

describe('motor de cruces', () => {
  const idx = buildIndex(ds);

  it('detecta la cadena near-miss → CD → show (Spoon)', () => {
    const spoon = idx.artists.get('art-spoon')!;
    expect(spoon.nearMisses).toHaveLength(1);
    const nm = spoon.nearMisses[0];
    expect(nm.event.id).toBe('evt-2018-03-festival-ejemplo');
    expect(nm.later.map((l) => l.kind)).toEqual(['cd', 'show']);
    expect(idx.lateDiscoveries.map((n) => n.slot.artistId)).toEqual(['art-spoon']);
  });

  it('un near-miss sin consecuencias no es descubrimiento tardío (Khruangbin)', () => {
    const k = idx.artists.get('art-khruangbin')!;
    expect(k.nearMisses).toHaveLength(1);
    expect(k.nearMisses[0].later).toEqual([]);
  });

  it('marca el To-Do como cumplido automáticamente al aparecer un show posterior', () => {
    const t = idx.artists.get('art-spoon')!.todo!;
    expect(t.status).toBe('cumplido');
    expect(t.auto).toBe(true);
    expect(t.fulfilledBy?.id).toBe('evt-2022-10-spoon-niceto');
    expect(idx.artists.get('art-radiohead')!.todo!.status).toBe('pendiente');
  });

  it('un To-Do de una banda separada queda como improbable', () => {
    const ds2: Dataset = { ...ds, artists: ds.artists.map((a) => (a.id === 'art-radiohead' ? { ...a, status: 'separado' as const } : a)) };
    expect(buildIndex(ds2).artists.get('art-radiohead')!.todo!.status).toBe('improbable');
  });

  it('el vínculo manual gana sobre el automático', () => {
    const ds2: Dataset = { ...ds, todo: ds.todo.map((t) => (t.id === 'todo-khruangbin' ? { ...t, fulfilledByEventId: 'evt-2018-03-festival-ejemplo' } : t)) };
    const t = buildIndex(ds2).artists.get('art-khruangbin')!.todo!;
    expect(t.status).toBe('cumplido');
    expect(t.auto).toBe(false);
  });

  it('arma la pila de shows por venue, del más nuevo al más viejo', () => {
    expect(idx.venueStacks.get('ven-niceto')!.map((e) => e.id)).toEqual(['evt-2022-10-spoon-niceto', 'evt-2017-11-emapm-niceto']);
  });

  it('cuenta shows por artista contando festivales', () => {
    expect(idx.artists.get('art-emapm')!.shows).toHaveLength(3);
  });

  it('ordena la línea de tiempo de Spoon', () => {
    expect(idx.artists.get('art-spoon')!.timeline.map((t) => t.kind)).toEqual(['near-miss', 'todo-alta', 'cd', 'show', 'todo-cumplido']);
  });
});

describe('validación', () => {
  it('reporta referencias rotas e ids duplicados', () => {
    const bad: Dataset = {
      ...ds,
      cds: [...ds.cds, { ...ds.cds[0], artistId: 'art-no-existe' }],
    };
    const errs = validateDataset(bad);
    expect(errs.some((e) => e.includes('duplicado'))).toBe(true);
    expect(errs.some((e) => e.includes('art-no-existe'))).toBe(true);
  });
});

describe('CDs a buscar', () => {
  it('marca conseguido el que ya está en la colección (mismo artista y título)', () => {
    const idx = buildIndex(ds);
    const byId = new Map(idx.wishlist.map((w) => [w.item.id, w]));
    expect(byId.get('want-spoon-hot-thoughts')?.got?.id).toBe('cd-spoon-hot-thoughts');
    expect(byId.get('want-spoon-hot-thoughts')?.auto).toBe(true);
    expect(byId.get('want-radiohead-in-rainbows')?.got).toBeUndefined();
  });

  it('ignora tildes, mayúsculas y signos al comparar títulos', () => {
    const extra = { ...ds, wishlist: [{ id: 'want-x', artistId: 'art-emapm', title: 'la sintesis okonor', priority: 'si-se-da', addedAt: '2020-01-01' }] } as Dataset;
    expect(buildIndex(extra).wishlist[0].got?.id).toBe('cd-emapm-la-sintesis');
  });

  it('valida artista y cdId', () => {
    const bad = { ...ds, wishlist: [{ id: 'want-y', artistId: 'art-nadie', title: 'X', priority: 'si-se-da', addedAt: '2020-01-01', cdId: 'cd-nada' }] } as Dataset;
    const errs = validateDataset(bad);
    expect(errs.some((e) => e.includes('art-nadie'))).toBe(true);
    expect(errs.some((e) => e.includes('cd-nada'))).toBe(true);
  });
});
