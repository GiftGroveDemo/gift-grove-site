import { page, esc, site, formatDate } from '../layout.js';
import { formatUSD } from '../fees.js';
import { giftPage, gifts, holdings } from '../data.js';
import { dashboardStatsHTML, giftRowsHTML, DEMO_LABEL, DEMO_LABEL_FIXED } from '../regions.js';

// The holdings stay demo data (the seed TBIL units at a real, dated close)
// even when the gifts are live, so they keep their own label.
export function render({ gifts: list = gifts, apiBase = '' } = {}) {
  const h = holdings();
  const closeDate = formatDate(h.date, { short: true });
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
  ${DEMO_LABEL_FIXED}
  <div class="table-wrap">
    <table>
      <thead><tr><th scope="col">Holding</th><th scope="col" class="num">Shares</th><th scope="col" class="num">Price</th><th scope="col" class="num">Value</th></tr></thead>
      <tbody>
        <tr><th scope="row">${esc(h.symbol)} <span class="hint">${esc(h.name)}</span></th><td class="num">${h.units.toFixed(4)}</td><td class="num">$${esc(h.close)} <span class="hint">(close ${closeDate})</span></td><td class="num">${formatUSD(h.valueCents)}</td></tr>
        <tr><th scope="row">Cash</th><td class="num">—</td><td class="num">—</td><td class="num">${formatUSD(h.cashCents)}</td></tr>
      </tbody>
      <tfoot><tr><th scope="row">Total</th><td></td><td></td><td class="num">${formatUSD(h.totalCents)}</td></tr></tfoot>
    </table>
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
