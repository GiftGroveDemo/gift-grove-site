// Builds the static site into docs/, which GitHub Pages publishes from main.
// Never edit docs/ by hand: run `npm run build` and commit the result.
//
// The output is the same byte for byte on every run: fixed seed data, no
// timestamps, no random values, files written in sorted order. Two public
// values are injected. The Gift grove API base: `npm run build` takes it from
// config/api.json (the hosted API); GIFTGROVE_API_BASE overrides it, and an
// empty value means no API, so the pages show their labelled demo data. The
// Google client ID for Sign in with Google: from config/google.json, or
// GIFTGROVE_GOOGLE_CLIENT_ID; empty means sign-in is not set up.
// build() itself never reads config/: only the command below does.
import { mkdirSync, rmSync, writeFileSync, copyFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  loadFeeBps, loadApiBase, API_CONFIG_FILE, loadGoogleClientId, GOOGLE_CONFIG_FILE, GOOGLE_CLIENT_ID_RE,
} from './src/config.js';
import { giftPage } from './src/data.js';
import { esc, site } from './src/layout.js';
import { page } from './src/shell.js';
import * as home from './src/pages/home.js';
import * as start from './src/pages/start.js';
import * as gift from './src/pages/gift.js';
import * as give from './src/pages/give.js';
import * as dashboard from './src/pages/dashboard.js';
import * as adminFees from './src/pages/admin-fees.js';
import * as my from './src/pages/my.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

// The browser modules. They are copied flat next to public/app.js, which
// imports them as ./summary.js, ./live.js and so on: keep this layout flat
// (src/ itself is flat for the same reason). The link test checks every import.
const SHARED = ['data.js', 'fees.js', 'html.js', 'layout.js', 'live.js', 'money.js', 'regions.js', 'screens.js', 'summary.js'];

// Empty (no API), an https origin, or plain http for local development only.
// An https page could not call any other http API (mixed content).
const API_BASE_RE = /^(https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?|http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?)$/;

export function checkApiBase(apiBase) {
  if (apiBase === '' || API_BASE_RE.test(apiBase)) return apiBase;
  throw new Error(`GIFTGROVE_API_BASE must be empty, an https origin, or a local http origin; got "${apiBase}"`);
}

// npm run build: the env value wins, even when empty. Otherwise config/api.json.
export function buildApiBase(env = process.env, file = API_CONFIG_FILE) {
  return env.GIFTGROVE_API_BASE ?? loadApiBase(file);
}

export function checkGoogleClientId(googleClientId) {
  if (googleClientId === '' || GOOGLE_CLIENT_ID_RE.test(googleClientId)) return googleClientId;
  throw new Error('GIFTGROVE_GOOGLE_CLIENT_ID must be empty or a Google client ID (…apps.googleusercontent.com)');
}

// npm run build: the env value wins, even when empty. Otherwise config/google.json.
export function buildGoogleClientId(env = process.env, file = GOOGLE_CONFIG_FILE) {
  return env.GIFTGROVE_GOOGLE_CLIENT_ID ?? loadGoogleClientId(file);
}

function notFound(cfg) {
  return page({
    title: 'Page not found',
    body: `<section class="card thanks"><h1>${esc('Page not found')}</h1><p class="lede">${esc('We could not find that page.')}</p><p class="actions"><a class="btn btn-primary" href="${site('/')}">Go to the home page</a></p></section>`,
    ...cfg,
  });
}

// File in the output -> its HTML. Fee revenue is written to admin/fees/,
// which no page links to; team/fees/ is gone, so Pages answers 404 there.
export function pages({ apiBase = '', googleClientId = '', feeBps = loadFeeBps() } = {}) {
  const g = `g/${giftPage.slug}`;
  const cfg = { apiBase, googleClientId };
  return {
    'index.html': home.render(cfg),
    'start/index.html': start.render({ feeBps, ...cfg }),
    [`${g}/index.html`]: gift.render(cfg),
    [`${g}/give/index.html`]: give.render({ feeBps, ...cfg }),
    [`${g}/thanks/index.html`]: give.renderThanksShell(cfg),
    // The shared screens of created pages, which read the page from ?p=.
    'g/index.html': gift.renderShell(cfg),
    'g/give/index.html': give.render({ feeBps, shell: true, ...cfg }),
    'g/thanks/index.html': give.renderThanksShell({ shell: true, ...cfg }),
    'my/index.html': my.render(cfg),
    'dashboard/index.html': dashboard.renderOwner(cfg),
    [`dashboard/${giftPage.slug}/index.html`]: dashboard.render(cfg),
    'admin/fees/index.html': adminFees.render({ feeBps, ...cfg }),
    '404.html': notFound(cfg),
  };
}

function copyDir(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dest);
    else copyFileSync(src, dest);
  }
}

export async function build({
  outDir = path.join(ROOT, 'docs'), apiBase = process.env.GIFTGROVE_API_BASE ?? '', googleClientId = '',
} = {}) {
  checkApiBase(apiBase);
  checkGoogleClientId(googleClientId);
  const out = path.resolve(outDir);
  if (out === ROOT || ROOT.startsWith(out + path.sep)) throw new Error(`refusing to build into ${out}`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  copyDir(path.join(ROOT, 'public'), out);
  for (const file of SHARED) copyFileSync(path.join(ROOT, 'src', file), path.join(out, file));
  const html = pages({ apiBase, googleClientId });
  for (const file of Object.keys(html).sort()) {
    mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
    writeFileSync(path.join(out, file), html[file]);
  }
  // Pages serves files as they are, with no Jekyll step.
  writeFileSync(path.join(out, '.nojekyll'), '');
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = await build({ apiBase: buildApiBase(), googleClientId: buildGoogleClientId() });
  console.log(`Built the site into ${path.relative(process.cwd(), out) || '.'}`);
}
