import { h, s } from '../dom';
import { mediaUrl } from '../media';
import type { Venue } from '../data/schema';
import { fmtShort } from '../util';
import { chip, pageHead, type ViewCtx } from './shared';

/* ---------- Mapa (base para el mapa de calor) ---------- */

/**
 * v1.0: mapa SVG sin tiles ni dependencias. Proyección equirectangular corregida
 * por latitud media (suficiente para una ciudad o país). El "calor" es un
 * gradiente radial por venue con radio ∝ √(cantidad de shows) y mezcla aditiva.
 *
 * Zoom progresivo: click en un venue → se anima el viewBox hacia ese punto y al
 * terminar se entra a la ficha. Botones +/− y doble click también hacen zoom.
 *
 * v1.1: reemplazar por MapLibre/Leaflet con tiles; `heatPoints()` ya devuelve
 * los datos en el formato [lat, lng, peso] que esperan esos plugins.
 */
export function heatPoints(ctx: ViewCtx): [number, number, number][] {
  return [...ctx.index.venues.values()].map((v) => [v.lat, v.lng, ctx.index.venueStacks.get(v.id)?.length ?? 0]);
}

const W = 1000;
const H = 640;

function mapView(ctx: ViewCtx): SVGSVGElement {
  const venues = [...ctx.index.venues.values()];
  const lats = venues.map((v) => v.lat);
  const lngs = venues.map((v) => v.lng);
  const pad = 0.04;
  const minLat = Math.min(...lats) - pad, maxLat = Math.max(...lats) + pad;
  const minLng = Math.min(...lngs) - pad, maxLng = Math.max(...lngs) + pad;
  const kx = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const sx = (maxLng - minLng) * kx, sy = maxLat - minLat;
  const scale = Math.min(W / sx, H / sy) * 0.9;
  const ox = (W - sx * scale) / 2, oy = (H - sy * scale) / 2;
  const proj = (v: Venue): [number, number] => [ox + (v.lng - minLng) * kx * scale, oy + (maxLat - v.lat) * scale];

  let vb = { x: 0, y: 0, w: W, h: H };
  const svg = s('svg', { class: 'map', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Mapa de venues' });
  const setVb = () => svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  let anim = 0;
  const zoomTo = (cx: number, cy: number, factor: number, done?: () => void) => {
    cancelAnimationFrame(anim);
    const from = { ...vb };
    const w = Math.max(W / 40, Math.min(W, from.w / factor)), hh = (w * H) / W;
    const to = { x: cx - w / 2, y: cy - hh / 2, w, h: hh };
    const t0 = performance.now(), dur = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 550;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      vb = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, w: from.w + (to.w - from.w) * e, h: from.h + (to.h - from.h) * e };
      setVb();
      if (k < 1) anim = requestAnimationFrame(step);
      else done?.();
    };
    anim = requestAnimationFrame(step);
  };

  const grid = s('g', { class: 'map__grid' });
  for (let i = 1; i < 10; i++) grid.append(s('line', { x1: (W / 10) * i, y1: 0, x2: (W / 10) * i, y2: H }), s('line', { x1: 0, y1: (H / 10) * i, x2: W, y2: (H / 10) * i }));

  const max = Math.max(1, ...venues.map((v) => ctx.index.venueStacks.get(v.id)?.length ?? 0));
  const heat = s('g', { class: 'map__heat' });
  const pins = s('g');
  for (const v of venues) {
    const [x, y] = proj(v);
    const n = ctx.index.venueStacks.get(v.id)?.length ?? 0;
    heat.append(s('circle', { cx: x, cy: y, r: 40 + 120 * Math.sqrt(n / max), fill: 'url(#heat)' }));
    const pin = s(
      'g',
      { class: 'map__pin', tabindex: 0, role: 'link', 'aria-label': `${v.name}: ${n} shows` },
      s('circle', { cx: x, cy: y, r: 7 }),
      s('text', { x: x + 11, y: y + 4 }, `${v.name} (${n})`),
    );
    const enter = () => zoomTo(x, y, 6, () => (location.hash = `#/venues/${v.id}`));
    pin.addEventListener('click', (e) => {
      e.stopPropagation();
      enter();
    });
    pin.addEventListener('keydown', (e) => e.key === 'Enter' && enter());
    pins.append(pin);
  }
  svg.addEventListener('dblclick', (e) => {
    const r = svg.getBoundingClientRect();
    zoomTo(vb.x + ((e.clientX - r.left) / r.width) * vb.w, vb.y + ((e.clientY - r.top) / r.height) * vb.h, 2);
  });
  svg.append(
    s('defs', null, s('radialGradient', { id: 'heat' }, s('stop', { offset: '0', 'stop-color': 'rgba(255,120,40,.75)' }), s('stop', { offset: '1', 'stop-color': 'rgba(255,60,0,0)' }))),
    s('rect', { width: W, height: H, class: 'map__bg' }),
    grid,
    heat,
    pins,
  );
  Object.assign(svg, { zoomBy: (f: number) => zoomTo(vb.x + vb.w / 2, vb.y + vb.h / 2, f) });
  return svg;
}

export function venuesList(ctx: ViewCtx): HTMLElement {
  const map = mapView(ctx) as SVGSVGElement & { zoomBy(f: number): void };
  const venues = [...ctx.index.venues.values()].sort((a, b) => (ctx.index.venueStacks.get(b.id)?.length ?? 0) - (ctx.index.venueStacks.get(a.id)?.length ?? 0));
  return h(
    'div',
    null,
    pageHead('Venues', 'Click en un punto para hacer zoom y entrar; doble click para acercar.'),
    h(
      'div',
      { class: 'map-wrap' },
      map,
      h('div', { class: 'map__ctrl' }, h('button', { class: 'btn', onclick: () => map.zoomBy(2), 'aria-label': 'Acercar' }, '+'), h('button', { class: 'btn', onclick: () => map.zoomBy(0.5), 'aria-label': 'Alejar' }, '−')),
    ),
    h(
      'ul',
      { class: 'venue-list' },
      venues.map((v) => {
        const n = ctx.index.venueStacks.get(v.id)?.length ?? 0;
        return h('li', null, h('a', { href: `#/venues/${v.id}` }, h('strong', null, v.name), h('span', { class: 'muted' }, ` ${v.city} · ${v.kind}`)), chip(`${n} show${n === 1 ? '' : 's'}`));
      }),
    ),
  );
}

/* ---------- Ficha de venue ---------- */

export function venueDetail(ctx: ViewCtx, id: string): HTMLElement {
  const v = ctx.index.venues.get(id);
  if (!v) return h('p', { class: 'empty' }, 'Venue no encontrado.');
  const stack = ctx.index.venueStacks.get(id) ?? [];

  // Vista del lugar vacío: foto real si existe; si no, un escenario 3D en CSS puro
  // (sin WebGL: cero costo de carga, se reemplaza en v2.0 por un modelo glTF).
  const stage = v.emptyImage
    ? h('div', { class: 'venue-3d' }, h('img', { src: mediaUrl(v.emptyImage.src), alt: `${v.name} vacío`, decoding: 'async' }))
    : h('div', { class: 'venue-3d', 'aria-hidden': 'true' }, h('div', { class: 'venue-3d__room' }, h('div', { class: 'venue-3d__floor' }), h('div', { class: 'venue-3d__back' }, h('div', { class: 'venue-3d__stage' }))));

  return h(
    'article',
    null,
    h('a', { href: '#/venues', class: 'back' }, '← Venues'),
    pageHead(v.name, `${v.city}, ${v.country} · ${v.kind}${v.capacity ? ` · ${v.capacity.toLocaleString('es-AR')} personas` : ''}`),
    h(
      'div',
      { class: 'venue-detail' },
      stage,
      h(
        'section',
        null,
        h('h2', null, `Pila de shows (${stack.length})`),
        h(
          'ol',
          { class: 'stack' },
          stack.map((e, i) =>
            h(
              'li',
              { style: { '--i': String(i) } },
              h('a', { href: `#/recitales/${e.id}` }, h('span', { class: 'stack__date' }, fmtShort(e.date)), h('strong', null, e.title), chip(e.type === 'festival' ? 'Festival' : 'Recital', e.type)),
            ),
          ),
        ),
        v.notes ? h('p', { class: 'prose' }, v.notes) : null,
      ),
    ),
  );
}
