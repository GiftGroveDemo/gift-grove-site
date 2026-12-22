// Mock data for the demo: one gift page and its three gifts.
// Every total on the site is derived from these constants.
import { quote } from './fees.js';

export const giftPage = {
  slug: 'maya-turns-8',
  child: 'Maya',
  title: 'Maya turns 8',
  occasion: '8th birthday',
  date: '2026-11-22',
  goalCents: 100000,
  payoutDate: '2026-12-25',
  note:
    'Maya is turning 8 and already dreams of a telescope and a trip to the coast. ' +
    'Instead of more toys, we are growing a little fund she can use when she is ready. ' +
    'Thank you for helping it grow!',
  photo: '/img/maya.svg',
  photoAlt: 'Illustration of a birthday cake with a big 8 and a young tree beside it',
};

export const gifts = [
  {
    name: 'Grandma Rose',
    amountCents: 25000,
    message: 'For my favourite star-gazer. Keep looking up, sweet girl. Love, Grandma',
  },
  {
    name: 'Uncle Dev',
    amountCents: 10000,
    message: 'Happy 8th, Maya! Save a seat for me on that coast trip.',
  },
  {
    name: 'The Okafor family',
    amountCents: 7500,
    message: 'Wishing you a year full of adventures. From Ada, Chidi and baby Nneka.',
  },
];

// A real TBIL close, kept with its date (never invented). Prices are decimal
// strings, not cents, because closes can have three decimals.
export const tbil = {
  symbol: 'TBIL',
  name: 'Short-term Treasury fund',
  date: '2026-11-24',
  close: '49.81',
  units: 8.5324,
  source: 'Owner-supplied close, GGS-5 review 22 Dec 2026',
};

// "49.81" with places 3 -> 49810. Avoids floating-point maths on prices.
function toScaled(decimal, places) {
  const [whole, frac = ''] = String(decimal).split('.');
  return Number(whole) * 10 ** places + Number(frac.padEnd(places, '0').slice(0, places));
}

export function summary() {
  const givenCents = gifts.reduce((sum, g) => sum + g.amountCents, 0);
  return {
    givenCents,
    count: gifts.length,
    pct: Math.round((givenCents / giftPage.goalCents) * 1000) / 10,
  };
}

export function holdings() {
  const units10k = Math.round(tbil.units * 10000);
  const closeMilli = toScaled(tbil.close, 3);
  const valueCents = Math.round((units10k * closeMilli) / 100000);
  const cashCents = 0;
  return {
    symbol: tbil.symbol,
    name: tbil.name,
    units: tbil.units,
    close: tbil.close,
    date: tbil.date,
    valueCents,
    cashCents,
    totalCents: valueCents + cashCents,
  };
}

export function feeRevenue() {
  const quotes = gifts.map((g) => quote(g.amountCents));
  const row = {
    title: giftPage.title,
    slug: giftPage.slug,
    count: gifts.length,
    givenCents: summary().givenCents,
    feeCents: quotes.reduce((sum, q) => sum + q.feeCents, 0),
    processingCents: quotes.reduce((sum, q) => sum + q.processingCents, 0),
  };
  return {
    feeCents: row.feeCents,
    processingCents: row.processingCents,
    pages: 1,
    rows: [row],
  };
}
