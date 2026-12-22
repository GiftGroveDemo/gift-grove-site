import { page, esc } from '../layout.js';
import { formatUSD, formatRate, DEFAULT_FEE_BPS } from '../fees.js';
import { gifts, feeRevenue } from '../data.js';

export function render({ gifts: list = gifts, feeBps = DEFAULT_FEE_BPS } = {}) {
  const r = feeRevenue(list);
  const rows = r.rows
    .map(
      (row) => `<tr><th scope="row"><a class="text-link" href="/g/${esc(row.slug)}">${esc(row.title)}</a></th><td class="num">${row.count}</td><td class="num">${formatUSD(row.givenCents)}</td><td class="num">${formatUSD(row.feeCents)}</td><td class="num">${formatUSD(row.processingCents)}</td></tr>`,
    )
    .join('\n        ');
  const body = `
<header class="page-head">
  <p class="eyebrow">Team view</p>
  <h1>Fee revenue</h1>
  <p class="lede">The ${formatRate(feeBps)} Gift grove fee is our revenue. Card processing is passed straight through to the card network.</p>
</header>
<section class="stats" aria-label="Totals">
  <div class="card stat"><p class="stat-label">Fee revenue</p><p class="stat-value">${formatUSD(r.feeCents)}</p></div>
  <div class="card stat"><p class="stat-label">Card processing passed through</p><p class="stat-value">${formatUSD(r.processingCents)}</p></div>
  <div class="card stat"><p class="stat-label">Gift pages</p><p class="stat-value">${r.pages}</p></div>
</section>
<section class="card" aria-labelledby="by-page-title">
  <h2 id="by-page-title">By gift page</h2>
  <div class="table-wrap">
    <table>
      <thead><tr><th scope="col">Gift page</th><th scope="col" class="num">Gifts</th><th scope="col" class="num">Gifted</th><th scope="col" class="num">Fee</th><th scope="col" class="num">Card processing</th></tr></thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  </div>
</section>`;
  return page({ title: 'Fee revenue', active: 'fees', body });
}
