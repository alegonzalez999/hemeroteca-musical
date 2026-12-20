import { describe, expect, it } from 'vitest';
import { contentHash, importKey, parseImportRequest } from './importImage';
import { checkUploadKey } from './upload';

describe('parseImportRequest', () => {
  it('acepta carátulas de Deezer y Bandcamp', () => {
    const r = parseImportRequest({ url: 'https://cdn-images.dzcdn.net/images/cover/abc/1000x1000-000000-80-0-0.jpg', collection: 'cds', id: 'cd-x', thumb: false });
    expect(typeof r).toBe('object');
    expect(typeof parseImportRequest({ url: 'https://f4.bcbits.com/img/a1_10.jpg', collection: 'wishlist', id: 'want-x', thumb: true })).toBe('object');
  });
  it('rechaza otros hosts, http y colecciones no admitidas', () => {
    expect(parseImportRequest({ url: 'https://evil.example.com/a.jpg', collection: 'cds', id: 'cd-x' })).toMatch(/Host no admitido/);
    expect(parseImportRequest({ url: 'http://cdn-images.dzcdn.net/a.jpg', collection: 'cds', id: 'cd-x' })).toMatch(/Host no admitido/);
    expect(parseImportRequest({ url: 'https://cdn-images.dzcdn.net/a.jpg', collection: 'events', id: 'evt-x' })).toMatch(/Colección/);
    expect(parseImportRequest(null)).toMatch(/Faltan/);
  });
});

describe('importKey', () => {
  it('arma claves que el chequeo de subidas acepta y valida que el id coincida con la colección', async () => {
    const hash = await contentHash(new Uint8Array([1, 2, 3]));
    expect(hash).toMatch(/^[a-f0-9]{10}$/);
    const ok = importKey({ url: '', collection: 'cds', id: 'cd-the-strokes-is-this-it', thumb: true }, hash, 'image/jpeg');
    expect(ok).toBe(`media/cds/cd-the-strokes-is-this-it/${hash}-thumb.jpg`);
    expect(checkUploadKey(ok).ok).toBe(true);
    expect(checkUploadKey(importKey({ url: '', collection: 'cds', id: 'want-x', thumb: false }, hash, 'image/webp')).ok).toBe(false);
  });
});
