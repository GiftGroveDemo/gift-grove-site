// The browser's link to the Gift grove API, and the pure steps around it, so
// tests can run them without a DOM. This is the only module that makes
// requests; public/app.js only connects these functions to the page.
//
// An empty API base means no API is configured: nothing here makes a request,
// and the pages keep their demo data with Pay unavailable.
import { PILLS_CENTS, MAX_GIFT_CENTS, isFeeBps } from './fees.js';
import {
  regionsHTML, balanceRegionsHTML, UNAVAILABLE, PAGES_UNAVAILABLE,
} from './regions.js';
import { giftPage } from './data.js';

const TIMEOUT_MS = 5000;

// The API base the build wrote into <meta name="giftgrove-api">.
export function apiBase(doc) {
  return doc.querySelector('meta[name="giftgrove-api"]')?.getAttribute('content') ?? '';
}

const isText = (v) => typeof v === 'string';
const isCents = (v) => Number.isSafeInteger(v) && v >= 0 && v <= MAX_GIFT_CENTS;

function isGift(g) {
  return g !== null && typeof g === 'object' && isText(g.name) && isText(g.message) && isCents(g.amountCents) &&
    (g.feeCents === undefined || isCents(g.feeCents)) && (g.processingCents === undefined || isCents(g.processingCents));
}

function isPayment(p) {
  return p !== null && typeof p === 'object' && isText(p.id) && isCents(p.giftCents) && p.giftCents > 0 &&
    isFeeBps(p.feeBps) && isText(p.guestName) && (p.last4 === null || /^\d{4}$/.test(p.last4));
}

async function getJSON(fetchFn, url, init = {}) {
  const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  let body = null;
  try {
    body = await res.json();
  } catch {
    // Not JSON: treated like no body.
  }
  return { res, body };
}

// The page's gifts from GET /api/gifts: { gifts, feeBps }, or null when there
// is no API base, the API cannot be reached or it answers with anything else.
export async function loadLive(base, fetchFn = fetch) {
  if (!base) return null;
  try {
    const { res, body } = await getJSON(fetchFn, `${base}/api/gifts`);
    if (!res.ok || !body || !Array.isArray(body.gifts) || !body.gifts.every(isGift) || !isFeeBps(body.feeBps)) return null;
    return { gifts: body.gifts, feeBps: body.feeBps };
  } catch {
    return null;
  }
}

// The Give form's fields -> the POST /api/payments body. Takes FormData or
// [name, value] pairs; other fields are dropped.
export function paymentFields(entries) {
  const form = new Map(entries);
  const field = (name) => (isText(form.get(name)) ? form.get(name) : '');
  return {
    amount: field('amount'),
    name: field('name'),
    message: field('message'),
    payWith: field('pay_with'),
    idempotencyKey: field('idempotency_key'),
  };
}

// POST /api/payments: { ok: true, payment } or { ok: false, status, message }.
// status 0 means the API could not be reached (or there is none).
export async function submitPayment(base, fields, fetchFn = fetch) {
  const unavailable = { ok: false, status: 0, message: UNAVAILABLE };
  if (!base) return unavailable;
  try {
    const { res, body } = await getJSON(fetchFn, `${base}/api/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fields),
    });
    if (res.ok && body && isPayment(body.payment)) return { ok: true, payment: body.payment };
    const message = body && isText(body.message) ? body.message : 'Something went wrong. Please try again.';
    return { ok: false, status: res.status, message };
  } catch {
    return unavailable;
  }
}

// GET /api/payments/:id: the payment, or null when there is no API base, no
// id, no such payment or no answer.
export async function loadPayment(base, id, fetchFn = fetch) {
  if (!base || !isText(id) || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) return null;
  try {
    const { res, body } = await getJSON(fetchFn, `${base}/api/payments/${encodeURIComponent(id)}`);
    return res.ok && body && isPayment(body.payment) ? body.payment : null;
  } catch {
    return null;
  }
}

// Where Pay goes after a saved payment. siteRoot is the site's root URL.
export function thanksUrl(payment, siteRoot) {
  const url = new URL(`g/${giftPage.slug}/thanks/`, siteRoot);
  url.searchParams.set('payment', payment.id);
  return url.href;
}

// Live data -> the HTML for every [data-region] on the pages.
export function liveRegions(live) {
  return regionsHTML(live.gifts);
}

// Pay is only enabled once the API has answered.
export function payState(live) {
  return live ? { disabled: false, text: '' } : { disabled: true, text: UNAVAILABLE };
}

// Give's ?amount, ?name, ?message and ?pay_with. An amount that is not one of
// the pills is dropped; app.js clamps the text to each field's maxlength.
export function prefill(search) {
  const q = new URLSearchParams(search);
  const amount = q.get('amount') ?? '';
  const isPill = /^\d{1,4}$/.test(amount) && PILLS_CENTS.includes(Number(amount) * 100);
  return {
    amount: isPill ? amount : null,
    name: q.get('name') ?? '',
    message: q.get('message') ?? '',
    payWith: q.get('pay_with'),
  };
}

const isInt = (v) => Number.isSafeInteger(v);
const isIntOrNull = (v) => v === null || isInt(v);
const isDecimal = (v) => typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v);
const isIsoDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isReadAt = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(v);

function isBalances(b) {
  if (b === null || typeof b !== 'object' || !isInt(b.pending)) return false;
  if ((b.status !== 'live' && b.status !== 'stale') || !isReadAt(b.readAt)) return false;
  if (b.booked === false) return true;
  const p = b.page;
  const r = b.revenue;
  return b.booked === true && p !== null && typeof p === 'object' && r !== null && typeof r === 'object' &&
    isText(p.portfolio) && isInt(p.giftedCents) && isInt(p.cashCents) && isDecimal(p.tbilUnits) &&
    isIntOrNull(p.tbilValueCents) && isIntOrNull(p.totalCents) &&
    isText(r.portfolio) && isInt(r.feeCents) && isInt(r.interestCents) && isInt(r.totalCents) &&
    (b.close === null || (b.close && isIsoDate(b.close.date) && isDecimal(b.close.close)));
}

// GET /api/balances: the page's and revenue's balances as read back from
// FinTekkers ({ booked: false, pending } before the portfolio exists), with
// status 'live' or 'stale' and the readAt of the figures, or null when there
// is no API base, the API cannot be reached or it says unavailable.
export async function loadBalances(base, page = giftPage.slug, fetchFn = fetch) {
  if (!base) return null;
  try {
    const { res, body } = await getJSON(fetchFn, `${base}/api/balances?page=${encodeURIComponent(page)}`);
    return res.ok && isBalances(body) ? body : null;
  } catch {
    return null;
  }
}

// Every [data-balances] element on the page by its name.
export function balanceElements(doc) {
  const out = {};
  for (const el of doc.querySelectorAll('[data-balances]')) out[el.getAttribute('data-balances')] = el;
  return out;
}

// Fills the balances regions (any may be missing) with the read-back
// balances. regions: { holdings, 'value-today', 'booked-revenue' } elements.
export async function renderBalances(regions, base, page = giftPage.slug, fetchFn = fetch) {
  const balances = await loadBalances(base, page, fetchFn);
  const html = balanceRegionsHTML(balances);
  for (const [name, el] of Object.entries(regions)) {
    if (el && Object.hasOwn(html, name)) el.innerHTML = html[name];
  }
  return balances;
}

// The Start form's fields -> the POST /api/pages body. Goal is in dollars.
export function startFields(entries) {
  const form = new Map(entries);
  const field = (name) => (isText(form.get(name)) ? form.get(name) : '');
  const goal = field('goal');
  return {
    who: field('who'),
    occasion: field('occasion'),
    date: field('date'),
    goalCents: /^\d{1,6}$/.test(goal) ? Number(goal) * 100 : null,
    payoutDate: field('payout'),
    idempotencyKey: field('idempotency_key'),
  };
}

function isCreatedPage(p) {
  return p !== null && typeof p === 'object' && isText(p.slug) && isText(p.title) && isText(p.portfolio);
}

// POST /api/pages: { ok: true, page } or { ok: false, status, message }.
// status 0 means the API could not be reached (or there is none).
export async function createPage(base, fields, fetchFn = fetch) {
  const unavailable = { ok: false, status: 0, message: PAGES_UNAVAILABLE };
  if (!base) return unavailable;
  try {
    const { res, body } = await getJSON(fetchFn, `${base}/api/pages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fields),
    });
    if (res.ok && body && isCreatedPage(body.page)) return { ok: true, page: body.page };
    const message = body && isText(body.message) ? body.message : 'Something went wrong. Please try again.';
    return { ok: false, status: res.status, message };
  } catch {
    return unavailable;
  }
}
