// Shared test helpers. No packages: node:test, global fetch and regexes over
// our own server-rendered HTML.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createBus } from '../src/events.js';

// Starts the app on a free port with its own temp store, unless storeFile is
// given. Returns { base, close, storeFile, bus }.
export async function startServer({ storeFile, feeConfigFile, bus = createBus() } = {}) {
  const dir = storeFile ? null : mkdtempSync(path.join(tmpdir(), 'giftgrove-'));
  const file = storeFile ?? path.join(dir, 'store.json');
  const server = createServer({ storeFile: file, feeConfigFile, bus });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    storeFile: file,
    bus,
    close: () => new Promise((resolve) => server.close(resolve)).then(() => {
      if (dir) rmSync(dir, { recursive: true, force: true });
    }),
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

export const FOOTER_LINES = [
  '© 2026 Gift grove · a FinTekkers demo',
  'Payments shown in test mode. No real money moves.',
];
export const DEMO_NOTE = 'Demo site: no real gifts or payments';
export const VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1">';
export const NOINDEX = '<meta name="robots" content="noindex, nofollow">';
