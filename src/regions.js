// The parts of the pages that show gifts. Pure string functions: the build
// renders them with the seed gifts (under a "Demo data" label), and
// public/app.js renders them again with the live gifts from the Gift grove API.
import { esc, site, formatDate, giftProgress } from './layout.js';
import { quote, formatUSD, formatWhole } from './fees.js';
import { summaryHTML } from './summary.js';
import { giftPage, summary, holdings, feeRevenue } from './data.js';

// Prerendered next to seed data; app.js removes it once live gifts load.
export const DEMO_LABEL = '<p class="badge demo-data" data-demo-label>Demo data</p>';
// For data that stays demo even with the API up (the holdings).
export const DEMO_LABEL_FIXED = '<p class="badge demo-data">Demo data</p>';

export const UNAVAILABLE = 'Payments are unavailable right now.';

// Raised amount, progress bar and gift count (home sample card and gift page).
export function progressHTML(gifts) {
  return giftProgress(giftPage, summary(gifts));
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

// The three totals cards on My gift page.
export function dashboardStatsHTML(gifts) {
  const s = summary(gifts);
  const h = holdings();
  return `<div class="card stat"><p class="stat-label">Given so far</p><p class="stat-value">${formatUSD(s.givenCents)}</p><p class="hint">${s.count} gifts</p></div>
  <div class="card stat"><p class="stat-label">Value at ${formatDate(h.date, { short: true })} close</p><p class="stat-value">${formatUSD(h.totalCents)}</p><p class="hint">Latest close we have</p></div>
  <div class="card stat"><p class="stat-label">Payout</p><p class="stat-value">${formatDate(giftPage.payoutDate, { short: true })}</p><p class="hint">To your bank (test)</p></div>`;
}

// The gifts table rows on My gift page.
export function giftRowsHTML(gifts) {
  return gifts
    .map(
      (g) => `<tr><th scope="row">${esc(g.name)}</th><td class="num">${formatUSD(g.amountCents)}</td><td class="wrap-text">${esc(g.message)}</td></tr>`,
    )
    .join('\n        ');
}

// The three totals cards on Fee revenue.
export function feeStatsHTML(gifts) {
  const r = feeRevenue(gifts);
  return `<div class="card stat"><p class="stat-label">Fee revenue</p><p class="stat-value">${formatUSD(r.feeCents)}</p></div>
  <div class="card stat"><p class="stat-label">Card processing passed through</p><p class="stat-value">${formatUSD(r.processingCents)}</p></div>
  <div class="card stat"><p class="stat-label">Gift pages</p><p class="stat-value">${r.pages}</p></div>`;
}

// The by-page rows on Fee revenue.
export function feeRowsHTML(gifts) {
  return feeRevenue(gifts)
    .rows.map(
      (row) => `<tr><th scope="row"><a class="text-link" href="${site(`/g/${esc(row.slug)}/`)}">${esc(row.title)}</a></th><td class="num">${row.count}</td><td class="num">${formatUSD(row.givenCents)}</td><td class="num">${formatUSD(row.feeCents)}</td><td class="num">${formatUSD(row.processingCents)}</td></tr>`,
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

// The thank-you card for a saved payment (as GET /api/payments/:id returns it).
export function thanksHTML({ giftCents, guestName = '', feeBps, last4 = null }) {
  const q = quote(giftCents, { feeBps });
  const heading = guestName ? `Thank you, ${esc(guestName)}!` : 'Thank you!';
  const paidWith = last4
    ? `Test mode: paid with the test card ending ${esc(last4)}. No real card was charged.`
    : 'Test mode: no card was charged and nothing was stored.';
  return `<section class="card thanks" aria-labelledby="thanks-title">
  <svg class="thanks-mark" viewBox="0 0 64 64" width="64" height="64" aria-hidden="true" focusable="false"><circle cx="32" cy="32" r="32" fill="#e3ebdf"/><path d="M32 50V30" stroke="#1f3d2b" stroke-width="4" stroke-linecap="round"/><path d="M32 32c-2-9-9-13-18-12 1 9 8 14 18 12z" fill="#3c6b4f"/><path d="M32 27c1-8 7-13 16-13 0 9-6 14-16 13z" fill="#1f3d2b"/></svg>
  <h1 id="thanks-title">${heading}</h1>
  <p class="lede">Your ${formatUSD(q.giftCents)} gift is on its way to ${esc(giftPage.child)}. You paid ${formatUSD(q.totalCents)}.</p>
  ${summaryHTML(giftCents, giftPage.child, feeBps)}
  <p class="hint">${paidWith}</p>
  <p class="actions">
    <a class="btn btn-primary" href="${site(`/g/${giftPage.slug}/`)}">Back to ${esc(giftPage.title)}</a>
    <a class="btn btn-ghost" href="${site('/start/')}">Start your own gift page</a>
  </p>
</section>`;
}

// Every live region by its data-region name, for one gift list.
export function regionsHTML(gifts) {
  return {
    progress: progressHTML(gifts),
    wall: wallHTML(gifts),
    'dashboard-stats': dashboardStatsHTML(gifts),
    'gift-rows': giftRowsHTML(gifts),
    'fee-stats': feeStatsHTML(gifts),
    'fee-rows': feeRowsHTML(gifts),
  };
}
