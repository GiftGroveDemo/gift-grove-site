// Connects the static pages to the Gift grove API. Every page renders without
// this file (with its labelled demo data). The steps themselves are pure
// functions in live.js and regions.js; this file only touches the DOM.
// The build copies src/*.js next to this file, so the imports are relative.
import { summaryHTML } from './summary.js';
import { bankHTML, thanksHTML, startStatusHTML, myPagesHTML } from './regions.js';
import { authHTML } from './layout.js';
import {
  apiBase, loadLive, liveRegions, payState, paymentFields, submitPayment, loadPayment, thanksUrl, prefill,
  renderBalances, balanceElements, startFields, createPage, createdPageUrl, googleClientId, signIn, signOut, loadMyPages,
  loadAdminFees, adminFeesView,
} from './live.js';
import { wireShell } from './screens.js';

const SITE_ROOT = new URL('./', import.meta.url);
const base = apiBase(document);
const clientId = googleClientId(document);
const params = new URLSearchParams(location.search);

// The organiser's session: { token, expiresAt, user } in sessionStorage
// (this tab only). The token is sent only as a Bearer request header, by
// live.js; it never goes in a URL, a cookie or long-lived storage.
const SESSION_KEY = 'giftgrove.session';
function endSession() {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // No storage: nothing to clear.
  }
}
function readSession() {
  try {
    const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null');
    if (s && typeof s.token === 'string' && Date.parse(s.expiresAt) > Date.now()) return s;
  } catch {
    // Unreadable or no storage: treated as signed out.
  }
  endSession();
  return null;
}
const session = readSession();

// A created page's shared screen ([data-shell]: its public page, Give,
// thank-you or dashboard): screens.js loads the page named in ?p= and fills
// it in. The demo page's own steps below never run on these screens.
const shellRoot = document.querySelector('[data-shell]');
const shellReady = shellRoot
  ? wireShell({ doc: document, base, token: session?.token ?? '' }).then((result) => {
    if (result?.status === 401 && session) endSession();
    return result;
  })
  : Promise.resolve(null);

// Nav: Log out when signed in, else Google's button (when a client ID and an
// API were built in). Google's credential goes to the API once and is dropped.
const authSlot = document.querySelector('[data-auth]');
if (authSlot) {
  authSlot.innerHTML = authHTML(session?.user ?? null, Boolean(clientId && base));
  authSlot.querySelector('[data-sign-out]')?.addEventListener('click', async (event) => {
    event.currentTarget.disabled = true;
    await signOut(base, session.token);
    endSession();
    window.google?.accounts?.id?.disableAutoSelect();
    location.reload();
  });
  const slot = authSlot.querySelector('[data-gis-button]');
  if (slot) {
    const initGis = () => {
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: async (response) => {
          const result = await signIn(base, response.credential);
          if (!result.ok) {
            slot.textContent = result.message;
            return;
          }
          sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: result.token, expiresAt: result.expiresAt, user: result.user }));
          location.reload();
        },
      });
      window.google.accounts.id.renderButton(slot, { type: 'standard', size: 'medium', text: 'signin_with', shape: 'pill' });
    };
    if (window.google?.accounts?.id) initGis();
    else window.onGoogleLibraryLoad = initGis;
  }
}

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
    out.dataset.cents = String(dollars * 100);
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

  // On a created page's Give screen, screens.js enables Pay once the page loads.
  if (!shellRoot) {
    loadLive(base).then((live) => {
      const state = payState(live);
      payButton.disabled = state.disabled;
      payStatus.textContent = state.text;
      payStatus.hidden = !state.disabled;
    });
  }
}

// Gift page, home and the example dashboard: swap the demo gifts for live ones.
const regions = document.querySelectorAll('[data-region]');
if (regions.length && !shellRoot) {
  loadLive(base).then((live) => {
    if (!live) return;
    const html = liveRegions(live);
    for (const el of regions) {
      if (Object.hasOwn(html, el.dataset.region)) el.innerHTML = html[el.dataset.region];
    }
    for (const label of document.querySelectorAll('[data-demo-label]')) label.remove();
  });
}

// The example dashboard: the balances read back from FinTekkers.
const balanceRegions = balanceElements(document);
if (Object.keys(balanceRegions).length && !shellRoot) renderBalances(balanceRegions, base);

// Start: with an API, Create gift page creates the signed-in organiser's page
// (and its portfolio) through the API; signed out, it asks them to sign in.
// Without an API, the form opens the example page as before.
const startForm = document.querySelector('[data-start-form]');
if (startForm && base) {
  const status = startForm.querySelector('[data-start-status]');
  const button = startForm.querySelector('button[type="submit"]');
  startForm.elements.namedItem('idempotency_key').value = crypto.randomUUID();
  if (!session) {
    button.disabled = true;
    startForm.querySelector('[data-start-signin]').hidden = false;
  }
  startForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!session) return;
    button.disabled = true;
    const result = await createPage(base, startFields(new FormData(startForm)), undefined, session.token);
    if (result.status === 401) endSession();
    status.innerHTML = startStatusHTML(result);
    // A created page opens at once, with its share and dashboard links. Keep
    // the reference after a failure, so a retry cannot create twice.
    if (result.ok) {
      location.assign(createdPageUrl(result.page, SITE_ROOT));
      return;
    }
    button.disabled = false;
  });
}

// My gift pages: the signed-in organiser's own pages.
const myPages = document.querySelector('[data-my-pages]');
if (myPages && session) {
  loadMyPages(base, session.token).then((result) => {
    if (result.ok) myPages.innerHTML = myPagesHTML(result.pages);
    else if (result.status === 401) endSession();
  });
}

// Fee revenue: the figures only come from the admin route; everyone else
// keeps "Admins only".
const adminFees = document.querySelector('[data-admin-fees]');
if (adminFees && session) {
  loadAdminFees(base, session.token).then((result) => {
    adminFees.innerHTML = adminFeesView(result);
  });
}

// Thank-you: the payment named in ?payment=.
const thanks = document.querySelector('[data-thanks]');
if (thanks && !shellRoot) {
  loadPayment(base, params.get('payment')).then((payment) => {
    if (payment) thanks.innerHTML = thanksHTML(payment);
  });
}

// Start: Connect bank (test) links back here with ?bank=connected.
const bank = document.querySelector('[data-bank]');
if (bank && params.get('bank') === 'connected') bank.innerHTML = bankHTML(true);

// Gift page: Copy link (on a shared screen, once screens.js has set the link).
shellReady.then(() => {
  for (const button of document.querySelectorAll('[data-copy]')) {
    const input = document.getElementById(button.dataset.copy);
    if (!input) continue;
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
});
