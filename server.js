// The Gift grove API: JSON only, for the static site on GitHub Pages. No
// dependencies and no external calls. Paid test gifts are kept in the API's
// own store (src/store.js), nothing else. The pages themselves are built into
// docs/ by build.js.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { giftPage, giftList } from './src/data.js';
import { quote } from './src/fees.js';
import { loadFeeBps } from './src/config.js';
import { createStore } from './src/store.js';
import { createBus, PAYMENT_SUCCEEDED } from './src/events.js';
import { charge, TEST_CARDS } from './src/mockPayments.js';
import { register as registerSavePayment } from './src/handlers/savePayment.js';
import { pillCents, MAX_NAME, MAX_MESSAGE } from './src/pages/give.js';
import { parseOrigins, isAllowedOrigin, corsHeaders } from './src/cors.js';
import { createLimiter, clientKey } from './src/rateLimit.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 8 * 1024;
const DEFAULT_STORE_FILE = path.join(ROOT, 'data', 'store.json');
const KEY_RE = /^[A-Za-z0-9-]{8,64}$/;
const PAYMENT_PATH_RE = /^\/api\/payments\/([A-Za-z0-9_-]{1,80})$/;

const HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Type': 'application/json; charset=utf-8',
  Vary: 'Origin',
};

const fail = (status, error, message, headers) => ({ status, body: { error, message }, headers });

// What GET /api/payments/:id and POST /api/payments return: never the
// payment reference, the message or anything about the card but its last 4.
const publicPayment = (p) => ({
  id: p.id,
  pageId: p.pageId,
  giftCents: p.giftCents,
  processingCents: p.processingCents,
  feeCents: p.feeCents,
  totalCents: p.totalCents,
  feeBps: p.feeBps,
  last4: p.last4,
  guestName: p.guestName,
  createdAt: p.createdAt,
});

function getQuote(url, req, ctx) {
  const gift = url.searchParams.get('gift') ?? '';
  const cents = /^\d{1,9}$/.test(gift) ? Number(gift) : 0;
  try {
    const q = quote(cents, { feeBps: ctx.feeBps });
    return {
      status: 200,
      body: { giftCents: q.giftCents, processingCents: q.processingCents, feeCents: q.feeCents, totalCents: q.totalCents, feeBps: q.feeBps },
    };
  } catch {
    return { status: 400, body: { error: 'invalid_gift' } };
  }
}

// The page's gifts: seed gifts plus the payments in this API's store.
function getGifts(url, req, ctx) {
  return {
    status: 200,
    body: { pageId: giftPage.slug, feeBps: ctx.feeBps, gifts: giftList(ctx.store.listPayments(giftPage.slug)) },
  };
}

function getPayment(url, req, ctx, id) {
  const p = ctx.store.findPayment(id);
  if (!p || p.pageId !== giftPage.slug) return fail(404, 'not_found', 'We could not find that gift.');
  return { status: 200, body: { payment: publicPayment(p) } };
}

// Pay: the mock test-mode checkout. The rate limit comes first, so a limited
// request is never read or charged. Everything after the body is read runs
// synchronously, so two requests with the same key cannot both pass the
// duplicate check. The card number is never stored, logged or echoed.
async function postPayment(url, req, ctx) {
  const limit = ctx.limiter.hit(clientKey(req, ctx.trustProxy));
  if (!limit.ok) {
    req.resume();
    return fail(429, 'rate_limited', 'Too many payments from here. Please wait a minute and try again.', {
      'Retry-After': String(limit.retryAfterS),
    });
  }
  if (req.headers.origin !== undefined && !isAllowedOrigin(req.headers.origin, ctx.allowedOrigins)) {
    req.resume();
    return fail(403, 'origin_not_allowed', 'This site may not send payments.');
  }
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) {
    req.resume();
    return fail(415, 'json_required', 'Payments are sent as JSON.');
  }
  const raw = await readBody(req);
  if (raw === null) return fail(413, 'too_large', 'That form was too large to send.');
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    body = null;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return fail(400, 'invalid_json', 'That payment could not be read.');
  }
  const field = (name) => (Object.hasOwn(body, name) ? body[name] : undefined);
  const amount = field('amount');
  const amountCents = pillCents(typeof amount === 'number' ? String(amount) : amount);
  const name = field('name') ?? '';
  const message = field('message') ?? '';
  // The Give page always sends a card and a key; without them it is the page's default card and a new gift.
  const cardNumber = field('payWith') ?? TEST_CARDS.success;
  const key = field('idempotencyKey') || randomUUID();
  if (amountCents === null) return fail(400, 'invalid_amount', 'Please choose one of the gift amounts.');
  if (typeof name !== 'string' || typeof message !== 'string' || name.trim().length > MAX_NAME || message.length > MAX_MESSAGE) {
    return fail(400, 'invalid_text', 'Your name or message is too long.');
  }
  if (typeof key !== 'string' || !KEY_RE.test(key)) return fail(400, 'invalid_key', 'That payment reference is not valid.');
  const guestName = name.trim();

  const prior = ctx.store.findPaymentByKey(giftPage.slug, key);
  if (prior) {
    if (prior.giftCents !== amountCents || prior.guestName !== guestName || prior.message !== message) {
      return fail(409, 'key_reused', 'This gift was already paid with other details. Open the Give page again to send a new gift.');
    }
    return { status: 200, body: { payment: publicPayment(prior) } };
  }

  const q = quote(amountCents, { feeBps: ctx.feeBps });
  const result = charge({ cardNumber });
  if (!result.ok) return fail(result.code === 'card_declined' ? 402 : 400, result.code, result.message);

  const record = Object.freeze({
    id: `gift_${randomUUID()}`,
    pageId: giftPage.slug,
    giftCents: q.giftCents,
    processingCents: q.processingCents,
    feeCents: q.feeCents,
    totalCents: q.totalCents,
    feeBps: q.feeBps,
    last4: result.last4,
    guestName,
    message,
    idempotencyKey: key,
    createdAt: new Date().toISOString(),
  });
  try {
    ctx.bus.emit(PAYMENT_SUCCEEDED, record);
  } catch (err) {
    console.error(`A ${PAYMENT_SUCCEEDED} listener failed:`, err.message);
  }
  if (!ctx.store.findPayment(record.id)) {
    return fail(500, 'not_saved', 'Your test payment could not be saved. Please try again.');
  }
  return { status: 201, body: { payment: publicPayment(record) } };
}

// Routes: path -> { METHOD: handler }. A handler takes (url, req, ctx, ...params)
// and returns { status, body, headers? }.
const ROUTES = {
  '/api/quote': { GET: getQuote },
  '/api/gifts': { GET: getGifts },
  '/api/payments': { POST: postPayment },
};

function route(pathname) {
  if (Object.hasOwn(ROUTES, pathname)) return { methods: ROUTES[pathname], params: [] };
  const m = PAYMENT_PATH_RE.exec(pathname);
  return m ? { methods: { GET: getPayment }, params: [m[1]] } : null;
}

// Resolves to the body text, or null when it is over MAX_BODY.
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) tooLarge = true;
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(tooLarge ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(req, res, status, headers, body) {
  res.writeHead(status, { ...HEADERS, ...headers });
  res.end(req.method === 'HEAD' || body === undefined ? undefined : JSON.stringify(body));
}

async function handle(req, res, ctx) {
  const url = new URL(req.url, 'http://localhost');
  const cors = corsHeaders(req.headers.origin, ctx.allowedOrigins);
  const found = route(url.pathname);
  if (!found) return send(req, res, 404, cors, { error: 'not_found' });
  const methods = Object.keys(found.methods);
  const allow = [...methods, ...(methods.includes('GET') ? ['HEAD'] : []), 'OPTIONS'].join(', ');

  // CORS preflight: only for an allowed origin.
  if (req.method === 'OPTIONS') {
    if (!cors) return send(req, res, 403, null, { error: 'origin_not_allowed' });
    return send(req, res, 204, {
      ...cors,
      'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '600',
    });
  }
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  if (!Object.hasOwn(found.methods, method)) {
    req.resume();
    return send(req, res, 405, { ...cors, Allow: allow }, { error: 'method_not_allowed' });
  }
  const result = await found.methods[method](url, req, ctx, ...found.params);
  send(req, res, result.status, { ...cors, ...result.headers }, result.body);
}

// Options are for tests: a temp store file, a fee config file, a bus to spy
// on, the allowed origins, whether X-Forwarded-For is trusted and a clock.
export function createServer({
  storeFile = process.env.GIFTGROVE_STORE || DEFAULT_STORE_FILE,
  feeConfigFile,
  bus = createBus(),
  allowedOrigins = parseOrigins(process.env.ALLOWED_ORIGIN),
  trustProxy = process.env.TRUST_PROXY === '1',
  now = Date.now,
} = {}) {
  const ctx = {
    store: createStore(storeFile),
    bus,
    feeBps: loadFeeBps(feeConfigFile),
    allowedOrigins,
    trustProxy,
    limiter: createLimiter({ now }),
  };
  // Saving comes first, before any other payment.succeeded listener.
  registerSavePayment(bus, ctx.store);
  return http.createServer((req, res) => {
    handle(req, res, ctx).catch((err) => {
      console.error('Request failed:', err.message);
      if (!res.headersSent) send(req, res, 500, null, { error: 'server_error' });
      else res.end();
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => console.log(`Gift grove API on port ${port}`));
}
