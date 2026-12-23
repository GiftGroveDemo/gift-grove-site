import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {
  buildSite, readTree, treeDiff, textTree, brokenLinks, references, attr, elements,
  DEMO_NOTE, NOINDEX, text, startSite, get,
} from './helpers.js';
import { fakeDocument, textOf } from './fakeDom.js';
import { wireShell } from '../src/screens.js';
import { PAGE_NOT_FOUND } from '../src/regions.js';
import { checkApiBase, buildApiBase, buildGoogleClientId } from '../build.js';
import { previewApiBase } from '../preview.js';
import { loadApiBase, API_CONFIG_FILE } from '../src/config.js';
import { GIS_FRAME, GIS_SCRIPT } from '../src/shell.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'docs');
const HTML_FILES = [
  '404.html', 'admin/fees/index.html', 'dashboard/index.html', 'dashboard/maya-turns-8/index.html',
  'g/maya-turns-8/give/index.html', 'g/maya-turns-8/index.html', 'g/maya-turns-8/thanks/index.html', 'index.html',
  'my/index.html', 'start/index.html',
];

const GOOGLE_CONFIG = path.join(ROOT, 'config', 'google.json');
const LIVE_ID = '290113601275-3g2n23dbvn4d7ubqr5c300ffclcvdgb3.apps.googleusercontent.com';

let fresh;
let off;
let docs;
let googleConfig;
before(async () => {
  googleConfig = readFileSync(GOOGLE_CONFIG);
  docs = readTree(DOCS);
  fresh = await buildSite(buildApiBase({}), buildGoogleClientId({}));
  off = await buildSite(buildApiBase({}), '');
});
after(() => {
  fresh?.remove();
  off?.remove();
});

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

test('metric 2: `GIFTGROVE_API_BASE= node build.js` builds every page with no Gift grove API', () => {
  const copy = buildCopy();
  try {
    const run = runBuild(copy.dir, '');
    assert.equal(run.status, 0, run.stderr);
    const tree = readTree(path.join(copy.dir, 'docs'));
    for (const f of HTML_FILES) {
      const html = tree[f].toString('utf8');
      assert.equal(meta(html, 'content'), '', `${f}: giftgrove-api meta is empty`);
      assert.equal(connectOf(html), GIS_FRAME, f);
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
  // The only outside reference is Google's sign-in script, once on every page.
  const gis = Object.keys(files).filter((f) => f.endsWith('.html')).map((f) => `${f}: outside link ${GIS_SCRIPT}`);
  assert.deepEqual(brokenLinks(files), gis);
  assert.deepEqual(brokenLinks(textTree(readTree(off.dir))), [], 'the sign-in-off build has no outside reference');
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
    assert.equal(connectOf(html), `${origin} ${GIS_FRAME}`, `${f}: connect-src`);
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

test('GGS-21 metric 1: committed docs/ has live sign-in on every page', () => {
  const expected = `default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' https://accounts.google.com/gsi/style; frame-src https://accounts.google.com/gsi/; img-src 'self' data:; connect-src ${loadApiBase()} https://accounts.google.com/gsi/; object-src 'none'; base-uri 'none'; form-action 'self'`;
  for (const f of HTML_FILES) {
    const html = docs[f].toString('utf8');
    assert.equal(attr(/<meta\b[^>]*name="giftgrove-google-client"[^>]*>/.exec(html)?.[0] ?? '', 'content'), LIVE_ID, f);
    assert.ok(html.includes('<script src="https://accounts.google.com/gsi/client" async></script>'), `${f}: loads Google's sign-in script`);
    assert.ok(html.includes('data-gis-button'), `${f}: has the Google button slot`);
    assert.ok(!text(html).includes('Sign-in is not set up'), `${f}: does not say sign-in is not set up`);
    assert.equal(cspOf(html), expected, `${f}: CSP`);
    assert.doesNotMatch(cspOf(html), /unsafe-inline/, f);
  }
});

test('GGS-21 metric 2: an empty-ID build in a temp folder has no Google and says sign-in is not set up', () => {
  assert.ok(path.resolve(off.dir).startsWith(path.resolve(tmpdir()) + path.sep), 'the off build is in a temp folder');
  const tree = readTree(off.dir);
  for (const f of HTML_FILES) {
    const html = tree[f].toString('utf8');
    assert.ok(!html.includes('accounts.google.com'), `${f}: no Google with an empty client ID`);
    assert.ok(text(html).includes('Sign-in is not set up'), `${f}: says sign-in is not set up`);
  }
  assert.deepEqual(readFileSync(GOOGLE_CONFIG), googleConfig, 'config/google.json is unchanged');
  assert.deepEqual(treeDiff(docs, readTree(DOCS)), [], 'docs/ is unchanged');
});

test('GGS-21 guardrail 1: config/google.json holds only the public clientId, and no client secret is in config or docs/', () => {
  const body = readFileSync(GOOGLE_CONFIG, 'utf8');
  assert.deepEqual(Object.keys(JSON.parse(body)), ['clientId']);
  assert.ok(!body.includes('GOCSPX-'), 'config/google.json has no client secret');
  for (const [rel, buf] of Object.entries(docs)) {
    assert.ok(!buf.toString('latin1').includes('GOCSPX-'), `${rel}: no client secret`);
  }
});

test('sign-in config: the env overrides config/google.json, a bad ID is rejected, and an ID adds only the GIS sources', async () => {
  assert.equal(buildGoogleClientId({}), LIVE_ID, 'config/google.json holds the live client ID');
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

// GGS-17: the shared screens of created pages.
const SHELLS = {
  'g/index.html': '/g/', 'g/give/index.html': '/g/give/', 'g/thanks/index.html': '/g/thanks/', 'dashboard/index.html': '/dashboard/',
};

test('GGS-17 metric 2: the built site serves the public, Give, thanks and dashboard screens under /gift-grove-site/ for a slug made after the build', async () => {
  const site = await startSite(fresh.dir);
  try {
    const slug = `new-${Date.now()}-01`;
    const seen = {};
    for (const [file, dir] of Object.entries(SHELLS)) {
      const { res, html } = await get(site.base, `/gift-grove-site${dir}?p=${slug}&payment=gift_x`);
      assert.equal(res.status, 200, dir);
      assert.equal(html, readTree(fresh.dir)[file].toString('utf8'), `${dir} is the built ${file}`);
      assert.ok(html.includes(NOINDEX), `${dir}: noindex`);
      assert.ok(text(html).includes(DEMO_NOTE), `${dir}: demo note`);
      assert.match(html, /\sdata-shell="(gift|give|thanks|dashboard)"/, dir);
      assert.doesNotMatch(html, /<script\b(?![^>]*\ssrc=)/, `${dir}: no inline script`);
      for (const m of html.matchAll(/<(\w+)\b[^>]*\sdata-page-field="[a-z]+"[^>]*>([^<]*)</g)) {
        assert.equal(m[2], '', `${dir}: the ${m[0]} slot is empty in the build`);
      }
      seen[dir] = html;
    }
    assert.ok((seen['/g/give/'].match(/data-page-field=/g) ?? []).length >= 3, 'Give has the page slots');
    assert.match(seen['/g/give/'], /<input type="hidden" name="page" value=""/);
    assert.ok(!text(seen['/g/']).includes('Maya') && !text(seen['/g/give/']).includes('Maya'), 'no demo page text on the shared screens');

    // An unknown slug, served from the built site: the API says 404, so the screen says so.
    for (const dir of Object.values(SHELLS)) {
      const doc = fakeDocument(seen[dir], { search: `?p=${slug}` });
      const calls = [];
      const notFound = async (url) => {
        calls.push(String(url));
        return { ok: false, status: 404, json: async () => ({ error: 'not_found' }) };
      };
      assert.equal((await wireShell({ doc, base: 'https://api.invalid', request: notFound })).status, 404, dir);
      assert.ok(textOf(doc.querySelector('[data-shell]')).startsWith(PAGE_NOT_FOUND), dir);
      assert.deepEqual(calls, [`https://api.invalid/api/pages/${slug}`], dir);
    }
  } finally {
    await site.close();
  }
});

// SHA-256 of the demo page's four built files as the base commit (with
// GGS-18 merged, 3551acc) built them, checked on the sign-in-off build so
// only sign-in differs from the committed docs/ (M1a keeps those equal).
const MAYA_FILES = {
  'g/maya-turns-8/index.html': 'b6192d1979f25ff938e377510cfa8d80fbd337b30ef3adf08ce4ffa1b2d0c7b9',
  'g/maya-turns-8/give/index.html': '7156f822be2281364202a1a1867e4a6b0ea8b33ca974b26173269b99179384e2',
  'g/maya-turns-8/thanks/index.html': '86a0bd2053534af7ffbd925831cff0bb570c3722a0510f06dbc68ea06bbde7cf',
  'dashboard/maya-turns-8/index.html': '7d718f9114ee75a8fc76c94ef6d1acad646d346aafbae701f82298bc4a0eddab',
};

test("GGS-17 guardrail 1: Maya's four built files are byte for byte what the base commit built", () => {
  const tree = readTree(off.dir);
  for (const [file, sha] of Object.entries(MAYA_FILES)) {
    assert.equal(createHash('sha256').update(tree[file]).digest('hex'), sha, file);
  }
});
