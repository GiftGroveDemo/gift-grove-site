import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { startServer, get, text, elements, attr, urls, DEMO_NOTE } from './helpers.js';
import { PAYMENT_SUCCEEDED } from '../src/events.js';

const GIVE = '/g/maya-turns-8/give';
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
  const body = new URLSearchParams({ amount, name, message, pay_with: card, idempotency_key: key });
  return fetch(base + GIVE, { method: 'POST', body, redirect: 'manual' });
}

function storedPayments(file) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).payments : [];
}

test('T2: paying $100 with 4242 stores one record with the exact figures, no card number', async () => {
  const { srv, events } = await setup();
  try {
    const res = await pay(srv.base);
    assert.equal(res.status, 303);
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
    assert.equal(res.headers.get('location'), `/g/maya-turns-8/thanks?payment=${p.id}`);

    const stored = readFileSync(srv.storeFile, 'utf8');
    assert.doesNotMatch(stored, /4242\s*4242\s*4242\s*4242|\d{13,}/);

    const thanks = text((await get(srv.base, res.headers.get('location'))).html);
    assert.ok(thanks.includes('Thank you, Sam!'));
    assert.ok(thanks.includes('Your $100.00 gift is on its way to Maya. You paid $108.20.'));
    assert.ok(thanks.includes('paid with the test card ending 4242'));
  } finally {
    await srv.close();
  }
});

test('R2: the gift page shows the gift at the full amount, also after a restart', async () => {
  const { srv } = await setup();
  try {
    assert.equal((await pay(srv.base, { name: 'Sam', message: 'Telescope fund!' })).status, 303);

    const check = async (base) => {
      const { res, html } = await get(base, '/g/maya-turns-8');
      assert.equal(res.status, 200);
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
    const declinedHtml = await declined.text();
    const alert = elements(declinedHtml, 'p').find((p) => /role="alert"/.test(p.attrs));
    assert.equal(text(alert.inner), 'Your test card was declined. Nothing was charged.');

    for (const card of ['4111 1111 1111 1111', '', '4242424242424241', '42424242424242424242', '4000 0000 0000 0002 9']) {
      const res = await pay(srv.base, { card });
      assert.equal(res.status, 400, `card "${card}"`);
      const html = await res.text();
      assert.ok(text(html).includes('Please pay with one of the two test cards.'), card);
      const digits = card.replace(/ /g, '');
      if (digits) {
        assert.ok(!html.includes(card) && !html.includes(digits), `"${card}" echoed`);
      }
    }
    assert.equal(events.length, 0);
    assert.deepEqual(storedPayments(srv.storeFile), []);

    assert.equal((await pay(srv.base)).status, 303);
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
    assert.equal((await pay(srv.base, { amount: '25' })).status, 303);
    assert.equal((await pay(srv.base, { amount: '250' })).status, 303);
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
    assert.equal(first.status, 303);
    assert.equal(again.status, 303);
    assert.equal(again.headers.get('location'), first.headers.get('location'));

    const both = await Promise.all([pay(srv.base, { key: 'double-click-1' }), pay(srv.base, { key: 'double-click-1' })]);
    assert.deepEqual(both.map((r) => r.status), [303, 303]);
    assert.equal(both[0].headers.get('location'), both[1].headers.get('location'));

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
    assert.ok((await declined.text()).includes(`value="${key}"`), 'the form keeps its key');
    assert.equal((await pay(srv.base, { key })).status, 303);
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
    assert.equal((await pay(srv.base, { key })).status, 303);
    assert.equal((await pay(srv.base, { key })).status, 303);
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
    assert.equal((await pay(srv.base, { name: evil, message: evil })).status, 303);
    assert.equal((await pay(srv.base, { message: 'x'.repeat(281) })).status, 400);
    for (const p of ['/g/maya-turns-8', '/dashboard/maya-turns-8']) {
      const { html } = await get(srv.base, p);
      assert.ok(!html.includes(evil), p);
      assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), p);
    }
  } finally {
    await srv.close();
  }
});

test('R6: Give and Start show the test-mode label and demo note; the card is pre-filled', async () => {
  const { srv } = await setup();
  try {
    for (const p of [GIVE, '/start', '/start?bank=connected']) {
      const t = text((await get(srv.base, p)).html);
      assert.ok(t.includes('Test mode'), `${p}: test-mode label`);
      assert.ok(t.includes(DEMO_NOTE), `${p}: demo note`);
    }
    const { html } = await get(srv.base, GIVE);
    const label = elements(html, 'label').find((l) => text(l.inner) === 'Test card to pay with');
    assert.ok(label, 'card field found by its label');
    const id = attr(label.attrs, 'for');
    const select = elements(html, 'select').find((s) => attr(s.attrs, 'id') === id);
    const options = elements(select.inner, 'option');
    const selected = options.filter((o) => /\sselected\b/.test(o.attrs)).map((o) => attr(o.attrs, 'value'));
    assert.deepEqual(selected, [SUCCESS]);
    const decline = options.find((o) => text(o.inner).startsWith('Use decline test card'));
    assert.equal(attr(decline.attrs, 'value'), DECLINE);
    assert.ok(text(html).includes(`Card number ${SUCCESS}`), 'card box shows the pre-filled card');
  } finally {
    await srv.close();
  }
});

test('R7: Connect bank (test) answers locally and leaves the store untouched', async () => {
  const { srv } = await setup();
  try {
    assert.equal((await pay(srv.base)).status, 303);
    const before = readFileSync(srv.storeFile);
    const { res, html } = await get(srv.base, '/start?bank=connected');
    assert.equal(res.status, 200);
    assert.ok(text(html).includes('Bank connected (test)'));
    assert.ok(readFileSync(srv.storeFile).equals(before));
  } finally {
    await srv.close();
  }
});

test('R8: Give and Start, and the scripts they load, use only the app itself', async () => {
  const { srv } = await setup();
  try {
    const pages = [GIVE, '/start', '/start?bank=connected'].map((p) => get(srv.base, p));
    pages.push(pay(srv.base, { card: DECLINE }).then(async (res) => ({ res, html: await res.text() })));
    const scripts = new Set();
    for (const { html } of await Promise.all(pages)) {
      for (const u of urls(html)) {
        if (u === 'http://www.w3.org/2000/svg') continue;
        assert.match(u, /^(\/(?!\/)|#|\?)/, `non-local URL ${u}`);
      }
      for (const s of elements(html, 'script')) scripts.add(attr(s.attrs, 'src'));
      assert.doesNotMatch(html, /<script\b(?![^>]*\ssrc="\/(?!\/))/, 'every script is same-origin');
    }
    const seen = new Set();
    const queue = [...scripts];
    while (queue.length) {
      const src = queue.shift();
      if (seen.has(src)) continue;
      seen.add(src);
      const js = await (await fetch(srv.base + src)).text();
      assert.doesNotMatch(js, /XMLHttpRequest|fetch\(|https?:\/\/|WebSocket|sendBeacon/, src);
      for (const [, dep] of js.matchAll(/from\s+'([^']+)'/g)) {
        const url = new URL(dep, srv.base + src);
        assert.equal(url.origin, srv.base, `${src} imports ${dep}`);
        queue.push(url.pathname);
      }
    }
    assert.ok(seen.has('/app.js') && seen.has('/summary.js') && seen.has('/fees.js'));
  } finally {
    await srv.close();
  }
});

test('R5: nothing in this file connected anywhere but loopback, and never to FinTekkers', () => {
  assert.ok(hosts.length > 0, 'the socket spy saw the test requests');
  for (const host of hosts) {
    assert.ok(LOOPBACK.has(host), `outbound connection to ${host}`);
    assert.doesNotMatch(host, /fintekkers/i);
  }
});
