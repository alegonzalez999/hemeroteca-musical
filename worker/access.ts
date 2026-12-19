/**
 * Verificación del JWT de Cloudflare Access.
 *
 * Access ya frena a cualquiera que no esté en la política ANTES de que el pedido
 * llegue al Worker. Igual verificamos el token acá (defensa en profundidad), por
 * si algún día la app de Access se configura mal, se desactiva o el Worker queda
 * expuesto por otra URL: sin un JWT válido, firmado por tu equipo de Access,
 * emitido para esta aplicación (aud) y de un email de la lista, no se escribe nada.
 *
 * Docs: https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
 */

export interface AccessEnv {
  /** "tu-equipo.cloudflareaccess.com" */
  ACCESS_TEAM_DOMAIN?: string;
  /** Application Audience (AUD) Tag de la app de Access. */
  ACCESS_AUD?: string;
  /** Emails que pueden editar, separados por coma. */
  ALLOWED_EDITORS?: string;
  /** SOLO para `wrangler dev` (archivo .dev.vars): saltea Access y usa este email. */
  DEV_EDITOR_EMAIL?: string;
}

export interface Editor {
  email: string;
}

interface Jwk extends JsonWebKey {
  kid: string;
}

let jwksCache: { url: string; keys: Jwk[]; at: number } | null = null;

async function getKeys(teamDomain: string, force = false): Promise<Jwk[]> {
  const url = `https://${teamDomain}/cdn-cgi/access/certs`;
  if (!force && jwksCache && jwksCache.url === url && Date.now() - jwksCache.at < 3600_000) return jwksCache.keys;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`No se pudieron leer las claves de Access (${res.status})`);
  const { keys } = (await res.json()) as { keys: Jwk[] };
  jwksCache = { url, keys, at: Date.now() };
  return keys;
}

const b64urlToBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const b64urlToJson = (s: string) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

export function allowedList(env: AccessEnv): string[] {
  return (env.ALLOWED_EDITORS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/** Devuelve el editor autenticado o un motivo de rechazo. Falla cerrado. */
export async function authenticate(req: Request, env: AccessEnv): Promise<Editor | { error: string; status: number }> {
  const allowed = allowedList(env);
  if (!allowed.length) return { error: 'Falta configurar ALLOWED_EDITORS', status: 503 };

  // Modo desarrollo local: solo si la variable existe (nunca la cargues en producción).
  if (env.DEV_EDITOR_EMAIL) {
    const email = env.DEV_EDITOR_EMAIL.toLowerCase();
    return allowed.includes(email) ? { email } : { error: 'DEV_EDITOR_EMAIL no está en ALLOWED_EDITORS', status: 403 };
  }

  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return { error: 'Falta configurar ACCESS_TEAM_DOMAIN / ACCESS_AUD', status: 503 };

  const token = req.headers.get('Cf-Access-Jwt-Assertion') ?? cookie(req, 'CF_Authorization');
  if (!token) return { error: 'No hay sesión de Access. Entrá por /admin/login', status: 401 };

  try {
    const [h64, p64, s64] = token.split('.');
    const header = b64urlToJson(h64) as { kid: string; alg: string };
    if (header.alg !== 'RS256') throw new Error('alg inesperado');

    let key = (await getKeys(env.ACCESS_TEAM_DOMAIN)).find((k) => k.kid === header.kid);
    if (!key) key = (await getKeys(env.ACCESS_TEAM_DOMAIN, true)).find((k) => k.kid === header.kid); // rotación de claves
    if (!key) throw new Error('kid desconocido');

    const cryptoKey = await crypto.subtle.importKey('jwk', key, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, b64urlToBytes(s64), new TextEncoder().encode(`${h64}.${p64}`));
    if (!ok) throw new Error('firma inválida');

    const p = b64urlToJson(p64) as { aud: string | string[]; exp: number; nbf?: number; iss: string; email?: string };
    const now = Math.floor(Date.now() / 1000);
    const auds = Array.isArray(p.aud) ? p.aud : [p.aud];
    if (!auds.includes(env.ACCESS_AUD)) throw new Error('aud no coincide');
    if (p.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) throw new Error('iss no coincide');
    if (p.exp < now || (p.nbf && p.nbf > now + 60)) throw new Error('token vencido');

    const email = (p.email ?? '').toLowerCase();
    if (!email || !allowed.includes(email)) return { error: `${email || 'Esta cuenta'} no tiene permiso para editar`, status: 403 };
    return { email };
  } catch (err) {
    return { error: `Token de Access inválido: ${(err as Error).message}`, status: 401 };
  }
}

function cookie(req: Request, name: string): string | null {
  const raw = req.headers.get('Cookie') ?? '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}
