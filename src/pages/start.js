import { page, esc, formatDate } from '../layout.js';
import { giftPage } from '../data.js';
import { formatRate, DEFAULT_FEE_BPS } from '../fees.js';

export function render({ bankConnected = false, feeBps = DEFAULT_FEE_BPS } = {}) {
  const bank = bankConnected
    ? `<p class="status status-ok" role="status">Bank connected (test). Payouts go to Test Bank ••••6789.</p>`
    : `<a class="btn btn-ghost" href="/start?bank=connected">Connect bank (test)</a>
      <p class="hint">Test mode: no real bank is contacted. In this demo it only marks the bank as connected.</p>`;
  const body = `
<header class="page-head">
  <p class="eyebrow">New gift page</p>
  <h1>Start a gift page</h1>
  <p class="lede">Tell guests who the gifts are for. You can change everything later.</p>
</header>
<form class="split" method="get" action="/g/${giftPage.slug}">
  <section class="card form-card" aria-labelledby="details-title">
    <h2 id="details-title">The gift page</h2>
    <div class="field">
      <label for="who">Who is it for?</label>
      <input id="who" name="who" type="text" maxlength="60" placeholder="Maya" autocomplete="off">
    </div>
    <div class="field">
      <label for="occasion">Occasion</label>
      <select id="occasion" name="occasion">
        <option>Birthday</option>
        <option>First day of school</option>
        <option>Graduation</option>
        <option>New baby</option>
        <option>Something else</option>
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
      <textarea id="note" name="note" rows="4" maxlength="500" placeholder="What the gifts are for, in your own words"></textarea>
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
      ${bank}
    </section>
    <div class="card">
      <button class="btn btn-accent btn-block" type="submit">Create gift page</button>
      <p class="hint">Demo: opens the example page for ${esc(giftPage.child)}.</p>
    </div>
  </aside>
</form>`;
  return page({ title: 'Start a gift page', active: 'start', body });
}
