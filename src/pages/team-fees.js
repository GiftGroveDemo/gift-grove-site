import { page } from '../layout.js';
import { formatRate, DEFAULT_FEE_BPS } from '../fees.js';
import { gifts } from '../data.js';
import { feeStatsHTML, feeRowsHTML, bookedRevenueHTML, DEMO_LABEL } from '../regions.js';

export function render({ gifts: list = gifts, feeBps = DEFAULT_FEE_BPS, apiBase = '' } = {}) {
  const body = `
<header class="page-head">
  <p class="eyebrow">Team view</p>
  <h1>Fee revenue</h1>
  <p class="lede">The ${formatRate(feeBps)} Gift grove fee is our revenue. Card processing is passed straight through to the card network.</p>
  ${DEMO_LABEL}
</header>
<section class="stats" aria-label="Totals" data-region="fee-stats">
  ${feeStatsHTML(list)}
</section>
<section class="card" aria-labelledby="booked-revenue-title">
  <h2 id="booked-revenue-title">Gift grove revenue in FinTekkers</h2>
  <div data-balances="booked-revenue">
  ${bookedRevenueHTML(null)}
  </div>
</section>
<section class="card" aria-labelledby="by-page-title">
  <h2 id="by-page-title">By gift page</h2>
  <div class="table-wrap">
    <table>
      <thead><tr><th scope="col">Gift page</th><th scope="col" class="num">Gifts</th><th scope="col" class="num">Gifted</th><th scope="col" class="num">Fee</th><th scope="col" class="num">Card processing</th></tr></thead>
      <tbody data-region="fee-rows">
        ${feeRowsHTML(list)}
      </tbody>
    </table>
  </div>
</section>`;
  return page({ title: 'Fee revenue', active: 'fees', body, apiBase });
}
