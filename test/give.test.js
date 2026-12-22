import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startServer, get, text, elements, attr } from './helpers.js';
import { quote, formatUSD, formatWhole, PILLS_CENTS } from '../src/fees.js';
import { summaryHTML } from '../src/summary.js';

// The owner-approved fee table: gift -> [processing, fee, you pay].
const APPROVED = {
  25: ['$1.03', '$1.25', '$27.28'],
  50: ['$1.75', '$2.50', '$54.25'],
  100: ['$3.20', '$5.00', '$108.20'],
  250: ['$7.55', '$12.50', '$270.05'],
};

function summaryValues(html) {
  return Object.fromEntries(
    [...html.matchAll(/<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)].map((m) => [text(m[1]), text(m[2])]),
  );
}

function assertApproved(html, dollars) {
  const [processing, fee, total] = APPROVED[dollars];
  const v = summaryValues(html);
  assert.equal(v['Your gift'], `$${dollars}.00`);
  assert.equal(v['Card processing (2.9% + 30¢)'], processing);
  assert.equal(v['Gift grove fee (5%)'], fee);
  assert.equal(v['You pay'], total);
  assert.ok(text(html).includes(`Maya's family gets $${dollars}.00, the full gift.`));
}

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.close());

test('quote() matches the approved fee table', () => {
  assert.deepEqual(PILLS_CENTS, [2500, 5000, 10000, 25000]);
  for (const [dollars, [processing, fee, total]] of Object.entries(APPROVED)) {
    const q = quote(Number(dollars) * 100);
    assert.equal(formatUSD(q.processingCents), processing);
    assert.equal(formatUSD(q.feeCents), fee);
    assert.equal(formatUSD(q.totalCents), total);
    assert.equal(q.familyGetsCents, q.giftCents);
  }
  assert.throws(() => quote(0), RangeError);
  assert.throws(() => quote(12.5), RangeError);
});

test('money formats: cents and whole dollars', () => {
  assert.equal(formatUSD(103), '$1.03');
  assert.equal(formatUSD(42500), '$425.00');
  assert.equal(formatUSD(100000), '$1,000.00');
  assert.equal(formatWhole(100000), '$1,000');
  assert.equal(formatWhole(42500), '$425');
  assert.equal(formatWhole(4250), '$42.50');
});

test('summaryHTML() renders the approved rows for every pill', () => {
  for (const dollars of Object.keys(APPROVED)) {
    assertApproved(summaryHTML(Number(dollars) * 100, 'Maya'), dollars);
  }
});

test('public/app.js updates the summary with the shared summaryHTML()', async () => {
  const src = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(src, /import\s*\{\s*summaryHTML\s*\}\s*from\s*'\/summary\.js'/);
  assert.match(src, /summaryHTML\(/);
});

for (const dollars of Object.keys(APPROVED)) {
  test(`Give ?amount=${dollars}: pill checked and approved summary rendered`, async () => {
    const { res, html } = await get(srv.base, `/g/maya-turns-8/give?amount=${dollars}`);
    assert.equal(res.status, 200);
    const radios = [...html.matchAll(/<input\b[^>]*type="radio"[^>]*>/g)].map((m) => m[0]);
    const checked = radios.filter((r) => /\schecked\b/.test(r)).map((r) => attr(r, 'value'));
    assert.deepEqual(checked, [dollars]);
    const block = elements(html, 'aside').find((a) => text(a.inner).startsWith('Summary'));
    assert.ok(block, 'summary block found by its heading');
    assertApproved(block.inner, dollars);
  });
}

test('Give with a missing or bad amount falls back to the $50 pill', async () => {
  for (const q of ['', '?amount=7', '?amount=abc']) {
    const { res, html } = await get(srv.base, `/g/maya-turns-8/give${q}`);
    assert.equal(res.status, 200);
    assert.match(html, /value="50" checked/);
    assertApproved(elements(html, 'aside')[0].inner, '50');
  }
});

test('name and message are escaped where they are echoed', async () => {
  const evil = '<script>alert(1)</script>';
  const give = await get(srv.base, `/g/maya-turns-8/give?amount=25&name=${encodeURIComponent(evil)}&message=${encodeURIComponent(evil)}`);
  const thanks = await get(srv.base, `/g/maya-turns-8/thanks?amount=25&name=${encodeURIComponent(evil)}`);
  for (const { html } of [give, thanks]) {
    assert.ok(!html.includes(evil));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  }
});

test('Pay and thank-you reject bad input', async () => {
  const post = (body) => fetch(`${srv.base}/g/maya-turns-8/give`, { method: 'POST', body: new URLSearchParams(body), redirect: 'manual' });
  assert.equal((await post({ amount: '30', name: 'Ana' })).status, 400);
  assert.equal((await post({ amount: '50', name: 'x'.repeat(61) })).status, 400);
  assert.equal((await post({ amount: '50', name: 'Ana', message: 'x'.repeat(281) })).status, 400);
  assert.equal((await post({ amount: '50', name: 'x'.repeat(9000) })).status, 413);
  assert.equal((await get(srv.base, '/g/maya-turns-8/thanks?amount=30')).res.status, 400);
  const put = await fetch(`${srv.base}/g/maya-turns-8`, { method: 'PUT' });
  assert.equal(put.status, 405);
  assert.equal(put.headers.get('allow'), 'GET, HEAD');
});
