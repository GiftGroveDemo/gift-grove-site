// The Give summary. One function renders it for the server and for
// public/app.js (served at /summary.js), so both show the same numbers.
import { quote, formatUSD, formatRate, DEFAULT_FEE_BPS } from './fees.js';
import { esc } from './html.js';

export function summaryHTML(amountCents, childName, feeBps = DEFAULT_FEE_BPS) {
  const q = quote(amountCents, { feeBps });
  return `<dl class="summary-list">
  <div><dt>Your gift</dt><dd>${formatUSD(q.giftCents)}</dd></div>
  <div><dt>Card processing (2.9% + 30¢)</dt><dd>${formatUSD(q.processingCents)}</dd></div>
  <div><dt>Gift grove fee (${formatRate(q.feeBps)})</dt><dd>${formatUSD(q.feeCents)}</dd></div>
  <div class="summary-total"><dt>You pay</dt><dd>${formatUSD(q.totalCents)}</dd></div>
</dl>
<p class="family-gets">${esc(childName)}'s family gets ${formatUSD(q.familyGetsCents)}, the full gift.</p>`;
}
