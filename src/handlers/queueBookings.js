// Queues the FinTekkers bookings for each successful payment: the gift's
// deposit and its fee, as jobs in the store. No network call here; the booking
// worker sends them. Added after the save handler, so the payment is saved
// first, and a FinTekkers outage never fails a checkout.
import { PAYMENT_SUCCEEDED } from '../events.js';
import { jobsForPayment } from './ledgerSteps.js';

export function register(bus, store, { pageFor }) {
  bus.on(PAYMENT_SUCCEEDED, (record) => {
    const page = pageFor(record.pageId);
    if (!page) throw new Error(`no gift page ${record.pageId} to book ${record.id} to`);
    store.addBookings(jobsForPayment(record, page));
  });
}
