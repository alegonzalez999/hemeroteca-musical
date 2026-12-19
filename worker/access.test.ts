import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { authenticate } from './access';

const TEAM = 'mi-equipo.cloudflareaccess.com';
const AUD = 'aud-123';
const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ALLOWED_EDITORS: 'Yo@Example.com, otra@example.com' };

let keys: CryptoKeyPair;
let jwk: JsonWebKey;

const b64url = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as ArrayBuffer).toString('base64url');

async function sign(payload: Record<string, unknown>, kid = 'k1', key = keys.privateKey) {
  const head = b64url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', kid })));
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

const req = (token?: string) => new Request('https://x/admin/api/me', { headers: token ? { 'Cf-Access-Jwt-Assertion': token } : {} });
const now = () => Math.floor(Date.now() / 1000);
const good = () => ({ aud: [AUD], iss: `https://${TEAM}`, exp: now() + 600, email: 'yo@example.com' });

beforeAll(async () => {
  keys = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'k1' } as JsonWebKey;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ keys: [jwk] }))));
});
afterEach(() => vi.clearAllMocks());

describe('authenticate (JWT de Cloudflare Access)', () => {
  it('acepta un token válido de un email habilitado (sin importar mayúsculas)', async () => {
    expect(await authenticate(req(await sign(good())), env)).toEqual({ email: 'yo@example.com' });
  });

  it('rechaza emails fuera de la lista', async () => {
    const r = await authenticate(req(await sign({ ...good(), email: 'intruso@gmail.com' })), env);
    expect(r).toMatchObject({ status: 403 });
  });

  it('rechaza otra aud, otro emisor, vencido o sin token', async () => {
    expect(await authenticate(req(await sign({ ...good(), aud: ['otra-app'] })), env)).toMatchObject({ status: 401 });
    expect(await authenticate(req(await sign({ ...good(), iss: 'https://otro.cloudflareaccess.com' })), env)).toMatchObject({ status: 401 });
    expect(await authenticate(req(await sign({ ...good(), exp: now() - 10 })), env)).toMatchObject({ status: 401 });
    expect(await authenticate(req(), env)).toMatchObject({ status: 401 });
  });

  it('rechaza un token firmado con otra clave', async () => {
    const other = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    expect(await authenticate(req(await sign(good(), 'k1', other.privateKey)), env)).toMatchObject({ status: 401 });
  });

  it('falla cerrado si falta configuración', async () => {
    expect(await authenticate(req(await sign(good())), { ...env, ALLOWED_EDITORS: '' })).toMatchObject({ status: 503 });
    expect(await authenticate(req(await sign(good())), { ...env, ACCESS_AUD: undefined })).toMatchObject({ status: 503 });
  });
});
