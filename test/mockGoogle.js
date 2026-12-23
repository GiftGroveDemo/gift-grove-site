// A stand-in for Google's sign-in keys: an RSA key made for the test run,
// served as a JWKS on a free loopback port, and idToken() to sign test ID
// tokens with it. No test ever reaches Google.
import http from 'node:http';
import { generateKeyPairSync, createSign, createHmac } from 'node:crypto';

export const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const KID = 'test-key-1';

const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

// Returns { keysUrl, clientId, idToken(claims, opts), publicPem, otherKey, fetches, stop }.
export async function startGoogle() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' });
  const state = { fetches: 0 };
  const server = http.createServer((req, res) => {
    state.fetches += 1;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' });
    res.end(JSON.stringify({ keys: [{ ...jwk, kid: KID, alg: 'RS256', use: 'sig' }] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const keysUrl = `http://127.0.0.1:${server.address().port}/oauth2/v3/certs`;

  // A Google-shaped ID token for claims over the defaults. opts: alg
  // ('RS256', 'HS256' or 'none'), kid, key (a private KeyObject to sign
  // with), hmacSecret (for HS256).
  function idToken(claims = {}, { alg = 'RS256', kid = KID, key = privateKey, hmacSecret = 'secret' } = {}) {
    const nowS = Math.floor(Date.now() / 1000);
    const body = {
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      sub: '1000000000000000000001',
      email: 'ana@example.com',
      email_verified: true,
      name: 'Ana',
      iat: nowS,
      exp: nowS + 3600,
      ...claims,
    };
    const head = `${b64({ alg, kid, typ: 'JWT' })}.${b64(body)}`;
    if (alg === 'none') return `${head}.`;
    if (alg === 'HS256') return `${head}.${createHmac('sha256', hmacSecret).update(head).digest('base64url')}`;
    return `${head}.${createSign('RSA-SHA256').update(head).sign(key, 'base64url')}`;
  }

  return {
    keysUrl,
    clientId: CLIENT_ID,
    idToken,
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }),
    otherKey: other.privateKey,
    get fetches() { return state.fetches; },
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}

// Signs in through POST /api/session. Resolves to { status, body, token }.
export async function signInAs(base, google, claims = {}) {
  const res = await fetch(`${base}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential: google.idToken(claims) }),
  });
  const body = await res.json();
  return { status: res.status, body, token: body.token };
}

export const bearerHeaders = (token) => ({ Authorization: `Bearer ${token}` });
