import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSite, readTree, treeDiff, textTree, brokenLinks, references, attr, elements,
  DEMO_NOTE, NOINDEX, text,
} from './helpers.js';
import { checkApiBase, buildApiBase, buildGoogleClientId } from '../build.js';
import { previewApiBase } from '../preview.js';
import { loadApiBase, API_CONFIG_FILE } from '../src/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'docs');
const HTML_FILES = [
  '404.html', 'admin/fees/index.html', 'dashboard/index.html', 'dashboard/maya-turns-8/index.html',
  'g/maya-turns-8/give/index.html', 'g/maya-turns-8/index.html', 'g/maya-turns-8/thanks/index.html', 'index.html',
  'my/index.html', 'start/index.html',
];

let fresh;
let docs;
before(async () => {
  fresh = await buildSite(buildApiBase({}));
  docs = readTree(DOCS);
});
after(() => fresh.remove());

const meta = (html, name) => attr(/<meta\b[^>]*name="giftgrove-api"[^>]*>/.exec(html)?.[0] ?? '', name);
const cspOf = (html) => attr(/<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*>/.exec(html)[0], 'content');
const connectOf = (html) => /connect-src ([^;]+)/.exec(cspOf(html))[1];

// A copy of what `node build.js` needs (it imports only node: built-ins), so
// the real CLI runs without ever writing to the repo's docs/.
function buildCopy() {
  const dir = mkdtempSync(path.join(tmpdir(), 'giftgrove-cli-'));
  for (const f of ['build.js', 'package.json', 'src', 'public', 'config']) {
    cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
  }
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

// Runs `node build.js` in dir with GIFTGROVE_API_BASE unset, or set to apiBase
// (and GIFTGROVE_GOOGLE_CLIENT_ID always unset, so config/google.json is used).
function runBuild(dir, apiBase) {
  const env = { ...process.env };
  delete env.GIFTGROVE_API_BASE;
  delete env.GIFTGROVE_GOOGLE_CLIENT_ID;
  if (apiBase !== undefined) env.GIFTGROVE_API_BASE = apiBase;
  return spawnSync(process.execPath, ['build.js'], { cwd: dir, env, encoding: 'utf8' });
}

// A temp config/api.json holding body.
function withConfig(body, fn) {
  const dir = mkdtempSync(path.join(tmpdir(), 'giftgrove-cfg-'));
  const file = path.join(dir, 'config', 'api.json');
  try {
    cpSync(API_CONFIG_FILE, file);
    writeFileSync(file, body);
    return fn(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('M1a: npm run build reproduces the committed docs/ byte for byte', () => {
  assert.ok(Object.keys(docs).length > 20, 'docs/ is built and committed');
  assert.deepEqual(treeDiff(docs, readTree(fresh.dir)), [], 'docs/ is stale: run npm run build');
});

test('metric 1: plain `node build.js` with GIFTGROVE_API_BASE unset writes exactly the committed docs/', () => {
  const copy = buildCopy();
  try {
    const run = runBuild(copy.dir);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(treeDiff(docs, readTree(path.join(copy.dir, 'docs'))), [], 'docs/ is stale: run npm run build');
  } finally {
    copy.remove();
  }
});

test('metric 2: `GIFTGROVE_API_BASE= node build.js` builds every page with no API', () => {
  const copy = buildCopy();
  try {
    const run = runBuild(copy.dir, '');
    assert.equal(run.status, 0, run.stderr);
    const tree = readTree(path.join(copy.dir, 'docs'));
    for (const f of HTML_FILES) {
      const html = tree[f].toString('utf8');
      assert.equal(meta(html, 'content'), '', `${f}: giftgrove-api meta is empty`);
      assert.equal(connectOf(html), "'none'", f);
      assert.ok(!html.includes(loadApiBase().slice('https://'.length)), `${f}: no hosted API address`);
    }
  } finally {
    copy.remove();
  }
});

test('metric 3: `node build.js` with a bad config/api.json exits non-zero and names the file', () => {
  const copy = buildCopy();
  try {
    for (const body of ['{ "apiBase": "http://98.88.153.145" }', '{ "apiBase": "https://x/path" }', '{}']) {
      writeFileSync(path.join(copy.dir, 'config', 'api.json'), body);
      const run = runBuild(copy.dir);
      assert.notEqual(run.status, 0, body);
      assert.match(run.stderr, /config[\\/]api\.json/, body);
    }
  } finally {
    copy.remove();
  }
});

test('metric 3: loadApiBase() accepts only a bare https origin, and its error names config/api.json', () => {
  assert.equal(withConfig('{ "apiBase": "https://api.example:8443" }', loadApiBase), 'https://api.example:8443');
  const bad = [
    '{ "apiBase": "http://98.88.153.145" }', '{ "apiBase": "https://x/path" }', '{ "apiBase": "https://x/" }',
    '{ "apiBase": "" }', '{ "apiBase": 42 }', '{ "apiBase": null }', '{}', '[]', 'null', '{',
  ];
  for (const body of bad) {
    withConfig(body, (file) => assert.throws(() => loadApiBase(file), (err) => {
      assert.match(err.message, /config[\\/]api\.json/, body);
      assert.doesNotMatch(err.message, /GIFTGROVE_API_BASE/, body);
      return true;
    }, body));
  }
});

test('guardrail 1: config/api.json holds apiBase and nothing else', () => {
  withConfig('{ "apiBase": "https://98.88.153.145", "key": "x" }', (file) => {
    assert.throws(() => loadApiBase(file), /config[\\/]api\.json/);
  });
});

test('owner ruling: preview defaults to no API, even though config/api.json has one', () => {
  assert.ok(loadApiBase().length > 0, 'config/api.json sets a hosted API');
  assert.equal(previewApiBase({}), '');
  assert.equal(previewApiBase({ GIFTGROVE_API_BASE: 'http://localhost:3000' }), 'http://localhost:3000');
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

test('ruling a + R13: no file in docs/ has a localhost address, and every page calls only the config API origin', () => {
  for (const [rel, buf] of Object.entries(docs)) {
    const body = buf.toString('latin1');
    assert.doesNotMatch(body, /localhost|127\.0\.0\.1/, rel);
  }
  const origin = loadApiBase();
  for (const f of HTML_FILES) {
    const html = docs[f].toString('utf8');
    assert.equal(meta(html, 'content'), origin, `${f}: giftgrove-api meta`);
    assert.equal(connectOf(html), origin, `${f}: connect-src`);
  }
});

test('R14: the build injects only a public API origin, exactly as given', async () => {
  for (const bad of ['http://example.com', 'https://x/path', 'https://x/', 'javascript:alert(1)', 'https://a b', ' https://x', 'https://x\n']) {
    assert.throws(() => checkApiBase(bad), /GIFTGROVE_API_BASE/, JSON.stringify(bad));
  }
  await assert.rejects(buildSite('http://example.com'), /GIFTGROVE_API_BASE/);
  assert.equal(buildApiBase({ GIFTGROVE_API_BASE: 'https://api.example' }), 'https://api.example');
  assert.equal(buildApiBase({ GIFTGROVE_API_BASE: '' }), '', 'an empty value means no API');
  for (const ok of ['', 'https://api.example', 'https://api.example:8443', 'http://localhost:3000', 'http://127.0.0.1:3000']) {
    assert.equal(checkApiBase(ok), ok);
  }
  const site = await buildSite(buildApiBase({ GIFTGROVE_API_BASE: 'https://api.example' }));
  const none = await buildSite(buildApiBase({ GIFTGROVE_API_BASE: '' }));
  try {
    for (const f of HTML_FILES) {
      const html = readTree(site.dir)[f].toString('utf8');
      assert.equal(meta(html, 'content'), 'https://api.example', f);
      assert.equal(connectOf(html), 'https://api.example', f);
      const empty = readTree(none.dir)[f].toString('utf8');
      assert.equal(meta(empty, 'content'), '', f);
      assert.equal(connectOf(empty), "'none'", f);
    }
  } finally {
    site.remove();
    none.remove();
  }
});

test('sign-in config: no client ID means no Google anywhere in the pages; with one, only the GIS sources are added', async () => {
  for (const f of HTML_FILES) {
    const html = docs[f].toString('utf8');
    assert.ok(!html.includes('accounts.google.com'), `${f}: no Google with the client ID unset`);
    assert.ok(text(html).includes('Sign-in is not set up'), `${f}: says sign-in is not set up`);
  }
  assert.equal(buildGoogleClientId({}), '', 'config/google.json is empty until the owner adds the ID');
  assert.equal(buildGoogleClientId({ GIFTGROVE_GOOGLE_CLIENT_ID: '1-abc.apps.googleusercontent.com' }), '1-abc.apps.googleusercontent.com');
  await assert.rejects(buildSite('', 'not-a-client-id'), /GIFTGROVE_GOOGLE_CLIENT_ID/);
  const id = '123-abc.apps.googleusercontent.com';
  const site = await buildSite('https://api.example', id);
  try {
    for (const f of HTML_FILES) {
      const html = readTree(site.dir)[f].toString('utf8');
      assert.equal(cspOf(html), "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' https://accounts.google.com/gsi/style; frame-src https://accounts.google.com/gsi/; img-src 'self' data:; connect-src https://api.example https://accounts.google.com/gsi/; object-src 'none'; base-uri 'none'; form-action 'self'", f);
      assert.equal(attr(/<meta\b[^>]*name="giftgrove-google-client"[^>]*>/.exec(html)[0], 'content'), id, f);
      assert.ok(html.includes('<script src="https://accounts.google.com/gsi/client" async></script>'), f);
      assert.ok(html.includes('data-gis-button'), f);
    }
  } finally {
    site.remove();
  }
});

test('R15: all 10 built pages have noindex and the demo note; robots.txt and .nojekyll exist', () => {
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
