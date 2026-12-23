// GGS-8: the dashboard's holdings and Value today, read from FinTekkers
// through GET /api/balances, and Fee revenue's revenue balance, through the
// admin-only GET /api/admin/fees (GGS-18). Every test talks to
// test/mockBroker.js on a free loopback port, with figures that differ from
// the old seed holdings (8.5324 TBIL at 49.81, worth 425.00).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, readTree, text, elementWith } from './helpers.js';
import { startBroker } from './mockBroker.js';
import { startGoogle, signInAs } from './mockGoogle.js';
import { LedgerError } from '../src/handlers/fintekkersClient.js';
import { portfolioUuid, REVENUE_PORTFOLIO } from '../src/handlers/ledgerSteps.js';
import { renderBalances, balanceElements, loadBalances, loadAdminFees } from '../src/live.js';
import { balanceRegionsHTML, bookedRevenueHTML, BALANCES_UNAVAILABLE } from '../src/regions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'docs');
const PAGE = 'campaign/demo-gift-2026-11';
const NOW = Date.parse('2026-12-23T14:05:00Z');
const READ_AT = '2026-12-23T14:05:00.000Z';
const OLD_MOCK = ['8.5324', '49.81', 'Value at 24 Nov'];
const READS = new Set(['findPortfolio', 'findSecurity', 'listTransactions', 'latestPrice']);
const ADMIN = { sub: '3000000000000000000003', email: 'admin@example.com', name: 'Admin', exp: NOW / 1000 + 3600 };

// The stub: 200.00 gifted, 3.21 TBIL bought at 50.12 (160.8852, so 39.11
// cash is left), FinTekkers' TBIL price 51.0625 on 22 Dec (3.21 x 51.0625 =
// 163.910625), and 7.43 of fees in revenue.
function seedStub(broker) {
  broker.seed(PAGE, [
    { type: 'DEPOSIT', quantity: '200.00', tradeName: 'Gift from Stub' },
    { type: 'BUY', security: 'TBIL', quantity: '3.2100', price: '50.12', tradeName: 'Sweep to TBIL' },
  ]);
  broker.seed(REVENUE_PORTFOLIO, [{ type: 'DEPOSIT', quantity: '7.43', tradeName: 'Gift grove fee' }]);
  broker.seedPrice({ id: 'TBIL', price: '51.0625', date: '2026-12-22' });
  broker.seedPrice({ id: 'TBIL', price: '51.5', date: '2026-12-22', source: 'TRADE_REPORT' });
}

const STUB_BODY = {
  booked: true,
  page: {
    slug: 'maya-turns-8', portfolio: PAGE, giftedCents: 20000, cashCents: 3911, tbilUnits: '3.2100',
    tbilValueCents: 16391, totalCents: 20302, paidOutCents: 0,
  },
  close: { date: '2026-12-22', close: '51.0625' },
  status: 'live',
  readAt: READ_AT,
};

// Records every client method the API calls, with its arguments; `fail`
// makes every read reject (or `hang` never settle) while it is set.
function recording(client) {
  const log = [];
  const state = { fail: false, hang: false };
  const wrapped = {};
  for (const [name, fn] of Object.entries(client)) {
    wrapped[name] = typeof fn !== 'function' ? fn : (...args) => {
      log.push({ name, args });
      if (state.hang) return new Promise(() => {});
      if (state.fail) return Promise.reject(new LedgerError('UNAVAILABLE', 'FinTekkers Portfolio.Search failed (UNAVAILABLE)'));
      return fn(...args);
    };
  }
  return { client: wrapped, log, state };
}

function quietErrors() {
  const logged = [];
  const real = console.error;
  console.error = (...args) => logged.push(args.join(' '));
  return { logged, restore: () => { console.error = real; } };
}

// A built page as a tiny document: querySelectorAll('[data-balances]') gives
// one element per region; html() puts what was written back into the page.
function fakeDoc(html) {
  const names = [...html.matchAll(/\sdata-balances="([^"]+)"/g)].map((m) => m[1]);
  const els = names.map((name) => ({ name, innerHTML: null, getAttribute: (a) => (a === 'data-balances' ? name : null) }));
  return {
    querySelectorAll: (sel) => (sel === '[data-balances]' ? els : []),
    html() {
      let out = html;
      for (const el of els) {
        if (el.innerHTML === null) continue;
        const outer = elementWith(out, 'div', 'data-balances', el.name);
        const open = /^<div\b[^>]*>/.exec(outer)[0];
        out = out.replace(outer, () => `${open}${el.innerHTML}</div>`);
      }
      return out;
    },
  };
}

const docsPage = (rel) => readFile(path.join(DOCS, rel), 'utf8');
const region = (html, name) => text(elementWith(html, 'div', 'data-balances', name));

// The API with bookings on and an admin who can sign in (google from startGoogle()).
const startAdminServer = (opts, google) => startServer({ ...opts, google, adminEmails: [ADMIN.email] });

// The dashboard as app.js fills it, and Fee revenue's revenue region as the
// admin sees it (from GET /api/admin/fees).
async function rendered(base, google) {
  const dash = fakeDoc(await docsPage('dashboard/maya-turns-8/index.html'));
  await renderBalances(balanceElements(dash), base);
  const { token } = await signInAs(base, google, ADMIN);
  const admin = await loadAdminFees(base, token);
  assert.equal(admin.ok, true, 'the admin gets the fee figures');
  return { dashboard: dash.html(), fees: bookedRevenueHTML(admin.body.ledger) };
}

test('M1 + M2: /api/balances gives exactly the stub, and the built dashboard and Fee revenue show it, labelled Demo data', async () => {
  const broker = await startBroker();
  seedStub(broker);
  const rec = recording(broker.client());
  const google = await startGoogle();
  const api = await startAdminServer({ fintekkers: rec.client, now: () => NOW }, google);
  try {
    const body = await (await fetch(`${api.base}/api/balances`)).json();
    assert.deepEqual(body, { ...STUB_BODY, pending: body.pending });
    assert.ok(Number.isSafeInteger(body.pending));

    const { dashboard, fees } = await rendered(api.base, google);
    const holdings = region(dashboard, 'holdings');
    for (const s of ['Demo data', 'TBIL 3.2100 $51.0625 (close 22 Dec 2026) $163.91', 'Cash — — $39.11', 'Total $203.02']) {
      assert.ok(holdings.includes(s), `holdings lack "${s}": ${holdings}`);
    }
    assert.equal(region(dashboard, 'value-today'), 'Value today Demo data $203.02 TBIL at $51.0625 (close 22 Dec 2026)');
    const revenue = text(fees);
    assert.ok(revenue.includes('Demo data') && revenue.includes('Revenue balance $7.43'), revenue);
    for (const page of [dashboard, fees]) {
      for (const old of OLD_MOCK) assert.ok(!text(page).includes(old), `old mock ${old} on the page`);
      assert.doesNotMatch(text(page), /Last read/, 'live figures carry no stale note');
    }
  } finally {
    await api.close();
    await broker.stop();
    await google.stop();
  }
});

test('R3: the built pages carry every balances region app.js fills, and the prerendered ones show no figures', async () => {
  const dashboard = await docsPage('dashboard/maya-turns-8/index.html');
  const fees = await docsPage('admin/fees/index.html');
  const names = (html) => [...html.matchAll(/\sdata-balances="([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(names(dashboard), ['holdings', 'value-today']);
  assert.deepEqual(names(fees), [], 'Fee revenue only fills in from the admin route');
  assert.deepEqual(Object.keys(balanceRegionsHTML(null)).sort(), names(dashboard));
  assert.equal(region(dashboard, 'value-today'), `Value today Unavailable ${BALANCES_UNAVAILABLE}`);
  assert.equal(region(dashboard, 'holdings'), BALANCES_UNAVAILABLE);
  assert.doesNotMatch(text(fees), /\$\d/, 'no figures in the built Fee revenue page');
  const app = await readFile(path.join(DOCS, 'app.js'), 'utf8');
  assert.match(app, /renderBalances\(balanceRegions, base\)/);
  // The browser copy of the site's data keeps no TBIL holdings or price.
  const data = await readFile(path.join(DOCS, 'data.js'), 'utf8');
  for (const old of ['8.5324', '49.81']) assert.ok(!data.includes(old), old);
});

test('M3: with nothing read yet both pages say Unavailable, with no old mock value', async () => {
  const broker = await startBroker();
  seedStub(broker);
  const rec = recording(broker.client());
  rec.state.fail = true;
  const quiet = quietErrors();
  const google = await startGoogle();
  const api = await startAdminServer({ fintekkers: rec.client, now: () => NOW }, google);
  try {
    const res = await fetch(`${api.base}/api/balances`);
    assert.equal(res.status, 503);
    const { dashboard, fees } = await rendered(api.base, google);
    assert.equal(region(dashboard, 'value-today'), `Value today Unavailable ${BALANCES_UNAVAILABLE}`);
    assert.equal(region(dashboard, 'holdings'), BALANCES_UNAVAILABLE);
    assert.equal(text(fees), BALANCES_UNAVAILABLE);
    for (const page of [dashboard, fees]) {
      for (const old of OLD_MOCK) assert.ok(!text(page).includes(old), `old mock ${old} on the page`);
    }
    assert.ok(!region(dashboard, 'value-today').includes('$'), 'no value at all');
  } finally {
    quiet.restore();
    await api.close();
    await broker.stop();
    await google.stop();
  }
});

test('M3 + R4 + R9: a failed read after the cache period shows the last figures with "Last read … UTC"; failures are cached and reads are shared', async () => {
  const broker = await startBroker();
  seedStub(broker);
  const rec = recording(broker.client());
  let clock = NOW;
  const quiet = quietErrors();
  const google = await startGoogle();
  const api = await startAdminServer({ fintekkers: rec.client, now: () => clock, balancesCacheMs: 30000 }, google);
  try {
    // Two requests at once share one read.
    const [a, b] = await Promise.all([fetch(`${api.base}/api/balances`), fetch(`${api.base}/api/balances`)]);
    assert.deepEqual([a.status, b.status], [200, 200]);
    assert.equal(rec.log.filter((c) => c.name === 'listTransactions').length, 2, 'one read: the page and revenue once each');

    // Within 30 s the cached figures are served with no read.
    let calls = rec.log.length;
    clock += 10_000;
    assert.equal((await (await fetch(`${api.base}/api/balances`)).json()).status, 'live');
    assert.equal(rec.log.length, calls);

    // After 30 s FinTekkers fails: the last figures, as stale, with their read time.
    rec.state.fail = true;
    clock += 30_000;
    const stale = await (await fetch(`${api.base}/api/balances`)).json();
    assert.deepEqual(stale, { ...STUB_BODY, pending: stale.pending, status: 'stale' });
    calls = rec.log.length;
    // The failure is cached too: no new read for 30 s, however many requests.
    clock += 5_000;
    for (let i = 0; i < 3; i += 1) assert.equal((await (await fetch(`${api.base}/api/balances`)).json()).status, 'stale');
    assert.equal(rec.log.length, calls, 'no read while the failure is cached');

    const { dashboard, fees } = await rendered(api.base, google);
    const note = 'FinTekkers could not be read just now. Last read 23 Dec 2026, 14:05 UTC.';
    assert.ok(region(dashboard, 'holdings').includes(note) && region(dashboard, 'holdings').includes('Total $203.02'));
    assert.equal(region(dashboard, 'value-today'), `Value today Demo data $203.02 TBIL at $51.0625 (close 22 Dec 2026) ${note}`);
    assert.ok(text(fees).includes(note) && text(fees).includes('Revenue balance $7.43'));

    // Once the failure period is over, a good read is live again.
    rec.state.fail = false;
    clock += 30_000;
    const back = await (await fetch(`${api.base}/api/balances`)).json();
    assert.equal(back.status, 'live');
    assert.equal(back.readAt, new Date(clock).toISOString());
    assert.ok(quiet.logged.every((l) => l === 'Balances read-back failed: UNAVAILABLE'), quiet.logged.join('\n'));
  } finally {
    quiet.restore();
    await api.close();
    await broker.stop();
    await google.stop();
  }
});

test('M3 + R7 + R8: a read that times out, an API that is down or says anything unexpected each give Unavailable', async () => {
  const broker = await startBroker();
  seedStub(broker);
  const rec = recording(broker.client());
  rec.state.hang = true;
  const quiet = quietErrors();
  const api = await startServer({ fintekkers: rec.client, now: () => NOW, balancesTimeoutMs: 20 });
  try {
    assert.equal((await fetch(`${api.base}/api/balances`)).status, 503, 'the read timed out');
    assert.deepEqual(quiet.logged, ['Balances read-back failed: TIMEOUT']);
  } finally {
    quiet.restore();
    await api.close();
    await broker.stop();
  }

  const good = { ...STUB_BODY, pending: 0 };
  const json = (status, body) => async () => ({ ok: status < 300, status, json: async () => body });
  const variants = {
    'fetch rejects': async () => { throw new TypeError('fetch failed'); },
    'old API 404': json(404, { error: 'not_found' }),
    '500': json(500, { error: 'server_error' }),
    'bad JSON': async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } }),
    'float shares': json(200, { ...good, page: { ...good.page, tbilUnits: 3.21 } }),
    'cents not integers': json(200, { ...good, page: { ...good.page, cashCents: 39.11 } }),
    'non-ISO price date': json(200, { ...good, close: { date: '22/12/2026', close: '51.0625' } }),
    'no read time': json(200, { ...good, readAt: undefined }),
    'unknown status': json(200, { ...good, status: 'mock' }),
  };
  for (const [name, fetchFn] of Object.entries(variants)) {
    assert.equal(await loadBalances('https://api.invalid', 'maya-turns-8', fetchFn), null, name);
    const regions = { holdings: {}, 'value-today': {} };
    await renderBalances(regions, 'https://api.invalid', 'maya-turns-8', fetchFn);
    assert.equal(text(regions.holdings.innerHTML), BALANCES_UNAVAILABLE, name);
    assert.equal(text(regions['value-today'].innerHTML), `Value today Unavailable ${BALANCES_UNAVAILABLE}`, name);
  }
  assert.notEqual(await loadBalances('https://api.invalid', 'maya-turns-8', json(200, good)), null, 'the good body passes');
});

test('M4 + R10 + R14: reads only, only for the demo campaign and revenue, whatever the request; the answer has only the documented keys', async () => {
  const broker = await startBroker();
  seedStub(broker);
  // Another giftgrove record, with extra rows, that must never be read or sent.
  broker.seed('campaign/leo-2027-03', [{ type: 'DEPOSIT', quantity: '999.99', tradeName: 'Gift from Other' }]);
  const rec = recording(broker.client());
  const api = await startServer({ fintekkers: rec.client, now: () => NOW });
  try {
    for (const p of ['/api/balances?page=leo-2027-03', '/api/balances?page=campaign/leo-2027-03', '/api/balances/revenue', '/api/balances/x']) {
      assert.equal((await fetch(api.base + p)).status, 404, p);
    }
    assert.equal(rec.log.length, 0, 'no read for a crafted path');

    const res = await fetch(`${api.base}/api/balances?page=maya-turns-8&id=campaign/leo-2027-03`);
    const raw = await res.text();
    const body = JSON.parse(raw);
    assert.deepEqual(Object.keys(body).sort(), ['booked', 'close', 'page', 'pending', 'readAt', 'status']);
    assert.deepEqual(Object.keys(body.page).sort(), ['cashCents', 'giftedCents', 'paidOutCents', 'portfolio', 'slug', 'tbilUnits', 'tbilValueCents', 'totalCents']);
    assert.deepEqual(Object.keys(body.close).sort(), ['close', 'date']);
    assert.ok(!raw.includes('leo') && !raw.includes('999'), raw);

    assert.ok(rec.log.length > 0);
    assert.deepEqual([...new Set(rec.log.map((c) => c.name))].filter((n) => !READS.has(n)), [], 'read methods only');
    const allowed = new Set([portfolioUuid(PAGE), portfolioUuid(REVENUE_PORTFOLIO)]);
    for (const c of rec.log.filter((x) => x.name === 'findPortfolio' || x.name === 'listTransactions')) {
      assert.ok(allowed.has(c.args[0]), `${c.name}(${c.args[0]})`);
    }
    assert.ok(broker.calls.length > 0 && broker.calls.every((c) => c.method === 'Search'), 'only Search calls reached FinTekkers');
  } finally {
    await api.close();
    await broker.stop();
  }
});

test('R11: POST, PUT and DELETE on /api/balances are 405 and make no FinTekkers call', async () => {
  const broker = await startBroker();
  const rec = recording(broker.client());
  const api = await startServer({ fintekkers: rec.client });
  try {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const res = await fetch(`${api.base}/api/balances`, { method, headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(res.status, 405, method);
    }
    assert.equal(rec.log.length, 0);
    assert.equal(broker.calls.length, 0);
  } finally {
    await api.close();
    await broker.stop();
  }
});

test('guardrail: the read path calls no booking code', async () => {
  const src = await readFile(path.join(ROOT, 'server.js'), 'utf8');
  const readPath = src.slice(src.indexOf('async function readBalances('), src.indexOf('// Routes:'));
  assert.ok(readPath.includes('async function getBalances('), 'the read path was found');
  assert.doesNotMatch(readPath, /create(Transaction|Portfolio)|toTransaction|addBookings|\.drain\(|worker|bus\.emit/);
});

test('M4 + R12: the key never reaches an answer, a header, a log or docs/, also when FinTekkers echoes it', async () => {
  const SENTINEL = 'test-sentinel-key-0123';
  const outputs = async (api) => {
    const res = await fetch(`${api.base}/api/balances`);
    return { status: res.status, out: `${[...res.headers].map(([k, v]) => `${k}: ${v}`).join('\n')}\n${await res.text()}` };
  };
  const check = (s) => {
    assert.ok(!s.includes(SENTINEL), s);
    assert.doesNotMatch(s, /authorization|fintekkers\.org/i);
  };

  // The key FinTekkers expects: a live answer.
  const ok = await startBroker({ key: SENTINEL });
  seedStub(ok);
  const live = await startServer({ fintekkers: ok.client(), now: () => NOW });
  try {
    const { status, out } = await outputs(live);
    assert.equal(status, 200);
    check(out);
  } finally {
    await live.close();
    await ok.stop();
  }

  // A broker that wants another key and echoes the one it got in its error.
  const echo = await startBroker({ key: 'the-broker-wants-another-key' });
  const quiet = quietErrors();
  const api = await startServer({ fintekkers: echo.client({ apiKey: SENTINEL }), now: () => NOW });
  try {
    const { status, out } = await outputs(api);
    assert.equal(status, 503);
    check(out);
    assert.ok(quiet.logged.length > 0, 'the failure was logged');
    for (const line of quiet.logged) check(line);
  } finally {
    quiet.restore();
    await api.close();
    await echo.stop();
  }
  // The one Authorization header in docs/ is the organiser's own session
  // (live.js, GGS-18), never the FinTekkers key.
  const SESSION_HEADER = 'Authorization: `Bearer ${token}`';
  for (const [rel, buf] of Object.entries(readTree(DOCS))) {
    if (!/\.(html|js|css|txt|svg)$/.test(rel)) continue;
    const body = buf.toString('utf8');
    assert.equal(body.split(SESSION_HEADER).length - 1, rel === 'live.js' ? 1 : 0, `${rel}: session header`);
    check(body.replace(SESSION_HEADER, ''));
  }
});
