// The app's own store: one JSON file on the server. Payments only; the mock
// gift page itself stays in src/data.js. Writes are synchronous (temp file,
// then rename) so a checkout's find-then-save never interleaves with another.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import path from 'node:path';

function load(file) {
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { payments: [] };
    throw err;
  }
  const data = JSON.parse(raw);
  return { ...data, payments: Array.isArray(data.payments) ? data.payments : [] };
}

export function createStore(file) {
  let data = load(file);

  function save(next) {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
    renameSync(tmp, file);
    data = next;
  }

  return {
    file,
    listPayments: (pageId) => data.payments.filter((p) => p.pageId === pageId),
    findPayment: (id) => data.payments.find((p) => p.id === id),
    findPaymentByKey: (pageId, key) => data.payments.find((p) => p.pageId === pageId && p.idempotencyKey === key),
    addPayment: (record) => save({ ...data, payments: [...data.payments, record] }),
  };
}
