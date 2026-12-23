// The shared screens of created gift pages: /g/?p=<slug>, /g/give/?p=<slug>,
// /g/thanks/?p=<slug>&payment=<id> and /dashboard/?p=<slug>. Each is one
// built file for every page (the demo page keeps its own), marked
// [data-shell]; wireShell() reads the slug from the address, loads the page
// from the API and fills the screen in. public/app.js only calls it, so tests
// can run it against a stand-in document.
//
// Nothing else is asked for until the page itself has loaded: a missing or
// bad slug makes no request at all, and an unknown one stops at its 404, so a
// screen can never show the demo page's gifts or balances instead. The
// organiser's own text goes in with textContent only; HTML comes only from
// the escaping region functions.
import { formatDate, pageUrl } from './layout.js';
import { formatWhole } from './fees.js';
import { summaryHTML } from './summary.js';
import { pageStatusHTML, thanksHTML } from './regions.js';
import {
  slugFromQuery, loadPage, loadLive, liveRegions, payState, loadPayment, loadDashboard, dashboardView,
  renderBalances, balanceElements,
} from './live.js';

// [data-page-field] slot name -> its text.
const FIELDS = {
  title: (p) => p.title,
  child: (p) => p.child,
  occasion: (p) => p.occasion,
  date: (p) => formatDate(p.date),
  note: (p) => p.note,
  goal: (p) => formatWhole(p.goalCents),
};

// [data-page-link] screen name -> its address.
const LINKS = { page: '', give: 'give', dashboard: 'dashboard' };

function fillPage(doc, page, { created }) {
  doc.title = `${page.title} · Gift grove`;
  for (const el of doc.querySelectorAll('[data-page-field]')) {
    const name = el.getAttribute('data-page-field');
    if (Object.hasOwn(FIELDS, name)) el.textContent = FIELDS[name](page);
  }
  for (const el of doc.querySelectorAll('[data-page-link]')) {
    const name = el.getAttribute('data-page-link');
    if (Object.hasOwn(LINKS, name)) el.setAttribute('href', pageUrl(page.slug, LINKS[name]));
  }
  for (const el of doc.querySelectorAll('[data-share-url]')) el.value = pageUrl(page.slug);
  // The dashboard link, and the ready panel just after Create, are for the
  // owner only; the API still refuses the dashboard to anyone else.
  for (const el of doc.querySelectorAll('[data-owner-only]')) el.hidden = !page.isOwner;
  for (const el of doc.querySelectorAll('[data-created]')) el.hidden = !(created && page.isOwner);
}

async function wireGift(doc, page, { base, request }) {
  const live = await loadLive(base, request, page.slug);
  if (!live) return;
  const html = liveRegions(live, page);
  for (const el of doc.querySelectorAll('[data-region]')) {
    const name = el.getAttribute('data-region');
    if (Object.hasOwn(html, name)) el.innerHTML = html[name];
  }
}

async function wireGive(doc, page, { base, request }) {
  const pageInput = doc.querySelector('input[name="page"]');
  if (pageInput) pageInput.value = page.slug;
  const out = doc.querySelector('[data-summary]');
  if (out) {
    out.dataset.child = page.child;
    out.innerHTML = summaryHTML(Number(out.dataset.cents), page.child, Number(out.dataset.feeBps));
  }
  const live = await loadLive(base, request, page.slug);
  const state = payState(live);
  const pay = doc.querySelector('[data-pay]');
  const status = doc.querySelector('[data-pay-status]');
  if (pay) pay.disabled = state.disabled;
  if (status) {
    status.textContent = state.text;
    status.hidden = !state.disabled;
  }
}

async function wireThanks(doc, page, { base, request, search }) {
  const payment = await loadPayment(base, new URLSearchParams(search).get('payment'), request);
  const el = doc.querySelector('[data-thanks]');
  if (el && payment && payment.pageId === page.slug) el.innerHTML = thanksHTML(payment, page);
}

// Its owner's dashboard, then its own balances. Anyone else gets "Log in to
// see this dashboard" and no gifts or balances are asked for.
async function wireDashboard(root, page, { base, token, request }) {
  const result = await loadDashboard(base, page.slug, token, request);
  root.innerHTML = dashboardView(result);
  if (result.ok) await renderBalances(balanceElements(root), base, page.slug, request, token);
  return result.ok ? null : result.status;
}

const SCREENS = { gift: wireGift, give: wireGive, thanks: wireThanks };

// Fills the [data-shell] screen on doc for the page in search (the
// document's own query by default). token is the signed-in organiser's
// session token ('' signed out); it is only ever sent as a request header.
// request is what live.js sends requests with (tests pass a stand-in; left
// out, live.js uses the browser's own).
// Resolves to { status, page? }: 200 once the page loaded, 404 for no such
// page, 0 when the API is not there, or 401/403 from the dashboard; null on a
// page that is not a shared screen.
export async function wireShell({
  doc, search = doc.location?.search ?? '', base, token = '', request,
}) {
  const root = doc.querySelector('[data-shell]');
  if (!root) return null;
  const screen = root.getAttribute('data-shell');
  const slug = slugFromQuery(search);
  const loaded = slug ? await loadPage(base, slug, token, request) : { ok: false, status: 404 };
  if (!loaded.ok) {
    root.innerHTML = pageStatusHTML(loaded.status);
    return { status: loaded.status };
  }
  const { page } = loaded;
  fillPage(doc, page, { created: new URLSearchParams(search).get('created') === '1' });
  const opts = { base, token, request, search };
  if (screen === 'dashboard') {
    const denied = await wireDashboard(root, page, opts);
    if (denied !== null) return { status: denied, page };
  } else if (Object.hasOwn(SCREENS, screen)) {
    await SCREENS[screen](doc, page, opts);
  }
  return { status: 200, page };
}
