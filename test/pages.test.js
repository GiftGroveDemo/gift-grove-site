import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startServer, get, text, elements, attr, internalLinks,
  FOOTER_LINES, DEMO_NOTE, VIEWPORT, NOINDEX,
} from './helpers.js';
import { quote, formatUSD } from '../src/fees.js';

const SCREENS = {
  home: '/',
  start: '/start',
  gift: '/g/maya-turns-8',
  give: '/g/maya-turns-8/give',
  dashboard: '/dashboard/maya-turns-8',
  fees: '/team/fees',
};

// Pages no plain link reaches, checked by name (QA R7).
const EXTRA_PAGES = [
  '/g/maya-turns-8/give?amount=25',
  '/g/maya-turns-8/give?amount=50',
  '/g/maya-turns-8/give?amount=100',
  '/g/maya-turns-8/give?amount=250',
  '/g/maya-turns-8/thanks?amount=50&name=Ana',
  '/start?bank=connected',
];

let srv;
const crawled = new Map(); // path -> { status, html }

before(async () => {
  srv = await startServer();
  const queue = ['/'];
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
after(() => srv.close());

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
  const { res, html } = await get(srv.base, '/no-such-page');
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
  for (const s of ['Maya turns 8', '$425 of $1,000', '3 gifts · payout 25 December 2026']) {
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
  const { html } = await get(srv.base, '/start?bank=connected');
  assert.ok(text(html).includes('Bank connected (test)'));
});

test('Gift page: photo, title, note, messages wall and side card', () => {
  const { html, t } = screen('gift');
  assert.match(html, /<img\b[^>]*src="\/img\/maya.svg"/);
  for (const s of ['Maya turns 8', 'Maya is turning 8', 'Messages for Maya', '$425 of $1,000',
    '3 gifts · payout 25 December 2026', 'Give', 'Copy link', 'Demo QR code']) {
    assert.ok(t.includes(s) || html.includes(s), `gift page lacks "${s}"`);
  }
  assert.match(html, /<progress\b[^>]*value="425"[^>]*max="1000"/);
  assert.match(html, /<img\b[^>]*src="\/img\/qr-demo.svg"/);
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

test('My gift page: totals, holdings and gifts table', () => {
  const { html, t } = screen('dashboard');
  for (const s of ['Maya turns 8', 'Given so far $425.00', 'Value at 24 Nov 2026 close $425.00',
    'Payout 25 Dec 2026', "Where Maya's gifts are"]) {
    assert.ok(t.includes(s), `My gift page lacks "${s}"`);
  }
  const rows = elements(html, 'tr');
  assertRowWith(rows, 'TBIL', '8.5324', 'holdings');
  assertRowWith(rows, 'Cash', '$0.00', 'holdings');
  assertRowWith(rows, 'Grandma Rose', '$250', 'gifts');
  assertRowWith(rows, 'Uncle Dev', '$100', 'gifts');
  assertRowWith(rows, 'The Okafor family', '$75', 'gifts');
});

test('Fee revenue: totals and a row per gift page', () => {
  const { html, t } = screen('fees');
  for (const s of ['Fee revenue $21.25', 'Card processing passed through $13.23', 'Gift pages 1']) {
    assert.ok(t.includes(s), `Fee revenue lacks "${s}"`);
  }
  const row = elements(html, 'tr').find((r) => text(r.inner).includes('Maya turns 8'));
  assert.equal(text(row.inner), 'Maya turns 8 3 $425.00 $21.25 $13.23');
});

test('Give journey: Pay submits the page form and lands on thank-you', async () => {
  const { html } = await get(srv.base, '/g/maya-turns-8/give?amount=50');
  const [form] = elements(html, 'form');
  const pay = elements(form.inner, 'button').find((b) => text(b.inner).startsWith('Pay'));
  assert.ok(pay, 'Pay button');
  const method = (attr(pay.attrs, 'formmethod') || attr(form.attrs, 'method') || 'get').toUpperCase();
  const action = attr(pay.attrs, 'formaction') || attr(form.attrs, 'action');
  assert.equal(method, 'POST');

  // Build the body from the page's own fields, as a browser would.
  const body = new URLSearchParams();
  for (const m of form.inner.matchAll(/<input\b[^>]*>/g)) {
    const name = attr(m[0], 'name');
    if (!name) continue;
    if (attr(m[0], 'type') === 'radio' && !/\schecked\b/.test(m[0])) continue;
    body.set(name, name === 'name' ? 'Ana' : attr(m[0], 'value') ?? '');
  }
  assert.ok(form.inner.includes('name="message"'));
  body.set('message', 'Happy birthday!');
  assert.equal(body.get('amount'), '50');

  const res = await fetch(srv.base + action, { method, body, redirect: 'manual' });
  assert.equal(res.status, 303);
  const location = res.headers.get('location');
  assert.match(location, /^\/g\/maya-turns-8\/thanks\?/);

  const thanks = await get(srv.base, location);
  assert.equal(thanks.res.status, 200);
  const t = text(thanks.html);
  const q = quote(5000);
  assert.ok(t.includes('Thank you, Ana!'));
  assert.ok(t.includes(`Your ${formatUSD(q.giftCents)} gift is on its way to Maya.`));
  assert.ok(t.includes(`You paid ${formatUSD(q.totalCents)}.`), 'You paid $54.25');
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
  for (const path of ['/app.js', '/fees.js', '/summary.js', '/html.js']) {
    const res = await fetch(srv.base + path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type'), /^text\/javascript/, path);
  }
});

test('every internal link and form action answers 200 or 303', async () => {
  const targets = new Set();
  const pages = [...crawled.values()].map((p) => p.html);
  for (const path of EXTRA_PAGES) pages.push((await get(srv.base, path)).html);
  for (const html of pages) {
    const { links, forms } = internalLinks(html);
    for (const l of [...links, ...forms]) targets.add(l);
  }
  for (const path of ['/start', '/g/maya-turns-8/give', '/dashboard/maya-turns-8', '/team/fees']) {
    assert.ok(targets.has(path), `${path} is linked`);
  }
  for (const path of targets) {
    const { res } = await get(srv.base, path);
    assert.ok([200, 303].includes(res.status), `${path} answered ${res.status}`);
  }
});

test('robots.txt disallows everything', async () => {
  const { res, html: body } = await get(srv.base, '/robots.txt');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/plain/);
  const lines = body.split(/\r?\n/);
  assert.ok(lines.includes('User-agent: *'));
  assert.ok(lines.includes('Disallow: /'));
});

test('keyboard basics: labelled fields, native radios, button Pay, no positive tabindex', async () => {
  const pages = [...crawled.values()].map((p) => p.html);
  pages.push((await get(srv.base, '/start?bank=connected')).html);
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
