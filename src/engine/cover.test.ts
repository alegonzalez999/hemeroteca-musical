import { describe, expect, it } from 'vitest';
import type { Dataset, LiveEvent } from '../data/schema';
import { validateDataset } from '../data/validate';
import { coverOptions, eventCover } from './cover';

const base: LiveEvent = {
  id: 'evt-2019-03-30-lolla',
  type: 'recital',
  title: 'Spoon en Niceto',
  date: '2019-03-30',
  venueId: 'ven-niceto',
  photos: [],
  lineup: [{ artistId: 'art-spoon', status: 'visto' }],
};
const photo = { id: 'ph-1', src: 'media/events/evt-x/aaaaaaaaaa.webp', thumb: 'media/events/evt-x/aaaaaaaaaa-thumb.webp' };
const clip = { id: 'vid-1', kind: 'clip' as const, src: 'media/events/evt-x/bbbbbbbbbb.mp4', poster: 'media/events/evt-x/bbbbbbbbbb-thumb.webp' };
const yt = { id: 'vid-2', kind: 'youtube' as const, youtubeId: 'dQw4w9WgXcQ' };
const ticket = { kind: 'fisico' as const, image: { src: 'media/events/evt-x/cccccccccc.webp' } };

describe('portada de la postal', () => {
  it('sin nada cargado no hay portada (se dibuja el sello con el año)', () => {
    expect(eventCover(base)).toBeUndefined();
  });

  it('sin fotos ni videos usa la entrada', () => {
    expect(eventCover({ ...base, ticket })).toMatchObject({ src: ticket.image.src, from: 'entrada' });
  });

  it('automática: primera foto → primer video → entrada', () => {
    expect(eventCover({ ...base, ticket, photos: [photo], videos: [clip] })?.src).toBe(photo.thumb);
    expect(eventCover({ ...base, ticket, videos: [clip] })?.src).toBe(clip.poster);
    expect(eventCover({ ...base, ticket, videos: [yt] })?.src).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  });

  it('respeta la elegida a mano', () => {
    const e = { ...base, ticket, photos: [photo], videos: [clip, yt] };
    expect(eventCover({ ...e, cover: 'entrada' })?.from).toBe('entrada');
    expect(eventCover({ ...e, cover: 'vid-2' })?.from).toBe('video');
    expect(coverOptions(e).map((o) => o.id)).toEqual(['ph-1', 'vid-1', 'vid-2', 'entrada']);
  });
});

describe('validación de videos y portada', () => {
  const ds = (e: LiveEvent): Dataset => ({
    artists: [{ id: 'art-spoon', name: 'Spoon', status: 'activo' }],
    venues: [{ id: 'ven-niceto', name: 'Niceto Club', city: 'CABA', country: 'Argentina', lat: -34.58, lng: -58.43, kind: 'club' }],
    events: [e],
    cds: [],
    todo: [],
    wishlist: [],
  });

  it('acepta un recital con clip, YouTube y portada válida', () => {
    expect(validateDataset(ds({ ...base, photos: [photo], videos: [clip, yt], cover: 'vid-1' }))).toEqual([]);
  });

  it('marca ids de YouTube rotos, ids repetidos y portadas que no existen', () => {
    const errs = validateDataset(ds({ ...base, photos: [photo], videos: [{ ...yt, youtubeId: 'nope' }, { ...clip, id: 'ph-1' }], cover: 'ph-borrada' }));
    expect(errs.some((e) => e.includes('YouTube inválido'))).toBe(true);
    expect(errs.some((e) => e.includes('id duplicado "ph-1"'))).toBe(true);
    expect(errs.some((e) => e.includes('portada "ph-borrada"'))).toBe(true);
    expect(validateDataset(ds({ ...base, cover: 'entrada' })).some((e) => e.includes('no hay imagen de entrada'))).toBe(true);
  });
});
