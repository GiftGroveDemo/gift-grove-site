import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, get, text, elements, elementWith, attr, urls, internalLinks } from './helpers.js';
import { tbil, summary } from '../src/data.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PAGES = [
  '/', '/start', '/start?bank=connected', '/g/maya-turns-8',
  '/g/maya-turns-8/give', '/g/maya-turns-8/give?amount=25', '/g/maya-turns-8/give?amount=250',
  '/g/maya-turns-8/thanks?amount=50&name=Ana', '/dashboard/maya-turns-8', '/team/fees',
];

const FORBIDDEN = [
  /stripe\.com/i,
  /js\.stripe/i,
  /sk_(live|test)_/,
  /pk_(live|test)_/,
  /rk_(live|test)_/,
  /fintekkers\.org/i,
  /FINTEKKERS_API_KEY/,
];
const ALLOWED_URLS = ['http://www.w3.org/2000/svg', 'http://localhost', 'http://127.0.0.1'];

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.close());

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
  const files = [path.join(ROOT, 'server.js'), path.join(ROOT, 'package.json'),
    ...(await textFiles(path.join(ROOT, 'src'))), ...(await textFiles(path.join(ROOT, 'public')))];
  assert.ok(files.length > 10);
  for (const file of files) {
    const src = await readFile(file, 'utf8');
    for (const re of FORBIDDEN) assert.doesNotMatch(src, re, `${path.relative(ROOT, file)} matches ${re}`);
    for (const [url] of src.matchAll(/https?:\/\/[^\s"'`)<>]+/g)) {
      assert.ok(ALLOWED_URLS.some((a) => url.startsWith(a)), `${path.relative(ROOT, file)}: outside URL ${url}`);
    }
  }
});

test('served pages and CSS load only same-origin URLs, under a CSP', async () => {
  for (const p of PAGES) {
    const { res, html } = await get(srv.base, p);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/, p);
    for (const u of urls(html)) {
      if (u === 'http://www.w3.org/2000/svg') continue;
      assert.ok(/^(\/(?!\/)|#|\?)/.test(u), `${p}: non-local URL ${u}`);
    }
  }
  const { html: css } = await get(srv.base, '/styles.css');
  for (const [, u] of css.matchAll(/url\(\s*["']?([^"')]+)/g)) {
    assert.ok(/^\/(?!\/)/.test(u), `styles.css: non-local url(${u})`);
  }
  assert.doesNotMatch(css, /@import/);
});

test('Give card box shows the fixed 4242 card and no form control', async () => {
  const { html } = await get(srv.base, '/g/maya-turns-8/give');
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
  const res = await fetch(`${srv.base}/g/maya-turns-8/give`, {
    method: 'POST',
    body: new URLSearchParams({ amount: '25', name: 'Ana', card }),
    redirect: 'manual',
  });
  assert.equal(res.status, 303);
  const location = res.headers.get('location');
  assert.ok(!location.includes(card));
  assert.ok(!(await res.text()).includes(card));
  const { html } = await get(srv.base, location);
  assert.ok(!html.includes(card));
});

test('TBIL price is the stored close, shown with its date in the same row', async () => {
  const { html } = await get(srv.base, '/dashboard/maya-turns-8');
  const row = elements(html, 'tr').find((r) => text(r.inner).startsWith('TBIL'));
  assert.ok(row, 'TBIL row');
  const t = text(row.inner);
  assert.ok(t.includes('$49.81'), t);
  assert.ok(t.includes('24 Nov 2026'), t);
  assert.equal(tbil.close, '49.81');
  assert.equal(tbil.date, '2026-11-24');
  assert.equal(tbil.units, Number((summary().givenCents / 100 / Number(tbil.close)).toFixed(4)));
  assert.equal(tbil.units, Number((42500 / 4981).toFixed(4)));
});

test('header nav only links registered routes', async () => {
  const { html } = await get(srv.base, '/');
  const nav = elements(html, 'nav')[0];
  for (const href of internalLinks(nav.inner).links) {
    assert.equal((await get(srv.base, href)).res.status, 200, href);
  }
});
