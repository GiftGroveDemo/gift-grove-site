import { page, esc, site } from '../layout.js';
import { giftPage, gifts } from '../data.js';
import { dashboardStatsHTML, giftRowsHTML, holdingsHTML, DEMO_LABEL } from '../regions.js';

// The holdings are only ever the balances read back from FinTekkers through
// the API (public/app.js fills them in); the build has none to show.
export function render({ gifts: list = gifts, apiBase = '' } = {}) {
  const body = `
<header class="page-head">
  <p class="eyebrow">My gift page</p>
  <h1>${esc(giftPage.title)}</h1>
  <p class="lede"><a class="text-link" href="${site(`/g/${giftPage.slug}/`)}">View the public page</a></p>
  ${DEMO_LABEL}
</header>
<section class="stats" aria-label="Totals" data-region="dashboard-stats">
  ${dashboardStatsHTML(list)}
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
  return page({ title: 'My gift page', active: 'dashboard', body, apiBase });
}
