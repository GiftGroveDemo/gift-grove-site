// The Gift grove API: JSON only, for the static site on GitHub Pages. Paid
// test gifts are kept in the API's own store (src/store.js) and booked into
// FinTekkers by the booking worker (src/handlers/). Organisers sign in with a
// Google ID token (src/auth.js), whose key set is the API's one other outside
// call. The pages themselves are built into docs/ by build.js.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  giftPage, giftList, paidGift, publicGift, feeRevenue, isSlug, gifts as seedGifts,
} from './src/data.js';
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
import { OCCASIONS, MAX_WHO, MAX_NOTE } from './src/pages/start.js';
import { parseOrigins, isAllowedOrigin, corsHeaders } from './src/cors.js';
import { createLimiter, clientKey } from './src/rateLimit.js';
import {
  createVerifier, parseAdminEmails, newSessionToken, hashToken, bearer, AuthError, GOOGLE_KEYS_URL, SESSION_MS,
} from './src/auth.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 8 * 1024;
const DEFAULT_STORE_FILE = path.join(ROOT, 'data', 'store.json');
const KEY_RE = /^[A-Za-z0-9-]{8,64}$/;
const PAYMENT_PATH_RE = /^\/api\/payments\/([A-Za-z0-9_-]{1,80})$/;
// The slug in these two is checked with isSlug() by the handler.
const PAGE_PATH_RE = /^\/api\/pages\/([^/]{1,80})$/;
const DASHBOARD_PATH_RE = /^\/api\/pages\/([^/]{1,80})\/dashboard$/;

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
const SIGNIN_REQUIRED = 'Please sign in with Google first.';
const DASHBOARD_SIGNIN = 'Log in to see this dashboard.';
const PAGE_NOT_FOUND = 'We could not find that gift page.';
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

// The stored gift page for a slug from the request, or null: the slug must
// pass isSlug() and name the demo page or a created one. Never a fallback.
const findGiftPage = (ctx, slug) => (isSlug(slug) ? ctx.pageFor(slug) : null);

// A created page belongs to the organiser whose Google sub it was created with.
const ownsPage = (page, organiser) => typeof page.ownerSub === 'string' && page.ownerSub === organiser.sub;

// A page's gifts (?page=<slug>; the demo page without it): its payments in
// this API's store, after the seed gifts for the demo page. Public, like the
// messages on the page, so never a gift's fee or card processing.
function getGifts(url, req, ctx) {
  const page = findGiftPage(ctx, url.searchParams.get('page') ?? giftPage.slug);
  if (!page) return fail(404, 'not_found', PAGE_NOT_FOUND);
  return {
    status: 200,
    body: { pageId: page.slug, feeBps: ctx.feeBps, gifts: giftList(ctx.store.listPayments(page.slug), page).map(publicGift) },
  };
}

function getPayment(url, req, ctx, id) {
  const p = ctx.store.findPayment(id);
  if (!p) return fail(404, 'not_found', 'We could not find that gift.');
  return { status: 200, body: { payment: publicPayment(p) } };
}

// The checks every JSON POST runs, in this order: the rate limit first, so a
// limited request is never read; then origin, JSON type, size and parsing.
// Resolves to { body } (a plain object) or { error } (a response).
async function readJSONPost(req, ctx, words, limiter = ctx.limiter) {
  const limit = limiter.hit(clientKey(req, ctx.trustProxy));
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

// Pay: the mock test-mode checkout, for the gift page named in `page` (the
// demo page without it). Its bookings go to that stored page's portfolio,
// never to one named in the body. Everything after the body is read runs
// synchronously, so two requests with the same key cannot both pass the
// duplicate check. The card number is never stored, logged or echoed.
async function postPayment(url, req, ctx) {
  const read = await readJSONPost(req, ctx, { one: 'payment', plural: 'payments', title: 'Payments' });
  if (read.error) return read.error;
  const { body } = read;
  const field = (name) => (Object.hasOwn(body, name) ? body[name] : undefined);
  // Only a body with no page at all is for the demo page (its built Give page sends none).
  const page = findGiftPage(ctx, field('page') === undefined ? giftPage.slug : field('page'));
  if (!page) return fail(404, 'not_found', PAGE_NOT_FOUND);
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

  const prior = ctx.store.findPaymentByKey(page.slug, key);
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
    pageId: page.slug,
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

// Start: a signed-in organiser creates a gift page, which belongs to them, and
// queues its one FinTekkers portfolio. The owner is the session's Google sub,
// never anything in the body. A repeat of the same idempotencyKey by the same
// owner gives the same page back (200), never a second one. The page then
// takes gifts on its own Give screen, and its sweep and payout run on its
// date and payout date (the booking worker plans every stored page).
async function postPage(url, req, ctx) {
  const read = await readJSONPost(req, ctx, { one: 'gift page', plural: 'gift pages', title: 'Gift pages' });
  if (read.error) return read.error;
  const organiser = sessionOf(req, ctx);
  if (!organiser) return fail(401, 'signin_required', SIGNIN_REQUIRED);
  const field = (name) => (Object.hasOwn(read.body, name) ? read.body[name] : undefined);
  const who = typeof field('who') === 'string' ? field('who').trim() : '';
  const note = field('note') ?? '';
  const fields = {
    who,
    occasion: field('occasion'),
    date: field('date'),
    goalCents: field('goalCents'),
    payoutDate: field('payoutDate'),
    note: typeof note === 'string' ? note.trim() : note,
  };
  const key = field('idempotencyKey');
  const slug = who.length <= MAX_WHO && isIsoDate(fields.date) ? pageSlug(who, fields.date) : null;
  if (!slug || !OCCASIONS.includes(fields.occasion) || !isIsoDate(fields.payoutDate) || fields.payoutDate <= fields.date ||
      !Number.isSafeInteger(fields.goalCents) || fields.goalCents < MIN_GOAL_CENTS || fields.goalCents > MAX_GOAL_CENTS ||
      typeof fields.note !== 'string' || fields.note.length > MAX_NOTE) {
    return fail(400, 'invalid_page', `Please give a name, an occasion, a date, a goal of $25 or more, a later payout date and a note of up to ${MAX_NOTE} characters.`);
  }
  if (typeof key !== 'string' || !KEY_RE.test(key)) return fail(400, 'invalid_key', 'That gift page reference is not valid.');

  const prior = ctx.store.findPageByKey(key);
  if (prior) {
    if (prior.ownerSub !== organiser.sub || Object.keys(fields).some((k) => prior[k] !== fields[k])) {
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
    ownerSub: organiser.sub,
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

// --- Organiser sessions -----------------------------------------------------

// The signed-in organiser for a request, from its Bearer token only:
// { sub, email, name, tokenHash } or null (no token, an unknown one or an
// expired one). Expired sessions are left for addSession() to clear.
function sessionOf(req, ctx) {
  const token = bearer(req);
  if (!token) return null;
  const s = ctx.store.findSession(hashToken(token));
  if (!s || !(Date.parse(s.expiresAt) > ctx.now())) return null;
  return { sub: s.sub, email: s.email, name: s.name, tokenHash: s.tokenHash };
}

// Worked out on every request from the verified email, so a change to
// GIFTGROVE_ADMIN_EMAILS takes effect at once.
const isAdmin = (organiser, ctx) => ctx.adminEmails.has(organiser.email.toLowerCase());
const userOf = (organiser, ctx) => ({ email: organiser.email, name: organiser.name, admin: isAdmin(organiser, ctx) });

// Sign in: the browser sends Google's ID token once; the API checks it and
// gives back its own session token. Every refused token gets the same answer.
async function postSession(url, req, ctx) {
  const read = await readJSONPost(req, ctx, { one: 'sign-in', plural: 'sign-ins', title: 'Sign-ins' }, ctx.signinLimiter);
  if (read.error) return read.error;
  if (!ctx.verifier) return fail(503, 'signin_not_configured', 'Sign-in is not set up yet.');
  let id;
  try {
    id = await ctx.verifier.verify(Object.hasOwn(read.body, 'credential') ? read.body.credential : undefined);
  } catch (err) {
    if (err instanceof AuthError && err.code === 'keys_unavailable') {
      console.error('Sign-in failed: keys_unavailable');
      return fail(503, 'signin_unavailable', 'Sign-in with Google is unavailable right now. Please try again.');
    }
    return fail(401, 'signin_refused', 'We could not sign you in with Google.');
  }
  const { token, tokenHash } = newSessionToken();
  const t = ctx.now();
  const expiresAt = new Date(t + SESSION_MS).toISOString();
  ctx.store.addSession({
    tokenHash, sub: id.sub, email: id.email, name: id.name, createdAt: new Date(t).toISOString(), expiresAt,
  }, t);
  return { status: 201, body: { token, expiresAt, user: userOf(id, ctx) } };
}

// Log out: the session ends on the API, not only in the browser.
function deleteSession(url, req, ctx) {
  req.resume();
  const organiser = sessionOf(req, ctx);
  if (!organiser) return fail(401, 'signin_required', SIGNIN_REQUIRED);
  ctx.store.deleteSession(organiser.tokenHash);
  return { status: 204 };
}

function getMe(url, req, ctx) {
  const organiser = sessionOf(req, ctx);
  if (!organiser) return fail(401, 'signin_required', SIGNIN_REQUIRED);
  return { status: 200, body: { user: userOf(organiser, ctx) } };
}

// My gift pages: the organiser's own pages, newest first.
function getMyPages(url, req, ctx) {
  const organiser = sessionOf(req, ctx);
  if (!organiser) return fail(401, 'signin_required', SIGNIN_REQUIRED);
  const pages = ctx.store.listPagesBy(organiser.sub)
    .map((p) => ({ ...publicPage(p, ctx), createdAt: p.createdAt }))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  return { status: 200, body: { pages } };
}

// A gift page's public details: open to everyone, and never its owner.
// isOwner only says whether the caller's own session owns it (always false
// for the demo page), so the page can show its organiser the dashboard link.
function getPublicPage(url, req, ctx, slug) {
  const page = findGiftPage(ctx, slug);
  if (!page) return fail(404, 'not_found', PAGE_NOT_FOUND);
  const organiser = page === giftPage ? null : sessionOf(req, ctx);
  return {
    status: 200,
    body: {
      page: {
        slug: page.slug,
        title: page.title,
        child: page.child,
        occasion: page.occasion,
        date: page.date,
        note: typeof page.note === 'string' ? page.note : '',
        goalCents: page.goalCents,
        payoutDate: page.payoutDate,
        example: page === giftPage,
        isOwner: organiser !== null && ownsPage(page, organiser),
      },
    },
  };
}

// A dashboard opens only for its page's owner. The demo page's is the one
// exception, open to everyone, and it is checked first: a missing, stale or
// made-up token never locks it. Then 401 before 404, so a logged-out caller
// cannot probe which pages exist.
function getDashboard(url, req, ctx, slug) {
  const body = (page, payments, example) => ({
    page: {
      ...publicPage(page, ctx), goalCents: page.goalCents, payoutDate: page.payoutDate,
    },
    gifts: payments.map(publicGift),
    example,
  });
  if (!isSlug(slug)) return fail(404, 'not_found', PAGE_NOT_FOUND);
  if (slug === giftPage.slug) {
    return { status: 200, body: body(giftPage, giftList(ctx.store.listPayments(giftPage.slug)), true) };
  }
  const organiser = sessionOf(req, ctx);
  if (!organiser) return fail(401, 'signin_required', DASHBOARD_SIGNIN);
  const page = ctx.store.findPage(slug);
  if (!page) return fail(404, 'not_found', PAGE_NOT_FOUND);
  if (!ownsPage(page, organiser)) return fail(403, 'not_owner', DASHBOARD_SIGNIN);
  return { status: 200, body: body(page, ctx.store.listPayments(slug).map(paidGift), false) };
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

// A page's balances: 'live' (the last read worked), 'stale' (it failed, so
// the last good read with its readAt) or 'unavailable' (nothing read yet).
// Each page has its own entry. A result, good or failed, is kept for
// balancesCacheMs, and requests during a read share it, so FinTekkers sees at
// most one read per page per period. Only stored pages get an entry.
function balancesView(ctx, page) {
  let c = ctx.balances.get(page.slug);
  if (!c) {
    c = { last: null, failed: false, until: 0, inFlight: null };
    ctx.balances.set(page.slug, c);
  }
  const current = () => {
    if (!c.failed) return { status: 'live', ...c.last };
    return c.last ? { status: 'stale', ...c.last } : { status: 'unavailable' };
  };
  if (!c.inFlight && (c.last || c.failed) && ctx.now() < c.until) return Promise.resolve(current());
  if (!c.inFlight) {
    c.inFlight = withTimeout(readBalances(ctx, page), ctx.balancesTimeoutMs)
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

// A page's balances (?page=<slug>; the demo page without it), as read back
// from its own FinTekkers portfolio: never totals worked out from the store,
// and never the revenue (that is GET /api/admin/fees). The demo page's are
// open to everyone; a created page's only to its owner (401 signed out, 403
// for anyone else). 503 with a fixed message when bookings are off or nothing
// could be read yet; the upstream error is never sent.
async function getBalances(url, req, ctx) {
  const page = findGiftPage(ctx, url.searchParams.get('page') ?? giftPage.slug);
  if (!page) return fail(404, 'not_found', PAGE_NOT_FOUND);
  if (page !== giftPage) {
    const organiser = sessionOf(req, ctx);
    if (!organiser) return fail(401, 'signin_required', DASHBOARD_SIGNIN);
    if (!ownsPage(page, organiser)) return fail(403, 'not_owner', DASHBOARD_SIGNIN);
  }
  if (!ctx.ledger) return fail(503, 'ledger_unavailable', UNAVAILABLE_BALANCES);
  const view = await balancesView(ctx, page);
  if (view.status === 'unavailable') return fail(503, 'ledger_unavailable', UNAVAILABLE_BALANCES);
  const { revenue, ...body } = view.body;
  return { status: 200, body: { ...body, status: view.status, readAt: view.readAt } };
}

// Fee revenue, for admins only: verified emails listed in GIFTGROVE_ADMIN_EMAILS.
// fees is worked out from every page's gifts in the store (the demo page's
// seed gifts too), one row per page; ledger is the "Gift grove revenue"
// portfolio as read back from FinTekkers ({ booked, pending, revenue?, status,
// readAt }), or null when it cannot be read.
async function getAdminFees(url, req, ctx) {
  const organiser = sessionOf(req, ctx);
  if (!organiser) return fail(401, 'signin_required', SIGNIN_REQUIRED);
  if (!isAdmin(organiser, ctx)) return fail(403, 'admins_only', 'Admins only.');
  const pages = [giftPage, ...ctx.store.listPages()];
  const fees = feeRevenue(pages.map((page) => ({ page, gifts: giftList(ctx.store.listPayments(page.slug), page) })));
  let ledger = null;
  if (ctx.ledger) {
    const view = await balancesView(ctx, giftPage);
    if (view.status !== 'unavailable') {
      const { page, close, ...rest } = view.body;
      ledger = { ...rest, status: view.status, readAt: view.readAt };
    }
  }
  return { status: 200, body: { feeBps: ctx.feeBps, fees, ledger } };
}

// Routes: path -> { METHOD: handler }. A handler takes (url, req, ctx, ...params)
// and returns { status, body, headers? }.
const ROUTES = {
  '/api/quote': { GET: getQuote },
  '/api/gifts': { GET: getGifts },
  '/api/payments': { POST: postPayment },
  '/api/pages': { POST: postPage },
  '/api/balances': { GET: getBalances },
  '/api/session': { POST: postSession, DELETE: deleteSession },
  '/api/me': { GET: getMe },
  '/api/my/pages': { GET: getMyPages },
  '/api/admin/fees': { GET: getAdminFees },
};

// Routes with one path parameter: pattern -> { METHOD: handler }.
const PARAM_ROUTES = [
  [PAYMENT_PATH_RE, { GET: getPayment }],
  [PAGE_PATH_RE, { GET: getPublicPage }],
  [DASHBOARD_PATH_RE, { GET: getDashboard }],
];

function route(pathname) {
  if (Object.hasOwn(ROUTES, pathname)) return { methods: ROUTES[pathname], params: [] };
  for (const [re, methods] of PARAM_ROUTES) {
    const m = re.exec(pathname);
    if (m) return { methods, params: [m[1]] };
  }
  return null;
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
      'Access-Control-Allow-Methods': 'GET, POST, DELETE',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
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
// payout dates and the balances read-back. Sign-in: googleClientId ('' = off,
// sign-in answers 503), adminEmails (a Set), and googleKeysUrl and fetchFn so
// tests serve their own key set.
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
  googleClientId = process.env.GIFTGROVE_GOOGLE_CLIENT_ID ?? '',
  adminEmails = parseAdminEmails(process.env.GIFTGROVE_ADMIN_EMAILS ?? ''),
  googleKeysUrl = GOOGLE_KEYS_URL,
  fetchFn = fetch,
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
    signinLimiter: createLimiter({ limit: 10, now }),
    verifier: googleClientId ? createVerifier({ clientId: googleClientId, keysUrl: googleKeysUrl, now, fetchFn }) : null,
    adminEmails,
    ledger,
    pageFor,
    closes: tbilCloses ? closesMap(tbilCloses) : loadTbilCloses(),
    today,
    now,
    balancesCacheMs,
    balancesTimeoutMs,
    balances: new Map(),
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
