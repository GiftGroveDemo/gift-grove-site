import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  startServer, buildSite, startSite, get, text, elements, attr, readTree, SITE, DEMO_NOTE,
} from './helpers.js';
import { createServer } from '../server.js';
import { parseOrigins, corsHeaders, PAGES_ORIGIN } from '../src/cors.js';
import { createLimiter } from '../src/rateLimit.js';
import {
  apiBase, loadLive, submitPayment, loadPayment, paymentFields, thanksUrl, liveRegions, payState,
} from '../src/live.js';
import { thanksHTML, regionsHTML } from '../src/regions.js';
import { gifts as seedGifts } from '../src/data.js';

const SUCCESS = '4242 4242 4242 4242';
const DECLINE = '4000 0000 0000 0002';
const UNAVAILABLE = 'Payments are unavailable right now.';
const GIVE = 'g/maya-turns-8/give/index.html';
const PAGE_FILES = {
  home: 'index.html',
  start: 'start/index.html',
  gift: 'g/maya-turns-8/index.html',
  give: GIVE,
  dashboard: 'dashboard/maya-turns-8/index.html',
  my: 'my/index.html',
  fees: 'admin/fees/index.html',
};

const storeBytes = (file) => (existsSync(file) ? readFileSync(file) : null);
const storedPayments = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).payments : []);

// A stand-in for document: just enough for apiBase().
const docOf = (html) => ({
  querySelector: () => {
    const tag = /<meta\b[^>]*name="giftgrove-api"[^>]*>/.exec(html)?.[0];
    return tag ? { getAttribute: (n) => attr(tag, n) } : null;
  },
});

// The Give form's fields as a browser would submit them, from the built page:
// the checked pill, the selected card, the hidden key (filled in as app.js
// does) and the typed name and message.
function giveFormEntries(html, { name, message, card }) {
  const [form] = elements(html, 'form');
  const entries = [];
  for (const m of form.inner.matchAll(/<input\b[^>]*>/g)) {
    const n = attr(m[0], 'name');
    if (!n || (attr(m[0], 'type') === 'radio' && !/\schecked\b/.test(m[0]))) continue;
    if (n === 'name') entries.push([n, name]);
    else if (n === 'idempotency_key') entries.push([n, randomUUID()]);
    else entries.push([n, attr(m[0], 'value') ?? '']);
  }
  assert.ok(/name="message"/.test(form.inner));
  entries.push(['message', message]);
  const select = elements(form.inner, 'select').find((s) => attr(s.attrs, 'name') === 'pay_with');
  const values = elements(select.inner, 'option').map((o) => attr(o.attrs, 'value'));
  assert.ok(values.includes(card), `${card} is an option`);
  entries.push(['pay_with', card]);
  return entries;
}

// The data-region names on a built page.
const regionNames = (html) => new Set([...html.matchAll(/\sdata-region="([^"]+)"/g)].map((m) => m[1]));

// The Pay button and its status on a built Give page.
function payButton(html) {
  const button = elements(html, 'button').find((b) => text(b.inner).startsWith('Pay'));
  const status = elements(html, 'p').find((p) => /data-pay-status/.test(p.attrs));
  return { disabled: /\sdisabled\b/.test(button.attrs), status: text(status.inner) };
}

test('M2 + R8 + R9: from the static Give page, a $100 4242 payment is saved through the API; decline saves nothing', async () => {
  const api = await startServer();
  const site = await buildSite(api.base);
  try {
    const html = readTree(site.dir)[GIVE].toString('utf8');
    const base = apiBase(docOf(html));
    assert.equal(base, api.base, 'the built page names the API');

    // R8: the browser's preflight from the Pages site.
    const pre = await fetch(`${base}/api/payments`, {
      method: 'OPTIONS',
      headers: { Origin: PAGES_ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
    });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), PAGES_ORIGIN);
    assert.match(pre.headers.get('access-control-allow-headers'), /content-type/i);
    assert.match(pre.headers.get('access-control-allow-methods'), /POST/);

    // R9: the decline card saves nothing and keeps the key for a retry.
    const fields = paymentFields(giveFormEntries(html.replace('value="50" checked', 'value="50"').replace('value="100"', 'value="100" checked'),
      { name: 'Ana', message: 'Happy 8th!', card: DECLINE }));
    assert.equal(fields.amount, '100');
    const withOrigin = (url, init) => fetch(url, { ...init, headers: { ...init?.headers, Origin: PAGES_ORIGIN } });
    const declined = await submitPayment(base, fields, withOrigin);
    assert.deepEqual(declined, { ok: false, status: 402, message: 'Your test card was declined. Nothing was charged.' });
    assert.equal(storeBytes(api.storeFile), null, 'nothing saved');

    const res = await withOrigin(`${base}/api/payments`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...fields, payWith: SUCCESS }),
    });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('access-control-allow-origin'), PAGES_ORIGIN);
    const { payment } = await res.json();
    assert.deepEqual(
      [payment.giftCents, payment.processingCents, payment.feeCents, payment.totalCents, payment.last4, payment.guestName],
      [10000, 320, 500, 10820, '4242', 'Ana'],
    );
    assert.ok(!('idempotencyKey' in payment) && !JSON.stringify(payment).includes('4242 4242'));
    const stored = storedPayments(api.storeFile);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].idempotencyKey, fields.idempotencyKey, 'the retry used the same key');
    assert.doesNotMatch(readFileSync(api.storeFile, 'utf8'), /\d{13,}/);
  } finally {
    site.remove();
    await api.close();
  }
});

test('R5 + R6: paymentFields() maps the built form to the POST body; liveRegions() shows the new gift on the gift page and dashboard', async () => {
  const api = await startServer();
  const site = await buildSite(api.base);
  try {
    const tree = readTree(site.dir);
    const html = tree[GIVE].toString('utf8');
    const entries = giveFormEntries(html, { name: 'Ana', message: 'Happy 8th!', card: SUCCESS });
    const key = new Map(entries).get('idempotency_key');
    assert.deepEqual(paymentFields([...entries, ['other', 'x']]), {
      amount: '50', name: 'Ana', message: 'Happy 8th!', payWith: SUCCESS, idempotencyKey: key,
    });

    const before = await loadLive(api.base);
    const names = new Set(Object.keys(liveRegions(before)));
    const onPages = new Set();
    for (const file of Object.values(PAGE_FILES)) {
      for (const n of regionNames(tree[file].toString('utf8'))) {
        assert.ok(names.has(n), `${file}: region ${n} has no live HTML`);
        onPages.add(n);
      }
    }
    assert.deepEqual([...names].sort(), [...onPages].sort(), 'every live region is on a page');

    const paid = await submitPayment(api.base, { ...paymentFields(entries), amount: '100' });
    assert.equal(paid.ok, true);
    const live = await loadLive(api.base);
    assert.equal(live.gifts.length, seedGifts.length + 1);
    const regions = liveRegions(live);
    const wall = text(regions.wall);
    assert.ok(wall.includes('Happy 8th! Ana gave $100'), wall);
    assert.ok(text(regions['gift-rows']).includes('Ana $100.00 Happy 8th!'));
    assert.ok(text(regions['dashboard-stats']).includes('Given so far $525.00 4 gifts'));
    assert.ok(text(regions.progress).includes('$525 of $1,000'));
    for (const [n, h] of Object.entries(regions)) assert.ok(!h.includes('Demo data'), `${n}: no demo label`);
  } finally {
    site.remove();
    await api.close();
  }
});

test('R7: thanksUrl() points at the built Thanks page; loadPayment() gives $108.20 in the GGS-6 thank-you', async () => {
  const api = await startServer();
  const site = await buildSite(api.base);
  const pages = await startSite(site.dir);
  try {
    const paid = await submitPayment(api.base, { amount: '100', name: 'Ana', message: '', payWith: SUCCESS, idempotencyKey: randomUUID() });
    const url = new URL(thanksUrl(paid.payment, `${pages.base}${SITE}/`));
    assert.equal(url.pathname, `${SITE}/g/maya-turns-8/thanks/`);
    assert.equal(url.searchParams.get('payment'), paid.payment.id);
    const shell = await get(pages.base, url.pathname + url.search);
    assert.equal(shell.res.status, 200);
    assert.ok(shell.html.includes('data-thanks'));
    assert.ok(text(shell.html).includes(`We could not load this gift. ${UNAVAILABLE}`), 'prerendered notice');

    const payment = await loadPayment(api.base, paid.payment.id);
    assert.equal(payment.totalCents, 10820);
    const t = text(thanksHTML(payment));
    assert.ok(t.includes('Thank you, Ana!'));
    assert.ok(t.includes('Your $100.00 gift is on its way to Maya. You paid $108.20.'));
    assert.ok(t.includes('Card processing (2.9% + 30¢) $3.20'));
    assert.ok(t.includes('Gift grove fee (5%) $5.00'));
    assert.ok(t.includes('paid with the test card ending 4242'));

    assert.equal(await loadPayment(api.base, 'gift_unknown'), null);
    assert.equal((await fetch(`${api.base}/api/payments/gift_unknown`)).status, 404);
  } finally {
    await pages.close();
    site.remove();
    await api.close();
  }
});

test('M3: with the API down, all six pages render with labelled demo gifts, Pay is unavailable and nothing is saved', async () => {
  // A port that was free a moment ago: nothing listens there.
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const closed = `http://127.0.0.1:${probe.address().port}`;
  await new Promise((resolve) => probe.close(resolve));

  const site = await buildSite(closed);
  const pages = await startSite(site.dir);
  try {
    const html = {};
    for (const [key, file] of Object.entries(PAGE_FILES)) {
      const p = `${SITE}/${file.replace(/index\.html$/, '')}`;
      const { res, html: body } = await get(pages.base, p);
      assert.equal(res.status, 200, p);
      assert.ok(text(body).includes(DEMO_NOTE), `${key}: demo note`);
      html[key] = body;
    }
    for (const key of ['home', 'gift', 'dashboard']) {
      assert.ok(text(html[key]).includes('Demo data'), `${key}: Demo data label`);
      assert.ok(text(html[key]).includes('$425'), `${key}: seed totals`);
    }
    for (const name of ['Grandma Rose', 'Uncle Dev', 'The Okafor family']) {
      assert.ok(text(html.gift).includes(name) && text(html.dashboard).includes(name), name);
    }
    assert.deepEqual(payButton(html.give), { disabled: true, status: UNAVAILABLE });

    assert.equal(await loadLive(closed), null, 'loadLive() gives null, no throw');
    assert.deepEqual(payState(await loadLive(closed)), { disabled: true, text: UNAVAILABLE });
    const tried = await submitPayment(closed, { amount: '100', name: 'Ana', message: '', payWith: SUCCESS, idempotencyKey: randomUUID() });
    assert.deepEqual(tried, { ok: false, status: 0, message: UNAVAILABLE });
    assert.equal(existsSync(path.join(site.dir, 'data')), false, 'no store file anywhere in the site');
  } finally {
    await pages.close();
    site.remove();
  }
});

test('guardrail 3: the committed docs/ shows labelled demo data and an unavailable Pay until the API answers', async () => {
  // Served on port 0 and read as HTML only: nothing here calls the hosted API.
  const pages = await startSite(fileURLToPath(new URL('../docs/', import.meta.url)));
  try {
    const html = {};
    for (const [key, file] of Object.entries(PAGE_FILES)) {
      const p = `${SITE}/${file.replace(/index\.html$/, '')}`;
      const { res, html: body } = await get(pages.base, p);
      assert.equal(res.status, 200, p);
      assert.ok(text(body).includes(DEMO_NOTE), `${key}: demo note`);
      html[key] = body;
    }
    for (const key of ['home', 'gift', 'dashboard']) {
      assert.ok(text(html[key]).includes('Demo data'), `${key}: Demo data label`);
      assert.ok(text(html[key]).includes('$425'), `${key}: seed totals`);
    }
    assert.notEqual(apiBase(docOf(html.give)), '', 'docs/ points at the hosted API');
    assert.deepEqual(payButton(html.give), { disabled: true, status: UNAVAILABLE });
  } finally {
    await pages.close();
  }
});

test('ruling b + R12: with an empty API base nothing makes a request and Pay stays disabled', async () => {
  let calls = 0;
  const spy = async () => { calls += 1; throw new Error('no request expected'); };
  assert.equal(await loadLive('', spy), null);
  assert.deepEqual(await submitPayment('', { amount: '100' }, spy), { ok: false, status: 0, message: UNAVAILABLE });
  assert.equal(await loadPayment('', 'gift_x', spy), null);
  assert.equal(calls, 0);
  assert.deepEqual(payState(null), { disabled: true, text: UNAVAILABLE });

  const site = await buildSite('');
  try {
    const html = readTree(site.dir)[GIVE].toString('utf8');
    assert.equal(apiBase(docOf(html)), '');
    assert.deepEqual(payButton(html), { disabled: true, status: UNAVAILABLE });
  } finally {
    site.remove();
  }
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /fetch\(|XMLHttpRequest|WebSocket|sendBeacon/);
});

const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const payBody = (over = {}) => ({ amount: '25', name: 'Sam', message: 'Hi', payWith: SUCCESS, idempotencyKey: randomUUID(), ...over });

test('M4 + R10: the 21st payment in a minute from one client gets 429 and saves nothing; a forged X-Forwarded-For does not escape', async () => {
  let t = 1_000_000;
  const api = await startServer({ now: () => t });
  try {
    for (let i = 0; i < 20; i += 1) {
      assert.equal((await fetch(`${api.base}/api/payments`, json(payBody()))).status, 201, `payment ${i + 1}`);
    }
    const before = storeBytes(api.storeFile);
    const limited = await fetch(`${api.base}/api/payments`, json(payBody()));
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1, 'Retry-After');
    assert.equal((await limited.json()).error, 'rate_limited');
    for (const xff of ['10.0.0.9', '203.0.113.7, 10.0.0.9']) {
      const forged = await fetch(`${api.base}/api/payments`, { ...json(payBody()), headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff } });
      assert.equal(forged.status, 429, `forged ${xff}`);
    }
    assert.ok(storeBytes(api.storeFile).equals(before), 'store bytes unchanged');
    assert.equal(storedPayments(api.storeFile).length, 20);

    // R11: a minute later the same client can pay again.
    t += 60_000;
    assert.equal((await fetch(`${api.base}/api/payments`, json(payBody()))).status, 201);
  } finally {
    await api.close();
  }
});

test('M4: behind a trusted proxy, another client can still pay while one is limited', async () => {
  const api = await startServer({ trustProxy: true, now: () => 5 });
  const as = (ip) => ({ ...json(payBody()), headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip } });
  try {
    for (let i = 0; i < 20; i += 1) assert.equal((await fetch(`${api.base}/api/payments`, as('198.51.100.1'))).status, 201);
    assert.equal((await fetch(`${api.base}/api/payments`, as('198.51.100.1'))).status, 429);
    assert.equal((await fetch(`${api.base}/api/payments`, as('198.51.100.2'))).status, 201);
    assert.equal(storedPayments(api.storeFile).length, 21);
  } finally {
    await api.close();
  }
  const limiter = createLimiter({ limit: 2, now: () => 0 });
  assert.deepEqual([limiter.hit('a').ok, limiter.hit('a').ok, limiter.hit('a').ok, limiter.hit('b').ok], [true, true, false, true]);
});

test('CORS: only the Pages origin and localhost are allowed, never "*"', async () => {
  const api = await startServer();
  try {
    const evil = 'https://evil.example';
    const pre = await fetch(`${api.base}/api/payments`, { method: 'OPTIONS', headers: { Origin: evil, 'Access-Control-Request-Method': 'POST' } });
    assert.equal(pre.status, 403);
    assert.equal(pre.headers.get('access-control-allow-origin'), null);
    const read = await fetch(`${api.base}/api/gifts`, { headers: { Origin: evil } });
    assert.equal(read.headers.get('access-control-allow-origin'), null);
    const post = await fetch(`${api.base}/api/payments`, { ...json(payBody()), headers: { 'Content-Type': 'application/json', Origin: evil } });
    assert.equal(post.status, 403);
    assert.equal(storeBytes(api.storeFile), null);

    for (const origin of [PAGES_ORIGIN, 'http://localhost:8080', 'http://127.0.0.1:8080']) {
      const res = await fetch(`${api.base}/api/gifts`, { headers: { Origin: origin } });
      assert.equal(res.headers.get('access-control-allow-origin'), origin);
      assert.match(res.headers.get('vary'), /Origin/);
    }
    for (const p of ['/api/gifts', '/api/quote?gift=100', '/nope']) {
      for (const origin of [evil, PAGES_ORIGIN, undefined]) {
        const res = await fetch(api.base + p, { headers: origin ? { Origin: origin } : {} });
        for (const [, v] of res.headers) assert.ok(!v.includes('*'), `${p} ${origin}: ${v}`);
      }
    }
  } finally {
    await api.close();
  }
  assert.throws(() => parseOrigins('*'), /never "\*"/);
  assert.throws(() => parseOrigins('https://a.example, *'), /never "\*"/);
  assert.throws(() => parseOrigins('https://a.example/path'), /not an origin/);
  assert.throws(() => createServer({ allowedOrigins: parseOrigins('*') }), /never/);
  assert.deepEqual(parseOrigins(undefined), [PAGES_ORIGIN]);
  assert.deepEqual(parseOrigins('https://a.example, https://b.example'), ['https://a.example', 'https://b.example']);
  assert.equal(corsHeaders('https://localhost.evil.example', [PAGES_ORIGIN]), null);
  assert.equal(corsHeaders('http://localhost.evil.example', [PAGES_ORIGIN]), null);
});

test('GET /api/gifts lists the seed gifts and the paid ones, in the shape the regions render', async () => {
  const api = await startServer();
  try {
    const body = await (await fetch(`${api.base}/api/gifts`)).json();
    assert.equal(body.pageId, 'maya-turns-8');
    assert.equal(body.feeBps, 500);
    assert.deepEqual(body.gifts, seedGifts);
    assert.equal(regionsHTML(body.gifts).wall, regionsHTML(seedGifts).wall);
  } finally {
    await api.close();
  }
});
