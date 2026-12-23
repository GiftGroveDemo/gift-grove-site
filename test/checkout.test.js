import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { startServer, buildSite, readTree, text, elements, attr, urls, DEMO_NOTE, SITE } from './helpers.js';
import { PAYMENT_SUCCEEDED } from '../src/events.js';
import { thanksHTML, wallHTML, giftRowsHTML, progressHTML, bankHTML } from '../src/regions.js';

const PAYMENTS = '/api/payments';
const SUCCESS = '4242 4242 4242 4242';
const DECLINE = '4000 0000 0000 0002';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
// R5: record every outbound socket target made in this process.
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

// A server with a temp store and a spy on payment.succeeded, added after the save handler.
async function setup(opts) {
  const srv = await startServer(opts);
  const events = [];
  srv.bus.on(PAYMENT_SUCCEEDED, (record) => events.push(record));
  return { srv, events };
}

function pay(base, { amount = '100', name = 'Sam', message = 'Happy birthday!', card = SUCCESS, key = randomUUID() } = {}) {
  const body = JSON.stringify({ amount, name, message, payWith: card, idempotencyKey: key });
  return fetch(base + PAYMENTS, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
}

const paymentOf = async (res) => (await res.json()).payment;
const liveGifts = async (base) => (await (await fetch(`${base}/api/gifts`)).json()).gifts;

function storedPayments(file) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).payments : [];
}

test('T2: paying $100 with 4242 stores one record with the exact figures, no card number', async () => {
  const { srv, events } = await setup();
  try {
    const res = await pay(srv.base);
    assert.equal(res.status, 201);
    const sent = await paymentOf(res);
    const [p, ...rest] = storedPayments(srv.storeFile);
    assert.equal(rest.length, 0);
    assert.match(p.id, /^gift_[0-9a-f-]{36}$/);
    assert.equal(p.giftCents, 10000);
    assert.equal(p.processingCents, 320);
    assert.equal(p.feeCents, 500);
    assert.equal(p.totalCents, 10820);
    assert.equal(p.last4, '4242');
    assert.ok(!Number.isNaN(Date.parse(p.createdAt)));
    assert.equal(events.length, 1);
    assert.equal(sent.id, p.id);

    const stored = readFileSync(srv.storeFile, 'utf8');
    assert.doesNotMatch(stored, /4242\s*4242\s*4242\s*4242|\d{13,}/);

    const loaded = await (await fetch(`${srv.base}${PAYMENTS}/${p.id}`)).json();
    assert.doesNotMatch(JSON.stringify(loaded), /idempotencyKey|\d{13,}/);
    const thanks = text(thanksHTML(loaded.payment));
    assert.ok(thanks.includes('Thank you, Sam!'));
    assert.ok(thanks.includes('Your $100.00 gift is on its way to Maya. You paid $108.20.'));
    assert.ok(thanks.includes('paid with the test card ending 4242'));
  } finally {
    await srv.close();
  }
});

test('R2: the API gives the gift page the gift at the full amount, also after a restart', async () => {
  const { srv } = await setup();
  try {
    assert.equal((await pay(srv.base, { name: 'Sam', message: 'Telescope fund!' })).status, 201);

    const check = async (base) => {
      const list = await liveGifts(base);
      const html = wallHTML(list) + progressHTML(list);
      const wall = elements(html, 'li').filter((li) => /message/.test(li.attrs));
      assert.equal(wall.length, 4);
      const mine = text(wall[3].inner);
      assert.equal(mine, 'Telescope fund! Sam gave $100');
      // $425 seed + $100 credited in full: not $533.20, nothing subtracted.
      assert.ok(text(html).includes('$525 of $1,000'));
      assert.ok(text(html).includes('4 gifts'));
      assert.match(html, /<progress\b[^>]*value="525"/);
    };
    await check(srv.base);

    const fresh = await startServer({ storeFile: srv.storeFile });
    try {
      await check(fresh.base);
    } finally {
      await fresh.close();
    }
  } finally {
    await srv.close();
  }
});

test('T3 + R3: decline and other numbers store nothing, fire nothing and echo no digits', async () => {
  const { srv, events } = await setup();
  try {
    const declined = await pay(srv.base, { card: DECLINE });
    assert.equal(declined.status, 402);
    assert.deepEqual(await declined.json(), { error: 'card_declined', message: 'Your test card was declined. Nothing was charged.' });

    for (const card of ['4111 1111 1111 1111', '', '4242424242424241', '42424242424242424242', '4000 0000 0000 0002 9']) {
      const res = await pay(srv.base, { card });
      assert.equal(res.status, 400, `card "${card}"`);
      const html = await res.text();
      assert.equal(JSON.parse(html).message, 'Please pay with one of the two test cards.', card);
      const digits = card.replace(/ /g, '');
      if (digits) {
        assert.ok(!html.includes(card) && !html.includes(digits), `"${card}" echoed`);
      }
    }
    assert.equal(events.length, 0);
    assert.deepEqual(storedPayments(srv.storeFile), []);

    assert.equal((await pay(srv.base)).status, 201);
    assert.equal(events.length, 1);
    assert.equal(events[0].last4, '4242');
    assert.doesNotMatch(JSON.stringify(events[0]), /\d{13,}/);
  } finally {
    await srv.close();
  }
});

test('T4: two successful payments give exactly two events and two records', async () => {
  const { srv, events } = await setup();
  try {
    assert.equal((await pay(srv.base, { amount: '25' })).status, 201);
    assert.equal((await pay(srv.base, { amount: '250' })).status, 201);
    assert.equal(events.length, 2);
    const stored = storedPayments(srv.storeFile);
    assert.deepEqual(stored.map((p) => [p.giftCents, p.totalCents]), [[2500, 2728], [25000, 27005]]);
    assert.deepEqual(events.map((e) => e.id), stored.map((p) => p.id));
  } finally {
    await srv.close();
  }
});

test('R4: a repeated or double-clicked Pay saves one gift and fires one event', async () => {
  const { srv, events } = await setup();
  try {
    const key = randomUUID();
    const first = await pay(srv.base, { key });
    const again = await pay(srv.base, { key });
    assert.equal(first.status, 201);
    assert.equal(again.status, 200);
    assert.equal((await paymentOf(again)).id, (await paymentOf(first)).id);

    const both = await Promise.all([pay(srv.base, { key: 'double-click-1' }), pay(srv.base, { key: 'double-click-1' })]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 201]);
    assert.equal((await paymentOf(both[0])).id, (await paymentOf(both[1])).id);

    assert.equal(events.length, 2);
    assert.equal(storedPayments(srv.storeFile).length, 2);

    const conflict = await pay(srv.base, { key, amount: '25' });
    assert.equal(conflict.status, 409);
    assert.equal(events.length, 2);
    assert.equal(storedPayments(srv.storeFile).length, 2);
  } finally {
    await srv.close();
  }
});

test('a declined card can be retried with the same key and the success card', async () => {
  const { srv, events } = await setup();
  try {
    const key = randomUUID();
    const declined = await pay(srv.base, { key, card: DECLINE });
    assert.equal(declined.status, 402);
    assert.equal((await pay(srv.base, { key })).status, 201);
    assert.equal(events.length, 1);
    assert.equal(storedPayments(srv.storeFile).length, 1);
  } finally {
    await srv.close();
  }
});

test('a failing later listener does not lose the saved gift', async () => {
  const { srv } = await setup();
  srv.bus.on(PAYMENT_SUCCEEDED, () => { throw new Error('later listener failed'); });
  const realError = console.error;
  console.error = () => {};
  try {
    const key = randomUUID();
    assert.equal((await pay(srv.base, { key })).status, 201);
    assert.equal((await pay(srv.base, { key })).status, 200);
    assert.equal(storedPayments(srv.storeFile).length, 1);
  } finally {
    console.error = realError;
    await srv.close();
  }
});

test('a hostile guest message is escaped on every page that shows it', async () => {
  const { srv } = await setup();
  try {
    const evil = '<img src=x onerror=alert(1)>';
    assert.equal((await pay(srv.base, { name: evil, message: evil })).status, 201);
    assert.equal((await pay(srv.base, { message: 'x'.repeat(281) })).status, 400);
    const list = await liveGifts(srv.base);
    for (const [p, html] of [['gift page wall', wallHTML(list)], ['dashboard gifts', giftRowsHTML(list)]]) {
      assert.ok(!html.includes(evil), p);
      assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), p);
    }
  } finally {
    await srv.close();
  }
});

test('R6: Give and Start show the test-mode label and demo note; the card is pre-filled', async () => {
  const site = await buildSite('');
  try {
    const tree = readTree(site.dir);
    const give = tree['g/maya-turns-8/give/index.html'].toString('utf8');
    for (const html of [give, tree['start/index.html'].toString('utf8')]) {
      const t = text(html);
      assert.ok(t.includes('Test mode'), 'test-mode label');
      assert.ok(t.includes(DEMO_NOTE), 'demo note');
    }
    const label = elements(give, 'label').find((l) => text(l.inner) === 'Test card to pay with');
    assert.ok(label, 'card field found by its label');
    const id = attr(label.attrs, 'for');
    const select = elements(give, 'select').find((s) => attr(s.attrs, 'id') === id);
    const options = elements(select.inner, 'option');
    const selected = options.filter((o) => /\sselected\b/.test(o.attrs)).map((o) => attr(o.attrs, 'value'));
    assert.deepEqual(selected, [SUCCESS]);
    const decline = options.find((o) => text(o.inner).startsWith('Use decline test card'));
    assert.equal(attr(decline.attrs, 'value'), DECLINE);
    assert.ok(text(give).includes(`Card number ${SUCCESS}`), 'card box shows the pre-filled card');
  } finally {
    site.remove();
  }
});

test('R7: Connect bank (test) stays on the static Start page and never calls the API', () => {
  const link = /href="([^"]*bank=connected)"/.exec(bankHTML(false))[1];
  assert.equal(link, `${SITE}/start/?bank=connected`);
  assert.ok(text(bankHTML(true)).includes('Bank connected (test)'));
});

test('R8: the built pages, and the scripts they load, use only the site itself', async () => {
  const site = await buildSite('');
  try {
    const tree = readTree(site.dir);
    const scripts = new Set();
    for (const file of ['g/maya-turns-8/give/index.html', 'start/index.html', 'g/maya-turns-8/thanks/index.html']) {
      const html = tree[file].toString('utf8');
      for (const u of urls(html)) {
        if (u === 'http://www.w3.org/2000/svg') continue;
        assert.match(u, /^(\/gift-grove-site\/|#|\?)/, `${file}: non-local URL ${u}`);
      }
      for (const s of elements(html, 'script')) scripts.add(attr(s.attrs, 'src').slice(SITE.length + 1));
      assert.doesNotMatch(html, /<script\b(?![^>]*\ssrc="\/gift-grove-site\/)/, 'every script is same-origin');
    }
    const seen = new Set();
    const queue = [...scripts];
    while (queue.length) {
      const file = queue.shift();
      if (seen.has(file)) continue;
      seen.add(file);
      const js = tree[file].toString('utf8');
      assert.doesNotMatch(js, /XMLHttpRequest|https?:\/\/|WebSocket|sendBeacon/, file);
      // Only live.js talks to the API (at the base set at build time).
      if (file !== 'live.js') assert.doesNotMatch(js, /fetch/, file);
      for (const [, dep] of js.matchAll(/from\s+'([^']+)'/g)) {
        assert.match(dep, /^\.\/[a-z]+\.js$/, `${file} imports ${dep}`);
        queue.push(dep.slice(2));
      }
    }
    for (const f of ['app.js', 'summary.js', 'fees.js', 'live.js', 'regions.js']) assert.ok(seen.has(f), f);
  } finally {
    site.remove();
  }
});

test('R5: nothing in this file connected anywhere but loopback, and never to FinTekkers', () => {
  assert.ok(hosts.length > 0, 'the socket spy saw the test requests');
  for (const host of hosts) {
    assert.ok(LOOPBACK.has(host), `outbound connection to ${host}`);
    assert.doesNotMatch(host, /fintekkers/i);
  }
});
