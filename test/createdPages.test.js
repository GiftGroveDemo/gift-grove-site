// GGS-17: Start creates a real gift page. Each test starts its own API (port
// 0, temp store) against test/mockBroker.js and signs in with GGS-18's test
// sign-in (test/mockGoogle.js). The screens are the files the build writes
// (pages() in build.js), run through src/screens.js on a stand-in document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { startServer } from './helpers.js';
import { startBroker } from './mockBroker.js';
import { startGoogle, signInAs, bearerHeaders } from './mockGoogle.js';
import { fakeDocument, textOf, linkNamed, formEntries, checkRadio } from './fakeDom.js';
import { pages } from '../build.js';
import { wireShell } from '../src/screens.js';
import {
  startFields, createPage, createdPageUrl, paymentFields, submitPayment, thanksUrl, loadAdminFees, adminFeesView,
} from '../src/live.js';
import { startStatusHTML, PAGE_NOT_FOUND, DASHBOARD_SIGNIN } from '../src/regions.js';
import { portfolioUuid, REVENUE_PORTFOLIO } from '../src/handlers/ledgerSteps.js';

const SITE_ROOT = 'https://giftgrovedemo.github.io/gift-grove-site/';
const MAYA = 'campaign/demo-gift-2026-11';
const SUCCESS = '4242 4242 4242 4242';
const A = { sub: '1000000000000000000001', email: 'ana@example.com', name: 'Ana' };
const B = { sub: '2000000000000000000002', email: 'bo@example.com', name: 'Bo' };
const ADMIN = { sub: '3000000000000000000003', email: 'admin@example.com', name: 'Admin' };
const NOTE = 'Leo dreams of a red bike.';
const MESSAGE = 'Happy birthday, Leo!';
const EVIL = '<img src=x onerror=alert(1)>';

const json = (body, headers = {}) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const pageBody = (over = {}) => ({
  who: 'Leo', occasion: 'Birthday', date: '2027-03-02', goalCents: 50000, payoutDate: '2027-04-01', note: NOTE, idempotencyKey: randomUUID(), ...over,
});
const payBody = (over = {}) => ({ amount: '100', name: 'Ana', message: MESSAGE, payWith: SUCCESS, idempotencyKey: randomUUID(), ...over });

// The API with bookings on (a mock broker) and sign-in on, plus the built screens.
async function withWorld(fn, opts = {}) {
  const broker = await startBroker();
  const google = await startGoogle();
  const api = await startServer({ fintekkers: broker.client(), google, adminEmails: [ADMIN.email], ...opts });
  try {
    await api.drain();
    const built = pages({ apiBase: api.base });
    const screen = (file, search = '') => fakeDocument(built[file], { search });
    return await fn({ api, broker, google, screen, built });
  } finally {
    await api.close();
    await broker.stop();
    await google.stop();
  }
}

// A request function for live.js that records every path it asks for.
function recorder() {
  const calls = [];
  const request = (url, init) => {
    const u = new URL(url);
    calls.push(u.pathname + u.search);
    return fetch(url, init);
  };
  return { calls, request };
}

async function createAs(api, token, over = {}) {
  const res = await fetch(`${api.base}/api/pages`, json(pageBody(over), bearerHeaders(token)));
  assert.equal(res.status, 201);
  return (await res.json()).page;
}

const rowsOf = (broker, name) => broker.rowsIn(name).map((r) => [r.type, r.quantity, r.tradeName]);

test('metric 1: A creates a page and gives $100 with 4242; the deposit books to its own portfolio and the fee to revenue, as tenant giftgrove; nothing to Maya', async () => {
  await withWorld(async ({ api, broker, google }) => {
    const a = await signInAs(api.base, google, A);
    const page = await createAs(api, a.token);
    assert.equal(page.portfolio, 'campaign/leo-2027-03');
    const mayaBefore = broker.rowsIn(MAYA).length;
    const revenueBefore = broker.rowsIn(REVENUE_PORTFOLIO).length;

    const res = await fetch(`${api.base}/api/payments`, json(payBody({ page: page.slug })));
    assert.equal(res.status, 201);
    const { payment } = await res.json();
    assert.equal(payment.pageId, 'leo-2027-03');
    assert.equal((await api.drain()).pending, 0);

    assert.deepEqual(rowsOf(broker, 'campaign/leo-2027-03'), [['DEPOSIT', '100.00', 'Gift from Ana']]);
    const revenue = broker.rowsIn(REVENUE_PORTFOLIO).slice(revenueBefore);
    assert.deepEqual(revenue.map((r) => [r.type, r.quantity, r.tradeName]), [['DEPOSIT', '5.00', 'Gift grove fee']]);
    assert.equal(broker.rowsIn(MAYA).length, mayaBefore, "nothing new in Maya's portfolio");
    assert.ok(broker.calls.length > 0 && broker.calls.every((c) => c.tenant === 'giftgrove'), 'every call as tenant giftgrove');
  });
});

test('metric 1: Start lands A on the new page, which shows "Your gift page is ready", its share link and its dashboard link', async () => {
  await withWorld(async ({ api, google, screen }) => {
    const a = await signInAs(api.base, google, A);
    // The Start form as built, filled in as A would.
    const start = screen('start/index.html');
    const form = start.querySelector('[data-start-form]');
    form.querySelector('input[name="who"]').value = 'Leo';
    form.querySelector('input[name="date"]').value = '2027-03-02';
    form.querySelector('input[name="goal"]').value = '500';
    form.querySelector('input[name="payout"]').value = '2027-04-01';
    form.querySelector('textarea[name="note"]').value = NOTE;
    form.querySelector('input[name="idempotency_key"]').value = randomUUID();
    const fields = startFields(formEntries(form));
    assert.equal(fields.note, NOTE);
    const made = await createPage(api.base, { ...fields, occasion: 'Birthday' }, fetch, a.token);
    assert.equal(made.ok, true, made.message);

    const landing = new URL(createdPageUrl(made.page, SITE_ROOT));
    assert.equal(landing.pathname + landing.search, '/gift-grove-site/g/?p=leo-2027-03&created=1');

    const doc = screen('g/index.html', landing.search);
    const result = await wireShell({ doc, base: api.base, token: a.token });
    assert.equal(result.status, 200);
    const ready = doc.querySelector('[data-created]');
    assert.equal(ready.hidden, false);
    assert.ok(textOf(ready).includes('Your gift page is ready'), textOf(ready));
    assert.equal(linkNamed(ready, 'Share link').getAttribute('href'), '/gift-grove-site/g/?p=leo-2027-03');
    assert.equal(linkNamed(ready, 'Dashboard').getAttribute('href'), '/gift-grove-site/dashboard/?p=leo-2027-03');
    assert.equal(doc.querySelector('[data-share-url]').value, '/gift-grove-site/g/?p=leo-2027-03', 'the share box has no created=1');
    assert.equal(linkNamed(doc.body, 'Open your dashboard').getAttribute('href'), '/gift-grove-site/dashboard/?p=leo-2027-03');
    assert.equal(doc.querySelector('[data-owner-only]').hidden, false);
  });
});

test("metric 1: after A gives $100, Give, thanks, the public page and A's dashboard all show this page and its own figures, never Maya's", async () => {
  await withWorld(async ({ api, google, screen }) => {
    const a = await signInAs(api.base, google, A);
    const page = await createAs(api, a.token);

    // Give: the page's own screen sets its page field, and Pay sends it.
    const give = screen('g/give/index.html', `?p=${page.slug}`);
    assert.equal((await wireShell({ doc: give, base: api.base })).status, 200);
    const form = give.querySelector('[data-give-form]');
    assert.equal(form.querySelector('input[name="page"]').value, 'leo-2027-03');
    assert.ok(textOf(give.body).includes('Give to Leo'), textOf(give.body));
    assert.equal(give.querySelector('[data-pay]').disabled, false, 'Pay is enabled once the page loads');
    checkRadio(form, 'amount', '100');
    form.querySelector('input[name="name"]').value = 'Ana';
    form.querySelector('textarea[name="message"]').value = MESSAGE;
    form.querySelector('input[name="idempotency_key"]').value = randomUUID();
    const fields = paymentFields(formEntries(form));
    assert.equal(fields.page, 'leo-2027-03');
    assert.equal(fields.amount, '100');
    const paid = await submitPayment(api.base, fields);
    assert.equal(paid.ok, true, paid.message);

    // Thanks: this page's screen, with its title and the $100.
    const thanks = new URL(thanksUrl(paid.payment, SITE_ROOT));
    assert.equal(thanks.pathname, '/gift-grove-site/g/thanks/');
    assert.equal(thanks.searchParams.get('p'), 'leo-2027-03');
    assert.equal(thanks.searchParams.get('payment'), paid.payment.id);
    const thanksDoc = screen('g/thanks/index.html', thanks.search);
    await wireShell({ doc: thanksDoc, base: api.base });
    const thanksText = textOf(thanksDoc.querySelector('[data-thanks]'));
    assert.ok(thanksText.includes('Your $100.00 gift is on its way to Leo.'), thanksText);
    assert.ok(thanksText.includes('Back to Leo: Birthday'), thanksText);

    // The public page, opened by a guest.
    const pub = screen('g/index.html', `?p=${page.slug}`);
    await wireShell({ doc: pub, base: api.base });
    const field = (name) => textOf(pub.querySelector(`[data-page-field="${name}"]`));
    assert.deepEqual(
      ['title', 'occasion', 'date', 'note', 'child'].map(field),
      ['Leo: Birthday', 'Birthday', '2 March 2027', NOTE, 'Leo'],
    );
    const progress = textOf(pub.querySelector('[data-region="progress"]'));
    assert.ok(progress.includes('$100 of $500') && progress.includes('1 gifts'), progress);
    const wall = textOf(pub.querySelector('[data-region="wall"]'));
    assert.equal(wall, `${MESSAGE} Ana gave $100`);

    // A's dashboard, once the bookings are in FinTekkers.
    await api.drain();
    const dash = screen('dashboard/index.html', `?p=${page.slug}`);
    assert.equal((await wireShell({ doc: dash, base: api.base, token: a.token })).status, 200);
    const d = textOf(dash.body);
    for (const s of ['Leo: Birthday', 'FinTekkers portfolio campaign/leo-2027-03', 'Given so far $100.00 1 gifts', `Ana $100.00 ${MESSAGE}`, 'Goal $500']) {
      assert.ok(d.includes(s), `dashboard lacks "${s}": ${d}`);
    }
    const holdings = textOf(dash.querySelector('[data-balances="holdings"]'));
    assert.ok(holdings.includes('Read back from FinTekkers portfolio campaign/leo-2027-03. Gifted $100.00.'), holdings);
    assert.ok(holdings.includes('Cash — — $100.00'), holdings);

    for (const [name, doc] of [['give', give], ['thanks', thanksDoc], ['public', pub], ['dashboard', dash]]) {
      const t = textOf(doc.body);
      for (const maya of ['Maya', 'Grandma Rose', 'Uncle Dev', 'demo-gift-2026-11', '$425']) {
        assert.ok(!t.includes(maya), `${name} shows ${maya}`);
      }
    }
  });
});

test("metric 1: for B and logged out, no dashboard link, the dashboard says to log in and asks for no gifts or balances; the API answers 403 and 401", async () => {
  await withWorld(async ({ api, google, screen }) => {
    const a = await signInAs(api.base, google, A);
    const b = await signInAs(api.base, google, B);
    const page = await createAs(api, a.token);
    assert.equal((await fetch(`${api.base}/api/payments`, json(payBody({ page: page.slug })))).status, 201);
    await api.drain();

    for (const [who, token, status] of [['B', b.token, 403], ['logged out', '', 401]]) {
      const pub = screen('g/index.html', `?p=${page.slug}&created=1`);
      await wireShell({ doc: pub, base: api.base, token });
      assert.equal(pub.querySelector('[data-owner-only]').hidden, true, `${who}: dashboard link hidden`);
      assert.equal(pub.querySelector('[data-created]').hidden, true, `${who}: no ready panel`);

      const rec = recorder();
      const dash = screen('dashboard/index.html', `?p=${page.slug}`);
      const result = await wireShell({ doc: dash, base: api.base, token, request: rec.request });
      assert.equal(result.status, status, who);
      const t = textOf(dash.querySelector('[data-shell]'));
      assert.ok(t.startsWith(DASHBOARD_SIGNIN), `${who}: ${t}`);
      for (const s of ['$100', 'campaign/leo-2027-03', MESSAGE, 'Ana']) assert.ok(!t.includes(s), `${who} sees ${s}`);
      assert.deepEqual(rec.calls.filter((c) => /^\/api\/(balances|gifts)/.test(c)), [], `${who}: no gifts or balances asked for`);

      const headers = token ? bearerHeaders(token) : {};
      const balances = await fetch(`${api.base}/api/balances?page=${page.slug}`, { headers });
      assert.equal(balances.status, status, `${who}: balances`);
      const body = await balances.json();
      assert.ok(!Object.hasOwn(body, 'page') && !JSON.stringify(body).includes('100'), `${who}: ${JSON.stringify(body)}`);
      const dashApi = await fetch(`${api.base}/api/pages/${page.slug}/dashboard`, { headers });
      assert.equal(dashApi.status, status, `${who}: dashboard API`);
      assert.ok(!JSON.stringify(await dashApi.json()).includes(MESSAGE));
    }
    const own = await fetch(`${api.base}/api/balances?page=${page.slug}`, { headers: bearerHeaders(a.token) });
    assert.equal(own.status, 200);
    assert.equal((await own.json()).page.giftedCents, 10000);
  });
});

test('metric 2: an unknown slug shows "We couldn\'t find that gift page" on all four screens; a bad or missing one makes no request at all', async () => {
  await withWorld(async ({ api, google, screen }) => {
    const a = await signInAs(api.base, google, A);
    const files = ['g/index.html', 'g/give/index.html', 'g/thanks/index.html', 'dashboard/index.html'];
    for (const file of files) {
      const rec = recorder();
      const doc = screen(file, '?p=zed-2031-01&payment=gift_x');
      const result = await wireShell({ doc, base: api.base, token: a.token, request: rec.request });
      assert.equal(result.status, 404, file);
      assert.ok(textOf(doc.body).includes(PAGE_NOT_FOUND), `${file}: ${textOf(doc.body)}`);
      assert.deepEqual(rec.calls, ['/api/pages/zed-2031-01'], `${file}: only the page itself is asked for`);

      for (const search of ['?p=..%2Fx', '?p=MAYA-TURNS-8', '?p=__proto__', '?p=', '', `?p=${'a'.repeat(61)}`]) {
        const bad = recorder();
        const badDoc = screen(file, search);
        assert.equal((await wireShell({ doc: badDoc, base: api.base, token: a.token, request: bad.request })).status, 404, `${file} ${search}`);
        assert.ok(textOf(badDoc.body).includes(PAGE_NOT_FOUND), `${file} ${search}`);
        assert.deepEqual(bad.calls, [], `${file} ${search}: no request`);
        assert.ok(!textOf(badDoc.body).includes('Maya'), `${file} ${search}: no fallback to Maya`);
      }
    }
  });
});

test("metric 3: after a page is created and given to, Maya's page, gifts and FinTekkers figures are the same, and Fee revenue counts the new fee", async () => {
  const NOW = Date.now();
  await withWorld(async ({ api, broker, google }) => {
    const admin = await signInAs(api.base, google, ADMIN);
    const read = async () => ({
      gifts: await (await fetch(`${api.base}/api/gifts`)).json(),
      giftsByPage: await (await fetch(`${api.base}/api/gifts?page=maya-turns-8`)).json(),
      page: await (await fetch(`${api.base}/api/pages/maya-turns-8`)).json(),
      dashboard: await (await fetch(`${api.base}/api/pages/maya-turns-8/dashboard`)).json(),
      balances: await (await fetch(`${api.base}/api/balances`)).json(),
      rows: broker.rowsIn(MAYA),
    });
    const fees = async () => (await (await fetch(`${api.base}/api/admin/fees`, { headers: bearerHeaders(admin.token) })).json()).fees;
    const before = await read();
    const feesBefore = await fees();
    assert.equal(before.balances.booked, true);
    assert.deepEqual(before.gifts, before.giftsByPage);

    const a = await signInAs(api.base, google, A);
    const page = await createAs(api, a.token);
    assert.equal((await fetch(`${api.base}/api/payments`, json(payBody({ page: page.slug })))).status, 201);
    await api.drain();

    assert.deepEqual(await read(), before);
    const after = await fees();
    assert.equal(after.feeCents, feesBefore.feeCents + 500);
    assert.equal(after.pages, 2);
    const row = after.rows.find((r) => r.slug === 'leo-2027-03');
    assert.deepEqual([row.title, row.count, row.givenCents, row.feeCents], ['Leo: Birthday', 1, 10000, 500]);
    assert.deepEqual(after.rows.find((r) => r.slug === 'maya-turns-8'), feesBefore.rows[0], "Maya's row is unchanged");
  }, { now: () => NOW });
});

test('metric 3: the Fee revenue screen, from GGS-18\'s admin fees, shows a total with the new page\'s fee and a row for it', async () => {
  await withWorld(async ({ api, google }) => {
    const admin = await signInAs(api.base, google, ADMIN);
    const before = await loadAdminFees(api.base, admin.token);
    const a = await signInAs(api.base, google, A);
    const page = await createAs(api, a.token);
    assert.equal((await fetch(`${api.base}/api/payments`, json(payBody({ page: page.slug })))).status, 201);
    const after = await loadAdminFees(api.base, admin.token);
    assert.equal(after.ok, true);
    const html = adminFeesView(after);
    const total = (before.body.fees.feeCents + 500) / 100;
    assert.ok(textOf(fakeDocument(html).body).includes(`Fee revenue $${total.toFixed(2)}`), html);
    assert.ok(html.includes('href="/gift-grove-site/g/?p=leo-2027-03">Leo: Birthday</a>'), 'a row for the new page');
  });
});

test('guardrail 2: a portfolio in the payment body is ignored; the booking uses the stored page\'s portfolio', async () => {
  await withWorld(async ({ api, broker, google }) => {
    const a = await signInAs(api.base, google, A);
    const page = await createAs(api, a.token);
    const mayaBefore = broker.rowsIn(MAYA).length;
    const res = await fetch(`${api.base}/api/payments`, json(payBody({
      page: page.slug, portfolio: MAYA, portfolioSlug: 'demo-gift-2026-11', pageId: 'maya-turns-8', portfolioUuid: portfolioUuid(MAYA),
    })));
    assert.equal(res.status, 201);
    assert.equal((await res.json()).payment.pageId, 'leo-2027-03');
    await api.drain();
    assert.deepEqual(rowsOf(broker, 'campaign/leo-2027-03'), [['DEPOSIT', '100.00', 'Gift from Ana']]);
    assert.equal(broker.rowsIn(MAYA).length, mayaBefore);
  });
});

test('guardrail 3: bad and unknown slugs answer 404 on every endpoint, never with Maya\'s data, and save nothing', async () => {
  await withWorld(async ({ api, google }) => {
    const a = await signInAs(api.base, google, A);
    const auth = { headers: bearerHeaders(a.token) };
    const bad = ['../x', 'MAYA-TURNS-8', '__proto__', '', 'a'.repeat(61), 'zed-2031-01', 'constructor', 'maya-turns-8 '];
    for (const slug of bad) {
      const q = encodeURIComponent(slug);
      const answers = [
        ['gifts', await fetch(`${api.base}/api/gifts?page=${q}`, auth)],
        ['balances', await fetch(`${api.base}/api/balances?page=${q}`, auth)],
        ['payments', await fetch(`${api.base}/api/payments`, json(payBody({ page: slug }), bearerHeaders(a.token)))],
        ['page', await fetch(`${api.base}/api/pages/${q}`, auth)],
        ['dashboard', await fetch(`${api.base}/api/pages/${q}/dashboard`, auth)],
      ];
      for (const [name, res] of answers) {
        assert.equal(res.status, 404, `${name} ${JSON.stringify(slug)}`);
        const raw = await res.text();
        assert.ok(!raw.includes('Maya') && !raw.includes('Grandma'), `${name} ${JSON.stringify(slug)}: ${raw}`);
      }
    }
    // A page of the wrong type is refused too; none of it was saved.
    assert.equal((await fetch(`${api.base}/api/payments`, json(payBody({ page: ['maya-turns-8'] })))).status, 404);
    assert.equal((await fetch(`${api.base}/api/payments`, json(payBody({ page: null })))).status, 404, 'null is not the demo page');
    const gifts = await (await fetch(`${api.base}/api/gifts`)).json();
    assert.equal(gifts.gifts.length, 3, 'no payment was saved for a bad page');
  });
});

test('guardrail 3: a hostile note and message show as plain text on the screens, with no element made from them', async () => {
  await withWorld(async ({ api, google, screen }) => {
    const a = await signInAs(api.base, google, A);
    const page = await createAs(api, a.token, { note: EVIL, who: 'Leo <b>' });
    assert.equal((await fetch(`${api.base}/api/payments`, json(payBody({ page: page.slug, message: EVIL, name: EVIL })))).status, 201);
    await api.drain();

    const pub = screen('g/index.html', `?p=${page.slug}`);
    await wireShell({ doc: pub, base: api.base });
    const note = pub.querySelector('[data-page-field="note"]');
    assert.equal(note.textContent, EVIL);
    assert.equal(note.elements.length, 0, 'no element in the note');
    assert.equal(pub.querySelector('[data-page-field="child"]').textContent, 'Leo <b>');
    assert.ok(textOf(pub.querySelector('[data-region="wall"]')).includes(EVIL));

    const dash = screen('dashboard/index.html', `?p=${page.slug}`);
    await wireShell({ doc: dash, base: api.base, token: a.token });
    const give = screen('g/give/index.html', `?p=${page.slug}`);
    await wireShell({ doc: give, base: api.base });
    for (const doc of [pub, dash, give]) {
      assert.equal(doc.querySelectorAll('img').length, 0, 'no img element made');
      assert.equal(doc.querySelectorAll('b').length, 0, 'no b element made');
    }
    assert.ok(textOf(dash.body).includes(EVIL));
  });
  // Source check: page fields go in with textContent only; innerHTML only ever
  // takes the escaping region functions' HTML.
  const screens = await readFile(new URL('../src/screens.js', import.meta.url), 'utf8');
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(screens, /el\.textContent = FIELDS\[name\]\(page\)/);
  const allowed = new Set(['summaryHTML', 'thanksHTML', 'pageStatusHTML', 'dashboardView', 'html', 'authHTML', 'startStatusHTML', 'myPagesHTML', 'adminFeesView', 'bankHTML']);
  for (const [name, src] of [['screens.js', screens], ['app.js', app]]) {
    const sets = [...src.matchAll(/\.innerHTML\s*=\s*([A-Za-z]+)/g)].map((m) => m[1]);
    assert.ok(sets.length > 0, name);
    for (const fn of sets) assert.ok(allowed.has(fn), `${name} sets innerHTML from ${fn}`);
  }
});

test('guardrail 4: an owner in the body is ignored, and the public page never carries owner or account fields', async () => {
  await withWorld(async ({ api, google }) => {
    const a = await signInAs(api.base, google, A);
    const b = await signInAs(api.base, google, B);
    const page = await createAs(api, a.token, { ownerId: B.sub, ownerSub: B.sub, owner: B.email });
    const allKeys = (v) => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...allKeys(x)]) : []);
    for (const [who, token, isOwner] of [['A', a.token, true], ['B', b.token, false], ['logged out', '', false]]) {
      const res = await fetch(`${api.base}/api/pages/${page.slug}`, { headers: token ? bearerHeaders(token) : {} });
      assert.equal(res.status, 200, who);
      const raw = await res.text();
      const body = JSON.parse(raw);
      assert.equal(body.page.isOwner, isOwner, who);
      for (const k of ['ownerId', 'ownerSub', 'owner', 'sub', 'email', 'idempotencyKey', 'portfolioSlug']) {
        assert.ok(!allKeys(body).includes(k), `${who}: ${k}`);
      }
      for (const s of [A.sub, A.email, B.sub, B.email]) assert.ok(!raw.includes(s), `${who}: ${s}`);
    }
    assert.equal((await fetch(`${api.base}/api/pages/${page.slug}/dashboard`, { headers: bearerHeaders(b.token) })).status, 403, 'B is not made the owner');
    assert.equal((await fetch(`${api.base}/api/pages/maya-turns-8`, { headers: bearerHeaders(a.token) }).then((r) => r.json())).page.isOwner, false);
  });
});

test('guardrail 4: POST /api/pages with no session answers 401 and books no portfolio; Start shows the sign-in message', async () => {
  await withWorld(async ({ api, broker }) => {
    const res = await fetch(`${api.base}/api/pages`, json(pageBody()));
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error, 'signin_required');
    await api.drain();
    assert.ok(!broker.portfolioNames().includes('campaign/leo-2027-03'), 'no portfolio');
    assert.equal((await fetch(`${api.base}/api/pages/leo-2027-03`)).status, 404, 'no page');
    const result = await createPage(api.base, pageBody(), fetch, '');
    assert.equal(result.status, 401);
    assert.equal(startStatusHTML(result), 'Please sign in with Google first.');
  });
});

test("guardrail 4: GGS-18's /dashboard/?page=<slug> links still open the owner's dashboard, as /dashboard/?p=<slug> does", async () => {
  await withWorld(async ({ api, google, screen }) => {
    const a = await signInAs(api.base, google, A);
    const page = await createAs(api, a.token);
    for (const search of [`?page=${page.slug}`, `?p=${page.slug}`]) {
      const doc = screen('dashboard/index.html', search);
      assert.equal((await wireShell({ doc, base: api.base, token: a.token })).status, 200, search);
      assert.ok(textOf(doc.body).includes('FinTekkers portfolio campaign/leo-2027-03'), search);
    }
    // Signed out, the dashboard screen keeps GGS-18's "Log in to see this dashboard".
    const out = screen('dashboard/index.html', `?page=${page.slug}`);
    assert.ok(textOf(out.body).includes(DASHBOARD_SIGNIN), 'as built');
    await wireShell({ doc: out, base: api.base });
    assert.ok(textOf(out.querySelector('[data-shell]')).startsWith(DASHBOARD_SIGNIN));
  });
});
