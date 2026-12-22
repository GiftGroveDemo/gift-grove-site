import { page, esc, formatDate } from '../layout.js';
import { formatUSD } from '../fees.js';
import { giftPage, gifts, summary, holdings } from '../data.js';

export function render({ gifts: list = gifts } = {}) {
  const s = summary(list);
  const h = holdings();
  const closeDate = formatDate(h.date, { short: true });
  const giftRows = list
    .map(
      (g) => `<tr><th scope="row">${esc(g.name)}</th><td class="num">${formatUSD(g.amountCents)}</td><td class="wrap-text">${esc(g.message)}</td></tr>`,
    )
    .join('\n        ');
  const body = `
<header class="page-head">
  <p class="eyebrow">My gift page</p>
  <h1>${esc(giftPage.title)}</h1>
  <p class="lede"><a class="text-link" href="/g/${giftPage.slug}">View the public page</a></p>
</header>
<section class="stats" aria-label="Totals">
  <div class="card stat"><p class="stat-label">Given so far</p><p class="stat-value">${formatUSD(s.givenCents)}</p><p class="hint">${s.count} gifts</p></div>
  <div class="card stat"><p class="stat-label">Value at ${closeDate} close</p><p class="stat-value">${formatUSD(h.totalCents)}</p><p class="hint">Latest close we have</p></div>
  <div class="card stat"><p class="stat-label">Payout</p><p class="stat-value">${formatDate(giftPage.payoutDate, { short: true })}</p><p class="hint">To your bank (test)</p></div>
</section>
<section class="card" aria-labelledby="holdings-title">
  <h2 id="holdings-title">Where ${esc(giftPage.child)}'s gifts are</h2>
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
      <tbody>
        ${giftRows}
      </tbody>
    </table>
  </div>
</section>`;
  return page({ title: 'My gift page', active: 'dashboard', body });
}
