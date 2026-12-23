// GGS-7: booking each paid gift and fee into FinTekkers, the sweep and the
// payout, and the balances read back. Every test talks to test/mockBroker.js
// on a free loopback port; nothing here reaches api.fintekkers.org.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer, buildSite, readTree, text, elements, attr } from './helpers.js';
import { startBroker, TEST_KEY } from './mockBroker.js';
import { startGoogle, signInAs, bearerHeaders } from './mockGoogle.js';
import { createServer } from '../server.js';
import { PAYMENT_SUCCEEDED } from '../src/events.js';
import { createFintekkersClient, LedgerError } from '../src/handlers/fintekkersClient.js';
import { uuid5, portfolioUuid, toTransaction, REVENUE_PORTFOLIO, USD } from '../src/handlers/ledgerSteps.js';
import { renderBalances, loadBalances, createPage, startFields } from '../src/live.js';
import { startStatusHTML, bookedRevenueHTML } from '../src/regions.js';

const PAGE = 'campaign/demo-gift-2026-11';
const SUCCESS = '4242 4242 4242 4242';
// The demo closes: 24 Nov is real (as in config/tbil-closes.json); the 24 Dec
// sale price is a test fixture only and never leaves test/.
const SWEEP_CLOSE = { date: '2026-11-24', close: '49.81', settle: '2026-11-25', source: 'Owner-supplied close, GGS-5 review 22 Dec 2026' };
const SALE_FIXTURE = { date: '2026-12-24', close: '49.965', settle: '2026-12-28', source: 'Test fixture (not a real close)' };
const CLOSES = [SWEEP_CLOSE, SALE_FIXTURE];

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
const hosts = [];
const realConnect = net.Socket.prototype.connect;
before(() => {
  net.Socket.prototype.connect = function connect(...args) {
    const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
    hosts.push(typeof opts === 'object' && opts !== null ? opts.host ?? opts.path ?? 'localhost' : args[1] ?? 'localhost');
    return realConnect.apply(this, args);
  };
});
after(() => {
  net.Socket.prototype.connect = realConnect;
});

function pay(base, { amount = '100', name = 'Ana', message = 'Happy birthday!', key = randomUUID() } = {}) {
  const body = JSON.stringify({ amount, name, message, payWith: SUCCESS, idempotencyKey: key });
  return fetch(`${base}/api/payments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
}

// POST /api/pages as the organiser whose session token is given (GGS-18).
function postPage(base, over = {}, token = '') {
  const body = { who: 'Leo', occasion: 'Birthday', date: '2027-03-02', goalCents: 50000, payoutDate: '2027-04-01', idempotencyKey: randomUUID(), ...over };
  const auth = token ? bearerHeaders(token) : {};
  return fetch(`${base}/api/pages`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth }, body: JSON.stringify(body) });
}

// The "Gift grove revenue" balances, as an admin reads them from GET /api/admin/fees.
const ADMIN = { sub: '3000000000000000000003', email: 'admin@example.com', name: 'Admin' };
async function adminLedger(base, google) {
  const { token } = await signInAs(base, google, ADMIN);
  const res = await fetch(`${base}/api/admin/fees`, { headers: bearerHeaders(token) });
  assert.equal(res.status, 200);
  return (await res.json()).ledger;
}

const bookings = (file) => JSON.parse(readFileSync(file, 'utf8')).bookings;
const tempStore = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'giftgrove-book-'));
  return { file: path.join(dir, 'store.json'), remove: () => rmSync(dir, { recursive: true, force: true }) };
};
const inPortfolio = (rows, name) => rows.filter((r) => r.portfolioUuid === portfolioUuid(name));
const closedPort = async () => {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
};

// A stand-in for the holdings region app.js fills.
const stubRegions = () => ({ holdings: { innerHTML: '' } });

test('M1: Ana pays $100 through the checkout; exactly one 100.00 deposit "Gift from Ana" to the page and one 5.00 fee to revenue, nothing for processing', async () => {
  const broker = await startBroker();
  const api = await startServer({ fintekkers: broker.client(), tbilCloses: CLOSES, today: () => '2026-11-23' });
  try {
    await api.drain(); // the seed page, revenue and the three seed gifts
    const before = broker.created().length;
    const res = await pay(api.base);
    assert.equal(res.status, 201);
    const { payment } = await res.json();
    assert.deepEqual(await api.drain(), { done: 10, pending: 0, failed: 0 });

    const fresh = broker.created().slice(before);
    assert.equal(fresh.length, 2, 'exactly two new transactions');
    const [deposit, fee] = fresh;
    assert.equal(deposit.uuid, uuid5(`tx:${payment.id}:deposit`));
    assert.deepEqual(
      [deposit.type, deposit.quantity, deposit.price, deposit.tradeName, deposit.role, deposit.positionStatus],
      ['DEPOSIT', '100.00', '1', 'Gift from Ana', 'CUSTOMER_PRINCIPAL', 'EXECUTED'],
    );
    assert.equal(deposit.portfolioUuid, portfolioUuid(PAGE));
    assert.equal(deposit.tradeDate, payment.createdAt.slice(0, 10));
    assert.equal(deposit.settleDate, deposit.tradeDate);
    assert.deepEqual([fee.type, fee.quantity, fee.tradeName, fee.role], ['DEPOSIT', '5.00', 'Gift grove fee', 'BUSINESS_INCOME']);
    assert.equal(fee.portfolioUuid, portfolioUuid(REVENUE_PORTFOLIO));

    // Card processing (3.20) passes straight through: kept on the job, booked nowhere.
    assert.equal(payment.processingCents, 320);
    assert.ok(!broker.created().some((t) => t.quantity === '3.20'), 'no processing booking');
    const job = bookings(api.storeFile).find((b) => b.key === `${payment.id}:deposit`);
    assert.equal(job.payload.processingCents, 320);
    assert.equal(job.status, 'done');
    assert.equal(job.fintekkersId, deposit.uuid);
    assert.ok(broker.calls.length > 0 && broker.calls.every((c) => c.tenant === 'giftgrove' && c.key === TEST_KEY));
  } finally {
    await api.close();
    await broker.stop();
  }
});

test('M1: replaying the payment (event again, same POST again, restart, crash after accept) books nothing more', async () => {
  const broker = await startBroker();
  const client = broker.client();
  const store = tempStore();
  const api = await startServer({ storeFile: store.file, fintekkers: client, tbilCloses: CLOSES, today: () => '2026-11-23' });
  let api2;
  try {
    await api.drain();
    const key = randomUUID();
    const { payment } = await (await pay(api.base, { key })).json();
    await api.drain();
    const booked = broker.created().length;

    const record = JSON.parse(readFileSync(api.storeFile, 'utf8')).payments.find((p) => p.id === payment.id);
    api.bus.emit(PAYMENT_SUCCEEDED, record);
    await api.drain();
    assert.equal((await pay(api.base, { key })).status, 200);
    await api.drain();
    await api.close();
    api2 = await startServer({ storeFile: store.file, fintekkers: client, tbilCloses: CLOSES, today: () => '2026-11-23' });
    assert.equal((await api2.drain()).pending, 0);
    assert.equal(JSON.parse(readFileSync(store.file, 'utf8')).payments.length, 2, 'the restart kept the store');
    assert.equal(broker.created().length, booked, 'no new creates after three replays');

    // Crash after accept: FinTekkers holds the transaction, the job is still pending.
    const { payment: second } = await (await pay(api2.base, { amount: '25', name: 'Bo' })).json();
    const job = bookings(api2.storeFile).find((b) => b.key === `${second.id}:deposit`);
    await client.findSecurity(USD);
    await client.createTransaction(toTransaction(job));
    const sent = broker.received.length;
    await api2.drain();
    assert.equal(broker.received.filter((t) => t.uuid === job.uuid).length, 1, 'the deposit was created once');
    assert.equal(broker.received.length, sent + 1, 'only the fee was created by the rerun');
    assert.equal(bookings(api2.storeFile).find((b) => b.key === job.key).status, 'done');
  } finally {
    await api2?.close();
    await broker.stop();
    store.remove();
  }
});

test('M1: with FinTekkers down the checkout still answers 201; the job stays pending and books once after restart', async () => {
  const broker = await startBroker();
  const dead = createFintekkersClient({ apiKey: TEST_KEY, target: `127.0.0.1:${await closedPort()}` });
  const errors = [];
  const realError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  const store = tempStore();
  const api = await startServer({ storeFile: store.file, fintekkers: dead, tbilCloses: CLOSES, today: () => '2026-11-23' });
  let api2;
  try {
    const res = await pay(api.base);
    assert.equal(res.status, 201);
    const { payment } = await res.json();
    const result = await api.drain();
    assert.equal(result.done, 0);
    const job = bookings(api.storeFile).find((b) => b.key === `${payment.id}:deposit`);
    assert.equal(job.status, 'pending');
    await api.close();
    console.error = realError;

    // Restarted later (past the retry backoff) with FinTekkers back.
    api2 = await startServer({
      storeFile: store.file, fintekkers: broker.client(), tbilCloses: CLOSES, today: () => '2026-11-23', now: () => Date.now() + 3600_000,
    });
    assert.equal((await api2.drain()).pending, 0);
    assert.equal(broker.received.filter((t) => t.uuid === job.uuid).length, 1);
  } finally {
    console.error = realError;
    dead.close();
    await api2?.close();
    await broker.stop();
    store.remove();
  }
});

test('M2: each created page gets exactly one portfolio, also on a retry or a restart; its gifts book only to it', async () => {
  const broker = await startBroker();
  const client = broker.client();
  const store = tempStore();
  const google = await startGoogle();
  const api = await startServer({ storeFile: store.file, fintekkers: client, tbilCloses: CLOSES, today: () => '2026-11-23', google });
  let api2;
  try {
    const { token } = await signInAs(api.base, google);
    const keyA = randomUUID();
    const a = await postPage(api.base, { idempotencyKey: keyA }, token);
    assert.equal(a.status, 201);
    assert.deepEqual((await a.json()).page, { slug: 'leo-2027-03', title: 'Leo: Birthday', portfolio: 'campaign/leo-2027-03', booking: 'pending' });
    const b = await postPage(api.base, { who: 'Zoë', occasion: 'New baby', date: '2027-05-10', payoutDate: '2027-06-01' }, token);
    assert.equal(b.status, 201);
    assert.equal((await b.json()).page.portfolio, 'campaign/zoe-2027-05');

    const again = await postPage(api.base, { idempotencyKey: keyA }, token);
    assert.equal(again.status, 200);
    assert.equal((await again.json()).page.slug, 'leo-2027-03');
    const taken = await postPage(api.base, {}, token);
    assert.equal(taken.status, 409);
    assert.equal((await taken.json()).error, 'slug_taken');
    assert.equal((await postPage(api.base, { idempotencyKey: keyA, goalCents: 60000 }, token)).status, 409);
    // "Demo Gift" in Nov 2026 would reuse the demo page's portfolio, campaign/demo-gift-2026-11.
    const demo = await postPage(api.base, { who: 'Demo Gift', date: '2026-11-20', payoutDate: '2026-12-20' }, token);
    assert.equal(demo.status, 409);
    assert.equal((await demo.json()).error, 'slug_taken');
    assert.equal(bookings(store.file).some((b) => b.key === 'page:demo-gift-2026-11:portfolio'), false);

    // A gift for each page (created pages cannot take payments yet, so the event is emitted directly).
    const gift = (pageId, guestName, giftCents) => api.bus.emit(PAYMENT_SUCCEEDED, {
      id: `gift_${randomUUID()}`, pageId, giftCents, processingCents: 0, feeCents: 0, totalCents: giftCents, feeBps: 0,
      last4: '4242', guestName, message: '', idempotencyKey: randomUUID(), createdAt: '2027-03-05T10:00:00.000Z',
    });
    gift('leo-2027-03', 'Ana', 2500);
    gift('zoe-2027-05', 'Bo', 5000);
    await api.drain();
    await api.close();
    api2 = await startServer({ storeFile: store.file, fintekkers: client, tbilCloses: CLOSES, today: () => '2026-11-23' });
    assert.equal((await api2.drain()).pending, 0);
    assert.equal(JSON.parse(readFileSync(store.file, 'utf8')).pages.length, 2, 'the restart kept the pages');

    for (const name of ['campaign/leo-2027-03', 'campaign/zoe-2027-05']) {
      assert.equal(broker.portfolioNames().filter((n) => n === name).length, 1, name);
    }
    const creates = broker.calls.filter((c) => c.service === 'Portfolio' && c.method === 'CreateOrUpdate');
    assert.equal(creates.length, 4, 'revenue, the demo page and the two created pages, once each');
    assert.deepEqual(broker.rowsIn('campaign/leo-2027-03').map((r) => [r.tradeName, r.quantity]), [['Gift from Ana', '25.00']]);
    assert.deepEqual(broker.rowsIn('campaign/zoe-2027-05').map((r) => [r.tradeName, r.quantity]), [['Gift from Bo', '50.00']]);
    assert.ok(!broker.rowsIn(PAGE).some((r) => r.tradeName === 'Gift from Ana' || r.tradeName === 'Gift from Bo'));
  } finally {
    await api2?.close();
    await broker.stop();
    await google.stop();
    store.remove();
  }
});

test('POST /api/pages refuses bad pages, bad keys and non-JSON', async () => {
  const google = await startGoogle();
  const api = await startServer({ google });
  try {
    const { token } = await signInAs(api.base, google);
    const cases = [
      [{ who: '' }, 400, 'invalid_page'],
      [{ who: 'x'.repeat(61) }, 400, 'invalid_page'],
      [{ occasion: 'Party' }, 400, 'invalid_page'],
      [{ date: '2027-02-30' }, 400, 'invalid_page'],
      [{ goalCents: 100 }, 400, 'invalid_page'],
      [{ payoutDate: '2027-03-01' }, 400, 'invalid_page'],
      [{ idempotencyKey: 'short' }, 400, 'invalid_key'],
    ];
    for (const [over, status, error] of cases) {
      const res = await postPage(api.base, over, token);
      assert.equal(res.status, status, JSON.stringify(over));
      assert.equal((await res.json()).error, error, JSON.stringify(over));
    }
    const res = await fetch(`${api.base}/api/pages`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'who=Leo' });
    assert.equal(res.status, 415);
  } finally {
    await api.close();
    await google.stop();
  }
});

test('M2: Start sends the form through createPage(); created, taken and offline each show their own text; with no API it opens the example', async () => {
  const site = await buildSite('');
  try {
    const html = readTree(site.dir)['start/index.html'].toString('utf8');
    const [form] = elements(html, 'form');
    assert.equal(attr(form.attrs, 'action'), '/gift-grove-site/g/maya-turns-8/');
    assert.ok(/\sdata-start-form\b/.test(form.attrs));
    const status = elements(form.inner, 'p').find((p) => /data-start-status/.test(p.attrs));
    assert.equal(text(status.inner), 'Demo: opens the example page for Maya.');
  } finally {
    site.remove();
  }
  const fields = startFields([['who', 'Leo'], ['occasion', 'Birthday'], ['date', '2027-03-02'], ['goal', '500'], ['payout', '2027-04-01'], ['idempotency_key', 'k-12345678'], ['note', 'x']]);
  assert.deepEqual(fields, { who: 'Leo', occasion: 'Birthday', date: '2027-03-02', goalCents: 50000, payoutDate: '2027-04-01', note: 'x', idempotencyKey: 'k-12345678' });

  const answer = (status, body) => async () => ({ ok: status < 300, status, json: async () => body });
  const created = await createPage('https://api.example', fields, answer(201, { page: { slug: 'leo-2027-03', title: 'Leo: Birthday', portfolio: 'campaign/leo-2027-03', booking: 'pending' } }));
  const taken = await createPage('https://api.example', fields, answer(409, { error: 'slug_taken', message: 'There is already a gift page for that name and month.' }));
  const offline = await createPage('https://api.example', fields, async () => { throw new TypeError('fetch failed'); });
  const texts = [created, taken, offline].map((r) => text(startStatusHTML(r)));
  assert.ok(texts[0].startsWith('Gift page created: Leo: Birthday. Its FinTekkers portfolio campaign/leo-2027-03'), texts[0]);
  assert.ok(texts[0].endsWith('Opening your gift page…'), 'GGS-17: a created page opens at once and takes gifts');
  assert.equal(texts[1], 'There is already a gift page for that name and month.');
  assert.equal(texts[2], 'Gift pages cannot be created right now.');
  assert.equal(new Set(texts).size, 3);
  let calls = 0;
  assert.equal((await createPage('', fields, async () => { calls += 1; })).status, 0);
  assert.equal(calls, 0, 'no API base: no request');
});

test('M3 + M4: the demo sweep buys 8.5324 TBIL at 49.81 for 425.00; the payout sells, moves 1.32 interest to revenue and pays out 425.00; read-back follows', async () => {
  const broker = await startBroker();
  let day = '2026-11-23';
  const google = await startGoogle();
  const api = await startServer({ fintekkers: broker.client(), tbilCloses: CLOSES, today: () => day, google, adminEmails: [ADMIN.email] });
  try {
    await api.drain();
    assert.ok(!broker.created().some((t) => t.type === 'BUY'), 'no buy before the sweep date');

    day = '2026-11-24';
    await api.drain();
    const buys = broker.received.filter((t) => t.type === 'BUY');
    assert.equal(buys.length, 1);
    const [buy] = buys;
    assert.deepEqual([buy.quantity, buy.price, buy.tradeDate, buy.settleDate, buy.role, buy.positionStatus],
      ['8.5324', '49.81', '2026-11-24', '2026-11-25', 'CUSTOMER_PRINCIPAL', 'EXECUTED']);
    assert.equal(buy.portfolioUuid, portfolioUuid(PAGE));
    assert.equal(buy.children.length, 0, 'no child transactions sent');
    const sweep = bookings(api.storeFile).find((b) => b.key === 'page:maya-turns-8:sweep');
    assert.equal(sweep.payload.cashCents, 42500, 'the sweep buys the 425.00 of gifts');
    await api.drain();
    assert.equal(broker.received.filter((t) => t.type === 'BUY').length, 1, 'a second drain buys nothing');

    // Read-back after the sweep: the cash leg is counted once, so cash is about 0.
    const swept = await (await fetch(`${api.base}/api/balances`)).json();
    assert.deepEqual([swept.page.cashCents, swept.page.tbilUnits, swept.page.giftedCents], [0, '8.5324', 42500]);
    assert.equal((await adminLedger(api.base, google)).revenue.totalCents, 2125);

    const sent = broker.received.length;
    day = '2026-12-24';
    await api.drain();
    const payout = broker.received.slice(sent);
    assert.deepEqual(payout.map((t) => [t.type, t.quantity, t.price, t.role, t.tradeName]), [
      ['SELL', '8.5324', '49.965', 'CUSTOMER_PRINCIPAL', 'TBIL sale'],
      ['WITHDRAWAL', '1.32', '1', 'CUSTOMER_PRINCIPAL', 'Interest to revenue'],
      ['DEPOSIT', '1.32', '1', 'BUSINESS_INCOME', 'TBIL interest'],
      ['WITHDRAWAL', '425.00', '1', 'CUSTOMER_PRINCIPAL', 'Payout'],
    ]);
    assert.deepEqual(payout.map((t) => t.portfolioUuid), [PAGE, PAGE, REVENUE_PORTFOLIO, PAGE].map(portfolioUuid));
    assert.ok(payout.every((t) => t.positionStatus === 'EXECUTED' && t.tradeDate === '2026-12-24' && t.children.length === 0));
    const jobs = Object.fromEntries(bookings(api.storeFile).map((b) => [b.key, b]));
    const k = (s) => `page:maya-turns-8:payout:${s}`;
    assert.deepEqual(jobs[k('sell')].after, ['page:maya-turns-8:sweep']);
    assert.deepEqual(jobs[k('interest-out')].after, [k('sell')]);
    assert.deepEqual(jobs[k('interest-in')].after, [k('interest-out'), 'portfolio:revenue']);
    assert.equal(jobs[k('withdrawal')].after[0], k('interest-in'));
    await api.drain();
    assert.equal(broker.received.length, sent + 4, 'the payout books once');

    const paid = await (await fetch(`${api.base}/api/balances`)).json();
    assert.deepEqual([paid.page.tbilUnits, paid.page.cashCents, paid.page.paidOutCents], ['0.0000', 0, 42500]);
    const revenue = (await adminLedger(api.base, google)).revenue;
    assert.deepEqual([revenue.feeCents, revenue.interestCents, revenue.totalCents], [2125, 132, 2125 + 132]);
  } finally {
    await api.close();
    await broker.stop();
    await google.stop();
  }
});

test('M3: the sweep waits while a deposit is still booking, then buys once; a late gift stays as cash and is in the payout', async () => {
  const broker = await startBroker();
  const client = broker.client();
  const seedDeposit = uuid5('tx:seed:maya-turns-8:1:deposit');
  let down = true;
  const flaky = {
    ...client,
    createTransaction: async (tx) => {
      if (down && tx.uuid === seedDeposit) throw new LedgerError('UNAVAILABLE', 'FinTekkers createOrUpdate failed (UNAVAILABLE)');
      return client.createTransaction(tx);
    },
  };
  let day = '2026-11-24';
  let clock = Date.now();
  const realError = console.error;
  console.error = () => {};
  const api = await startServer({ fintekkers: flaky, tbilCloses: CLOSES, today: () => day, now: () => clock });
  try {
    await api.drain();
    assert.ok(!broker.received.some((t) => t.type === 'BUY'), 'no sweep while Grandma Rose\'s deposit is pending');
    down = false;
    clock += 3600_000;
    await api.drain();
    console.error = realError;
    const buys = broker.received.filter((t) => t.type === 'BUY');
    assert.equal(buys.length, 1);
    assert.equal(buys[0].quantity, '8.5324');

    // A gift paid on 1 Dec, after the sweep: booked as cash, not swept.
    api.bus.emit(PAYMENT_SUCCEEDED, {
      id: 'gift_late', pageId: 'maya-turns-8', giftCents: 5000, processingCents: 175, feeCents: 250, totalCents: 5425, feeBps: 500,
      last4: '4242', guestName: 'Late Lu', message: '', idempotencyKey: randomUUID(), createdAt: '2026-12-01T09:00:00.000Z',
    });
    await api.drain();
    assert.equal(broker.received.filter((t) => t.type === 'BUY').length, 1);
    const late = await (await fetch(`${api.base}/api/balances`)).json();
    assert.deepEqual([late.page.cashCents, late.page.tbilUnits, late.page.giftedCents], [5000, '8.5324', 47500]);

    day = '2026-12-24';
    await api.drain();
    const withdrawals = broker.received.filter((t) => t.tradeName === 'Payout');
    assert.deepEqual(withdrawals.map((t) => t.quantity), ['475.00']);
    assert.equal(broker.received.find((t) => t.tradeName === 'TBIL interest').quantity, '1.32');
  } finally {
    console.error = realError;
    await api.close();
    await broker.stop();
  }
});

test('M3: no payout without a real close for the payout date; once the close is there it runs once', async () => {
  const broker = await startBroker();
  const client = broker.client();
  const store = tempStore();
  const api = await startServer({ storeFile: store.file, fintekkers: client, tbilCloses: [SWEEP_CLOSE], today: () => '2026-12-24' });
  let api2;
  try {
    await api.drain();
    assert.equal(broker.received.filter((t) => t.type === 'BUY').length, 1);
    assert.ok(!broker.received.some((t) => t.type === 'SELL' || t.type === 'WITHDRAWAL'), 'payout waits for its close');
    await api.close();
    api2 = await startServer({ storeFile: store.file, fintekkers: client, tbilCloses: CLOSES, today: () => '2026-12-24' });
    await api2.drain();
    await api2.drain();
    assert.equal(broker.received.filter((t) => t.type === 'BUY').length, 1);
    assert.equal(broker.received.filter((t) => t.type === 'SELL').length, 1);
    assert.equal(broker.received.filter((t) => t.tradeName === 'Payout').length, 1);
  } finally {
    await api2?.close();
    await broker.stop();
    store.remove();
  }
});

test("GGS-17 metric 4: a created page's sweep and payout run on its own dates and touch only its portfolio and Gift grove revenue", async () => {
  // Test fixtures only (not real closes), for the created page's own dates.
  const LEO_CLOSES = [
    { date: '2027-03-02', close: '50.00', settle: '2027-03-03', source: 'Test fixture (not a real close)' },
    { date: '2027-04-01', close: '50.25', settle: '2027-04-02', source: 'Test fixture (not a real close)' },
  ];
  const LEO = 'campaign/leo-2027-03';
  const broker = await startBroker();
  let day = '2027-03-01';
  const google = await startGoogle();
  const api = await startServer({ fintekkers: broker.client(), tbilCloses: LEO_CLOSES, today: () => day, google });
  try {
    const { token } = await signInAs(api.base, google);
    assert.equal((await postPage(api.base, {}, token)).status, 201);
    const paid = await fetch(`${api.base}/api/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page: 'leo-2027-03', amount: '100', name: 'Ana', message: '', payWith: SUCCESS, idempotencyKey: randomUUID() }),
    });
    assert.equal(paid.status, 201);
    await api.drain();
    const booked = broker.received.length;
    const mayaRows = broker.rowsIn(PAGE).length;
    assert.ok(!broker.received.some((t) => t.type === 'BUY'), 'no sweep the day before its date');

    day = '2027-03-02';
    await api.drain();
    const buys = broker.received.filter((t) => t.type === 'BUY');
    assert.equal(buys.length, 1);
    assert.deepEqual([buys[0].quantity, buys[0].price, buys[0].tradeDate, buys[0].portfolioUuid], ['2.0000', '50.00', '2027-03-02', portfolioUuid(LEO)]);
    assert.ok(bookings(api.storeFile).some((b) => b.key === 'page:leo-2027-03:sweep' && b.status === 'done'));

    day = '2027-03-31';
    await api.drain();
    assert.ok(!broker.received.some((t) => t.type === 'SELL'), 'no payout before its payout date');

    day = '2027-04-01';
    await api.drain();
    const payout = broker.received.filter((t) => t.tradeDate === '2027-04-01');
    assert.deepEqual(payout.map((t) => [t.type, t.quantity, t.tradeName]), [
      ['SELL', '2.0000', 'TBIL sale'],
      ['WITHDRAWAL', '0.50', 'Interest to revenue'],
      ['DEPOSIT', '0.50', 'TBIL interest'],
      ['WITHDRAWAL', '100.00', 'Payout'],
    ]);
    assert.deepEqual(payout.map((t) => t.portfolioUuid), [LEO, LEO, REVENUE_PORTFOLIO, LEO].map(portfolioUuid));
    const allowed = new Set([LEO, REVENUE_PORTFOLIO].map(portfolioUuid));
    assert.ok(broker.received.slice(booked).every((t) => allowed.has(t.portfolioUuid)), 'only its portfolio and revenue');
    assert.equal(broker.rowsIn(PAGE).length, mayaRows, "nothing booked to Maya's portfolio");
    assert.ok(broker.calls.every((c) => c.tenant === 'giftgrove'));
    const jobs = bookings(api.storeFile).filter((b) => b.kind === 'sweep' || /:payout:/.test(b.key));
    assert.ok(jobs.length > 0 && jobs.every((b) => b.pageSlug === 'leo-2027-03'), 'no sweep or payout for Maya without her closes');
  } finally {
    await api.close();
    await broker.stop();
    await google.stop();
  }
});

test('M3: a missing TBIL fails the sweep with a clear message and creates nothing', async () => {
  const broker = await startBroker({ securities: ['USD'] });
  const realError = console.error;
  console.error = () => {};
  const api = await startServer({ fintekkers: broker.client(), tbilCloses: CLOSES, today: () => '2026-11-24' });
  try {
    const result = await api.drain();
    assert.equal(result.failed, 1);
    const sweep = bookings(api.storeFile).find((b) => b.key === 'page:maya-turns-8:sweep');
    assert.equal(sweep.status, 'failed');
    assert.equal(sweep.error, 'FinTekkers security EXCH_TICKER/TBIL not found in tenant giftgrove');
    assert.ok(!broker.received.some((t) => t.type === 'BUY'));
    assert.ok(!broker.calls.some((c) => c.service === 'Security' && c.method !== 'Search'), 'no security is created');
  } finally {
    console.error = realError;
    await api.close();
    await broker.stop();
  }
});

test('M4: the dashboard and Fee revenue show what FinTekkers reads back, never the site\'s own totals, also right after a payment', async () => {
  const broker = await startBroker();
  broker.seed(PAGE, [{ type: 'DEPOSIT', quantity: '123.45', tradeName: 'Gift from Seed' }]);
  broker.seed(REVENUE_PORTFOLIO, [{ type: 'DEPOSIT', quantity: '6.17', tradeName: 'Gift grove fee' }]);
  const google = await startGoogle();
  const api = await startServer({ fintekkers: broker.client(), tbilCloses: CLOSES, today: () => '2026-11-23', google, adminEmails: [ADMIN.email] });
  try {
    const body = await (await fetch(`${api.base}/api/balances`)).json();
    assert.equal(body.booked, true);
    assert.deepEqual([body.page.giftedCents, body.page.cashCents, body.page.totalCents], [12345, 12345, 12345]);
    const ledger = await adminLedger(api.base, google);
    assert.equal(ledger.revenue.feeCents, 617);

    const regions = stubRegions();
    await renderBalances(regions, api.base);
    assert.ok(text(regions.holdings.innerHTML).includes('Total $123.45'), regions.holdings.innerHTML);
    assert.ok(!regions.holdings.innerHTML.includes('425.00'), 'not the seed gifts the site knows');
    const revenue = bookedRevenueHTML(ledger);
    assert.ok(text(revenue).includes('Fees booked $6.17'));
    assert.ok(!revenue.includes('21.25'), 'not the fees the site works out');

    // A payment the worker has not booked yet does not show up as booked.
    assert.equal((await pay(api.base)).status, 201);
    const after = stubRegions();
    await renderBalances(after, api.base);
    assert.ok(text(after.holdings.innerHTML).includes('Total $123.45'));
    assert.ok(!after.holdings.innerHTML.includes('223.45'));
  } finally {
    await api.close();
    await broker.stop();
    await google.stop();
  }
});

test('M4: not booked yet, bookings off and an unreachable API each say so', async () => {
  const broker = await startBroker();
  const google = await startGoogle();
  const api = await startServer({ fintekkers: broker.client(), tbilCloses: CLOSES, google, adminEmails: [ADMIN.email] });
  const off = await startServer({ google, adminEmails: [ADMIN.email] });
  try {
    const empty = stubRegions();
    await renderBalances(empty, api.base);
    assert.equal(text(empty.holdings.innerHTML).startsWith('Not yet booked in FinTekkers.'), true, empty.holdings.innerHTML);
    assert.equal(text(bookedRevenueHTML(await adminLedger(api.base, google))).startsWith('Not yet booked in FinTekkers.'), true);
    assert.equal(text(bookedRevenueHTML(await adminLedger(off.base, google))), 'Booked balances are unavailable right now.', 'bookings off');

    const res = await fetch(`${off.base}/api/balances`);
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'ledger_unavailable', message: 'Booked balances are unavailable right now.' });
    const unavailable = stubRegions();
    await renderBalances(unavailable, off.base);
    assert.equal(text(unavailable.holdings.innerHTML), 'Booked balances are unavailable right now.');

    const down = stubRegions();
    await renderBalances(down, `http://127.0.0.1:${await closedPort()}`);
    assert.equal(text(down.holdings.innerHTML), 'Booked balances are unavailable right now.');
    assert.equal((await fetch(`${api.base}/api/balances?page=nope`)).status, 404);
    let calls = 0;
    assert.equal(await loadBalances('', 'maya-turns-8', async () => { calls += 1; }), null);
    assert.equal(calls, 0);
  } finally {
    await api.close();
    await off.close();
    await broker.stop();
    await google.stop();
  }
});

test('an empty store against a broker that already holds the rows books nothing', async () => {
  const broker = await startBroker();
  const client = broker.client();
  const first = await startServer({ fintekkers: client, tbilCloses: CLOSES, today: () => '2026-11-24' });
  await first.drain();
  await first.close();
  const sent = broker.received.length;
  const portfolios = broker.calls.filter((c) => c.service === 'Portfolio' && c.method === 'CreateOrUpdate').length;
  const fresh = await startServer({ fintekkers: client, tbilCloses: CLOSES, today: () => '2026-11-24' });
  try {
    const result = await fresh.drain();
    assert.equal(result.pending + result.failed, 0);
    assert.equal(broker.received.length, sent, 'no transaction created twice');
    assert.equal(broker.calls.filter((c) => c.service === 'Portfolio' && c.method === 'CreateOrUpdate').length, portfolios);
  } finally {
    await fresh.close();
    await broker.stop();
  }
});

test('the key never leaks: not in errors, logs, stored jobs or API answers', async () => {
  const broker = await startBroker({ key: 'the-broker-wants-another-key' });
  const logged = [];
  const realError = console.error;
  console.error = (...args) => logged.push(args.join(' '));
  const client = broker.client({ apiKey: TEST_KEY });
  const api = await startServer({ fintekkers: client, tbilCloses: CLOSES, today: () => '2026-11-23' });
  try {
    await assert.rejects(client.findPortfolio(portfolioUuid(PAGE)), (err) => {
      assert.ok(err instanceof LedgerError);
      assert.equal(err.code, 'UNAUTHENTICATED');
      assert.ok(err.message.includes('[redacted]') && !err.message.includes(TEST_KEY), err.message);
      return true;
    });
    await pay(api.base);
    await api.drain();
    const res = await fetch(`${api.base}/api/balances`);
    assert.equal(res.status, 503);
    const answers = [await res.text(), await (await fetch(`${api.base}/api/gifts`)).text()];
    console.error = realError;
    const jobs = bookings(api.storeFile);
    assert.ok(jobs.some((j) => j.error), 'the failures were stored');
    for (const out of [...answers, ...logged, ...jobs.map((j) => j.error ?? ''), readFileSync(api.storeFile, 'utf8')]) {
      assert.ok(!out.includes(TEST_KEY), out);
    }
    const docs = readTree(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'docs'));
    assert.ok(!Object.values(docs).some((b) => b.includes(TEST_KEY)));
  } finally {
    console.error = realError;
    await api.close();
    await broker.stop();
  }
});

test('tests never use the environment key, and the client refuses any host but FinTekkers', async () => {
  const saved = { key: process.env.FINTEKKERS_API_KEY, off: process.env.GIFTGROVE_BOOKINGS };
  process.env.FINTEKKERS_API_KEY = 'developer-shell-key';
  try {
    const api = await startServer();
    try {
      assert.equal((await pay(api.base)).status, 201);
      assert.deepEqual(await api.drain(), { done: 0, pending: 2, failed: 0 });
      assert.equal((await fetch(`${api.base}/api/balances`)).status, 503);
    } finally {
      await api.close();
    }
    // The kill switch: with GIFTGROVE_BOOKINGS=0 the API makes no client even with a key.
    process.env.GIFTGROVE_BOOKINGS = '0';
    const dir = tempStore();
    const server = createServer({ storeFile: dir.file });
    assert.equal(server.bookings.enabled, false);
    dir.remove();
  } finally {
    for (const [name, v] of [['FINTEKKERS_API_KEY', saved.key], ['GIFTGROVE_BOOKINGS', saved.off]]) {
      if (v === undefined) delete process.env[name];
      else process.env[name] = v;
    }
  }
  assert.throws(() => createFintekkersClient({ apiKey: 'x', target: 'evil.example:443' }), /only api\.fintekkers\.org/);
  assert.throws(() => createFintekkersClient({ apiKey: 'x', target: 'localhost:50051' }), /only api\.fintekkers\.org/);
  assert.equal(createFintekkersClient({ apiKey: '' }), null, 'no key: bookings off, no connection');
});

test('nothing in this file connected anywhere but loopback', () => {
  assert.ok(hosts.length > 0, 'the socket spy saw the test requests');
  for (const host of hosts) assert.ok(LOOPBACK.has(host), `outbound connection to ${host}`);
});
