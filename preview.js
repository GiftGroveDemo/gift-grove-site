// Serves a built site under /gift-grove-site/, as GitHub Pages does. With no
// arguments it builds into a temp folder (never docs/) using
// GIFTGROVE_API_BASE, and serves it on PORT (default 8080). The API base
// defaults to empty and never comes from config/api.json, so a local preview
// cannot book gifts on the hosted API by accident.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { BASE } from './src/layout.js';
import { build } from './build.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

// URL path -> file in dir, or null. "/x/" is "/x/index.html".
export function fileFor(dir, pathname) {
  if (!pathname.startsWith(`${BASE}/`)) return null;
  let rel;
  try {
    rel = decodeURIComponent(pathname.slice(BASE.length + 1));
  } catch {
    return null;
  }
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(dir, rel);
  return file.startsWith(path.resolve(dir) + path.sep) ? file : null;
}

// Preview never reads config/api.json, so it cannot book gifts on the hosted API by accident.
export function previewApiBase(env = process.env) {
  return env.GIFTGROVE_API_BASE ?? '';
}

export function serveSite(dir) {
  return http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const file = fileFor(dir, pathname);
    try {
      const body = await readFile(file ?? '');
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'Content-Type': TYPES['.html'] });
      res.end(await readFile(path.join(dir, '404.html')).catch(() => 'Not found'));
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = await build({ outDir: mkdtempSync(path.join(tmpdir(), 'giftgrove-site-')), apiBase: previewApiBase() });
  const port = Number(process.env.PORT) || 8080;
  serveSite(dir).listen(port, () => console.log(`Gift grove site (from ${dir}) on port ${port}, under ${BASE}/`));
}
