// Gift grove money maths. Pure module: no I/O, no DOM.
// Used by the server pages, the browser (served at /fees.js) and the checkout.
// All amounts are integer cents. Keep quote()'s signature stable.

export const PILLS_CENTS = [2500, 5000, 10000, 25000];

export const DEFAULT_FEE_BPS = 500;
export const MAX_GIFT_CENTS = 1000000;

// The one rounding rule: numer / denom rounded half-up, on non-negative integers.
function roundHalfUp(numer, denom) {
  return Math.floor((numer + Math.floor(denom / 2)) / denom);
}

export function isFeeBps(feeBps) {
  return Number.isInteger(feeBps) && feeBps >= 0 && feeBps <= 10000;
}

// Card processing is 2.9% + 30¢ and the Gift grove fee is feeBps basis points
// (500 = 5%, set in config/fees.json on the server), both rounded half-up to
// the cent. The guest pays both on top; the family gets the gift.
export function quote(amountCents, { feeBps = DEFAULT_FEE_BPS } = {}) {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > MAX_GIFT_CENTS) {
    throw new RangeError(`amountCents must be a positive integer up to ${MAX_GIFT_CENTS}, got ${amountCents}`);
  }
  if (!isFeeBps(feeBps)) throw new RangeError(`feeBps must be an integer from 0 to 10000, got ${feeBps}`);
  const processingCents = roundHalfUp(amountCents * 29, 1000) + 30;
  const feeCents = roundHalfUp(amountCents * feeBps, 10000);
  return {
    giftCents: amountCents,
    processingCents,
    feeCents,
    totalCents: amountCents + processingCents + feeCents,
    familyGetsCents: amountCents,
    feeBps,
  };
}

// 500 -> "5%", 250 -> "2.5%".
export function formatRate(feeBps) {
  return `${feeBps / 100}%`;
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
