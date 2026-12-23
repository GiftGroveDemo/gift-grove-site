import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  startServer, buildSite, startSite, get, text, elements, elementWith, attr, urls, internalLinks, SITE,
} from './helpers.js';
import { summary } from '../src/data.js';
import { loadTbilCloses, TBIL_CLOSES_FILE, loadApiBase } from '../src/config.js';
import { sharesFor, formatUnits } from '../src/money.js';
import { holdingsHTML } from '../src/regions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PAGES = [
  '/', '/start/', '/g/maya-turns-8/', '/g/maya-turns-8/give/', '/g/maya-turns-8/thanks/',
  '/dashboard/maya-turns-8/', '/my/', '/dashboard/', '/admin/fees/', '/no-such-page',
].map((p) => SITE + p);

const FINTEKKERS = [/fintekkers\.org/i, /FINTEKKERS_API_KEY/];
const FORBIDDEN = [
  /stripe\.com/i,
  /js\.stripe/i,
  /sk_(live|test)_/,
  /pk_(live|test)_/,
  /rk_(live|test)_/,
  ...FINTEKKERS,
];
// The one module that may name the FinTekkers host and read the key.
const FINTEKKERS_CLIENT = 'src/handlers/fintekkersClient.js';
// The modules build.js copies into docs/ for the browser.
const SHARED = ['data.js', 'fees.js', 'html.js', 'layout.js', 'live.js', 'money.js', 'regions.js', 'screens.js', 'summary.js'];
// Google: the issuer and key set the API checks sign-in against, and the
// Google Identity Services origins the pages may load.
const ALLOWED_URLS = [
  'http://www.w3.org/2000/svg', 'http://localhost', 'http://127.0.0.1', 'https://giftgrovedemo.github.io',
  'https://accounts.google.com', 'https://www.googleapis.com/oauth2/v3/certs',
];
// The published site may not point at anyone's own machine (owner ruling).
const DOCS_ALLOWED_URLS = ['http://www.w3.org/2000/svg', 'https://giftgrovedemo.github.io', 'https://accounts.google.com/gsi/'];

// A URL found in docs/ is allowed if it starts with one of DOCS_ALLOWED_URLS,
// or is exactly the hosted API origin from config/api.json (a CSP source may
// end in ";"). Exact, so a lookalike host never passes as the API.
function docsUrlAllowed(url, apiOrigin = loadApiBase()) {
  return DOCS_ALLOWED_URLS.some((a) => url.startsWith(a)) || url.replace(/;$/, '') === apiOrigin;
}

let api;
let built;
let srv;
before(async () => {
  api = await startServer();
  built = await buildSite('');
  srv = await startSite(built.dir);
});
after(async () => {
  await api.close();
  await srv.close();
  built.remove();
});

async function textFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await textFiles(full)));
    else if (/\.(js|css|txt|svg|html|json)$/.test(entry.name) && entry.name !== 'OFL.txt') out.push(full);
  }
  return out;
}

test('source has no Stripe, FinTekkers or key-like strings and no outside URLs', async () => {
  const files = ['server.js', 'build.js', 'preview.js', 'package.json'].map((f) => path.join(ROOT, f));
  files.push(...(await textFiles(path.join(ROOT, 'src'))), ...(await textFiles(path.join(ROOT, 'public'))));
  assert.ok(files.length > 10);
  assert.ok(files.includes(path.join(ROOT, FINTEKKERS_CLIENT)), 'the client module is scanned');
  for (const file of files) {
    const src = await readFile(file, 'utf8');
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    const banned = rel === FINTEKKERS_CLIENT ? FORBIDDEN.filter((re) => !FINTEKKERS.includes(re)) : FORBIDDEN;
    for (const re of banned) assert.doesNotMatch(src, re, `${rel} matches ${re}`);
    for (const [url] of src.matchAll(/https?:\/\/[^\s"'`)<>]+/g)) {
      assert.ok(ALLOWED_URLS.some((a) => url.startsWith(a)), `${path.relative(ROOT, file)}: outside URL ${url}`);
    }
  }
});

test('the committed docs/ has no Stripe, FinTekkers, key-like or localhost strings', async () => {
  const files = await textFiles(path.join(ROOT, 'docs'));
  assert.ok(files.length >= 15, 'docs/ is built');
  for (const file of files) {
    const src = await readFile(file, 'utf8');
    for (const re of FORBIDDEN) assert.doesNotMatch(src, re, `${path.relative(ROOT, file)} matches ${re}`);
    for (const [url] of src.matchAll(/https?:\/\/[^\s"'`)<>]+/g)) {
      assert.ok(docsUrlAllowed(url), `${path.relative(ROOT, file)}: outside URL ${url}`);
    }
  }
});

test('guardrail 2: docs/ may name the config API origin exactly, and no lookalike host', () => {
  const origin = loadApiBase();
  assert.ok(docsUrlAllowed(origin));
  assert.ok(docsUrlAllowed(`${origin};`), 'as a CSP source');
  for (const bad of [`${origin}0`, `${origin}.evil`, `${origin}:8443`, `${origin}/x`, origin.replace('https:', 'http:'), 'https://example.com']) {
    assert.equal(docsUrlAllowed(bad), false, bad);
  }
});

test('built pages and CSS load only same-origin URLs, under a meta CSP; the API sends its own', async () => {
  for (const p of PAGES) {
    const { html } = await get(srv.base, p);
    const meta = /<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*>/.exec(html);
    assert.ok(meta, `${p}: CSP meta`);
    assert.match(attr(meta[0], 'content'), /default-src 'self'.*connect-src 'none'/, p);
    for (const u of urls(html)) {
      if (u === 'http://www.w3.org/2000/svg') continue;
      assert.ok(/^(\/gift-grove-site\/|#|\?)/.test(u), `${p}: non-local URL ${u}`);
    }
  }
  const { html: css } = await get(srv.base, `${SITE}/styles.css`);
  for (const [, u] of css.matchAll(/url\(\s*["']?([^"')]+)/g)) {
    assert.ok(/^fonts\/[a-z0-9-]+\.woff2$/.test(u), `styles.css: non-local url(${u})`);
  }
  assert.doesNotMatch(css, /@import/);
  const res = await fetch(`${api.base}/api/gifts`);
  assert.equal(res.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'");
  assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
});

test('Give card box shows the fixed 4242 card and no form control', async () => {
  const { html } = await get(srv.base, `${SITE}/g/maya-turns-8/give/`);
  const box = elementWith(html, 'div', 'aria-label', 'Test card');
  assert.ok(box, 'card box found by its accessible label');
  assert.ok(text(box).includes('4242 4242 4242 4242'));
  assert.doesNotMatch(box, /<(input|select|textarea|button)\b/i);
  for (const m of html.matchAll(/<(input|select|textarea)\b([^>]*)>/g)) {
    for (const a of ['name', 'autocomplete', 'id']) {
      assert.doesNotMatch(attr(m[2], a) ?? '', /card|cc-|number|cvc/i, `field ${a}: ${m[0]}`);
    }
  }
});

test('a posted card number is never echoed', async () => {
  const card = '4111111111111111';
  const res = await fetch(`${api.base}/api/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: '25', name: 'Ana', card }),
  });
  assert.equal(res.status, 201);
  const body = await res.text();
  assert.ok(!body.includes(card));
  const { payment } = JSON.parse(body);
  const again = await (await fetch(`${api.base}/api/payments/${payment.id}`)).text();
  assert.ok(!again.includes(card));
  assert.ok(!(await (await fetch(`${api.base}/api/gifts`)).text()).includes(card));
});

test('TBIL price is the stored close, shown with its date in the same row', async () => {
  // The sweep close, as config/tbil-closes.json stores it; the site itself keeps no price.
  const tbil = { date: '2026-11-24', close: '49.81', units: '8.5324' };
  assert.equal(loadTbilCloses().get(tbil.date).close, tbil.close);
  assert.equal(formatUnits(sharesFor(summary().givenCents, tbil.close)), tbil.units);

  // The read-back holdings show the close with its date in the TBIL row.
  const html = holdingsHTML({
    booked: true, pending: 0, status: 'live', readAt: '2026-12-23T14:05:00.000Z', close: { date: tbil.date, close: tbil.close },
    page: { portfolio: 'campaign/demo-gift-2026-11', giftedCents: 42500, cashCents: 0, tbilUnits: '8.5324', tbilValueCents: 42500, totalCents: 42500 },
  });
  const row = elements(html, 'tr').find((r) => text(r.inner).startsWith('TBIL'));
  const t = text(row.inner);
  assert.ok(t.includes('$49.81') && t.includes('24 Nov 2026'), t);

  // The built page has no holdings figures of its own: only FinTekkers' read-back fills them.
  const page = (await get(srv.base, `${SITE}/dashboard/maya-turns-8/`)).html;
  for (const region of ['holdings', 'value-today']) {
    assert.doesNotMatch(elementWith(page, 'div', 'data-balances', region), /8\.5324|49\.81|\$\d/, region);
  }
});

test('every TBIL close is real and dated: ISO dates and a source, and the test-only fixture stays in test/', async () => {
  const raw = JSON.parse(await readFile(TBIL_CLOSES_FILE, 'utf8'));
  assert.ok(raw.closes.length >= 1);
  for (const c of raw.closes) {
    assert.match(c.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(c.settle, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(c.close, /^\d+\.\d{1,4}$/);
    assert.ok(typeof c.source === 'string' && c.source.trim(), `${c.date}: source`);
  }
  // 49.965 is the payout sale fixture of the tests, never a price we book.
  const files = ['server.js', 'build.js', 'preview.js', 'package.json', 'README.md'].map((f) => path.join(ROOT, f));
  for (const dir of ['src', 'public', 'config', 'docs']) files.push(...(await textFiles(path.join(ROOT, dir))));
  for (const file of files) {
    assert.doesNotMatch(await readFile(file, 'utf8'), /49\.965/, path.relative(ROOT, file));
  }
});

test('browser modules never import the API handlers, and only the API reads the key', async () => {
  for (const file of SHARED) {
    const src = await readFile(path.join(ROOT, 'src', file), 'utf8');
    assert.doesNotMatch(src, /from\s+'[^']*handlers\//, `${file} imports from src/handlers/`);
  }
  const app = await readFile(path.join(ROOT, 'public', 'app.js'), 'utf8');
  assert.doesNotMatch(app, /handlers\//);
  const built = await readFile(path.join(ROOT, 'build.js'), 'utf8');
  assert.ok(built.includes(`const SHARED = ${JSON.stringify(SHARED).replace(/"/g, "'").replace(/,/g, ', ')};`), 'SHARED list matches build.js');
});

test('metric 5: /team/fees/ is gone (404), and no built page or file links to /admin/fees/', async () => {
  const { res } = await get(srv.base, `${SITE}/team/fees/`);
  assert.equal(res.status, 404);
  assert.equal((await get(srv.base, `${SITE}/admin/fees/`)).res.status, 200, 'the unadvertised page is built');
  for (const dir of [built.dir, path.join(ROOT, 'docs')]) {
    const files = await textFiles(dir);
    assert.ok(files.some((f) => f.endsWith(path.join('admin', 'fees', 'index.html'))));
    for (const file of files) {
      const src = await readFile(file, 'utf8');
      // The API route /api/admin/fees may be named (by live.js); the page never is.
      assert.doesNotMatch(src, /(?<!\/api)\/admin\/fees/, `${path.relative(dir, file)} names /admin/fees/`);
      assert.ok(!src.includes('team/fees'), `${path.relative(dir, file)} names team/fees`);
    }
  }
  for (const p of PAGES) {
    const { html } = await get(srv.base, p);
    assert.ok(!text(html).includes('Fee revenue') || p.endsWith('/admin/fees/'), `${p}: Fee revenue in the nav`);
  }
});

test("guardrail 4: the built example dashboard is public and labelled Example", async () => {
  const { res, html } = await get(srv.base, `${SITE}/dashboard/maya-turns-8/`);
  assert.equal(res.status, 200);
  assert.ok(text(html).includes('Example dashboard'), 'labelled as the example');
  const my = (await get(srv.base, `${SITE}/my/`)).html;
  assert.ok(internalLinks(my).links.includes(`${SITE}/dashboard/maya-turns-8/`), 'My gift pages lists the example');
});

test('guardrail 1: a build with GIFTGROVE_ADMIN_EMAILS set has no file holding it', async () => {
  const sentinel = 'build-sentinel-admin@example.test';
  const before = process.env.GIFTGROVE_ADMIN_EMAILS;
  process.env.GIFTGROVE_ADMIN_EMAILS = sentinel;
  let site;
  try {
    site = await buildSite('https://api.example', '123-abc.apps.googleusercontent.com');
  } finally {
    if (before === undefined) delete process.env.GIFTGROVE_ADMIN_EMAILS;
    else process.env.GIFTGROVE_ADMIN_EMAILS = before;
  }
  try {
    const files = await readdir(site.dir, { recursive: true, withFileTypes: true });
    assert.ok(files.length > 20);
    for (const f of files.filter((e) => e.isFile())) {
      const body = await readFile(path.join(f.parentPath ?? f.path, f.name), 'latin1');
      assert.ok(!body.includes(sentinel), f.name);
    }
  } finally {
    site.remove();
  }
});

test('header nav only links built pages', async () => {
  const { html } = await get(srv.base, `${SITE}/`);
  const nav = elements(html, 'nav')[0];
  for (const href of internalLinks(nav.inner).links) {
    assert.equal((await get(srv.base, href)).res.status, 200, href);
  }
});
