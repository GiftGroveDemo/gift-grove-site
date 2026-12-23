// Exact money maths for prices, TBIL units and ledger amounts. Pure module:
// no I/O, no DOM. Shared by src/data.js (the browser) and the Gift grove API.
// Amounts are BigInt at a fixed number of decimal places, made from decimal
// strings, never from binary floats. Cents stay plain integers elsewhere.

const DECIMAL_RE = /^(-?)(\d+)(?:\.(\d+))?$/;
const TEN = 10n;

// The TBIL units scale: 4 decimals. 8.5324 units is 85324n.
export const UNIT_PLACES = 4;
// Prices are kept to 4 decimals (closes have 1 to 4).
export const PRICE_PLACES = 4;

const pow10 = (n) => TEN ** BigInt(n);

// '49.81' at 4 places -> 498100n. Throws on anything but a plain decimal, or
// on more decimals than places (nothing is silently dropped).
export function scaled(decimal, places) {
  const m = DECIMAL_RE.exec(String(decimal));
  if (!m) throw new RangeError(`not a decimal: ${decimal}`);
  const [, sign, whole, frac = ''] = m;
  if (frac.length > places) throw new RangeError(`${decimal} has more than ${places} decimals`);
  const value = BigInt(whole) * pow10(places) + BigInt(frac.padEnd(places, '0') || '0');
  return sign ? -value : value;
}

// numer / denom rounded half away from zero (half-up on the amounts we book).
export function roundDiv(numer, denom) {
  const negative = numer < 0n !== denom < 0n;
  const n = numer < 0n ? -numer : numer;
  const d = denom < 0n ? -denom : denom;
  const q = (n + d / 2n) / d;
  return negative ? -q : q;
}

// 85324n, 4 -> '8.5324'; -5n, 2 -> '-0.05'.
export function formatScaled(value, places) {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const s = abs.toString().padStart(places + 1, '0');
  const out = places ? `${s.slice(0, -places)}.${s.slice(-places)}` : s;
  return negative ? `-${out}` : out;
}

// TBIL units (x 10^4) that cashCents buys at close, rounded down to 0.0001.
// 42500 cents at '49.81' -> 85324n (8.5324 units).
export function sharesFor(cashCents, close) {
  const price = scaled(close, PRICE_PLACES);
  if (price <= 0n) throw new RangeError(`close must be positive, got ${close}`);
  return (BigInt(cashCents) * pow10(UNIT_PLACES + PRICE_PLACES - 2)) / price;
}

// units (x 10^4) x price, rounded half-up to the cent, as a Number of cents.
// A price read from FinTekkers may have more than PRICE_PLACES decimals.
export function valueCents(units, price) {
  const places = Math.max(PRICE_PLACES, (DECIMAL_RE.exec(String(price))?.[3] ?? '').length);
  return Number(roundDiv(BigInt(units) * scaled(price, places), pow10(UNIT_PLACES + places - 2)));
}

// The TBIL interest: units x (sell - buy), rounded half-up to the cent.
// 85324n, '49.81', '49.90' -> 77 (0.767916 rounds to 0.77).
export function interestCents(units, buy, sell) {
  const diff = scaled(sell, PRICE_PLACES) - scaled(buy, PRICE_PLACES);
  return Number(roundDiv(BigInt(units) * diff, pow10(UNIT_PLACES + PRICE_PLACES - 2)));
}

// 85324n -> '8.5324'.
export const formatUnits = (units) => formatScaled(BigInt(units), UNIT_PLACES);

// 42500 -> '425.00'.
export const centsToDecimal = (cents) => formatScaled(BigInt(cents), 2);
