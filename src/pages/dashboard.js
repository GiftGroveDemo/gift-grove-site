import { esc, site, formatDate } from '../layout.js';
import { page } from '../shell.js';
import { giftPage, gifts } from '../data.js';
import {
  dashboardStatsHTML, giftRowsHTML, holdingsHTML, valueTodayHTML, signInNeededHTML, DEMO_LABEL,
} from '../regions.js';

// The example dashboard for the demo page, open to everyone. The holdings and
// Value today are only ever the balances read back from FinTekkers through
// the API (public/app.js fills them in); the build has none to show.
export function render({ gifts: list = gifts, apiBase = '', googleClientId = '' } = {}) {
  const body = `
<header class="page-head">
  <p class="eyebrow">Example</p>
  <h1>${esc(giftPage.title)}</h1>
  <p class="lede">Example dashboard: anyone can open it. <a class="text-link" href="${site(`/g/${giftPage.slug}/`)}">View the public page</a></p>
  ${DEMO_LABEL}
</header>
<section class="stats" aria-label="Totals">
  <div data-region="dashboard-stats">${dashboardStatsHTML(list)}</div>
  <div class="card stat" data-balances="value-today">${valueTodayHTML(null)}</div>
  <div class="card stat"><p class="stat-label">Payout</p><p class="stat-value">${formatDate(giftPage.payoutDate, { short: true })}</p><p class="hint">To your bank (test)</p></div>
</section>
<section class="card" aria-labelledby="holdings-title">
  <h2 id="holdings-title">Where ${esc(giftPage.child)}'s gifts are</h2>
  <div data-balances="holdings">
  ${holdingsHTML(null)}
  </div>
</section>
<section class="card" aria-labelledby="gifts-title">
  <h2 id="gifts-title">Gifts</h2>
  <div class="table-wrap">
    <table>
      <thead><tr><th scope="col">From</th><th scope="col" class="num">Gift</th><th scope="col">Message</th></tr></thead>
      <tbody data-region="gift-rows">
        ${giftRowsHTML(list)}
      </tbody>
    </table>
  </div>
</section>`;
  return page({ title: 'Example dashboard', body, apiBase, googleClientId });
}

// An organiser's own dashboard, /dashboard/?p=<slug> (or ?page=<slug>), one
// shared screen for every created page. src/screens.js fills it from GET
// /api/pages/:slug/dashboard and the page's GET /api/balances, which answer
// only the page's owner; anyone else keeps "Log in to see this dashboard".
export function renderOwner({ apiBase = '', googleClientId = '' } = {}) {
  const body = `
<div data-shell="dashboard">
${signInNeededHTML()}
</div>`;
  return page({ title: 'Gift page dashboard', body, apiBase, googleClientId });
}
