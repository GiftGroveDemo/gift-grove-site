// Shared test helpers. No packages: node:test, global fetch and regexes over
// our own built HTML.
import { mkdtempSync, rmSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createBus } from '../src/events.js';
import { build } from '../build.js';
import { serveSite } from '../preview.js';
import { PAGES_ORIGIN } from '../src/cors.js';

export const SITE = '/gift-grove-site';

// Starts the Gift grove API on a free port with its own temp store, unless
// storeFile is given. Returns { base, close, storeFile, bus, drain }.
// Bookings are off unless a fintekkers client (for test/mockBroker.js) is
// given: a test never reads FINTEKKERS_API_KEY from the environment. The
// worker never ticks by itself; tests call drain(). Sign-in is off unless a
// google mock (test/mockGoogle.js) is given, and the admins are only those in
// adminEmails: a test never reads GIFTGROVE_GOOGLE_CLIENT_ID or
// GIFTGROVE_ADMIN_EMAILS from the environment.
export async function startServer({
  storeFile, feeConfigFile, bus = createBus(), allowedOrigins = [PAGES_ORIGIN], trustProxy = false, now,
  fintekkers = null, tbilCloses, today, balancesCacheMs = 0, balancesTimeoutMs, google = null, adminEmails = [],
} = {}) {
  const dir = storeFile ? null : mkdtempSync(path.join(tmpdir(), 'giftgrove-'));
  const file = storeFile ?? path.join(dir, 'store.json');
  const server = createServer({
    storeFile: file, feeConfigFile, bus, allowedOrigins, trustProxy, now,
    fintekkers, bookingIntervalMs: 0, tbilCloses, today, balancesCacheMs, balancesTimeoutMs,
    googleClientId: google ? google.clientId : '',
    googleKeysUrl: google ? google.keysUrl : 'http://127.0.0.1:9/no-keys',
    adminEmails: new Set(adminEmails.map((e) => e.toLowerCase())),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    storeFile: file,
    bus,
    drain: () => server.bookings.drain(),
    close: () => new Promise((resolve) => server.close(resolve)).then(() => {
      if (dir) rmSync(dir, { recursive: true, force: true });
    }),
  };
}

// Builds the site into a temp dir with the given API base (and Google client
// ID, '' = sign-in not set up). Returns { dir, remove }.
export async function buildSite(apiBase = '', googleClientId = '') {
  const dir = await build({ outDir: mkdtempSync(path.join(tmpdir(), 'giftgrove-site-')), apiBase, googleClientId });
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

// Serves a built site under /gift-grove-site/ on a free port, as Pages does.
export async function startSite(dir) {
  const server = serveSite(dir);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export async function get(base, path, init = {}) {
  const res = await fetch(base + path, { redirect: 'manual', ...init });
  return { res, html: await res.text() };
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', copy: '©' };

export function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    }
    return Object.hasOwn(NAMED, e) ? NAMED[e] : m;
  });
}

// Visible text: drops head, scripts and tags, decodes entities, collapses spaces.
export function text(html) {
  const stripped = html
    .replace(/<head[\s\S]*?<\/head>/i, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decode(stripped).replace(/\s+/g, ' ').trim();
}

// Inner HTML of every <tag ...>...</tag> (not nested in itself).
export function elements(html, tag) {
  const re = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, 'gi');
  return [...html.matchAll(re)].map((m) => ({ attrs: m[1], inner: m[2], outer: m[0] }));
}

// Outer HTML of the first <tag> whose attribute matches, with nesting handled.
export function elementWith(html, tag, name, value) {
  const open = new RegExp(`<${tag}\\b[^>]*\\s${name}="${value}"[^>]*>`, 'i').exec(html);
  if (!open) return null;
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  re.lastIndex = open.index + open[0].length;
  let depth = 1;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(open.index, m.index + m[0].length);
  }
  return null;
}

// Attribute value from an attribute string, decoded.
export function attr(attrs, name) {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`, 'i'));
  return m ? decode(m[1]) : null;
}

// Every value of href/src/action on the page.
export function urls(html) {
  return [...html.matchAll(/\s(?:href|src|action|formaction)="([^"]*)"/gi)].map((m) => decode(m[1]));
}

// Internal links (a href) and form actions starting with "/".
export function internalLinks(html) {
  const links = [...html.matchAll(/<a\b[^>]*\shref="(\/[^"]*)"/gi)].map((m) => decode(m[1]));
  const forms = [...html.matchAll(/<form\b[^>]*\saction="(\/[^"]*)"/gi)].map((m) => decode(m[1]));
  return { links, forms };
}

// Every URL a file refers to: href/src/action/formaction in HTML, url() in
// CSS, and static imports in JS. Fragments-only and the SVG namespace are skipped.
export function references(file, body) {
  let refs = [];
  if (file.endsWith('.html')) refs = urls(body);
  else if (file.endsWith('.css')) refs = [...body.matchAll(/url\(\s*["']?([^"')]+)/g)].map((m) => m[1]);
  else if (file.endsWith('.js')) refs = [...body.matchAll(/^\s*(?:import|export)\b[^'"]*?from\s*'([^']+)'/gm)].map((m) => m[1]);
  return refs.filter((u) => !u.startsWith('#') && u !== 'http://www.w3.org/2000/svg');
}

// The file in the built site a URL refers to, from the file it appears in
// (both relative to the site root), or an error string.
export function resolveRef(fromFile, ref) {
  const pageUrl = new URL(`${SITE}/${fromFile.replace(/(^|\/)index\.html$/, '$1')}`, 'https://pages.invalid');
  const url = new URL(ref, pageUrl);
  if (url.origin !== 'https://pages.invalid') return `outside link ${ref}`;
  if (!url.pathname.startsWith(`${SITE}/`)) return `link outside ${SITE}/: ${ref}`;
  let rel = decodeURIComponent(url.pathname.slice(SITE.length + 1));
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  return { rel };
}

// Checks every reference in { relPath: body } against the files in it.
// Returns a list of problems (empty when every link resolves).
export function brokenLinks(files) {
  const problems = [];
  for (const [file, body] of Object.entries(files)) {
    for (const ref of references(file, body)) {
      const r = resolveRef(file, ref);
      if (typeof r === 'string') problems.push(`${file}: ${r}`);
      else if (!Object.hasOwn(files, r.rel)) problems.push(`${file}: ${ref} -> missing ${r.rel}`);
    }
  }
  return problems;
}

export const FOOTER_LINES = [
  '© 2026 Gift grove · a FinTekkers demo',
  'Payments shown in test mode. No real money moves.',
];
export const DEMO_NOTE = 'Demo site: no real gifts or payments';
export const VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1">';
export const NOINDEX = '<meta name="robots" content="noindex, nofollow">';

// Every file under dir: { 'relative/path': Buffer }, in sorted order.
export function readTree(dir) {
  const out = {};
  for (const rel of readdirSync(dir, { recursive: true }).map(String).sort()) {
    const full = path.join(dir, rel);
    if (statSync(full).isFile()) out[rel.split(path.sep).join('/')] = readFileSync(full);
  }
  return out;
}

// The differences between two trees from readTree(): changed, extra, missing.
export function treeDiff(expected, actual) {
  const problems = [];
  for (const rel of Object.keys(expected)) {
    if (!Object.hasOwn(actual, rel)) problems.push(`missing ${rel}`);
    else if (!expected[rel].equals(actual[rel])) problems.push(`changed ${rel}`);
  }
  for (const rel of Object.keys(actual)) if (!Object.hasOwn(expected, rel)) problems.push(`extra ${rel}`);
  return problems;
}

// readTree() with text files as strings, for brokenLinks().
export function textTree(tree) {
  return Object.fromEntries(
    Object.entries(tree).map(([rel, buf]) => [rel, /\.(html|css|js|txt|svg)$/.test(rel) ? buf.toString('utf8') : buf]),
  );
}
