import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSite, startSite, get, text, elements, elementWith, attr, internalLinks, SITE,
  FOOTER_LINES, DEMO_NOTE, VIEWPORT, NOINDEX,
} from './helpers.js';
import { bankHTML, myPagesHTML, signInNeededHTML, adminsOnlyHTML } from '../src/regions.js';

// The pages run from a fresh build with no API, served under /gift-grove-site/ as on Pages.
const SCREENS = {
  home: `${SITE}/`,
  start: `${SITE}/start/`,
  gift: `${SITE}/g/maya-turns-8/`,
  give: `${SITE}/g/maya-turns-8/give/`,
  dashboard: `${SITE}/dashboard/maya-turns-8/`,
  my: `${SITE}/my/`,
};

// Pages no plain link reaches, checked by name (QA R7).
const EXTRA_PAGES = [
  `${SITE}/admin/fees/`,
  `${SITE}/dashboard/?page=leo-2027-03`,
  `${SITE}/g/maya-turns-8/give/?amount=25`,
  `${SITE}/g/maya-turns-8/thanks/?payment=gift_x`,
  `${SITE}/start/?bank=connected`,
];

let built;
let srv;
const crawled = new Map(); // path -> { status, html }

before(async () => {
  built = await buildSite('');
  srv = await startSite(built.dir);
  const queue = [`${SITE}/`];
  while (queue.length) {
    const path = queue.shift();
    if (crawled.has(path)) continue;
    const { res, html } = await get(srv.base, path);
    crawled.set(path, { status: res.status, html });
    for (const link of internalLinks(html).links) {
      if (!crawled.has(link)) queue.push(link);
    }
  }
});
after(async () => {
  await srv.close();
  built.remove();
});

function screen(key) {
  const page = crawled.get(SCREENS[key]);
  assert.ok(page, `${SCREENS[key]} was not reached by the crawl`);
  return { html: page.html, t: text(page.html) };
}

function assertShell(path, html) {
  assert.ok(html.includes(VIEWPORT), `${path}: viewport meta`);
  assert.ok(html.includes(NOINDEX), `${path}: noindex meta`);
  const t = text(html);
  assert.ok(t.includes(DEMO_NOTE), `${path}: demo note`);
  for (const line of FOOTER_LINES) assert.ok(t.includes(line), `${path}: footer line "${line}"`);
}

function assertRowWith(rows, name, amount, where) {
  const row = rows.find((r) => text(r.inner).includes(name));
  assert.ok(row, `${where}: no row for ${name}`);
  assert.ok(text(row.inner).includes(amount), `${where}: ${name} row lacks ${amount}`);
}

test('crawl from / reaches all six screens by internal links', () => {
  for (const [key, path] of Object.entries(SCREENS)) {
    assert.ok(crawled.has(path), `${key} (${path}) not reachable from /`);
  }
});

test('every crawled and listed page answers 200 with the shared shell', async () => {
  for (const [path, page] of crawled) {
    assert.equal(page.status, 200, path);
    assertShell(path, page.html);
  }
  for (const path of EXTRA_PAGES) {
    const { res, html } = await get(srv.base, path);
    assert.equal(res.status, 200, path);
    assertShell(path, html);
  }
});

test('the 404 page still has the shared shell', async () => {
  const { res, html } = await get(srv.base, `${SITE}/no-such-page`);
  assert.equal(res.status, 404);
  assertShell('/no-such-page', html);
});

test('Home: hero, buttons, sample card and four steps', () => {
  const { html, t } = screen('home');
  for (const s of ['Turn birthday gifts into something that grows', 'Start a gift page', 'See an example', 'How it works']) {
    assert.ok(t.includes(s), `Home lacks "${s}"`);
  }
  const card = elements(html, 'article').find((a) => /sample-card/.test(a.attrs));
  assert.ok(card, 'sample card');
  const ct = text(card.inner);
  for (const s of ['Maya turns 8', '$425 of $1,000', '3 gifts · payout 24 December 2026']) {
    assert.ok(ct.includes(s), `sample card lacks "${s}"`);
  }
  assert.match(card.inner, /<progress\b[^>]*value="425"[^>]*max="1000"/);
  const steps = elements(html, 'ol').find((o) => /steps/.test(o.attrs));
  assert.equal((steps.inner.match(/<li\b/g) || []).length, 4);
});

test('Start: fields, money panel, payout date and Connect bank (test)', async () => {
  const { t } = screen('start');
  for (const s of ['Who is it for?', 'Occasion', 'Date', 'Goal', 'Note for guests', 'Photo',
    'Where the money goes', 'Payout date', 'Connect bank (test)']) {
    assert.ok(t.includes(s), `Start lacks "${s}"`);
  }
  // The static page shows Connect bank; app.js swaps in bankHTML(true) for ?bank=connected.
  const { html } = await get(srv.base, `${SITE}/start/?bank=connected`);
  assert.ok(html.includes(`<div data-bank>${bankHTML(false)}</div>`));
  assert.ok(text(bankHTML(true)).includes('Bank connected (test)'));
});

test('Gift page: photo, title, note, messages wall and side card', () => {
  const { html, t } = screen('gift');
  assert.match(html, /<img\b[^>]*src="\/gift-grove-site\/img\/maya.svg"/);
  for (const s of ['Maya turns 8', 'Maya is turning 8', 'Messages for Maya', '$425 of $1,000',
    '3 gifts · payout 24 December 2026', 'Give', 'Copy link', 'Demo QR code']) {
    assert.ok(t.includes(s) || html.includes(s), `gift page lacks "${s}"`);
  }
  assert.match(html, /<progress\b[^>]*value="425"[^>]*max="1000"/);
  assert.match(html, /<img\b[^>]*src="\/gift-grove-site\/img\/qr-demo.svg"/);
  const wall = elements(html, 'li').filter((li) => /message/.test(li.attrs));
  assert.equal(wall.length, 3);
  assertRowWith(wall, 'Grandma Rose', '$250', 'wall');
  assertRowWith(wall, 'Uncle Dev', '$100', 'wall');
  assertRowWith(wall, 'The Okafor family', '$75', 'wall');
});

test('Give: four pills, name, message, card box and summary', () => {
  const { html, t } = screen('give');
  const radios = [...html.matchAll(/<input\b[^>]*type="radio"[^>]*>/g)].map((m) => m[0]);
  assert.deepEqual(radios.map((r) => attr(r, 'value')), ['25', '50', '100', '250']);
  assert.ok(radios.every((r) => attr(r, 'name') === 'amount'));
  for (const s of ['$25', '$50', '$100', '$250', 'Your name', 'Message for Maya', '4242 4242 4242 4242',
    'Card processing (2.9% + 30¢)', 'Gift grove fee (5%)', 'You pay', "Maya's family gets"]) {
    assert.ok(t.includes(s), `Give lacks "${s}"`);
  }
});

test('Example dashboard: totals, holdings and gifts table, labelled as the example', () => {
  const { html, t } = screen('dashboard');
  for (const s of ['Example', 'Example dashboard: anyone can open it.', 'Maya turns 8', 'Given so far $425.00', 'Value today Unavailable',
    'Payout 24 Dec 2026', "Where Maya's gifts are"]) {
    assert.ok(t.includes(s), `My gift page lacks "${s}"`);
  }
  // With no API there are no booked balances to show, and the page says so.
  const holdings = elementWith(html, 'div', 'data-balances', 'holdings');
  assert.equal(text(holdings), 'Booked balances are unavailable right now.');
  const rows = elements(html, 'tr');
  assertRowWith(rows, 'Grandma Rose', '$250', 'gifts');
  assertRowWith(rows, 'Uncle Dev', '$100', 'gifts');
  assertRowWith(rows, 'The Okafor family', '$75', 'gifts');
});

test('Fee revenue: the built page has no figures, only "Admins only"', async () => {
  const { res, html } = await get(srv.base, `${SITE}/admin/fees/`);
  assert.equal(res.status, 200);
  const t = text(html);
  assert.ok(t.includes('Fee revenue') && t.includes('Admins only'), t);
  assert.equal(text(/<div data-admin-fees>([\s\S]*?)<\/div>/.exec(html)[1]), 'Admins only');
  for (const figure of ['$21.25', '$13.23', '$425', 'Gift grove revenue in FinTekkers']) assert.ok(!t.includes(figure), figure);
  assert.ok(text(adminsOnlyHTML()).includes('Admins only'));
});

test('My gift pages: signed out it lists the example; signed in, the organiser\'s pages and the example', () => {
  const { html, t } = screen('my');
  assert.ok(t.includes('Sign in with Google to see your gift pages.'), t);
  assert.ok(internalLinks(html).links.includes(`${SITE}/dashboard/maya-turns-8/`));
  assert.ok(t.includes('Example: Maya turns 8'));
  const empty = text(myPagesHTML([]));
  assert.ok(empty.includes('You have no gift pages yet.') && empty.includes('Example: Maya turns 8'), empty);
  const listed = myPagesHTML([{ slug: 'leo-2027-03', title: 'Leo: Birthday', portfolio: 'campaign/leo-2027-03', booking: 'done' }]);
  assert.ok(listed.includes(`href="${SITE}/dashboard/?page=leo-2027-03"`));
  assert.ok(text(listed).includes('Leo: Birthday') && text(listed).includes('Example: Maya turns 8'));
});

test('a gift page dashboard shows "Log in to see this dashboard" until its owner opens it', async () => {
  const { res, html } = await get(srv.base, `${SITE}/dashboard/?page=leo-2027-03`);
  assert.equal(res.status, 200);
  assert.ok(text(html).includes('Log in to see this dashboard'));
  assert.ok(text(signInNeededHTML()).startsWith('Log in to see this dashboard'));
});

test('Give journey: Pay is a submit button that app.js sends to the API, unavailable without it', () => {
  const { html } = screen('give');
  const [form] = elements(html, 'form');
  const pay = elements(form.inner, 'button').find((b) => text(b.inner).startsWith('Pay'));
  assert.ok(pay, 'Pay button');
  assert.equal(attr(pay.attrs, 'type'), 'submit');
  assert.ok(/\sdata-pay\b/.test(pay.attrs) && /\sdisabled\b/.test(pay.attrs), 'Pay waits for the API');
  assert.equal(attr(pay.attrs, 'formmethod'), null, 'no form post: Pages cannot take one');
  assert.ok(text(form.inner).includes('Payments are unavailable right now.'));
  assert.equal(attr(form.attrs, 'action'), `${SITE}/g/maya-turns-8/give/`);
});

test('no inline styles or scripts; scripts are served as JavaScript', async () => {
  const pages = [...crawled.values()].map((p) => p.html);
  for (const path of EXTRA_PAGES) pages.push((await get(srv.base, path)).html);
  for (const html of pages) {
    assert.doesNotMatch(html, /\sstyle=/i, 'style attribute');
    assert.doesNotMatch(html, /<style\b/i, 'style element');
    for (const s of elements(html, 'script')) {
      assert.ok(attr(s.attrs, 'src'), 'inline script');
      assert.equal(s.inner.trim(), '');
    }
  }
  for (const path of ['app.js', 'fees.js', 'summary.js', 'html.js', 'layout.js', 'data.js', 'regions.js', 'live.js'].map((f) => `${SITE}/${f}`)) {
    const res = await fetch(srv.base + path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type'), /^text\/javascript/, path);
  }
});

test('every internal link and form action answers 200', async () => {
  const targets = new Set();
  const pages = [...crawled.values()].map((p) => p.html);
  for (const path of EXTRA_PAGES) pages.push((await get(srv.base, path)).html);
  for (const html of pages) {
    const { links, forms } = internalLinks(html);
    for (const l of [...links, ...forms]) targets.add(l);
  }
  for (const path of ['/start/', '/g/maya-turns-8/give/', '/dashboard/maya-turns-8/', '/my/']) {
    assert.ok(targets.has(SITE + path), `${path} is linked`);
  }
  for (const path of targets) {
    const { res } = await get(srv.base, path);
    assert.equal(res.status, 200, `${path} answered ${res.status}`);
  }
});

test('robots.txt disallows everything', async () => {
  const { res, html: body } = await get(srv.base, `${SITE}/robots.txt`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/plain/);
  const lines = body.split(/\r?\n/);
  assert.ok(lines.includes('User-agent: *'));
  assert.ok(lines.includes('Disallow: /'));
});

test('keyboard basics: labelled fields, native radios, button Pay, no positive tabindex', async () => {
  const pages = [...crawled.values()].map((p) => p.html);
  pages.push((await get(srv.base, `${SITE}/start/?bank=connected`)).html);
  for (const html of pages) {
    assert.doesNotMatch(html, /tabindex="[1-9]/);
    for (const m of html.matchAll(/<(input|select|textarea)\b([^>]*)>/g)) {
      const id = attr(m[2], 'id');
      const labelled = attr(m[2], 'aria-label') || (id && new RegExp(`<label\\b[^>]*\\sfor="${id}"`).test(html));
      assert.ok(labelled, `unlabelled field: ${m[0]}`);
    }
  }
  const give = screen('give').html;
  assert.match(give, /<button\b[^>]*type="submit"[^>]*>Pay/);
});
