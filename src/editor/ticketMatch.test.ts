import { describe, expect, it } from 'vitest';
import type { LiveEvent } from '../data/schema';
import { fileEventId, matchTickets } from './ticketMatch';

const ev = (id: string, image = false): LiveEvent => ({
  id, type: 'recital', title: id, date: '2016-03-13', venueId: 'ven-x', photos: [], lineup: [],
  ticket: { kind: 'fisico', ...(image ? { image: { src: 'media/x.webp' } } : {}) },
});

describe('entradas en lote', () => {
  it('saca extensión y sufijo de descarga repetida', () => {
    expect(fileEventId('evt-2016-03-13-iron-maiden (1).webp')).toBe('evt-2016-03-13-iron-maiden');
  });

  it('empareja por id, no pisa imágenes existentes y avisa lo que no conoce', () => {
    const r = matchTickets([{ name: 'evt-a.webp' }, { name: 'evt-a (1).webp' }, { name: 'evt-b.webp' }, { name: 'IMG_1.jpeg' }], [ev('evt-a'), ev('evt-b', true)]);
    expect(r.ready.map((x) => x.event.id)).toEqual(['evt-a']);
    expect(r.skipped).toEqual(['evt-a', 'evt-b']);
    expect(r.unknown).toEqual(['IMG_1.jpeg']);
  });
});
