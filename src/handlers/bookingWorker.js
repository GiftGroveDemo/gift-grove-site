// Drains the booking jobs in the store to FinTekkers, one tick at a time.
// A job runs once every job in its `after` list is done. Before each create the
// worker searches for the job's fixed uuid, so a job that FinTekkers already
// holds (a crash after accept, a wiped store) is marked done with no second
// create. Failures back off and retry; after MAX_ATTEMPTS a job is `failed`
// until the next boot. Each tick also plans the sweep and payout jobs.
import {
  revenueJob, portfolioJobs, jobsForSeed, jobsForPayment, sweepJob, payoutJobs, toTransaction, securityFor,
} from './ledgerSteps.js';

const MAX_ATTEMPTS = 8;
const backoffMs = (attempts) => Math.min(2 ** attempts * 2000, 5 * 60 * 1000);

// A job that cannot succeed by retrying (a missing security, a bad plan).
class FatalJobError extends Error {}

const isoToday = () => new Date().toISOString().slice(0, 10);

// pages() lists every gift page; seed is { page, gifts } for the demo page.
export function createWorker({
  store, client, closes, pages, seed, pageFor, now = Date.now, today = isoToday, intervalMs = 0,
}) {
  let timer = null;
  let chain = Promise.resolve();

  const done = (key) => store.findBooking(key)?.status === 'done';

  // Queue everything that exists at boot: the revenue portfolio, every page's
  // portfolio, the seed gifts and any stored payment without jobs (backfill).
  // Failed jobs get a fresh set of tries.
  function queueBoot() {
    const jobs = [revenueJob()];
    for (const page of pages()) jobs.push(...portfolioJobs(page));
    jobs.push(...jobsForSeed(seed.page, seed.gifts));
    for (const payment of store.allPayments()) {
      const page = pageFor(payment.pageId);
      if (page) jobs.push(...jobsForPayment(payment, page));
    }
    store.addBookings(jobs);
    for (const job of store.listBookings({ status: 'failed' })) {
      store.updateBooking(job.key, { status: 'pending', attempts: 0, nextAt: 0 });
    }
  }

  // The sweep once its date and close are here and no deposit is still
  // booking; the payout once the sweep is done, a real close exists for the
  // payout date and every deposit on the page is booked.
  function plan() {
    try {
      planPages();
    } catch (err) {
      console.error('Booking plan failed:', err.message);
    }
  }

  function planPages() {
    const date = today();
    for (const page of pages()) {
      if (!page.sweepDate || !page.payoutDate) continue;
      const deposits = store.listBookings({ pageSlug: page.slug, kind: 'deposit' });
      const allDone = deposits.every((d) => d.status === 'done');
      const sweepKey = `page:${page.slug}:sweep`;
      const sweepClose = closes.get(page.sweepDate);
      if (!store.findBooking(sweepKey) && date >= page.sweepDate && sweepClose && allDone) {
        const job = sweepJob(page, deposits, sweepClose);
        if (job) store.addBookings([job]);
      }
      const sweep = store.findBooking(sweepKey);
      const payoutClose = closes.get(page.payoutDate);
      if (sweep?.status === 'done' && !store.findBooking(`page:${page.slug}:payout:sell`) &&
          date >= page.payoutDate && payoutClose && allDone) {
        store.addBookings(payoutJobs(page, sweep, payoutClose, deposits));
      }
    }
  }

  async function securityRef(job) {
    const id = securityFor(job);
    const found = await client.findSecurity(id);
    if (!found) throw new FatalJobError(`FinTekkers security ${id.idType}/${id.id} not found in tenant giftgrove`);
    return found;
  }

  async function run(job) {
    if (job.kind === 'portfolio') {
      const found = await client.findPortfolio(job.uuid);
      if (!found) await client.createPortfolio({ uuid: job.uuid, name: job.portfolio });
      return job.uuid;
    }
    await securityRef(job);
    const existing = await client.findTransaction(job.uuid);
    if (existing) return existing.uuid;
    return (await client.createTransaction(toTransaction(job))).uuid;
  }

  const runnable = (job) => job.status === 'pending' && job.nextAt <= now() && job.after.every(done);

  async function tick() {
    plan();
    for (;;) {
      const job = store.listBookings({ status: 'pending' }).find(runnable);
      if (!job) break;
      try {
        const id = await run(job);
        store.updateBooking(job.key, { status: 'done', fintekkersId: id, error: null });
        plan();
      } catch (err) {
        const attempts = job.attempts + 1;
        const fatal = err instanceof FatalJobError || attempts >= MAX_ATTEMPTS;
        store.updateBooking(job.key, {
          status: fatal ? 'failed' : 'pending', attempts, nextAt: now() + backoffMs(attempts), error: err.message,
        });
        console.error(`Booking ${job.key} ${fatal ? 'failed' : 'will retry'}: ${err.message}`);
      }
    }
    const count = (status) => store.listBookings({ status }).length;
    return { done: count('done'), pending: count('pending'), failed: count('failed') };
  }

  // One tick at a time: a second drain() waits for the running one, then runs.
  function drain() {
    const next = chain.then(tick);
    chain = next.catch(() => {});
    return next;
  }

  return {
    enabled: Boolean(client),
    start() {
      if (!client) return;
      queueBoot();
      if (intervalMs > 0) {
        timer = setInterval(() => drain().catch((err) => console.error('Booking tick failed:', err.message)), intervalMs);
        timer.unref();
      }
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    drain: () => (client ? drain() : Promise.resolve({ done: 0, pending: store.listBookings({ status: 'pending' }).length, failed: 0 })),
  };
}
