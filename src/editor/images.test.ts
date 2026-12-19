import { describe, expect, it } from 'vitest';
import { exifDate, fitInside, mediaKeys, sha256Hex } from './images';

describe('fitInside', () => {
  it('achica al lado mayor sin deformar', () => {
    expect(fitInside(4000, 3000, 1600)).toEqual({ w: 1600, h: 1200 });
    expect(fitInside(3000, 4000, 480)).toEqual({ w: 360, h: 480 });
  });
  it('nunca agranda', () => {
    expect(fitInside(800, 600, 1600)).toEqual({ w: 800, h: 600 });
  });
});

describe('exifDate', () => {
  const enc = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));
  it('toma la fecha más vieja (DateTimeOriginal) e ignora las vacías', () => {
    expect(exifDate(enc('Exif..2024:06:02 10:00:00..0000:00:00 00:00:00..2024:05:11 22:41:09..'))).toBe('2024-05-11');
  });
  it('sin EXIF no inventa nada', () => {
    expect(exifDate(enc('sin fechas acá'))).toBeUndefined();
  });
});

describe('mediaKeys / sha256Hex', () => {
  it('arma las mismas rutas que npm run media', () => {
    expect(mediaKeys('events', 'evt-x', { hash: 'abcdef0123', ext: 'webp' })).toEqual({
      src: 'media/events/evt-x/abcdef0123.webp',
      thumb: 'media/events/evt-x/abcdef0123-thumb.webp',
    });
  });
  it('hash = primeros 10 hex del SHA-256 del original', async () => {
    // sha256("abc") = ba7816bf8f01cfea…
    expect(await sha256Hex(new TextEncoder().encode('abc').buffer as ArrayBuffer, 10)).toBe('ba7816bf8f');
  });
});
