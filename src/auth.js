// Organiser sign-in for the Gift grove API: checks a Google ID token with
// node:crypto only (no JWT package), and makes the API's own session tokens.
// Identity only ever comes from a token verified here: never from a sub or an
// email the client sends. Errors carry a fixed code and never the token.
import { createPublicKey, verify as verifySignature, randomBytes, createHash } from 'node:crypto';

export const GOOGLE_KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const GOOGLE_ISSUERS = Object.freeze(['accounts.google.com', 'https://accounts.google.com']);
export const SESSION_MS = 12 * 60 * 60 * 1000;

const MAX_TOKEN = 4096;
const PART_RE = /^[A-Za-z0-9_-]+$/;
const KEYS_TIMEOUT_MS = 3000;
const DEFAULT_KEYS_MAX_AGE_S = 3600;
// An unknown kid fetches the key set again at most once a minute. The floor is
// shared by every client, so random kids can use it up and a real Google key
// rotation could then fail sign-in for up to a minute: accepted for the demo.
const REFETCH_FLOOR_MS = 60000;

export class AuthError extends Error {
  constructor(code) {
    super(code);
    this.name = 'AuthError';
    this.code = code;
  }
}

// GIFTGROVE_ADMIN_EMAILS: a comma-separated list -> a Set of lowercased emails.
export function parseAdminEmails(value = '') {
  return new Set(String(value).split(',').map((e) => e.trim().toLowerCase()).filter(Boolean));
}

function decodePart(part) {
  let value;
  try {
    value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    throw new AuthError('malformed');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new AuthError('malformed');
  return value;
}

function maxAgeS(cacheControl) {
  const m = /(?:^|[,\s])max-age=(\d{1,7})(?:$|[,\s])/i.exec(cacheControl ?? '');
  return m ? Number(m[1]) : DEFAULT_KEYS_MAX_AGE_S;
}

// The RSA signing keys of a JWKS body -> Map(kid -> KeyObject).
function keyMap(body) {
  const map = new Map();
  const keys = body !== null && typeof body === 'object' && Array.isArray(body.keys) ? body.keys : [];
  for (const k of keys) {
    if (k === null || typeof k !== 'object' || k.kty !== 'RSA' || typeof k.kid !== 'string') continue;
    if (k.alg !== undefined && k.alg !== 'RS256') continue;
    if (k.use !== undefined && k.use !== 'sig') continue;
    if (typeof k.n !== 'string' || typeof k.e !== 'string') continue;
    try {
      map.set(k.kid, createPublicKey({ key: { kty: 'RSA', n: k.n, e: k.e }, format: 'jwk' }));
    } catch {
      // A key we cannot read is skipped.
    }
  }
  return map;
}

// verify(credential) resolves to { sub, email, name } for a Google ID token
// that passes every check, or rejects with an AuthError: 'keys_unavailable'
// when Google's keys cannot be fetched, another code for a refused token.
export function createVerifier({ clientId, keysUrl = GOOGLE_KEYS_URL, now = Date.now, fetchFn = fetch }) {
  if (typeof clientId !== 'string' || clientId === '') throw new Error('createVerifier needs a client ID');
  let keys = null;
  let until = 0;
  let fetchedAt = -Infinity;
  let inFlight = null;

  function refresh() {
    if (!inFlight) {
      fetchedAt = now();
      inFlight = (async () => {
        let res;
        let body;
        try {
          res = await fetchFn(keysUrl, { signal: AbortSignal.timeout(KEYS_TIMEOUT_MS) });
          body = res.ok ? await res.json() : null;
        } catch {
          throw new AuthError('keys_unavailable');
        }
        if (!body) throw new AuthError('keys_unavailable');
        const next = keyMap(body);
        if (next.size === 0) throw new AuthError('keys_unavailable');
        keys = next;
        until = now() + maxAgeS(res.headers?.get?.('cache-control')) * 1000;
      })().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  async function keyFor(kid) {
    if (!keys || now() >= until) await refresh();
    else if (!keys.has(kid) && now() - fetchedAt >= REFETCH_FLOOR_MS) await refresh();
    return keys.get(kid) ?? null;
  }

  async function verify(credential) {
    if (typeof credential !== 'string' || credential.length > MAX_TOKEN) throw new AuthError('malformed');
    const parts = credential.split('.');
    if (parts.length !== 3 || !PART_RE.test(parts[0]) || !PART_RE.test(parts[1])) throw new AuthError('malformed');
    const header = decodePart(parts[0]);
    // Only RS256: "none", HS256 and every other alg are refused before any key is looked at.
    if (header.alg !== 'RS256') throw new AuthError('bad_alg');
    if (!PART_RE.test(parts[2])) throw new AuthError('malformed');
    if (typeof header.kid !== 'string' || header.kid === '') throw new AuthError('unknown_key');
    const claims = decodePart(parts[1]);
    const key = await keyFor(header.kid);
    if (!key) throw new AuthError('unknown_key');
    let ok = false;
    try {
      ok = verifySignature('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
    } catch {
      ok = false;
    }
    if (!ok) throw new AuthError('bad_signature');
    if (claims.aud !== clientId) throw new AuthError('bad_audience');
    if (!GOOGLE_ISSUERS.includes(claims.iss)) throw new AuthError('bad_issuer');
    if (!Number.isFinite(claims.exp) || claims.exp * 1000 <= now()) throw new AuthError('expired');
    if (claims.email_verified !== true) throw new AuthError('email_not_verified');
    if (typeof claims.sub !== 'string' || claims.sub === '') throw new AuthError('no_subject');
    if (typeof claims.email !== 'string' || claims.email === '') throw new AuthError('no_email');
    return { sub: claims.sub, email: claims.email, name: typeof claims.name === 'string' ? claims.name : '' };
  }

  return { verify };
}

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

// A new session token (sent to the browser once) and its hash (all the store keeps).
export function newSessionToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

// The token from `Authorization: Bearer <token>`, and from nowhere else.
export function bearer(req) {
  const m = /^Bearer ([A-Za-z0-9_-]{1,128})$/.exec(req.headers.authorization ?? '');
  return m ? m[1] : null;
}
