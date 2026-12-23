import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  startServer, buildSite, startSite, get, text, elements, elementWith, attr, urls, internalLinks, SITE,
} from './helpers.js';
import { tbil, summary } from '../src/data.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PAGES = [
  '/', '/start/', '/g/maya-turns-8/', '/g/maya-turns-8/give/', '/g/maya-turns-8/thanks/',
  '/dashboard/maya-turns-8/', '/team/fees/', '/no-such-page',
].map((p) => SITE + p);

const FORBIDDEN = [
  /stripe\.com/i,
  /js\.stripe/i,
  /sk_(live|test)_/,
  /pk_(live|test)_/,
  /rk_(live|test)_/,
  /fintekkers\.org/i,
  /FINTEKKERS_API_KEY/,
];
const ALLOWED_URLS = ['http://www.w3.org/2000/svg', 'http://localhost', 'http://127.0.0.1', 'https://giftgrovedemo.github.io'];
// The published site may not point at anyone's own machine (owner ruling).
const DOCS_ALLOWED_URLS = ['http://www.w3.org/2000/svg', 'https://giftgrovedemo.github.io'];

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
  for (const file of files) {
    const src = await readFile(file, 'utf8');
    for (const re of FORBIDDEN) assert.doesNotMatch(src, re, `${path.relative(ROOT, file)} matches ${re}`);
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
      assert.ok(DOCS_ALLOWED_URLS.some((a) => url.startsWith(a)), `${path.relative(ROOT, file)}: outside URL ${url}`);
    }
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
  const { html } = await get(srv.base, `${SITE}/dashboard/maya-turns-8/`);
  const row = elements(html, 'tr').find((r) => text(r.inner).startsWith('TBIL'));
  assert.ok(row, 'TBIL row');
  const t = text(row.inner);
  assert.ok(t.includes('$49.81'), t);
  assert.ok(t.includes('24 Nov 2026'), t);
  const holdings = elements(html, 'section').find((s) => /holdings-title/.test(s.attrs));
  assert.ok(text(holdings.inner).includes('Demo data'), 'holdings are labelled demo data');
  assert.doesNotMatch(holdings.inner, /data-demo-label/, 'the label stays when live gifts load');
  assert.equal(tbil.close, '49.81');
  assert.equal(tbil.date, '2026-11-24');
  assert.equal(tbil.units, Number((summary().givenCents / 100 / Number(tbil.close)).toFixed(4)));
  assert.equal(tbil.units, Number((42500 / 4981).toFixed(4)));
});

test('header nav only links built pages', async () => {
  const { html } = await get(srv.base, `${SITE}/`);
  const nav = elements(html, 'nav')[0];
  for (const href of internalLinks(nav.inner).links) {
    assert.equal((await get(srv.base, href)).res.status, 200, href);
  }
});
