import { page } from '../shell.js';
import { formatRate, DEFAULT_FEE_BPS } from '../fees.js';
import { adminsOnlyHTML, DEMO_LABEL } from '../regions.js';

// Fee revenue, at an address no page links to. The build writes no figures:
// public/app.js fills [data-admin-fees] from GET /api/admin/fees, which only
// answers admins. Everyone else keeps "Admins only".
export function render({ feeBps = DEFAULT_FEE_BPS, apiBase = '', googleClientId = '' } = {}) {
  const body = `
<header class="page-head">
  <p class="eyebrow">Admin view</p>
  <h1>Fee revenue</h1>
  <p class="lede">The ${formatRate(feeBps)} Gift grove fee is our revenue. Card processing is passed straight through to the card network.</p>
  ${DEMO_LABEL}
</header>
<div data-admin-fees>
  ${adminsOnlyHTML()}
</div>`;
  return page({ title: 'Fee revenue', body, apiBase, googleClientId });
}
