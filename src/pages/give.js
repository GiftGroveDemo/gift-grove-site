import { randomUUID } from 'node:crypto';
import { page, esc } from '../layout.js';
import { PILLS_CENTS, DEFAULT_FEE_BPS, quote, formatUSD, formatWhole } from '../fees.js';
import { summaryHTML } from '../summary.js';
import { giftPage } from '../data.js';
import { TEST_CARDS } from '../mockPayments.js';

export const DEFAULT_CENTS = 5000;
export const MAX_NAME = 60;
export const MAX_MESSAGE = 280;

// '50' -> 5000 when it is one of the pills, otherwise null.
export function pillCents(amount) {
  if (typeof amount !== 'string' || !/^\d{1,4}$/.test(amount)) return null;
  const cents = Number(amount) * 100;
  return PILLS_CENTS.includes(cents) ? cents : null;
}

// The value when it is one of the two test cards, otherwise null. Any other
// value is never echoed back.
export function testCard(value) {
  return Object.values(TEST_CARDS).includes(value) ? value : null;
}

export function render({
  amountCents = DEFAULT_CENTS, name = '', message = '', payWith = TEST_CARDS.success,
  idempotencyKey = randomUUID(), error = '', feeBps = DEFAULT_FEE_BPS,
} = {}) {
  const path = `/g/${giftPage.slug}`;
  const pills = PILLS_CENTS.map((c) => {
    const id = `amount-${c / 100}`;
    return `<input class="pill-input" type="radio" name="amount" id="${id}" value="${c / 100}"${c === amountCents ? ' checked' : ''}>
        <label class="pill" for="${id}">${formatWhole(c)}</label>`;
  }).join('\n        ');
  const cardOptions = [
    [TEST_CARDS.success, 'Use success test card'],
    [TEST_CARDS.decline, 'Use decline test card'],
  ].map(([number, label]) => `<option value="${number}"${number === payWith ? ' selected' : ''}>${label} (${number})</option>`).join('');
  const body = `
<header class="page-head">
  <p class="eyebrow"><a class="text-link" href="${path}">${esc(giftPage.title)}</a></p>
  <h1>Give to ${esc(giftPage.child)}</h1>
  <p class="lede">Your whole gift goes to ${esc(giftPage.child)}'s family. Card processing and our fee are added on top.</p>
</header>
<form class="split" method="get" action="${path}/give" data-give-form>
  <div class="stack">
    <section class="card" aria-labelledby="amount-title">
      <h2 id="amount-title">Choose an amount</h2>
      <fieldset class="pills">
        <legend class="visually-hidden">Gift amount</legend>
        ${pills}
      </fieldset>
      <button class="btn btn-ghost" type="submit" formmethod="get" formnovalidate data-update-total>Update total</button>
    </section>
    <section class="card" aria-labelledby="note-title">
      <h2 id="note-title">Your note</h2>
      <div class="field">
        <label for="name">Your name</label>
        <input id="name" name="name" type="text" maxlength="${MAX_NAME}" autocomplete="name" required value="${esc(name)}">
      </div>
      <div class="field">
        <label for="message">Message for ${esc(giftPage.child)}</label>
        <textarea id="message" name="message" rows="3" maxlength="${MAX_MESSAGE}">${esc(message)}</textarea>
      </div>
    </section>
    <section class="card" aria-labelledby="pay-title">
      <h2 id="pay-title">Payment</h2>
      <div class="card-box" role="group" aria-label="Test card">
        <p class="card-box-head"><span>Stripe</span> <span class="badge">Test mode</span></p>
        <dl class="card-box-fields">
          <div class="card-number"><dt>Card number</dt><dd data-card-shown>${esc(payWith)}</dd></div>
          <div><dt>Expiry</dt><dd>12/34</dd></div>
          <div><dt>CVC</dt><dd>123</dd></div>
        </dl>
        <p class="hint">This demo only takes Stripe's two test cards. You can't enter a card number.</p>
      </div>
      <div class="field card-choice">
        <label for="pay-with">Test card to pay with</label>
        <select id="pay-with" name="pay_with">${cardOptions}</select>
      </div>
    </section>
  </div>
  <aside class="card side-card summary" aria-labelledby="summary-title">
    <h2 id="summary-title">Summary</h2>
    <div data-summary data-child="${esc(giftPage.child)}" data-fee-bps="${feeBps}" aria-live="polite">
${summaryHTML(amountCents, giftPage.child, feeBps)}
    </div>
    ${error ? `<p class="alert" role="alert">${esc(error)}</p>` : ''}
    <input type="hidden" name="idempotency_key" value="${esc(idempotencyKey)}" aria-label="Payment reference">
    <button class="btn btn-accent btn-block" type="submit" formmethod="post" formaction="${path}/give">Pay (test mode)</button>
    <p class="hint">Test mode: no real money moves. Your gift and message are saved for this demo page; your card number never is.</p>
  </aside>
</form>`;
  return page({ title: `Give to ${giftPage.child}`, body });
}

// From a stored payment (with its card's last 4), or from an amount and name alone.
export function renderThanks({ amountCents, name = '', feeBps = DEFAULT_FEE_BPS, last4 = null }) {
  const q = quote(amountCents, { feeBps });
  const path = `/g/${giftPage.slug}`;
  const heading = name ? `Thank you, ${esc(name)}!` : 'Thank you!';
  const paidWith = last4
    ? `Test mode: paid with the test card ending ${esc(last4)}. No real card was charged.`
    : 'Test mode: no card was charged and nothing was stored.';
  const body = `
<section class="card thanks" aria-labelledby="thanks-title">
  <svg class="thanks-mark" viewBox="0 0 64 64" width="64" height="64" aria-hidden="true" focusable="false"><circle cx="32" cy="32" r="32" fill="#e3ebdf"/><path d="M32 50V30" stroke="#1f3d2b" stroke-width="4" stroke-linecap="round"/><path d="M32 32c-2-9-9-13-18-12 1 9 8 14 18 12z" fill="#3c6b4f"/><path d="M32 27c1-8 7-13 16-13 0 9-6 14-16 13z" fill="#1f3d2b"/></svg>
  <h1 id="thanks-title">${heading}</h1>
  <p class="lede">Your ${formatUSD(q.giftCents)} gift is on its way to ${esc(giftPage.child)}. You paid ${formatUSD(q.totalCents)}.</p>
  ${summaryHTML(amountCents, giftPage.child, feeBps)}
  <p class="hint">${paidWith}</p>
  <p class="actions">
    <a class="btn btn-primary" href="${path}">Back to ${esc(giftPage.title)}</a>
    <a class="btn btn-ghost" href="/start">Start your own gift page</a>
  </p>
</section>`;
  return page({ title: 'Thank you', body });
}
