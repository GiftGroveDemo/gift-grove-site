// Mock data for the demo: one gift page and its three seed gifts. Paid gifts
// from the store are added with giftList(); every total is derived from it.
import { quote } from './fees.js';
import { scaled, valueCents, UNIT_PLACES } from './money.js';

export const giftPage = {
  slug: 'maya-turns-8',
  child: 'Maya',
  title: 'Maya turns 8',
  occasion: '8th birthday',
  date: '2026-11-22',
  goalCents: 100000,
  // The cash is swept into TBIL at the sweep date's close and paid out on the
  // payout date (a trading day), as booked in FinTekkers by the API.
  sweepDate: '2026-11-24',
  payoutDate: '2026-12-24',
  // The FinTekkers portfolio is campaign/<portfolioSlug>.
  portfolioSlug: 'demo-gift-2026-11',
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

// The one gift list: the seed gifts, then each stored payment credited at the
// full gift amount (card processing and the fee are never subtracted).
export function giftList(payments = []) {
  return [
    ...gifts,
    ...payments.map((p) => ({
      name: p.guestName || 'A guest',
      amountCents: p.giftCents,
      message: p.message,
      processingCents: p.processingCents,
      feeCents: p.feeCents,
    })),
  ];
}

// A real TBIL close, kept with its date (never invented): the same entry as
// config/tbil-closes.json. Prices and units are decimal strings, not floats,
// because closes can have three decimals.
export const tbil = {
  symbol: 'TBIL',
  name: 'Short-term Treasury fund',
  date: '2026-11-24',
  close: '49.81',
  units: '8.5324',
  source: 'Owner-supplied close, GGS-5 review 22 Dec 2026',
};

export function summary(list = gifts) {
  const givenCents = list.reduce((sum, g) => sum + g.amountCents, 0);
  return {
    givenCents,
    count: list.length,
    pct: Math.round((givenCents / giftPage.goalCents) * 1000) / 10,
  };
}

export function holdings() {
  const tbilCents = valueCents(scaled(tbil.units, UNIT_PLACES), tbil.close);
  const cashCents = 0;
  return {
    symbol: tbil.symbol,
    name: tbil.name,
    units: tbil.units,
    close: tbil.close,
    date: tbil.date,
    valueCents: tbilCents,
    cashCents,
    totalCents: tbilCents + cashCents,
  };
}

// Paid gifts carry the fee they were charged; seed gifts were at the default rate.
export function feeRevenue(list = gifts) {
  const quotes = list.map((g) => (g.feeCents === undefined ? quote(g.amountCents) : g));
  const row = {
    title: giftPage.title,
    slug: giftPage.slug,
    count: list.length,
    givenCents: summary(list).givenCents,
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
