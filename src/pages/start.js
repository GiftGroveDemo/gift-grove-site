import { esc, site, formatDate } from '../layout.js';
import { page } from '../shell.js';
import { giftPage } from '../data.js';
import { formatRate, DEFAULT_FEE_BPS } from '../fees.js';
import { bankHTML } from '../regions.js';

export const OCCASIONS = ['Birthday', 'First day of school', 'Graduation', 'New baby', 'Something else'];
export const MAX_WHO = 60;
export const MAX_NOTE = 500;

// Static page: public/app.js swaps in the connected bank for ?bank=connected.
// With an API base, app.js sends Create gift page to POST /api/pages for the
// signed-in organiser, shows the result in data-start-status and then opens
// the new page (signed out, data-start-signin says to sign in first); without
// one the form opens the example page.
export function render({ bankConnected = false, feeBps = DEFAULT_FEE_BPS, apiBase = '', googleClientId = '' } = {}) {
  const body = `
<header class="page-head">
  <p class="eyebrow">New gift page</p>
  <h1>Start a gift page</h1>
  <p class="lede">Tell guests who the gifts are for. You can change everything later.</p>
</header>
<form class="split" method="get" action="${site(`/g/${giftPage.slug}/`)}" data-start-form>
  <section class="card form-card" aria-labelledby="details-title">
    <h2 id="details-title">The gift page</h2>
    <div class="field">
      <label for="who">Who is it for?</label>
      <input id="who" name="who" type="text" maxlength="${MAX_WHO}" placeholder="Maya" autocomplete="off">
    </div>
    <div class="field">
      <label for="occasion">Occasion</label>
      <select id="occasion" name="occasion">
        ${OCCASIONS.map((o) => `<option>${esc(o)}</option>`).join('\n        ')}
      </select>
    </div>
    <div class="field-row">
      <div class="field">
        <label for="date">Date</label>
        <input id="date" name="date" type="date" value="${giftPage.date}">
      </div>
      <div class="field">
        <label for="goal">Goal (USD)</label>
        <input id="goal" name="goal" type="number" min="25" step="25" inputmode="numeric" value="${giftPage.goalCents / 100}">
      </div>
    </div>
    <div class="field">
      <label for="note">Note for guests</label>
      <textarea id="note" name="note" rows="4" maxlength="${MAX_NOTE}" placeholder="What the gifts are for, in your own words"></textarea>
    </div>
    <div class="field">
      <label for="photo">Photo</label>
      <input id="photo" name="photo" type="file" accept="image/*">
      <p class="hint">Demo only: the photo is not uploaded.</p>
    </div>
  </section>
  <aside class="stack">
    <section class="card panel-sage" aria-labelledby="money-title">
      <h2 id="money-title">Where the money goes</h2>
      <ul class="ticks">
        <li>Guests pay by card. Card processing and a ${formatRate(feeBps)} Gift grove fee are added on top, so your family gets every gift in full.</li>
        <li>Gifts are invested in a short-term Treasury fund (TBIL) in your family's own portfolio.</li>
        <li>On payout day the whole amount gifted goes to your bank.</li>
      </ul>
    </section>
    <section class="card" aria-labelledby="payout-title">
      <h2 id="payout-title">Payout</h2>
      <div class="field">
        <label for="payout">Payout date</label>
        <input id="payout" name="payout" type="date" value="${giftPage.payoutDate}">
        <p class="hint">For example ${formatDate(giftPage.payoutDate)}.</p>
      </div>
      <h3>Bank for payout <span class="badge">Test mode</span></h3>
      <div data-bank>${bankHTML(bankConnected)}</div>
    </section>
    <div class="card">
      <input type="hidden" name="idempotency_key" value="" aria-label="Gift page reference">
      <button class="btn btn-accent btn-block" type="submit">Create gift page</button>
      <p class="hint" data-start-status role="status">Demo: opens the example page for ${esc(giftPage.child)}.</p>
      <p class="hint" data-start-signin hidden>Sign in with Google to start a gift page.</p>
    </div>
  </aside>
</form>`;
  return page({ title: 'Start a gift page', active: 'start', body, apiBase, googleClientId });
}
