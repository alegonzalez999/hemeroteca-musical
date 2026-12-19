import { describe, expect, it } from 'vitest';
import { parseStart, parseYoutube, youtubeEmbedUrl } from './youtube';

describe('parseYoutube', () => {
  const id = 'dQw4w9WgXcQ';
  it('entiende los links que se copian de YouTube', () => {
    expect(parseYoutube(`https://youtu.be/${id}?si=abc123`)).toEqual({ id });
    expect(parseYoutube(`https://youtu.be/${id}?t=95`)).toEqual({ id, start: 95 });
    expect(parseYoutube(`https://www.youtube.com/watch?v=${id}&t=1m35s`)).toEqual({ id, start: 95 });
    expect(parseYoutube(`https://m.youtube.com/watch?v=${id}`)).toEqual({ id });
    expect(parseYoutube(`https://music.youtube.com/watch?v=${id}&list=x`)).toEqual({ id });
    expect(parseYoutube(`https://www.youtube.com/shorts/${id}`)).toEqual({ id });
    expect(parseYoutube(`https://www.youtube.com/live/${id}?feature=share`)).toEqual({ id });
    expect(parseYoutube(`https://www.youtube-nocookie.com/embed/${id}?start=30`)).toEqual({ id, start: 30 });
    expect(parseYoutube(`youtube.com/watch?v=${id}`)).toEqual({ id });
    expect(parseYoutube(`  ${id}  `)).toEqual({ id });
  });

  it('rechaza lo que no es un video de YouTube', () => {
    for (const s of ['', 'hola', 'https://vimeo.com/12345', `https://evil.com/watch?v=${id}`, 'https://youtu.be/corto', 'https://www.youtube.com/@canal', 'javascript:alert(1)']) {
      expect(parseYoutube(s), s).toBeNull();
    }
  });

  it('segundo de inicio', () => {
    expect(parseStart('90')).toBe(90);
    expect(parseStart('90s')).toBe(90);
    expect(parseStart('1h2m3s')).toBe(3723);
    expect(parseStart('abc')).toBeUndefined();
  });

  it('el reproductor usa el dominio sin cookies', () => {
    expect(youtubeEmbedUrl(id, 12)).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?.*start=12/);
  });
});
