// The app's own store: one JSON file on the server. Payments, the gift pages
// created through the API and the FinTekkers booking jobs; the mock gift page
// itself stays in src/data.js. Writes are synchronous (temp file, then rename)
// so a checkout's find-then-save never interleaves with another.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const list = (v) => (Array.isArray(v) ? v : []);

function load(file) {
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { payments: [], pages: [], bookings: [] };
    throw err;
  }
  const data = JSON.parse(raw);
  return { ...data, payments: list(data.payments), pages: list(data.pages), bookings: list(data.bookings) };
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
    allPayments: () => data.payments,
    findPayment: (id) => data.payments.find((p) => p.id === id),
    findPaymentByKey: (pageId, key) => data.payments.find((p) => p.pageId === pageId && p.idempotencyKey === key),
    addPayment: (record) => save({ ...data, payments: [...data.payments, record] }),

    listPages: () => data.pages,
    findPage: (slug) => data.pages.find((p) => p.slug === slug),
    findPageByKey: (key) => data.pages.find((p) => p.idempotencyKey === key),
    addPage: (page) => save({ ...data, pages: [...data.pages, page] }),

    // filter: { pageSlug, kind, status }, each optional.
    listBookings: (filter = {}) => data.bookings.filter((b) => Object.entries(filter).every(([k, v]) => b[k] === v)),
    findBooking: (key) => data.bookings.find((b) => b.key === key),
    // Jobs whose key is already stored are skipped: a replayed event queues nothing.
    addBookings(jobs) {
      const keys = new Set(data.bookings.map((b) => b.key));
      const fresh = jobs.filter((j) => !keys.has(j.key) && keys.add(j.key));
      if (fresh.length) save({ ...data, bookings: [...data.bookings, ...fresh] });
      return fresh.length;
    },
    updateBooking(key, patch) {
      const i = data.bookings.findIndex((b) => b.key === key);
      if (i === -1) throw new Error(`no booking ${key}`);
      const bookings = data.bookings.slice();
      bookings[i] = { ...bookings[i], ...patch };
      save({ ...data, bookings });
      return bookings[i];
    },
  };
}
