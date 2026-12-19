export interface Route {
  path: string[];
  query: URLSearchParams;
}

/** Ruteo por hash: no necesita configuración del servidor (ideal para Pages/local). */
export function parseHash(hash = location.hash): Route {
  const raw = hash.replace(/^#\/?/, '');
  const [p, q = ''] = raw.split('?');
  return {
    path: p.split('/').filter(Boolean).map(decodeURIComponent),
    query: new URLSearchParams(q),
  };
}

export function go(hash: string) {
  if (location.hash !== hash) location.hash = hash;
}
