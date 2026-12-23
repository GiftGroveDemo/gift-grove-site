// The Gift grove API: JSON only, for the static site on GitHub Pages. Paid
// test gifts are kept in the API's own store (src/store.js) and booked into
// FinTekkers by the booking worker (src/handlers/), the API's only external
// calls. The pages themselves are built into docs/ by build.js.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { giftPage, giftList, gifts as seedGifts } from './src/data.js';
import { quote } from './src/fees.js';
import { loadFeeBps, loadTbilCloses, closesMap, isIsoDate } from './src/config.js';
import { createStore } from './src/store.js';
import { createBus, PAYMENT_SUCCEEDED } from './src/events.js';
import { charge, TEST_CARDS } from './src/mockPayments.js';
import { register as registerSavePayment } from './src/handlers/savePayment.js';
import { register as registerQueueBookings } from './src/handlers/queueBookings.js';
import { createWorker } from './src/handlers/bookingWorker.js';
import { createFintekkersClient } from './src/handlers/fintekkersClient.js';
import {
  portfolioJobs, portfolioName, portfolioUuid, balancesOf, REVENUE_PORTFOLIO, USD, TBIL,
} from './src/handlers/ledgerSteps.js';
import { scaled, valueCents, UNIT_PLACES } from './src/money.js';
import { pillCents, MAX_NAME, MAX_MESSAGE } from './src/pages/give.js';
import { OCCASIONS, MAX_WHO } from './src/pages/start.js';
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
const UNAVAILABLE_BALANCES = 'Booked balances are unavailable right now.';
const MIN_GOAL_CENTS = 2500;
const MAX_GOAL_CENTS = 10000000;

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

// The checks every JSON POST runs, in this order: the rate limit first, so a
// limited request is never read; then origin, JSON type, size and parsing.
// Resolves to { body } (a plain object) or { error } (a response).
async function readJSONPost(req, ctx, words) {
  const limit = ctx.limiter.hit(clientKey(req, ctx.trustProxy));
  if (!limit.ok) {
    req.resume();
    return {
      error: fail(429, 'rate_limited', `Too many ${words.plural} from here. Please wait a minute and try again.`, {
        'Retry-After': String(limit.retryAfterS),
      }),
    };
  }
  if (req.headers.origin !== undefined && !isAllowedOrigin(req.headers.origin, ctx.allowedOrigins)) {
    req.resume();
    return { error: fail(403, 'origin_not_allowed', `This site may not send ${words.plural}.`) };
  }
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) {
    req.resume();
    return { error: fail(415, 'json_required', `${words.title} are sent as JSON.`) };
  }
  const raw = await readBody(req);
  if (raw === null) return { error: fail(413, 'too_large', 'That form was too large to send.') };
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    body = null;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { error: fail(400, 'invalid_json', `That ${words.one} could not be read.`) };
  }
  return { body };
}

// Pay: the mock test-mode checkout. Everything after the body is read runs
// synchronously, so two requests with the same key cannot both pass the
// duplicate check. The card number is never stored, logged or echoed.
async function postPayment(url, req, ctx) {
  const read = await readJSONPost(req, ctx, { one: 'payment', plural: 'payments', title: 'Payments' });
  if (read.error) return read.error;
  const { body } = read;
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

// "Leo" + "2027-03-02" -> "leo-2027-03".
function pageSlug(who, date) {
  const name = who.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return name ? `${name}-${date.slice(0, 7)}` : null;
}

// Start: create a gift page and queue its one FinTekkers portfolio. A repeat
// of the same idempotencyKey gives the same page back (200), never a second one.
// Created pages cannot take payments yet: Give and the checkout are the demo page's.
async function postPage(url, req, ctx) {
  const read = await readJSONPost(req, ctx, { one: 'gift page', plural: 'gift pages', title: 'Gift pages' });
  if (read.error) return read.error;
  const field = (name) => (Object.hasOwn(read.body, name) ? read.body[name] : undefined);
  const who = typeof field('who') === 'string' ? field('who').trim() : '';
  const fields = {
    who,
    occasion: field('occasion'),
    date: field('date'),
    goalCents: field('goalCents'),
    payoutDate: field('payoutDate'),
  };
  const key = field('idempotencyKey');
  const slug = who.length <= MAX_WHO && isIsoDate(fields.date) ? pageSlug(who, fields.date) : null;
  if (!slug || !OCCASIONS.includes(fields.occasion) || !isIsoDate(fields.payoutDate) || fields.payoutDate <= fields.date ||
      !Number.isSafeInteger(fields.goalCents) || fields.goalCents < MIN_GOAL_CENTS || fields.goalCents > MAX_GOAL_CENTS) {
    return fail(400, 'invalid_page', 'Please give a name, an occasion, a date, a goal of $25 or more and a later payout date.');
  }
  if (typeof key !== 'string' || !KEY_RE.test(key)) return fail(400, 'invalid_key', 'That gift page reference is not valid.');

  const prior = ctx.store.findPageByKey(key);
  if (prior) {
    if (Object.keys(fields).some((k) => prior[k] !== fields[k])) {
      return fail(409, 'key_reused', 'This gift page was already created with other details. Open Start again to make a new one.');
    }
    return { status: 200, body: { page: publicPage(prior, ctx) } };
  }
  // A new page's slug is also its portfolioSlug, so it must not match any page's
  // slug or portfolio (the demo page's portfolio is campaign/demo-gift-2026-11).
  const taken = [giftPage, ...ctx.store.listPages()].some((p) => p.slug === slug || p.portfolioSlug === slug);
  if (taken) {
    return fail(409, 'slug_taken', 'There is already a gift page for that name and month.');
  }
  const page = {
    slug,
    title: `${who}: ${fields.occasion}`,
    child: who,
    ...fields,
    sweepDate: fields.date,
    portfolioSlug: slug,
    idempotencyKey: key,
    createdAt: new Date().toISOString(),
  };
  ctx.store.addPage(page);
  ctx.store.addBookings(portfolioJobs(page));
  return { status: 201, body: { page: publicPage(page, ctx) } };
}

function publicPage(page, ctx) {
  const job = ctx.store.findBooking(`page:${page.slug}:portfolio`);
  return { slug: page.slug, title: page.title, portfolio: portfolioName(page), booking: job?.status ?? 'pending' };
}

// The latest real TBIL close on or before date, or null.
function latestClose(closes, date) {
  let best = null;
  for (const c of closes.values()) if (c.date <= date && (!best || c.date > best.date)) best = c;
  return best;
}

async function readBalances(ctx, page) {
  const client = ctx.ledger;
  const pending = ctx.store.listBookings({ pageSlug: page.slug }).filter((b) => b.status !== 'done').length;
  const name = portfolioName(page);
  const uuid = portfolioUuid(name);
  if (!(await client.findPortfolio(uuid))) return { booked: false, pending };
  const [usd, tbil] = await Promise.all([client.findSecurity(USD), client.findSecurity(TBIL)]);
  if (!usd || !tbil) throw Object.assign(new Error('USD or TBIL is missing'), { code: 'NOT_FOUND' });
  const refs = { usdUuid: usd.uuid, tbilUuid: tbil.uuid };
  const revenueUuid = portfolioUuid(REVENUE_PORTFOLIO);
  const revenueFound = await client.findPortfolio(revenueUuid);
  const p = balancesOf(await client.listTransactions(uuid), refs);
  const r = balancesOf(revenueFound ? await client.listTransactions(revenueUuid) : [], refs);
  // FinTekkers' own TBIL price; the latest stored real close when it has none.
  const price = await client.latestPrice(tbil.uuid);
  const close = price ? { date: price.date, close: price.price } : latestClose(ctx.closes, ctx.today());
  const units = scaled(p.tbilUnits, UNIT_PLACES);
  const tbilValueCents = units === 0n ? 0 : close ? valueCents(units, close.close) : null;
  return {
    booked: true,
    page: {
      slug: page.slug,
      portfolio: name,
      giftedCents: p.depositCents,
      cashCents: p.cashCents,
      tbilUnits: p.tbilUnits,
      tbilValueCents,
      totalCents: tbilValueCents === null ? null : p.cashCents + tbilValueCents,
      paidOutCents: p.paidOutCents,
    },
    revenue: {
      portfolio: REVENUE_PORTFOLIO,
      feeCents: r.feeCents,
      interestCents: r.interestCents,
      totalCents: r.cashCents,
    },
    close: close ? { date: close.date, close: close.close } : null,
    pending,
  };
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { code: 'TIMEOUT' })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// The demo page's balances: 'live' (the last read worked), 'stale' (it failed,
// so the last good read with its readAt) or 'unavailable' (nothing read yet).
// A result, good or failed, is kept for balancesCacheMs, and requests during
// a read share it, so FinTekkers sees at most one read per period.
function balancesView(ctx) {
  const c = ctx.balances;
  const current = () => {
    if (!c.failed) return { status: 'live', ...c.last };
    return c.last ? { status: 'stale', ...c.last } : { status: 'unavailable' };
  };
  if (!c.inFlight && (c.last || c.failed) && ctx.now() < c.until) return Promise.resolve(current());
  if (!c.inFlight) {
    c.inFlight = withTimeout(readBalances(ctx, giftPage), ctx.balancesTimeoutMs)
      .then((body) => {
        c.last = { body, readAt: new Date(ctx.now()).toISOString() };
        c.failed = false;
      }, (err) => {
        console.error(`Balances read-back failed: ${err.code ?? 'error'}`);
        c.failed = true;
      })
      .finally(() => {
        c.until = ctx.now() + ctx.balancesCacheMs;
        c.inFlight = null;
      });
  }
  return c.inFlight.then(current);
}

// The demo page's and revenue's balances, as read back from FinTekkers: never
// totals worked out from the store. 503 with a fixed message when bookings are
// off or nothing could be read yet; the upstream error is never sent.
async function getBalances(url, req, ctx) {
  const slug = url.searchParams.get('page') ?? giftPage.slug;
  if (slug !== giftPage.slug) return fail(404, 'not_found', 'We could not find that gift page.');
  if (!ctx.ledger) return fail(503, 'ledger_unavailable', UNAVAILABLE_BALANCES);
  const view = await balancesView(ctx);
  if (view.status === 'unavailable') return fail(503, 'ledger_unavailable', UNAVAILABLE_BALANCES);
  return { status: 200, body: { ...view.body, status: view.status, readAt: view.readAt } };
}

// Routes: path -> { METHOD: handler }. A handler takes (url, req, ctx, ...params)
// and returns { status, body, headers? }.
const ROUTES = {
  '/api/quote': { GET: getQuote },
  '/api/gifts': { GET: getGifts },
  '/api/payments': { POST: postPayment },
  '/api/pages': { POST: postPage },
  '/api/balances': { GET: getBalances },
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
// Bookings: fintekkers is a client (tests pass one for their mock broker) or
// null for bookings off; left out, the client is made from the tenant secret
// (none without the key, or with GIFTGROVE_BOOKINGS=0). tbilCloses,
// today, balancesCacheMs and balancesTimeoutMs let tests drive the sweep and
// payout dates and the balances read-back.
export function createServer({
  storeFile = process.env.GIFTGROVE_STORE || DEFAULT_STORE_FILE,
  feeConfigFile,
  bus = createBus(),
  allowedOrigins = parseOrigins(process.env.ALLOWED_ORIGIN),
  trustProxy = process.env.TRUST_PROXY === '1',
  now = Date.now,
  fintekkers,
  bookingIntervalMs = 10000,
  tbilCloses,
  today = () => new Date().toISOString().slice(0, 10),
  balancesCacheMs = 30000,
  balancesTimeoutMs = 3000,
} = {}) {
  const ownClient = fintekkers === undefined;
  const ledger = ownClient ? (process.env.GIFTGROVE_BOOKINGS === '0' ? null : createFintekkersClient()) : fintekkers;
  const store = createStore(storeFile);
  const pageFor = (slug) => (slug === giftPage.slug ? giftPage : store.findPage(slug) ?? null);
  const ctx = {
    store,
    bus,
    feeBps: loadFeeBps(feeConfigFile),
    allowedOrigins,
    trustProxy,
    limiter: createLimiter({ now }),
    ledger,
    pageFor,
    closes: tbilCloses ? closesMap(tbilCloses) : loadTbilCloses(),
    today,
    now,
    balancesCacheMs,
    balancesTimeoutMs,
    balances: { last: null, failed: false, until: 0, inFlight: null },
  };
  // Saving comes first, before any other payment.succeeded listener; the
  // booking jobs are queued after it.
  registerSavePayment(bus, store);
  registerQueueBookings(bus, store, { pageFor });
  const worker = createWorker({
    store,
    client: ledger,
    closes: ctx.closes,
    pages: () => [giftPage, ...store.listPages()],
    seed: { page: giftPage, gifts: seedGifts },
    pageFor,
    now,
    today,
    intervalMs: bookingIntervalMs,
  });
  worker.start();
  const server = http.createServer((req, res) => {
    handle(req, res, ctx).catch((err) => {
      console.error('Request failed:', err.message);
      if (!res.headersSent) send(req, res, 500, null, { error: 'server_error' });
      else res.end();
    });
  });
  server.bookings = { enabled: worker.enabled, drain: worker.drain };
  server.on('close', () => {
    worker.stop();
    if (ownClient && ledger) ledger.close();
  });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => console.log(`Gift grove API on port ${port}`));
}
