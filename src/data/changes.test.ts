import { describe, expect, it } from 'vitest';
import artists from '../../public/data/sample/artists.json';
import venues from '../../public/data/sample/venues.json';
import events from '../../public/data/sample/events.json';
import cds from '../../public/data/sample/cds.json';
import todo from '../../public/data/sample/todo.json';
import type { Cd, Dataset } from './schema';
import { applyChanges, parseChangeSet } from './changes';
import { buildIndex } from '../engine/crossref';
import { parseTracklist, slugify, uniqueId } from '../editor/model';

const ds = { artists, venues, events, cds, todo } as unknown as Dataset;

const newCd: Cd = {
  id: 'cd-wilco-yhf',
  artistId: 'art-wilco',
  title: 'Yankee Hotel Foxtrot',
  year: 2002,
  format: 'CD',
  acquiredAt: '2024-05-01',
  images: {},
  tracklist: [{ n: 1, title: 'I Am Trying to Break Your Heart' }],
};

describe('applyChanges', () => {
  it('agrega un disco con su artista nuevo en un solo lote', () => {
    const r = applyChanges(ds, {
      upsert: { artists: [{ id: 'art-wilco', name: 'Wilco', status: 'activo' }], cds: [newCd] },
    });
    expect(r.newErrors).toEqual([]);
    expect(r.touched.sort()).toEqual(['artists', 'cds']);
    expect(r.data.cds.at(-1)?.id).toBe('cd-wilco-yhf');
    expect(ds.cds.some((c) => c.id === 'cd-wilco-yhf')).toBe(false); // no muta el original
    expect(buildIndex(r.data).artists.get('art-wilco')?.cds.length).toBe(1);
  });

  it('rechaza un disco que apunta a un artista inexistente', () => {
    const r = applyChanges(ds, { upsert: { cds: [newCd] } });
    expect(r.newErrors).toEqual(['cd cd-wilco-yhf: artistId "art-wilco" no existe']);
  });

  it('reemplaza por id al editar', () => {
    const edited = { ...ds.cds[0], notes: 'Editado' };
    const r = applyChanges(ds, { upsert: { cds: [edited] } });
    expect(r.data.cds.length).toBe(ds.cds.length);
    expect(r.data.cds[0].notes).toBe('Editado');
  });

  it('no deja borrar un artista que todavía tiene cruces', () => {
    const r = applyChanges(ds, { delete: { artists: ['art-spoon'] } });
    expect(r.newErrors.length).toBeGreaterThan(0);
  });
});

describe('parseChangeSet', () => {
  it('rechaza colecciones desconocidas y registros sin id', () => {
    expect(() => parseChangeSet({ upsert: { users: [] } })).toThrow();
    expect(() => parseChangeSet({ upsert: { cds: [{ title: 'x' }] } })).toThrow();
    expect(parseChangeSet({ delete: { cds: ['cd-x'] } })).toEqual({ delete: { cds: ['cd-x'] } });
  });
});

describe('editor/model', () => {
  it('slugify e ids únicos', () => {
    expect(slugify('Él Mató a un Policía Motorizado')).toBe('el-mato-a-un-policia-motorizado');
    expect(uniqueId('art', 'Spoon', new Set(['art-spoon']))).toBe('art-spoon-2');
  });

  it('parsea tracklists en texto libre', () => {
    expect(parseTracklist('1. Hot Thoughts 3:44\nShotgun - 4:02\n\n05) Pink Up')).toEqual([
      { n: 1, title: 'Hot Thoughts', duration: '3:44' },
      { n: 2, title: 'Shotgun', duration: '4:02' },
      { n: 5, title: 'Pink Up' },
    ]);
  });
});
