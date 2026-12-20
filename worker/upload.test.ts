import { describe, expect, it } from 'vitest';
import { checkUploadKey, contentRange, sniffImage, sniffVideo } from './upload';

describe('checkUploadKey', () => {
  it('acepta las rutas que generan el editor y npm run media', () => {
    expect(checkUploadKey('media/events/evt-2024-05-11-spoon-en-niceto/0a1b2c3d4e.webp')).toEqual({ ok: true, contentType: 'image/webp', video: false });
    expect(checkUploadKey('media/events/evt-2024-05-11-spoon-en-niceto/0a1b2c3d4e-thumb.jpg')).toEqual({ ok: true, contentType: 'image/jpeg', video: false });
    expect(checkUploadKey('media/cds/cd-spoon-hot-thoughts/0a1b2c3d4e.webp').ok).toBe(true);
    expect(checkUploadKey('media/wishlist/want-radiohead-in-rainbows/0a1b2c3d4e-thumb.webp').ok).toBe(true);
    expect(checkUploadKey('media/todo/todo-radiohead/0a1b2c3d4e.webp').ok).toBe(true);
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
      'media/wishlist/cd-spoon-hot-thoughts/0a1b2c3d4e.webp',
      'media/todo/want-radiohead/0a1b2c3d4e.webp',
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

describe('videos', () => {
  const bytes = (s: string, pre: number[] = []) => new Uint8Array([...pre, ...[...s].map((c) => c.charCodeAt(0))]);

  it('acepta clips solo en recitales, con hash y extensión de video', () => {
    expect(checkUploadKey('media/events/evt-2024-05-11-spoon/0a1b2c3d4e.mp4')).toEqual({ ok: true, contentType: 'video/mp4', video: true });
    expect(checkUploadKey('media/events/evt-2024-05-11-spoon/0a1b2c3d4e.webm')).toEqual({ ok: true, contentType: 'video/webm', video: true });
    for (const key of ['media/cds/cd-x/0a1b2c3d4e.mp4', 'media/events/evt-x/0a1b2c3d4e.mov', 'media/events/evt-x/0a1b2c3d4e-thumb.mp4', 'media/events/evt-x/../0a1b2c3d4e.mp4']) {
      expect(checkUploadKey(key).ok, key).toBe(false);
    }
  });

  it('reconoce MP4/MOV y WebM por su firma', () => {
    expect(sniffVideo(bytes('ftypisom\0\0\0\0', [0, 0, 0, 0x20]))).toBe('video/mp4');
    expect(sniffVideo(bytes('ftypqt  \0\0\0\0', [0, 0, 0, 0x14]))).toBe('video/mp4'); // .mov del iPhone
    expect(sniffVideo(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2]))).toBe('video/webm');
    expect(sniffVideo(bytes('RIFF\0\0\0\0WEBPVP8 '))).toBeNull();
  });

  it('arma Content-Range para lecturas parciales y nada para el archivo entero', () => {
    expect(contentRange({ offset: 0, length: 100 }, 1000)).toBe('bytes 0-99/1000');
    expect(contentRange({ offset: 900 }, 1000)).toBe('bytes 900-999/1000');
    expect(contentRange({ offset: 950, length: 500 }, 1000)).toBe('bytes 950-999/1000');
    expect(contentRange({ suffix: 10 }, 1000)).toBe('bytes 990-999/1000');
    expect(contentRange({ offset: 0, length: 1000 }, 1000)).toBeNull();
    expect(contentRange(undefined, 1000)).toBeNull();
  });
});
