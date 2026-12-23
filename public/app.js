// Connects the static pages to the Gift grove API. Every page renders without
// this file (with its labelled demo data). The steps themselves are pure
// functions in live.js and regions.js; this file only touches the DOM.
// The build copies src/*.js next to this file, so the imports are relative.
import { summaryHTML } from './summary.js';
import { bankHTML, thanksHTML, startStatusHTML } from './regions.js';
import {
  apiBase, loadLive, liveRegions, payState, paymentFields, submitPayment, loadPayment, thanksUrl, prefill,
  renderBalances, startFields, createPage,
} from './live.js';

const SITE_ROOT = new URL('./', import.meta.url);
const base = apiBase(document);
const params = new URLSearchParams(location.search);

// Give: prefill from the query, update the summary in place when a pill
// changes (summaryHTML() is the same function the build uses), show the
// chosen test card, and send Pay to the API.
const form = document.querySelector('[data-give-form]');
if (form) {
  const out = form.querySelector('[data-summary]');
  const cardShown = form.querySelector('[data-card-shown]');
  const payButton = form.querySelector('[data-pay]');
  const payStatus = form.querySelector('[data-pay-status]');
  const payError = form.querySelector('[data-pay-error]');
  const showSummary = (dollars) => {
    out.innerHTML = summaryHTML(dollars * 100, out.dataset.child, Number(out.dataset.feeBps));
  };
  form.querySelector('[data-update-total]')?.remove();
  form.elements.namedItem('idempotency_key').value = crypto.randomUUID();

  const initial = prefill(location.search);
  if (initial.amount) {
    form.querySelector(`input[name="amount"][value="${initial.amount}"]`).checked = true;
    showSummary(Number(initial.amount));
  }
  for (const field of ['name', 'message']) {
    const input = form.elements.namedItem(field);
    input.value = initial[field].slice(0, input.maxLength);
  }
  const select = form.elements.namedItem('pay_with');
  if ([...select.options].some((o) => o.value === initial.payWith)) select.value = initial.payWith;
  cardShown.textContent = select.value;

  form.addEventListener('change', (event) => {
    if (event.target.name === 'pay_with') {
      cardShown.textContent = event.target.value;
      return;
    }
    if (event.target.name !== 'amount') return;
    const dollars = Number(event.target.value);
    showSummary(dollars);
    const url = new URL(location.href);
    url.searchParams.set('amount', String(dollars));
    history.replaceState(null, '', url);
  });

  form.addEventListener('submit', async (event) => {
    if (event.submitter !== payButton) return;
    event.preventDefault();
    payButton.disabled = true;
    payError.hidden = true;
    const result = await submitPayment(base, paymentFields(new FormData(form)));
    if (result.ok) {
      location.assign(thanksUrl(result.payment, SITE_ROOT));
      return;
    }
    // Keep the payment reference, so a retry cannot pay twice.
    payError.textContent = result.message;
    payError.hidden = false;
    payButton.disabled = false;
  });

  loadLive(base).then((live) => {
    const state = payState(live);
    payButton.disabled = state.disabled;
    payStatus.textContent = state.text;
    payStatus.hidden = !state.disabled;
  });
}

// Gift page, home, My gift page, Fee revenue: swap the demo gifts for live ones.
const regions = document.querySelectorAll('[data-region]');
if (regions.length) {
  loadLive(base).then((live) => {
    if (!live) return;
    const html = liveRegions(live);
    for (const el of regions) {
      if (Object.hasOwn(html, el.dataset.region)) el.innerHTML = html[el.dataset.region];
    }
    for (const label of document.querySelectorAll('[data-demo-label]')) label.remove();
  });
}

// My gift page and Fee revenue: the balances read back from FinTekkers.
const holdings = document.querySelector('[data-balances="holdings"]');
const bookedRevenue = document.querySelector('[data-balances="booked-revenue"]');
if (holdings || bookedRevenue) renderBalances({ holdings, 'booked-revenue': bookedRevenue }, base);

// Start: with an API, Create gift page creates the page (and its portfolio)
// through the API. Without one, the form opens the example page as before.
const startForm = document.querySelector('[data-start-form]');
if (startForm && base) {
  const status = startForm.querySelector('[data-start-status]');
  const button = startForm.querySelector('button[type="submit"]');
  startForm.elements.namedItem('idempotency_key').value = crypto.randomUUID();
  startForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    const result = await createPage(base, startFields(new FormData(startForm)));
    status.innerHTML = startStatusHTML(result);
    // Keep the reference after a failure, so a retry cannot create twice; a
    // created page frees the form for the next one.
    if (result.ok) startForm.elements.namedItem('idempotency_key').value = crypto.randomUUID();
    button.disabled = false;
  });
}

// Thank-you: the payment named in ?payment=.
const thanks = document.querySelector('[data-thanks]');
if (thanks) {
  loadPayment(base, params.get('payment')).then((payment) => {
    if (payment) thanks.innerHTML = thanksHTML(payment);
  });
}

// Start: Connect bank (test) links back here with ?bank=connected.
const bank = document.querySelector('[data-bank]');
if (bank && params.get('bank') === 'connected') bank.innerHTML = bankHTML(true);

// Gift page: Copy link.
for (const button of document.querySelectorAll('[data-copy]')) {
  const input = document.getElementById(button.dataset.copy);
  const status = document.querySelector('[data-copy-status]');
  input.value = new URL(input.value, location.href).href;
  button.hidden = false;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(input.value);
      if (status) status.textContent = 'Link copied.';
    } catch {
      input.select();
      if (status) status.textContent = 'Press Ctrl+C (or Cmd+C) to copy the selected link.';
    }
  });
}
