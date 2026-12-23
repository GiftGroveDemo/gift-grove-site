// The browser's link to the Gift grove API, and the pure steps around it, so
// tests can run them without a DOM. This is the only module that makes
// requests; public/app.js only connects these functions to the page.
//
// An empty API base means no API is configured: nothing here makes a request,
// and the pages keep their demo data with Pay unavailable.
import { PILLS_CENTS, MAX_GIFT_CENTS, isFeeBps } from './fees.js';
import {
  regionsHTML, balanceRegionsHTML, ownerDashboardHTML, signInNeededHTML, adminFeesHTML, adminsOnlyHTML,
  UNAVAILABLE, PAGES_UNAVAILABLE,
} from './regions.js';
import { giftPage, isSlug } from './data.js';

const TIMEOUT_MS = 5000;

// The API base the build wrote into <meta name="giftgrove-api">.
export function apiBase(doc) {
  return doc.querySelector('meta[name="giftgrove-api"]')?.getAttribute('content') ?? '';
}

// The Google client ID the build wrote into <meta name="giftgrove-google-client"> ('' = not set up).
export function googleClientId(doc) {
  return doc.querySelector('meta[name="giftgrove-google-client"]')?.getAttribute('content') ?? '';
}

const isText = (v) => typeof v === 'string';
const isCents = (v) => Number.isSafeInteger(v) && v >= 0 && v <= MAX_GIFT_CENTS;

function isGift(g) {
  return g !== null && typeof g === 'object' && isText(g.name) && isText(g.message) && isCents(g.amountCents);
}

// The organiser's session token goes only in this request header, never in a URL.
const authHeaders = (token) => (isText(token) && token ? { Authorization: `Bearer ${token}` } : {});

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

// A gift page's gifts from GET /api/gifts?page=<slug>: { gifts, feeBps }, or
// null when there is no API base, the API cannot be reached or it answers
// with anything else (a 404 for an unknown page too).
export async function loadLive(base, fetchFn = fetch, slug = giftPage.slug) {
  if (!base || !isSlug(slug)) return null;
  try {
    const { res, body } = await getJSON(fetchFn, `${base}/api/gifts?page=${encodeURIComponent(slug)}`);
    if (!res.ok || !body || !Array.isArray(body.gifts) || !body.gifts.every(isGift) || !isFeeBps(body.feeBps)) return null;
    return { gifts: body.gifts, feeBps: body.feeBps };
  } catch {
    return null;
  }
}

// The Give form's fields -> the POST /api/payments body. Takes FormData or
// [name, value] pairs; other fields are dropped. `page` is there only on a
// created page's Give screen (the demo page's form has no page field).
export function paymentFields(entries) {
  const form = new Map(entries);
  const field = (name) => (isText(form.get(name)) ? form.get(name) : '');
  return {
    ...(form.has('page') ? { page: field('page') } : {}),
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

// Where Pay goes after a saved payment: its own page's thank-you screen.
// siteRoot is the site's root URL.
export function thanksUrl(payment, siteRoot) {
  const demo = payment.pageId === undefined || payment.pageId === giftPage.slug;
  const url = new URL(demo ? `g/${giftPage.slug}/thanks/` : 'g/thanks/', siteRoot);
  if (!demo) url.searchParams.set('p', payment.pageId);
  url.searchParams.set('payment', payment.id);
  return url.href;
}

// Where Start goes once a page is created: the new page, with its
// "Your gift page is ready" panel.
export function createdPageUrl(page, siteRoot) {
  const url = new URL('g/', siteRoot);
  url.searchParams.set('p', page.slug);
  url.searchParams.set('created', '1');
  return url.href;
}

// The gift page a shared screen is for: ?p=<slug> (or GGS-18's dashboard
// links, ?page=<slug>), or null when it is missing or not a slug.
export function slugFromQuery(search) {
  const q = new URLSearchParams(search);
  const slug = q.get('p') ?? q.get('page');
  return isSlug(slug) ? slug : null;
}

// Live data -> the HTML for every [data-region] on the pages, for the page
// the gifts are for (the demo page by default).
export function liveRegions(live, page = giftPage) {
  return regionsHTML(live.gifts, page);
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
  return b.booked === true && p !== null && typeof p === 'object' &&
    isText(p.portfolio) && isInt(p.giftedCents) && isInt(p.cashCents) && isDecimal(p.tbilUnits) &&
    isIntOrNull(p.tbilValueCents) && isIntOrNull(p.totalCents) &&
    (b.close === null || (b.close && isIsoDate(b.close.date) && isDecimal(b.close.close)));
}

// GET /api/balances: the page's balances as read back from
// FinTekkers ({ booked: false, pending } before the portfolio exists), with
// status 'live' or 'stale' and the readAt of the figures, or null when there
// is no API base, the API cannot be reached or it says unavailable (or, for a
// created page, that the token is not its owner's).
export async function loadBalances(base, page = giftPage.slug, fetchFn = fetch, token = '') {
  if (!base) return null;
  try {
    const { res, body } = await getJSON(fetchFn, `${base}/api/balances?page=${encodeURIComponent(page)}`, { headers: authHeaders(token) });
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
// balances. regions: { holdings, 'value-today' } elements.
export async function renderBalances(regions, base, page = giftPage.slug, fetchFn = fetch, token = '') {
  const balances = await loadBalances(base, page, fetchFn, token);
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
    note: field('note'),
    idempotencyKey: field('idempotency_key'),
  };
}

function isCreatedPage(p) {
  return p !== null && typeof p === 'object' && isText(p.slug) && isText(p.title) && isText(p.portfolio);
}

// POST /api/pages for the signed-in organiser (token is their session):
// { ok: true, page } or { ok: false, status, message }.
// status 0 means the API could not be reached (or there is none).
export async function createPage(base, fields, fetchFn = fetch, token = '') {
  const unavailable = { ok: false, status: 0, message: PAGES_UNAVAILABLE };
  if (!base) return unavailable;
  try {
    const { res, body } = await getJSON(fetchFn, `${base}/api/pages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
      body: JSON.stringify(fields),
    });
    if (res.ok && body && isCreatedPage(body.page)) return { ok: true, page: body.page };
    const message = body && isText(body.message) ? body.message : 'Something went wrong. Please try again.';
    return { ok: false, status: res.status, message };
  } catch {
    return unavailable;
  }
}

const SIGNIN_UNAVAILABLE = 'Sign-in is unavailable right now.';

function isUser(u) {
  return u !== null && typeof u === 'object' && isText(u.email) && isText(u.name) && typeof u.admin === 'boolean';
}

// POST /api/session with Google's ID token, sent once:
// { ok: true, token, expiresAt, user } or { ok: false, status, message }.
export async function signIn(base, credential, fetchFn = fetch) {
  const unavailable = { ok: false, status: 0, message: SIGNIN_UNAVAILABLE };
  if (!base || !isText(credential)) return unavailable;
  try {
    const { res, body } = await getJSON(fetchFn, `${base}/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential }),
    });
    if (res.ok && body && isText(body.token) && isReadAt(body.expiresAt) && isUser(body.user)) {
      return { ok: true, token: body.token, expiresAt: body.expiresAt, user: body.user };
    }
    const message = body && isText(body.message) ? body.message : 'Something went wrong. Please try again.';
    return { ok: false, status: res.status, message };
  } catch {
    return unavailable;
  }
}

// DELETE /api/session: ends the session on the API. true when it did (or it
// had already ended), false when the API could not be reached.
export async function signOut(base, token, fetchFn = fetch) {
  if (!base || !token) return true;
  try {
    const { res } = await getJSON(fetchFn, `${base}/api/session`, { method: 'DELETE', headers: authHeaders(token) });
    return res.ok || res.status === 401;
  } catch {
    return false;
  }
}

// An authenticated GET: { ok: true, body } or { ok: false, status } (0 = no answer).
async function getAuthed(base, path, token, fetchFn) {
  if (!base) return { ok: false, status: 0 };
  try {
    const { res, body } = await getJSON(fetchFn, `${base}${path}`, { headers: authHeaders(token) });
    return res.ok && body !== null && typeof body === 'object' ? { ok: true, body } : { ok: false, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

// GET /api/me: the signed-in user, or null.
export async function loadMe(base, token, fetchFn = fetch) {
  if (!token) return null;
  const r = await getAuthed(base, '/api/me', token, fetchFn);
  return r.ok && isUser(r.body.user) ? r.body.user : null;
}

function isListedPage(p) {
  return isCreatedPage(p) && isText(p.booking);
}

// GET /api/my/pages: { ok: true, pages } or { ok: false, status }.
export async function loadMyPages(base, token, fetchFn = fetch) {
  const r = await getAuthed(base, '/api/my/pages', token, fetchFn);
  if (!r.ok) return r;
  return Array.isArray(r.body.pages) && r.body.pages.every(isListedPage) ? { ok: true, pages: r.body.pages } : { ok: false, status: 0 };
}

function isDashboard(b) {
  const p = b.page;
  return p !== null && typeof p === 'object' && isCreatedPage(p) && isInt(p.goalCents) && isIsoDate(p.payoutDate) &&
    Array.isArray(b.gifts) && b.gifts.every(isGift) && typeof b.example === 'boolean';
}

// GET /api/pages/:slug/dashboard: { ok: true, body } or { ok: false, status }.
// The demo page's answers with no token; any other only for its owner.
export async function loadDashboard(base, slug, token, fetchFn = fetch) {
  if (!isSlug(slug)) return { ok: false, status: 404 };
  const r = await getAuthed(base, `/api/pages/${slug}/dashboard`, token, fetchFn);
  if (!r.ok) return r;
  return isDashboard(r.body) ? r : { ok: false, status: 0 };
}

function isPublicPage(p) {
  return p !== null && typeof p === 'object' && isSlug(p.slug) && isText(p.title) && isText(p.child) && isText(p.occasion) &&
    isIsoDate(p.date) && isText(p.note) && isInt(p.goalCents) && p.goalCents > 0 && isIsoDate(p.payoutDate) &&
    typeof p.example === 'boolean' && typeof p.isOwner === 'boolean';
}

// GET /api/pages/:slug, with the organiser's token when there is one (so
// isOwner can be true): { ok: true, page } or { ok: false, status }, where
// 404 is no such page (or not a slug) and 0 no API or no answer.
export async function loadPage(base, slug, token = '', fetchFn = fetch) {
  if (!isSlug(slug)) return { ok: false, status: 404 };
  const r = await getAuthed(base, `/api/pages/${slug}`, token, fetchFn);
  if (!r.ok) return r.status === 404 ? r : { ok: false, status: 0 };
  return isPublicPage(r.body.page) && r.body.page.slug === slug ? { ok: true, page: r.body.page } : { ok: false, status: 0 };
}

// A dashboard answer -> its HTML: the dashboard for the owner, and
// "Log in to see this dashboard" for anyone else (401 or 403 alike).
export function dashboardView(result) {
  return result.ok ? ownerDashboardHTML(result.body) : signInNeededHTML();
}

function isAdminFees(b) {
  const f = b.fees;
  const l = b.ledger;
  const ledgerOk = l === null || (l !== null && typeof l === 'object' && isInt(l.pending) &&
    (l.status === 'live' || l.status === 'stale') && isReadAt(l.readAt) &&
    (l.booked === false || (l.booked === true && l.revenue !== null && typeof l.revenue === 'object' &&
      isText(l.revenue.portfolio) && isInt(l.revenue.feeCents) && isInt(l.revenue.interestCents) && isInt(l.revenue.totalCents))));
  return isFeeBps(b.feeBps) && f !== null && typeof f === 'object' && isInt(f.feeCents) && isInt(f.processingCents) &&
    isInt(f.pages) && Array.isArray(f.rows) && ledgerOk;
}

// GET /api/admin/fees: { ok: true, body } or { ok: false, status }.
export async function loadAdminFees(base, token, fetchFn = fetch) {
  const r = await getAuthed(base, '/api/admin/fees', token, fetchFn);
  if (!r.ok) return r;
  return isAdminFees(r.body) ? r : { ok: false, status: 0 };
}

// An admin fees answer -> its HTML: the figures for an admin, "Admins only" otherwise.
export function adminFeesView(result) {
  return result.ok ? adminFeesHTML(result.body) : adminsOnlyHTML();
}
