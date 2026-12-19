import { describe, expect, it } from 'vitest';
import { checkUploadKey, sniffImage } from './upload';

describe('checkUploadKey', () => {
  it('acepta las rutas que generan el editor y npm run media', () => {
    expect(checkUploadKey('media/events/evt-2024-05-11-spoon-en-niceto/0a1b2c3d4e.webp')).toEqual({ ok: true, contentType: 'image/webp' });
    expect(checkUploadKey('media/events/evt-2024-05-11-spoon-en-niceto/0a1b2c3d4e-thumb.jpg')).toEqual({ ok: true, contentType: 'image/jpeg' });
    expect(checkUploadKey('media/cds/cd-spoon-hot-thoughts/0a1b2c3d4e.webp').ok).toBe(true);
  });

  it('rechaza rutas fuera de media/, con ../, colección cruzada o extensión rara', () => {
    for (const key of [
      'data/events.json',
      'media/events/../data/events.json',
      'media/events/cd-spoon-hot-thoughts/0a1b2c3d4e.webp',
      'media/events/evt-x/0a1b2c3d4e.png',
      'media/events/evt-x/NOHEX12345.webp',
      'media/events/evt-x/sub/0a1b2c3d4e.webp',
      'media/events/EVT-X/0a1b2c3d4e.webp',
    ]) {
      expect(checkUploadKey(key).ok, key).toBe(false);
    }
  });
});

describe('sniffImage', () => {
  const bytes = (s: string, pre: number[] = []) => new Uint8Array([...pre, ...[...s].map((c) => c.charCodeAt(0))]);
  it('reconoce WebP y JPEG por su firma', () => {
    expect(sniffImage(bytes('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffImage(bytes('JFIF', [0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
  });
  it('rechaza cualquier otra cosa', () => {
    expect(sniffImage(bytes('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
    expect(sniffImage(bytes('\x89PNG\r\n\x1a\n0000'))).toBeNull();
  });
});
