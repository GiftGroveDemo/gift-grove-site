// Saves each successful payment in the app's own store.
import { PAYMENT_SUCCEEDED } from '../events.js';

export function register(bus, store) {
  bus.prependListener(PAYMENT_SUCCEEDED, (record) => store.addPayment(record));
}
