// The FinTekkers booking steps, as pure code: the job for each booking, the
// transaction each job sends, and the balances read back from a portfolio's
// transactions. Follows the gift-campaign accounting (LS-289) and the
// MDI-241/MDI-250 booking script. No I/O here; bookingWorker.js runs the jobs.
import { createHash } from 'node:crypto';
import { quote } from '../fees.js';
import {
  scaled, roundDiv, sharesFor, interestCents, formatUnits, centsToDecimal, UNIT_PLACES,
} from '../money.js';

// Fixed namespace: every uuid below is uuid5(GIFTGROVE_NS, name), so a retry,
// a restart or a wiped store sends the same uuid and FinTekkers books it once.
export const GIFTGROVE_NS = '3f6c2a8e-1d4b-5e7f-9a0c-6b8d2e4f1a3c';

export const REVENUE_PORTFOLIO = 'Gift grove revenue';
export const REVENUE_KEY = 'portfolio:revenue';
export const USD = Object.freeze({ idType: 'CASH', id: 'USD' });
export const TBIL = Object.freeze({ idType: 'EXCH_TICKER', id: 'TBIL' });

export const FEE_NAME = 'Gift grove fee';
export const INTEREST_IN_NAME = 'TBIL interest';
export const PAYOUT_NAME = 'Payout';

// RFC 4122 version 5 (SHA-1, name-based).
export function uuid5(name, namespace = GIFTGROVE_NS) {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const hash = createHash('sha1').update(ns).update(Buffer.from(name, 'utf8')).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const portfolioName = (page) => `campaign/${page.portfolioSlug}`;
export const portfolioUuid = (name) => uuid5(`portfolio:${name}`);
export const pagePortfolioKey = (slug) => `page:${slug}:portfolio`;
const pageKey = (slug, step) => `page:${slug}:${step}`;

function newJob(key, kind, pageSlug, uuid, portfolio, payload, after) {
  return {
    key, kind, pageSlug, uuid, portfolio, after, payload,
    status: 'pending', attempts: 0, nextAt: 0, fintekkersId: null, error: null,
  };
}

const txJob = (key, kind, pageSlug, portfolio, payload, after) =>
  newJob(key, kind, pageSlug, uuid5(`tx:${key}`), portfolio, payload, after);

export function revenueJob() {
  return newJob(REVENUE_KEY, 'portfolio', null, portfolioUuid(REVENUE_PORTFOLIO), REVENUE_PORTFOLIO, {}, []);
}

// The one portfolio of a gift page.
export function portfolioJobs(page) {
  const name = portfolioName(page);
  return [newJob(pagePortfolioKey(page.slug), 'portfolio', page.slug, portfolioUuid(name), name, {}, [])];
}

// One gift: its deposit to the page and its fee to revenue. Card processing
// passes straight through: kept on the job for the audit trail, never booked.
function giftJobs(prefix, page, { giftCents, feeCents, processingCents, guestName, tradeDate }) {
  const jobs = [txJob(`${prefix}:deposit`, 'deposit', page.slug, portfolioName(page),
    { cents: giftCents, guestName, processingCents, tradeDate }, [pagePortfolioKey(page.slug)])];
  if (feeCents > 0) {
    jobs.push(txJob(`${prefix}:fee`, 'fee', page.slug, REVENUE_PORTFOLIO, { cents: feeCents, tradeDate }, [REVENUE_KEY]));
  }
  return jobs;
}

// A paid gift (the payment.succeeded record). It trades on its UTC date.
export function jobsForPayment(record, page) {
  return giftJobs(record.id, page, {
    giftCents: record.giftCents,
    feeCents: record.feeCents,
    processingCents: record.processingCents,
    guestName: record.guestName,
    tradeDate: record.createdAt.slice(0, 10),
  });
}

// The seed gifts trade on the page's date, with the default fee (as feeRevenue() shows).
export function jobsForSeed(page, gifts) {
  return gifts.flatMap((g, i) => {
    const q = quote(g.amountCents);
    return giftJobs(`seed:${page.slug}:${i + 1}`, page, {
      giftCents: q.giftCents, feeCents: q.feeCents, processingCents: q.processingCents, guestName: g.name, tradeDate: page.date,
    });
  });
}

// The sweep: one TBIL buy of the cash gifted on or before the sweep date, at
// that date's close, rounded down to 0.0001 units. Later gifts stay as cash.
export function sweepJob(page, deposits, close) {
  const swept = deposits.filter((d) => d.payload.tradeDate <= page.sweepDate);
  const cashCents = swept.reduce((sum, d) => sum + d.payload.cents, 0);
  const units = cashCents > 0 ? sharesFor(cashCents, close.close) : 0n;
  if (units === 0n) return null;
  return txJob(pageKey(page.slug, 'sweep'), 'sweep', page.slug, portfolioName(page), {
    units: formatUnits(units), price: close.close, cashCents, tradeDate: close.date, settleDate: close.settle,
  }, swept.map((d) => d.key));
}

// The payout, in order (each step waits for the one before through `after`):
// sell the swept units at the payout date's close; move the interest from the
// page to revenue; pay out the full gift total (every deposit on the page).
export function payoutJobs(page, sweep, close, deposits) {
  const units = scaled(sweep.payload.units, UNIT_PLACES);
  const interest = interestCents(units, sweep.payload.price, close.close);
  if (interest < 0) {
    throw new Error(`TBIL closed below the sweep price on ${close.date}; LS-289 has no booking for a loss`);
  }
  const name = portfolioName(page);
  const sell = txJob(pageKey(page.slug, 'payout:sell'), 'sell', page.slug, name, {
    units: sweep.payload.units, price: close.close, tradeDate: close.date, settleDate: close.settle,
  }, [sweep.key]);
  const jobs = [sell];
  if (interest > 0) {
    const out = txJob(pageKey(page.slug, 'payout:interest-out'), 'interest-out', page.slug, name,
      { cents: interest, tradeDate: close.date }, [sell.key]);
    const into = txJob(pageKey(page.slug, 'payout:interest-in'), 'interest-in', page.slug, REVENUE_PORTFOLIO,
      { cents: interest, tradeDate: close.date }, [out.key, REVENUE_KEY]);
    jobs.push(out, into);
  }
  const totalCents = deposits.reduce((sum, d) => sum + d.payload.cents, 0);
  jobs.push(txJob(pageKey(page.slug, 'payout:withdrawal'), 'withdrawal', page.slug, name,
    { cents: totalCents, tradeDate: close.date }, [jobs.at(-1).key, ...deposits.map((d) => d.key)]));
  return jobs;
}

// What each kind of job books.
const BOOKS = {
  deposit: { type: 'DEPOSIT', security: USD, role: 'CUSTOMER_PRINCIPAL' },
  fee: { type: 'DEPOSIT', security: USD, role: 'BUSINESS_INCOME', tradeName: FEE_NAME },
  sweep: { type: 'BUY', security: TBIL, role: 'CUSTOMER_PRINCIPAL', tradeName: 'Sweep to TBIL' },
  sell: { type: 'SELL', security: TBIL, role: 'CUSTOMER_PRINCIPAL', tradeName: 'TBIL sale' },
  'interest-out': { type: 'WITHDRAWAL', security: USD, role: 'CUSTOMER_PRINCIPAL', tradeName: 'Interest to revenue' },
  'interest-in': { type: 'DEPOSIT', security: USD, role: 'BUSINESS_INCOME', tradeName: INTEREST_IN_NAME },
  withdrawal: { type: 'WITHDRAWAL', security: USD, role: 'CUSTOMER_PRINCIPAL', tradeName: PAYOUT_NAME },
};

export const securityFor = (job) => BOOKS[job.kind].security;

// A transaction job -> the plain transaction fintekkersClient.createTransaction() sends.
export function toTransaction(job) {
  if (!Object.hasOwn(BOOKS, job.kind)) throw new Error(`job ${job.key} books no transaction`);
  const b = BOOKS[job.kind];
  const p = job.payload;
  const trade = b.security === TBIL;
  return {
    uuid: job.uuid,
    portfolioUuid: portfolioUuid(job.portfolio),
    security: b.security,
    type: b.type,
    quantity: trade ? p.units : centsToDecimal(p.cents),
    price: trade ? p.price : '1',
    tradeDate: p.tradeDate,
    settleDate: trade ? p.settleDate : p.tradeDate,
    tradeName: job.kind === 'deposit' ? `Gift from ${p.guestName || 'A guest'}` : b.tradeName,
    role: b.role,
  };
}

// Read-back: a portfolio's transactions (as FinTekkers returns them) -> its
// balances. FinTekkers builds the cash leg of each BUY and SELL. Whether it
// returns that leg as a child, as its own row or both, each cash movement is
// counted once: rows that are another row's child are skipped, and a trade's
// cash comes from its cash leg (or quantity x price when there is none).
const PLACES = 12;
const sum = (m, k, v) => m.set(k, (m.get(k) ?? 0n) + v);

export function balancesOf(rows, { usdUuid, tbilUuid }) {
  const childIds = new Set(rows.flatMap((r) => r.children.map((c) => c.uuid)).filter(Boolean));
  const seen = new Set();
  let cash = 0n;
  let units = 0n;
  const deposits = new Map(); // tradeName -> amount
  const withdrawals = new Map();
  for (const r of rows) {
    if (r.isCancelled || (r.uuid && (childIds.has(r.uuid) || seen.has(r.uuid)))) continue;
    if (r.uuid) seen.add(r.uuid);
    if (r.securityUuid === usdUuid) {
      const q = scaled(r.quantity, PLACES);
      if (r.type === 'DEPOSIT') {
        cash += q;
        sum(deposits, r.tradeName, q);
      } else if (r.type === 'WITHDRAWAL') {
        cash -= q;
        sum(withdrawals, r.tradeName, q);
      }
    } else if (r.securityUuid === tbilUuid && (r.type === 'BUY' || r.type === 'SELL')) {
      const u = scaled(r.quantity, UNIT_PLACES);
      const leg = r.children.find((c) => c.securityUuid === usdUuid);
      const legAmount = leg ? scaled(leg.quantity, PLACES) : (u * scaled(r.price, PLACES)) / 10n ** BigInt(UNIT_PLACES);
      const amount = legAmount < 0n ? -legAmount : legAmount;
      units += r.type === 'BUY' ? u : -u;
      cash += r.type === 'BUY' ? -amount : amount;
    }
  }
  const toCents = (v) => Number(roundDiv(v, 10n ** BigInt(PLACES - 2)));
  const total = (m, pick) => toCents([...m].filter(([k]) => pick(k)).reduce((s, [, v]) => s + v, 0n));
  return {
    cashCents: toCents(cash),
    tbilUnits: formatUnits(units),
    depositCents: total(deposits, () => true),
    feeCents: total(deposits, (k) => k === FEE_NAME),
    interestCents: total(deposits, (k) => k === INTEREST_IN_NAME),
    paidOutCents: total(withdrawals, (k) => k === PAYOUT_NAME),
  };
}
