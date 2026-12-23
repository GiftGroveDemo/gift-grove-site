// Mock data for the demo: one gift page and its three seed gifts. Paid gifts
// from the store are added with giftList(); every total is derived from it.
import { quote } from './fees.js';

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
// Each paid gift carries its fee for feeRevenue(); publicGift() drops it.
export const paidGift = (p) => ({
  name: p.guestName || 'A guest',
  amountCents: p.giftCents,
  message: p.message,
  processingCents: p.processingCents,
  feeCents: p.feeCents,
});

// A gift page's address name: lowercase words joined by single hyphens, at
// most 60 characters. The API and the screens check every slug with this one
// pattern before looking it up; created pages' slugs (pageSlug() in server.js)
// always pass it.
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const isSlug = (s) => typeof s === 'string' && s.length <= 60 && SLUG_RE.test(s);

// The seed gifts are the demo page's alone: a created page lists only its payments.
export function giftList(payments = [], page = giftPage) {
  return [...(page.slug === giftPage.slug ? gifts : []), ...payments.map(paidGift)];
}

// What a public answer may say about a gift: never its fee or card processing,
// so fee revenue cannot be added up from them.
export const publicGift = (g) => ({ name: g.name, amountCents: g.amountCents, message: g.message });

export function summary(list = gifts, goalCents = giftPage.goalCents) {
  const givenCents = list.reduce((sum, g) => sum + g.amountCents, 0);
  return {
    givenCents,
    count: list.length,
    pct: Math.round((givenCents / goalCents) * 1000) / 10,
  };
}

// Fee revenue over every gift page: groups is [{ page, gifts }], one per page,
// with each page's gift list from giftList(). Paid gifts carry the fee they
// were charged; seed gifts were at the default rate.
export function feeRevenue(groups = [{ page: giftPage, gifts }]) {
  const rows = groups.map(({ page, gifts: list }) => {
    const quotes = list.map((g) => (g.feeCents === undefined ? quote(g.amountCents) : g));
    return {
      title: page.title,
      slug: page.slug,
      count: list.length,
      givenCents: summary(list, page.goalCents).givenCents,
      feeCents: quotes.reduce((sum, q) => sum + q.feeCents, 0),
      processingCents: quotes.reduce((sum, q) => sum + q.processingCents, 0),
    };
  });
  return {
    feeCents: rows.reduce((sum, r) => sum + r.feeCents, 0),
    processingCents: rows.reduce((sum, r) => sum + r.processingCents, 0),
    pages: rows.length,
    rows,
  };
}
