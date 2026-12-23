import { esc, site } from '../layout.js';
import { page } from '../shell.js';
import { PILLS_CENTS, DEFAULT_FEE_BPS, formatWhole } from '../fees.js';
import { summaryHTML } from '../summary.js';
import { giftPage } from '../data.js';
import { TEST_CARDS } from '../mockPayments.js';
import { UNAVAILABLE } from '../regions.js';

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

// The static Give page. Pay starts disabled with the "unavailable" notice;
// public/app.js enables it once the Gift grove API answers, fills in the
// payment reference and sends the payment to the API. With shell, it is the
// one Give screen for every created page, /g/give/?p=<slug>: the page's name
// and title are empty slots and src/screens.js fills them, and the hidden
// page field, once the page has loaded.
export function render({
  amountCents = DEFAULT_CENTS, name = '', message = '', payWith = TEST_CARDS.success,
  feeBps = DEFAULT_FEE_BPS, apiBase = '', googleClientId = '', shell = false,
} = {}) {
  const path = shell ? site('/g/') : site(`/g/${giftPage.slug}/`);
  const child = shell ? '<span data-page-field="child"></span>' : esc(giftPage.child);
  const title = shell ? '<span data-page-field="title"></span>' : esc(giftPage.title);
  const pills = PILLS_CENTS.map((c) => {
    const id = `amount-${c / 100}`;
    return `<input class="pill-input" type="radio" name="amount" id="${id}" value="${c / 100}"${c === amountCents ? ' checked' : ''}>
        <label class="pill" for="${id}">${formatWhole(c)}</label>`;
  }).join('\n        ');
  const cardOptions = [
    [TEST_CARDS.success, 'Use success test card'],
    [TEST_CARDS.decline, 'Use decline test card'],
  ].map(([number, label]) => `<option value="${number}"${number === payWith ? ' selected' : ''}>${label} (${number})</option>`).join('');
  const header = `
<header class="page-head">
  <p class="eyebrow"><a class="text-link" href="${path}"${shell ? ' data-page-link="page"' : ''}>${title}</a></p>
  <h1>Give to ${child}</h1>
  <p class="lede">Your whole gift goes to ${child}'s family. Card processing and our fee are added on top.</p>
</header>`;
  const form = `
<form class="split" method="get" action="${path}give/" data-give-form>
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
        <label for="message">Message for ${child}</label>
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
    <div data-summary data-child="${shell ? '' : esc(giftPage.child)}" data-fee-bps="${feeBps}"${shell ? ` data-cents="${amountCents}"` : ''} aria-live="polite">
${summaryHTML(amountCents, shell ? 'The child' : giftPage.child, feeBps)}
    </div>
    <p class="alert" data-pay-status role="status">${UNAVAILABLE}</p>
    <p class="alert" data-pay-error role="alert" hidden></p>
    <input type="hidden" name="idempotency_key" value="" aria-label="Payment reference">${shell ? '\n    <input type="hidden" name="page" value="" aria-label="Gift page">' : ''}
    <button class="btn btn-accent btn-block" type="submit" data-pay disabled>Pay (test mode)</button>
    <p class="hint">Test mode: no real money moves. Your gift and message are saved for this demo page; your card number never is.</p>
  </aside>
</form>`;
  const body = shell ? `\n<div data-shell="give">${header}${form}\n</div>` : `${header}${form}`;
  return page({ title: shell ? 'Give' : `Give to ${giftPage.child}`, body, apiBase, googleClientId });
}

// The static thank-you page. public/app.js loads the payment named in
// ?payment= from the Gift grove API and swaps in thanksHTML(); without it,
// this notice stays. With shell, it is the one thank-you screen for every
// created page, /g/thanks/?p=<slug>&payment=<id> (src/screens.js fills it).
export function renderThanksShell({ apiBase = '', googleClientId = '', shell = false } = {}) {
  const back = shell
    ? `<a class="btn btn-primary" data-page-link="page" href="${site('/g/')}">Back to <span data-page-field="title"></span></a>`
    : `<a class="btn btn-primary" href="${site(`/g/${giftPage.slug}/`)}">Back to ${esc(giftPage.title)}</a>`;
  const thanks = `
<div data-thanks>
<section class="card thanks" aria-labelledby="thanks-title">
  <h1 id="thanks-title">Gift not loaded</h1>
  <p class="lede">We could not load this gift. ${UNAVAILABLE}</p>
  <p class="actions">${back}</p>
</section>
</div>`;
  const body = shell ? `\n<div data-shell="thanks">${thanks}\n</div>` : thanks;
  return page({ title: 'Thank you', body, apiBase, googleClientId });
}
