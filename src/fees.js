// Gift grove money maths. Pure module: no I/O, no DOM.
// Used by the server pages, the browser (served at /fees.js) and GGS-6.
// All amounts are integer cents. Keep quote()'s signature stable.

export const PILLS_CENTS = [2500, 5000, 10000, 25000];

// Card processing is 2.9% + 30¢, the Gift grove fee is 5%, both rounded
// half-up to the cent. The guest pays both on top; the family gets the gift.
export function quote(amountCents) {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new RangeError(`amountCents must be a positive integer, got ${amountCents}`);
  }
  const processingCents = Math.floor((amountCents * 29 + 500) / 1000) + 30;
  const feeCents = Math.floor((amountCents * 5 + 50) / 100);
  return {
    giftCents: amountCents,
    processingCents,
    feeCents,
    totalCents: amountCents + processingCents + feeCents,
    familyGetsCents: amountCents,
  };
}

function withCommas(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// Cents format for prices, fees and totals: formatUSD(103) is "$1.03",
// formatUSD(42500) is "$425.00".
export function formatUSD(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const dollars = Math.floor(abs / 100);
  const rest = String(abs % 100).padStart(2, '0');
  return `${sign}$${withCommas(dollars)}.${rest}`;
}

// Whole-dollar format for headline amounts and pills: formatWhole(100000) is
// "$1,000". Falls back to the cents format when the amount isn't whole.
export function formatWhole(cents) {
  if (cents % 100 !== 0) return formatUSD(cents);
  const sign = cents < 0 ? '-' : '';
  return `${sign}$${withCommas(Math.abs(cents) / 100)}`;
}
