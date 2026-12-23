// The browser's link to the Gift grove API, and the pure steps around it, so
// tests can run them without a DOM. This is the only module that makes
// requests; public/app.js only connects these functions to the page.
//
// An empty API base means no API is configured: nothing here makes a request,
// and the pages keep their demo data with Pay unavailable.
import { PILLS_CENTS, MAX_GIFT_CENTS, isFeeBps } from './fees.js';
import { regionsHTML, UNAVAILABLE } from './regions.js';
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
