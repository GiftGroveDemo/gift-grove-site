// Gift grove demo server. No dependencies and no external calls. Paid test
// gifts are kept in the app's own store (src/store.js), nothing else.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { page, esc } from './src/layout.js';
import { giftPage, giftList } from './src/data.js';
import { quote } from './src/fees.js';
import { loadFeeBps } from './src/config.js';
import { createStore } from './src/store.js';
import { createBus, PAYMENT_SUCCEEDED } from './src/events.js';
import { charge, TEST_CARDS } from './src/mockPayments.js';
import { register as registerSavePayment } from './src/handlers/savePayment.js';
import * as home from './src/pages/home.js';
import * as start from './src/pages/start.js';
import * as gift from './src/pages/gift.js';
import * as give from './src/pages/give.js';
import * as dashboard from './src/pages/dashboard.js';
import * as teamFees from './src/pages/team-fees.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 8 * 1024;
const DEFAULT_STORE_FILE = path.join(ROOT, 'data', 'store.json');
const KEY_RE = /^[A-Za-z0-9-]{8,64}$/;

const HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

// Fixed allow-list of static files: URL path -> file in the repo.
const STATIC = {
  '/robots.txt': 'public/robots.txt',
  '/styles.css': 'public/styles.css',
  '/app.js': 'public/app.js',
  '/fees.js': 'src/fees.js',
  '/summary.js': 'src/summary.js',
  '/html.js': 'src/html.js',
  '/img/maya.svg': 'public/img/maya.svg',
  '/img/qr-demo.svg': 'public/img/qr-demo.svg',
  '/fonts/fraunces-600.woff2': 'public/fonts/fraunces-600.woff2',
  '/fonts/plus-jakarta-sans-400.woff2': 'public/fonts/plus-jakarta-sans-400.woff2',
  '/fonts/plus-jakarta-sans-600.woff2': 'public/fonts/plus-jakarta-sans-600.woff2',
  '/fonts/plus-jakarta-sans-700.woff2': 'public/fonts/plus-jakarta-sans-700.woff2',
};

const GIFT = `/g/${giftPage.slug}`;

// The page's gifts: seed gifts plus the payments in this server's store.
const giftsOf = (ctx) => giftList(ctx.store.listPayments(giftPage.slug));

// Page routes: path -> { get, post? }. A handler takes (url, req, ctx) and
// returns HTML for a 200, or { status, html, headers }. ctx is { store, bus, feeBps }.
const PAGES = {
  '/': { get: (url, req, ctx) => home.render({ gifts: giftsOf(ctx) }) },
  '/start': {
    get: (url, req, ctx) => start.render({ bankConnected: url.searchParams.get('bank') === 'connected', feeBps: ctx.feeBps }),
  },
  [GIFT]: { get: (url, req, ctx) => gift.render({ gifts: giftsOf(ctx) }) },
  [`${GIFT}/give`]: {
    get: (url, req, ctx) =>
      give.render({
        amountCents: give.pillCents(url.searchParams.get('amount')) ?? give.DEFAULT_CENTS,
        name: (url.searchParams.get('name') ?? '').slice(0, give.MAX_NAME),
        message: (url.searchParams.get('message') ?? '').slice(0, give.MAX_MESSAGE),
        payWith: give.testCard(url.searchParams.get('pay_with')) ?? TEST_CARDS.success,
        feeBps: ctx.feeBps,
      }),
    post: postGive,
  },
  [`${GIFT}/thanks`]: { get: getThanks },
  [`/dashboard/${giftPage.slug}`]: { get: (url, req, ctx) => dashboard.render({ gifts: giftsOf(ctx) }) },
  '/team/fees': { get: (url, req, ctx) => teamFees.render({ gifts: giftsOf(ctx), feeBps: ctx.feeBps }) },
};

// JSON routes: path -> GET handler returning { status, body }.
const API = {
  '/api/quote': (url, ctx) => {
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
  },
};

function errorPage(status, title, text) {
  return {
    status,
    html: page({
      title,
      body: `<section class="card thanks"><h1>${esc(title)}</h1><p class="lede">${esc(text)}</p><p class="actions"><a class="btn btn-primary" href="/">Go to the home page</a></p></section>`,
    }),
  };
}

const thanksFor = (payment) => ({
  status: 303,
  headers: { Location: `${GIFT}/thanks?${new URLSearchParams({ payment: payment.id })}` },
  html: '',
});

function getThanks(url, req, ctx) {
  if (url.searchParams.has('payment')) {
    const p = ctx.store.findPayment(url.searchParams.get('payment'));
    if (!p || p.pageId !== giftPage.slug) return errorPage(404, 'Gift not found', 'We could not find that gift.');
    return give.renderThanks({ amountCents: p.giftCents, name: p.guestName, feeBps: p.feeBps, last4: p.last4 });
  }
  const amountCents = give.pillCents(url.searchParams.get('amount'));
  const name = url.searchParams.get('name') ?? '';
  if (amountCents === null) return errorPage(400, 'Bad request', 'That gift amount is not one of the choices.');
  if (name.length > give.MAX_NAME) return errorPage(400, 'Bad request', 'That name is too long.');
  return give.renderThanks({ amountCents, name: name.trim() });
}

// Pay: the mock test-mode checkout. Everything after the body is read runs
// synchronously, so two submits with the same key cannot both pass the
// duplicate check. The card number is never stored, logged or echoed.
async function postGive(url, req, ctx) {
  const raw = await readBody(req);
  if (raw === null) return errorPage(413, 'Too large', 'That form was too large to send.');
  const form = new URLSearchParams(raw);
  const amountCents = give.pillCents(form.get('amount'));
  const name = (form.get('name') ?? '').trim();
  const message = form.get('message') ?? '';
  // The Give page always sends a card and a key; without them it is the page's default card and a new gift.
  const cardNumber = form.get('pay_with') ?? TEST_CARDS.success;
  const key = form.get('idempotency_key') || randomUUID();
  if (amountCents === null) return errorPage(400, 'Bad request', 'Please choose one of the gift amounts.');
  if (name.length > give.MAX_NAME || message.length > give.MAX_MESSAGE) {
    return errorPage(400, 'Bad request', 'Your name or message is too long.');
  }
  if (!KEY_RE.test(key)) return errorPage(400, 'Bad request', 'That payment reference is not valid.');

  const prior = ctx.store.findPaymentByKey(giftPage.slug, key);
  if (prior) {
    if (prior.giftCents !== amountCents || prior.guestName !== name || prior.message !== message) {
      return errorPage(409, 'Already paid', 'This gift was already paid with other details. Open the Give page again to send a new gift.');
    }
    return thanksFor(prior);
  }

  const q = quote(amountCents, { feeBps: ctx.feeBps });
  const result = charge({ cardNumber });
  if (!result.ok) {
    return {
      status: result.code === 'card_declined' ? 402 : 400,
      html: give.render({
        amountCents, name, message, payWith: give.testCard(cardNumber) ?? TEST_CARDS.success,
        idempotencyKey: key, error: result.message, feeBps: ctx.feeBps,
      }),
    };
  }

  const record = Object.freeze({
    id: `gift_${randomUUID()}`,
    pageId: giftPage.slug,
    giftCents: q.giftCents,
    processingCents: q.processingCents,
    feeCents: q.feeCents,
    totalCents: q.totalCents,
    feeBps: q.feeBps,
    last4: result.last4,
    guestName: name,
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
    return errorPage(500, 'Payment not saved', 'Your test payment could not be saved. Please try again.');
  }
  return thanksFor(record);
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
  res.end(req.method === 'HEAD' ? undefined : body);
}

async function handle(req, res, ctx) {
  const url = new URL(req.url, 'http://localhost');
  const route = Object.hasOwn(PAGES, url.pathname) ? PAGES[url.pathname] : null;
  const file = Object.hasOwn(STATIC, url.pathname) ? STATIC[url.pathname] : null;
  const api = Object.hasOwn(API, url.pathname) ? API[url.pathname] : null;

  if (api) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return send(req, res, 405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }, 'Method not allowed');
    }
    const { status, body } = api(url, ctx);
    return send(req, res, status, { 'Content-Type': 'application/json; charset=utf-8' }, JSON.stringify(body));
  }

  if (file) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return send(req, res, 405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }, 'Method not allowed');
    }
    const body = await readFile(path.join(ROOT, file));
    return send(req, res, 200, { 'Content-Type': TYPES[path.extname(file)] }, body);
  }

  let result;
  if (!route) {
    result = errorPage(404, 'Page not found', 'We could not find that page.');
  } else if (req.method === 'GET' || req.method === 'HEAD') {
    result = await route.get(url, req, ctx);
  } else if (req.method === 'POST' && route.post) {
    result = await route.post(url, req, ctx);
  } else {
    const allow = route.post ? 'GET, HEAD, POST' : 'GET, HEAD';
    result = { ...errorPage(405, 'Method not allowed', 'That action is not available on this page.'), headers: { Allow: allow } };
  }
  if (typeof result === 'string') result = { status: 200, html: result };
  send(req, res, result.status, { 'Content-Type': 'text/html; charset=utf-8', ...result.headers }, result.html);
}

// Options are for tests: a temp store file, a fee config file and a bus to spy on.
export function createServer({
  storeFile = process.env.GIFTGROVE_STORE || DEFAULT_STORE_FILE,
  feeConfigFile,
  bus = createBus(),
} = {}) {
  const ctx = { store: createStore(storeFile), bus, feeBps: loadFeeBps(feeConfigFile) };
  // Saving comes first, before any other payment.succeeded listener.
  registerSavePayment(bus, ctx.store);
  return http.createServer((req, res) => {
    handle(req, res, ctx).catch((err) => {
      console.error('Request failed:', err.message);
      if (!res.headersSent) send(req, res, 500, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Something went wrong.');
      else res.end();
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => console.log(`Gift grove demo on http://localhost:${port}`));
}
