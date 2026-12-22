// Gift grove demo server. No dependencies, no external calls, nothing stored.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { page, esc } from './src/layout.js';
import { giftPage } from './src/data.js';
import * as home from './src/pages/home.js';
import * as start from './src/pages/start.js';
import * as gift from './src/pages/gift.js';
import * as give from './src/pages/give.js';
import * as dashboard from './src/pages/dashboard.js';
import * as teamFees from './src/pages/team-fees.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 8 * 1024;

const HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

// Fixed allow-list of static files: URL path -> file in the repo.
const STATIC = {
  '/robots.txt': 'public/robots.txt',
  '/styles.css': 'public/styles.css',
  '/app.js': 'public/app.js',
  '/fees.js': 'src/fees.js',
  '/summary.js': 'src/summary.js',
  '/html.js': 'src/html.js',
  '/img/maya.svg': 'public/img/maya.svg',
  '/img/qr-demo.svg': 'public/img/qr-demo.svg',
  '/fonts/fraunces-600.woff2': 'public/fonts/fraunces-600.woff2',
  '/fonts/plus-jakarta-sans-400.woff2': 'public/fonts/plus-jakarta-sans-400.woff2',
  '/fonts/plus-jakarta-sans-600.woff2': 'public/fonts/plus-jakarta-sans-600.woff2',
  '/fonts/plus-jakarta-sans-700.woff2': 'public/fonts/plus-jakarta-sans-700.woff2',
};

const GIFT = `/g/${giftPage.slug}`;

// Page routes: path -> { get, post? }. A handler takes (url, req) and returns
// HTML for a 200, or { status, html, headers }.
const PAGES = {
  '/': { get: () => home.render() },
  '/start': { get: (url) => start.render({ bankConnected: url.searchParams.get('bank') === 'connected' }) },
  [GIFT]: { get: () => gift.render() },
  [`${GIFT}/give`]: {
    get: (url) =>
      give.render({
        amountCents: give.pillCents(url.searchParams.get('amount')) ?? give.DEFAULT_CENTS,
        name: (url.searchParams.get('name') ?? '').slice(0, give.MAX_NAME),
        message: (url.searchParams.get('message') ?? '').slice(0, give.MAX_MESSAGE),
      }),
    post: postGive,
  },
  [`${GIFT}/thanks`]: { get: getThanks },
  [`/dashboard/${giftPage.slug}`]: { get: () => dashboard.render() },
  '/team/fees': { get: () => teamFees.render() },
};

function errorPage(status, title, text) {
  return {
    status,
    html: page({
      title,
      body: `<section class="card thanks"><h1>${esc(title)}</h1><p class="lede">${esc(text)}</p><p class="actions"><a class="btn btn-primary" href="/">Go to the home page</a></p></section>`,
    }),
  };
}

function getThanks(url) {
  const amountCents = give.pillCents(url.searchParams.get('amount'));
  const name = url.searchParams.get('name') ?? '';
  if (amountCents === null) return errorPage(400, 'Bad request', 'That gift amount is not one of the choices.');
  if (name.length > give.MAX_NAME) return errorPage(400, 'Bad request', 'That name is too long.');
  return give.renderThanks({ amountCents, name: name.trim() });
}

async function postGive(url, req) {
  const raw = await readBody(req);
  if (raw === null) return errorPage(413, 'Too large', 'That form was too large to send.');
  const form = new URLSearchParams(raw);
  const amount = form.get('amount');
  const name = (form.get('name') ?? '').trim();
  const message = form.get('message') ?? '';
  if (give.pillCents(amount) === null) return errorPage(400, 'Bad request', 'Please choose one of the gift amounts.');
  if (name.length > give.MAX_NAME || message.length > give.MAX_MESSAGE) {
    return errorPage(400, 'Bad request', 'Your name or message is too long.');
  }
  // Nothing is stored or logged. The message is not carried forward.
  const next = new URLSearchParams({ amount });
  if (name) next.set('name', name);
  return { status: 303, headers: { Location: `${GIFT}/thanks?${next}` }, html: '' };
}

// Resolves to the body text, or null when it is over MAX_BODY.
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) tooLarge = true;
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(tooLarge ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(req, res, status, headers, body) {
  res.writeHead(status, { ...HEADERS, ...headers });
  res.end(req.method === 'HEAD' ? undefined : body);
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const route = Object.hasOwn(PAGES, url.pathname) ? PAGES[url.pathname] : null;
  const file = Object.hasOwn(STATIC, url.pathname) ? STATIC[url.pathname] : null;

  if (file) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return send(req, res, 405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }, 'Method not allowed');
    }
    const body = await readFile(path.join(ROOT, file));
    return send(req, res, 200, { 'Content-Type': TYPES[path.extname(file)] }, body);
  }

  let result;
  if (!route) {
    result = errorPage(404, 'Page not found', 'We could not find that page.');
  } else if (req.method === 'GET' || req.method === 'HEAD') {
    result = await route.get(url, req);
  } else if (req.method === 'POST' && route.post) {
    result = await route.post(url, req);
  } else {
    const allow = route.post ? 'GET, HEAD, POST' : 'GET, HEAD';
    result = { ...errorPage(405, 'Method not allowed', 'That action is not available on this page.'), headers: { Allow: allow } };
  }
  if (typeof result === 'string') result = { status: 200, html: result };
  send(req, res, result.status, { 'Content-Type': 'text/html; charset=utf-8', ...result.headers }, result.html);
}

export function createServer() {
  return http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error('Request failed:', err.message);
      if (!res.headersSent) send(req, res, 500, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Something went wrong.');
      else res.end();
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => console.log(`Gift grove demo on http://localhost:${port}`));
}
