// The parts of the pages that show gifts. Pure string functions: the build
// renders them with the seed gifts (under a "Demo data" label), and
// public/app.js renders them again with the live gifts from the Gift grove API.
import { esc, site, formatDate, giftProgress, pageUrl } from './layout.js';
import { quote, formatUSD, formatWhole } from './fees.js';
import { summaryHTML } from './summary.js';
import { giftPage, summary } from './data.js';

// Prerendered next to seed data; app.js removes it once live gifts load.
export const DEMO_LABEL = '<p class="badge demo-data" data-demo-label>Demo data</p>';

// Next to every FinTekkers figure; it stays when the live figures load.
export const DEMO_BADGE = '<span class="badge demo-data">Demo data</span>';

export const UNAVAILABLE = 'Payments are unavailable right now.';
export const BALANCES_UNAVAILABLE = 'Booked balances are unavailable right now.';
export const NOT_YET_BOOKED = 'Not yet booked in FinTekkers.';
export const PAGES_UNAVAILABLE = 'Gift pages cannot be created right now.';
export const DASHBOARD_SIGNIN = 'Log in to see this dashboard';
export const ADMINS_ONLY = 'Admins only';
export const PAGE_NOT_FOUND = "We couldn't find that gift page";
export const PAGE_UNAVAILABLE = 'This gift page is unavailable right now.';

// Raised amount, progress bar and gift count (home sample card and gift page).
export function progressHTML(gifts, page = giftPage) {
  return giftProgress(page, summary(gifts, page.goalCents));
}

// The messages wall on the gift page.
export function wallHTML(gifts) {
  return gifts
    .map(
      (g) => `<li class="message">
      <p class="message-text">${esc(g.message)}</p>
      <p class="message-from"><span class="who">${esc(g.name)}</span> <span class="amount">gave ${formatWhole(g.amountCents)}</span></p>
    </li>`,
    )
    .join('\n    ');
}

// The Given so far card on My gift page.
export function dashboardStatsHTML(gifts) {
  const s = summary(gifts);
  return `<div class="card stat"><p class="stat-label">Given so far</p><p class="stat-value">${formatUSD(s.givenCents)}</p><p class="hint">${s.count} gifts</p></div>`;
}

// The gifts table rows on My gift page.
export function giftRowsHTML(gifts) {
  return gifts
    .map(
      (g) => `<tr><th scope="row">${esc(g.name)}</th><td class="num">${formatUSD(g.amountCents)}</td><td class="wrap-text">${esc(g.message)}</td></tr>`,
    )
    .join('\n        ');
}

// The three totals cards on Fee revenue, from GET /api/admin/fees' fees.
export function feeStatsHTML(r) {
  return `<div class="card stat"><p class="stat-label">Fee revenue</p><p class="stat-value">${formatUSD(r.feeCents)}</p></div>
  <div class="card stat"><p class="stat-label">Card processing passed through</p><p class="stat-value">${formatUSD(r.processingCents)}</p></div>
  <div class="card stat"><p class="stat-label">Gift pages</p><p class="stat-value">${r.pages}</p></div>`;
}

// The by-page rows on Fee revenue, from GET /api/admin/fees' fees.
export function feeRowsHTML(fees) {
  return fees.rows.map(
      (row) => `<tr><th scope="row"><a class="text-link" href="${pageUrl(row.slug)}">${esc(row.title)}</a></th><td class="num">${row.count}</td><td class="num">${formatUSD(row.givenCents)}</td><td class="num">${formatUSD(row.feeCents)}</td><td class="num">${formatUSD(row.processingCents)}</td></tr>`,
    )
    .join('\n        ');
}

// Start: the payout bank block, before and after Connect bank (test).
export function bankHTML(connected) {
  return connected
    ? `<p class="status status-ok" role="status">Bank connected (test). Payouts go to Test Bank ••••6789.</p>`
    : `<a class="btn btn-ghost" href="${site('/start/?bank=connected')}">Connect bank (test)</a>
      <p class="hint">Test mode: no real bank is contacted. In this demo it only marks the bank as connected.</p>`;
}

// The thank-you card for a saved payment (as GET /api/payments/:id returns it),
// on its gift page (as GET /api/pages/:slug returns it).
export function thanksHTML({ giftCents, guestName = '', feeBps, last4 = null }, page = giftPage) {
  const q = quote(giftCents, { feeBps });
  const heading = guestName ? `Thank you, ${esc(guestName)}!` : 'Thank you!';
  const paidWith = last4
    ? `Test mode: paid with the test card ending ${esc(last4)}. No real card was charged.`
    : 'Test mode: no card was charged and nothing was stored.';
  return `<section class="card thanks" aria-labelledby="thanks-title">
  <svg class="thanks-mark" viewBox="0 0 64 64" width="64" height="64" aria-hidden="true" focusable="false"><circle cx="32" cy="32" r="32" fill="#e3ebdf"/><path d="M32 50V30" stroke="#1f3d2b" stroke-width="4" stroke-linecap="round"/><path d="M32 32c-2-9-9-13-18-12 1 9 8 14 18 12z" fill="#3c6b4f"/><path d="M32 27c1-8 7-13 16-13 0 9-6 14-16 13z" fill="#1f3d2b"/></svg>
  <h1 id="thanks-title">${heading}</h1>
  <p class="lede">Your ${formatUSD(q.giftCents)} gift is on its way to ${esc(page.child)}. You paid ${formatUSD(q.totalCents)}.</p>
  ${summaryHTML(giftCents, page.child, feeBps)}
  <p class="hint">${paidWith}</p>
  <p class="actions">
    <a class="btn btn-primary" href="${pageUrl(page.slug)}">Back to ${esc(page.title)}</a>
    <a class="btn btn-ghost" href="${site('/start/')}">Start your own gift page</a>
  </p>
</section>`;
}

// Every live region by its data-region name, for one page's gift list.
export function regionsHTML(gifts, page = giftPage) {
  return {
    progress: progressHTML(gifts, page),
    wall: wallHTML(gifts),
    'dashboard-stats': dashboardStatsHTML(gifts),
    'gift-rows': giftRowsHTML(gifts),
  };
}

// The balances from GET /api/balances: null (no API, or nothing could be
// read), { booked: false } or the read-back figures, each with status 'live'
// or 'stale' (FinTekkers could not be read just now: the last read, with its
// readAt). Never totals from the site.
function balancesNote(balances) {
  if (!balances) return `<p class="status" role="status">${esc(BALANCES_UNAVAILABLE)}</p>`;
  const pending = balances.pending ? ` ${balances.pending} booking${balances.pending === 1 ? '' : 's'} still pending.` : '';
  if (!balances.booked) return `<p class="status" role="status">${esc(NOT_YET_BOOKED)}${esc(pending)}</p>${readAtHTML(balances)}`;
  return null;
}

// '2026-12-23T14:05:09.000Z' -> '23 Dec 2026, 14:05 UTC', whatever the
// browser's time zone.
export function formatReadAt(iso) {
  return `${formatDate(iso.slice(0, 10), { short: true })}, ${iso.slice(11, 16)} UTC`;
}

// Only for stale figures: when they were read.
export function readAtHTML(balances) {
  if (balances?.status !== 'stale') return '';
  return `<p class="hint read-at" role="status">FinTekkers could not be read just now. Last read ${esc(formatReadAt(balances.readAt))}.</p>`;
}

const priceHTML = (c) => (c ? `$${esc(c.close)} <span class="hint">(close ${formatDate(c.date, { short: true })})</span>` : '—');

// My gift page: where the gifts are, as booked in the page's own portfolio.
export function holdingsHTML(balances) {
  const note = balancesNote(balances);
  if (note) return note;
  const p = balances.page;
  const money = (cents) => (cents === null ? '—' : formatUSD(cents));
  return `<p class="hint">${DEMO_BADGE} Read back from FinTekkers portfolio ${esc(p.portfolio)}. Gifted ${formatUSD(p.giftedCents)}.</p>
  ${readAtHTML(balances)}
  <div class="table-wrap">
    <table>
      <thead><tr><th scope="col">Holding</th><th scope="col" class="num">Shares</th><th scope="col" class="num">Price</th><th scope="col" class="num">Value</th></tr></thead>
      <tbody>
        <tr><th scope="row">TBIL</th><td class="num">${esc(p.tbilUnits)}</td><td class="num">${priceHTML(balances.close)}</td><td class="num">${money(p.tbilValueCents)}</td></tr>
        <tr><th scope="row">Cash</th><td class="num">—</td><td class="num">—</td><td class="num">${formatUSD(p.cashCents)}</td></tr>
      </tbody>
      <tfoot><tr><th scope="row">Total</th><td></td><td></td><td class="num">${money(p.totalCents)}</td></tr></tfoot>
    </table>
  </div>`;
}

// My gift page: the Value today card, the holdings' total at the TBIL price.
export function valueTodayHTML(balances) {
  const booked = balances?.booked === true;
  const total = booked ? balances.page.totalCents : null;
  const label = `<p class="stat-label">Value today${booked ? ` ${DEMO_BADGE}` : ''}</p>`;
  if (total === null) {
    const why = !balances ? BALANCES_UNAVAILABLE : booked ? 'No TBIL price from FinTekkers yet.' : NOT_YET_BOOKED;
    return `${label}<p class="stat-value">Unavailable</p><p class="hint">${esc(why)}</p>${readAtHTML(balances)}`;
  }
  const c = balances.close;
  const at = c ? `TBIL at ${priceHTML(c)}` : 'No TBIL held';
  return `${label}<p class="stat-value">${formatUSD(total)}</p><p class="hint">${at}</p>${readAtHTML(balances)}`;
}

// Fee revenue: the "Gift grove revenue" portfolio, as booked (the ledger of
// GET /api/admin/fees, in the same shape as the balances).
export function bookedRevenueHTML(balances) {
  const note = balancesNote(balances);
  if (note) return note;
  const r = balances.revenue;
  return `<p class="hint">${DEMO_BADGE} Read back from FinTekkers portfolio ${esc(r.portfolio)}.</p>
  ${readAtHTML(balances)}
  <dl class="summary-list">
    <div><dt>Fees booked</dt><dd>${formatUSD(r.feeCents)}</dd></div>
    <div><dt>TBIL interest booked</dt><dd>${formatUSD(r.interestCents)}</dd></div>
    <div class="summary-total"><dt>Revenue balance</dt><dd>${formatUSD(r.totalCents)}</dd></div>
  </dl>`;
}

// Every balances region by its data-balances name.
export function balanceRegionsHTML(balances) {
  return {
    holdings: holdingsHTML(balances),
    'value-today': valueTodayHTML(balances),
  };
}

// My gift pages: the organiser's pages (from GET /api/my/pages), or null when
// signed out. The example dashboard is always listed last.
export function myPagesHTML(pages) {
  const example = `<li class="card page-card">
    <p class="eyebrow">Example</p>
    <h2>${esc(giftPage.title)}</h2>
    <p class="hint">The demo gift page. Anyone can open its dashboard.</p>
    <p class="actions"><a class="btn btn-ghost" href="${site(`/dashboard/${giftPage.slug}/`)}">Example: ${esc(giftPage.title)}</a></p>
  </li>`;
  let intro;
  if (pages === null) intro = '<p class="status" role="status">Sign in with Google to see your gift pages.</p>';
  else if (pages.length === 0) intro = `<p class="status" role="status">You have no gift pages yet. <a class="text-link" href="${site('/start/')}">Start a gift page</a></p>`;
  else intro = '';
  const own = (pages ?? []).map((p) => `<li class="card page-card">
    <h2>${esc(p.title)}</h2>
    <p class="hint">FinTekkers portfolio ${esc(p.portfolio)} · ${p.booking === 'done' ? 'set up' : 'being set up'}</p>
    <p class="actions"><a class="btn btn-primary" href="${site(`/dashboard/?page=${encodeURIComponent(p.slug)}`)}">Open dashboard</a></p>
  </li>`);
  return `${intro}<ul class="page-list">${[...own, example].join('\n  ')}</ul>`;
}

// Shown on a dashboard for anyone but its owner (the API said 401 or 403).
export function signInNeededHTML() {
  return `<section class="card thanks"><h1>${esc(DASHBOARD_SIGNIN)}</h1>
  <p class="lede">Only the organiser who made this gift page can open its dashboard. Sign in with Google from the menu.</p>
  <p class="actions"><a class="btn btn-ghost" href="${site('/my/')}">My gift pages</a></p>
</section>`;
}

// An owner's dashboard, from GET /api/pages/:slug/dashboard. The holdings
// and Value today start as unavailable; public/app.js fills them from the
// page's own GET /api/balances.
export function ownerDashboardHTML({ page, gifts, example }) {
  return `<header class="page-head">
  <p class="eyebrow">${example ? 'Example' : 'My gift page'}</p>
  <h1>${esc(page.title)}</h1>
  <p class="lede">FinTekkers portfolio ${esc(page.portfolio)} · ${page.booking === 'done' ? 'set up' : 'being set up'} · <a class="text-link" href="${pageUrl(page.slug)}">View the public page</a></p>
</header>
<section class="stats" aria-label="Totals">
  ${dashboardStatsHTML(gifts)}
  <div class="card stat"><p class="stat-label">Goal</p><p class="stat-value">${formatWhole(page.goalCents)}</p></div>
  <div class="card stat" data-balances="value-today">${valueTodayHTML(null)}</div>
  <div class="card stat"><p class="stat-label">Payout</p><p class="stat-value">${formatDate(page.payoutDate, { short: true })}</p><p class="hint">To your bank (test)</p></div>
</section>
<section class="card" aria-labelledby="holdings-title">
  <h2 id="holdings-title">Where the gifts are</h2>
  <div data-balances="holdings">
  ${holdingsHTML(null)}
  </div>
</section>
<section class="card" aria-labelledby="gifts-title">
  <h2 id="gifts-title">Gifts</h2>
  ${gifts.length ? `<div class="table-wrap">
    <table>
      <thead><tr><th scope="col">From</th><th scope="col" class="num">Gift</th><th scope="col">Message</th></tr></thead>
      <tbody>
        ${giftRowsHTML(gifts)}
      </tbody>
    </table>
  </div>` : '<p class="status" role="status">No gifts yet.</p>'}
</section>`;
}

// Fee revenue for anyone who is not an admin (the API said 401 or 403).
export function adminsOnlyHTML() {
  return `<p class="status" role="status">${esc(ADMINS_ONLY)}</p>`;
}

// Fee revenue for an admin, from GET /api/admin/fees.
export function adminFeesHTML({ fees, ledger }) {
  return `<section class="stats" aria-label="Totals">
  ${feeStatsHTML(fees)}
</section>
<section class="card" aria-labelledby="booked-revenue-title">
  <h2 id="booked-revenue-title">Gift grove revenue in FinTekkers</h2>
  ${bookedRevenueHTML(ledger)}
</section>
<section class="card" aria-labelledby="by-page-title">
  <h2 id="by-page-title">By gift page</h2>
  <div class="table-wrap">
    <table>
      <thead><tr><th scope="col">Gift page</th><th scope="col" class="num">Gifts</th><th scope="col" class="num">Gifted</th><th scope="col" class="num">Fee</th><th scope="col" class="num">Card processing</th></tr></thead>
      <tbody>
        ${feeRowsHTML(fees)}
      </tbody>
    </table>
  </div>
</section>`;
}

// Start: the answer to Create gift page (createPage() in live.js). On
// success app.js then opens the new page.
export function startStatusHTML(result) {
  if (result.ok) {
    return `Gift page created: ${esc(result.page.title)}. Its FinTekkers portfolio ${esc(result.page.portfolio)} is being set up. Opening your gift page…`;
  }
  return esc(result.message);
}

// A shared gift page screen whose page did not load: status 404 (no such
// page, or a slug that is not one) or anything else (no API, or no answer).
export function pageStatusHTML(status) {
  const [heading, lede] = status === 404
    ? [PAGE_NOT_FOUND, 'Check the link you were sent, or ask the organiser for it again.']
    : ['Gift page not loaded', PAGE_UNAVAILABLE];
  return `<section class="card thanks" aria-labelledby="page-status-title">
  <h1 id="page-status-title">${esc(heading)}</h1>
  <p class="lede" role="status">${esc(lede)}</p>
  <p class="actions"><a class="btn btn-primary" href="${site('/')}">Go to the home page</a> <a class="btn btn-ghost" href="${site('/start/')}">Start a gift page</a></p>
</section>`;
}
