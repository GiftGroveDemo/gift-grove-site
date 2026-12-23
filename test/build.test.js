import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSite, readTree, treeDiff, textTree, brokenLinks, references, attr, elements,
  DEMO_NOTE, NOINDEX, text,
} from './helpers.js';
import { checkApiBase } from '../build.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'docs');
const HTML_FILES = [
  '404.html', 'dashboard/maya-turns-8/index.html', 'g/maya-turns-8/give/index.html',
  'g/maya-turns-8/index.html', 'g/maya-turns-8/thanks/index.html', 'index.html',
  'start/index.html', 'team/fees/index.html',
];

let fresh;
let docs;
before(async () => {
  fresh = await buildSite('');
  docs = readTree(DOCS);
});
after(() => fresh.remove());

const meta = (html, name) => attr(/<meta\b[^>]*name="giftgrove-api"[^>]*>/.exec(html)?.[0] ?? '', name);
const cspOf = (html) => attr(/<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*>/.exec(html)[0], 'content');

test('M1a: npm run build reproduces the committed docs/ byte for byte', () => {
  assert.ok(Object.keys(docs).length > 20, 'docs/ is built and committed');
  assert.deepEqual(treeDiff(docs, readTree(fresh.dir)), [], 'docs/ is stale: run npm run build');
});

test('R1: the comparison reports a changed byte, an extra file and a missing file', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'giftgrove-stale-'));
  try {
    cpSync(fresh.dir, dir, { recursive: true });
    const css = path.join(dir, 'styles.css');
    const bytes = readTree(dir)['styles.css'];
    bytes[0] ^= 1;
    writeFileSync(css, bytes);
    writeFileSync(path.join(dir, 'extra.html'), '<p>stale</p>');
    rmSync(path.join(dir, 'robots.txt'));
    assert.deepEqual(treeDiff(readTree(fresh.dir), readTree(dir)).sort(), [
      'changed styles.css', 'extra extra.html', 'missing robots.txt',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('M1b + R2 + R4: every link, asset, CSS url() and JS import in docs/ resolves under /gift-grove-site/', () => {
  const files = textTree(docs);
  for (const f of HTML_FILES) assert.ok(Object.hasOwn(files, f), `${f} is built`);
  const counted = Object.entries(files).reduce((n, [f, body]) => n + (typeof body === 'string' ? references(f, body).length : 0), 0);
  assert.ok(counted > 50, `crawled ${counted} references`);
  // The relative ones are resolved too: fonts from the CSS, modules from app.js.
  assert.ok(references('styles.css', files['styles.css']).includes('fonts/fraunces-600.woff2'));
  assert.ok(references('app.js', files['app.js']).includes('./live.js'));
  assert.ok(references('404.html', files['404.html']).length >= 8, '404.html is crawled');
  assert.deepEqual(brokenLinks(files), []);
});

test('R3: the link check reports a broken link and a root link outside the base', () => {
  const files = {
    'index.html': '<a href="/gift-grove-site/nope/">x</a> <a href="/start/">y</a> <img src="img/a.svg?v=1#x">',
    'img/a.svg': '<svg></svg>',
    'app.js': "import { x } from './missing.js';\n",
    'styles.css': 'a { background: url("../outside.png") }',
  };
  assert.deepEqual(brokenLinks(files).sort(), [
    'app.js: ./missing.js -> missing missing.js',
    'index.html: /gift-grove-site/nope/ -> missing nope/index.html',
    'index.html: link outside /gift-grove-site/: /start/',
    'styles.css: link outside /gift-grove-site/: ../outside.png',
  ]);
});

test('ruling a + R13: no file in docs/ has a localhost address, and no API base is set', () => {
  for (const [rel, buf] of Object.entries(docs)) {
    const body = buf.toString('latin1');
    assert.doesNotMatch(body, /localhost|127\.0\.0\.1/, rel);
  }
  for (const f of HTML_FILES) {
    const html = docs[f].toString('utf8');
    assert.equal(meta(html, 'content'), '', `${f}: giftgrove-api meta is empty`);
    assert.match(cspOf(html), /connect-src 'none'/, f);
  }
});

test('R14: the build injects only a public API origin, exactly as given', async () => {
  for (const bad of ['http://example.com', 'https://x/path', 'https://x/', 'javascript:alert(1)', 'https://a b', ' https://x', 'https://x\n']) {
    assert.throws(() => checkApiBase(bad), /GIFTGROVE_API_BASE/, JSON.stringify(bad));
  }
  await assert.rejects(buildSite('http://example.com'), /GIFTGROVE_API_BASE/);
  for (const ok of ['', 'https://api.example', 'https://api.example:8443', 'http://localhost:3000', 'http://127.0.0.1:3000']) {
    assert.equal(checkApiBase(ok), ok);
  }
  const site = await buildSite('https://api.example');
  try {
    for (const f of HTML_FILES) {
      const html = readTree(site.dir)[f].toString('utf8');
      assert.equal(meta(html, 'content'), 'https://api.example', f);
      const connect = /connect-src ([^;]+)/.exec(cspOf(html))[1];
      assert.equal(connect, 'https://api.example', f);
    }
  } finally {
    site.remove();
  }
});

test('R15: all 8 built pages have noindex and the demo note; robots.txt and .nojekyll exist', () => {
  for (const f of HTML_FILES) {
    const html = docs[f].toString('utf8');
    assert.ok(html.includes(NOINDEX), `${f}: noindex`);
    assert.ok(text(html).includes(DEMO_NOTE), `${f}: demo note`);
  }
  assert.ok(Object.hasOwn(docs, '.nojekyll'));
  const robots = docs['robots.txt'].toString('utf8').split(/\r?\n/);
  assert.ok(robots.includes('User-agent: *') && robots.includes('Disallow: /'));
});

test('the built pages have no inline scripts or styles, so the meta CSP allows them', () => {
  for (const f of HTML_FILES) {
    const html = docs[f].toString('utf8');
    assert.doesNotMatch(html, /\sstyle=|<style\b/i, f);
    for (const s of elements(html, 'script')) {
      assert.ok(attr(s.attrs, 'src'), `${f}: inline script`);
      assert.equal(s.inner.trim(), '');
    }
  }
});

test('guardrail 4: no hosting or deploy setup is added for the API', () => {
  const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter(Boolean);
  const deploy = tracked.filter((f) =>
    /^\.github\/workflows\//.test(f) || /(^|\/)(Dockerfile|docker-compose\.ya?ml|Procfile|fly\.toml|render\.yaml|vercel\.json|netlify\.toml|app\.yaml)$/i.test(f) ||
    /\.service$/.test(f));
  assert.deepEqual(deploy, []);
  assert.ok(!existsSync(path.join(ROOT, '.github', 'workflows')));
});
