import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './helpers.js';
import { quote } from '../src/fees.js';
import { loadFeeBps } from '../src/config.js';

// Metric 1: gift -> [card processing, fee, total] in cents at the default 5%.
const AT_5_PCT = {
  2500: [103, 125, 2728],
  7500: [248, 375, 8123],
  10000: [320, 500, 10820],
  25000: [755, 1250, 27005],
};

test('T1: quote() in whole cents, rounded half-up, at 5% and at 3%', () => {
  for (const [gift, [processing, fee, total]] of Object.entries(AT_5_PCT)) {
    const q = quote(Number(gift));
    assert.deepEqual(
      [q.giftCents, q.processingCents, q.feeCents, q.totalCents, q.feeBps],
      [Number(gift), processing, fee, total, 500],
      `gift ${gift}`,
    );
  }
  const q3 = quote(10000, { feeBps: 300 });
  assert.equal(q3.feeCents, 300);
  assert.equal(q3.totalCents, 10620);
  assert.equal(quote(10, { feeBps: 500 }).feeCents, 1, 'half a cent rounds up');
});

test('quote() rejects bad amounts and fee rates', () => {
  for (const bad of [0, -5, 10.5, 1000001, '100']) assert.throws(() => quote(bad), RangeError);
  for (const feeBps of [-1, 10001, 2.5, '500']) assert.throws(() => quote(100, { feeBps }), RangeError);
});

test('R1: the fee rate comes from config, through GET /api/quote', async () => {
  assert.equal(loadFeeBps(), 500, 'shipped config/fees.json is 5%');

  const dir = mkdtempSync(path.join(tmpdir(), 'giftgrove-fees-'));
  const feeConfigFile = path.join(dir, 'fees.json');
  writeFileSync(feeConfigFile, '{ "feeBps": 300 }\n');
  const shipped = await startServer();
  const custom = await startServer({ feeConfigFile });
  try {
    const at5 = await (await fetch(`${shipped.base}/api/quote?gift=10000`)).json();
    assert.deepEqual(at5, { giftCents: 10000, processingCents: 320, feeCents: 500, totalCents: 10820, feeBps: 500 });

    const res = await fetch(`${custom.base}/api/quote?gift=10000`);
    assert.equal(res.status, 200);
    const at3 = await res.json();
    assert.equal(at3.feeCents, 300);
    assert.equal(at3.totalCents, 10620);

    for (const gift of ['', '0', '-5', '10.5', 'abc', '1000001']) {
      const bad = await fetch(`${shipped.base}/api/quote?gift=${gift}`);
      assert.equal(bad.status, 400, `gift=${gift}`);
      assert.deepEqual(await bad.json(), { error: 'invalid_gift' });
    }

    writeFileSync(feeConfigFile, '{ "feeBps": 20000 }\n');
    assert.throws(() => loadFeeBps(feeConfigFile), /feeBps/);
  } finally {
    await shipped.close();
    await custom.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
