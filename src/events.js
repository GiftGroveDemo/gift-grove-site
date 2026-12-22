// In-process events. Nothing here leaves the app.
//
// "payment.succeeded" carries the payment record (card last 4 only). Listeners
// run in the order they were added and a throwing listener stops the ones
// after it, so the save handler is always added first (prependListener in
// server.js): the checkout's duplicate check relies on the saved record.
import { EventEmitter } from 'node:events';

export const PAYMENT_SUCCEEDED = 'payment.succeeded';

export function createBus() {
  return new EventEmitter();
}
