// GGS-18: organiser accounts. Every test signs real test ID tokens with an RSA
// key served by test/mockGoogle.js on a free port, and starts its own API, so
// no session or rate-limit window is shared between tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { startServer } from './helpers.js';
import { startGoogle, signInAs, bearerHeaders } from './mockGoogle.js';
import { startBroker } from './mockBroker.js';
import { PAGES_ORIGIN } from '../src/cors.js';
import { REVENUE_PORTFOLIO } from '../src/handlers/ledgerSteps.js';
import { createVerifier, parseAdminEmails, AuthError } from '../src/auth.js';
import {
  signIn, signOut, loadMe, loadMyPages, loadDashboard, createPage, dashboardView, loadAdminFees, adminFeesView,
} from '../src/live.js';
import { DASHBOARD_SIGNIN, ADMINS_ONLY } from '../src/regions.js';

const SUCCESS = '4242 4242 4242 4242';
const ANA = { sub: '1000000000000000000001', email: 'ana@example.com', name: 'Ana' };
const BO = { sub: '2000000000000000000002', email: 'bo@example.com', name: 'Bo' };
const ADMIN = { sub: '3000000000000000000003', email: 'Admin.Person@example.com', name: 'Admin' };
const HOUR = 60 * 60 * 1000;

const json = (body, headers = {}) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const pageBody = (over = {}) => ({
  who: 'Leo', occasion: 'Birthday', date: '2027-03-02', goalCents: 50000, payoutDate: '2027-04-01', idempotencyKey: randomUUID(), ...over,
});
const payBody = () => ({ amount: '25', name: 'Sam', message: 'Hi', payWith: SUCCESS, idempotencyKey: randomUUID() });
const headersFor = (token) => (token ? bearerHeaders(token) : {});

async function withApi(opts, fn) {
  const google = await startGoogle();
  const api = await startServer({ google, ...opts });
  try {
    return await fn(api, google);
  } finally {
    await api.close();
    await google.stop();
  }
}

// Captures console.log and console.error while fn runs.
async function capturingLogs(fn) {
  const logged = [];
  const real = { log: console.log, error: console.error };
  console.log = (...a) => logged.push(a.join(' '));
  console.error = (...a) => logged.push(a.join(' '));
  try {
    await fn(logged);
  } finally {
    Object.assign(console, real);
  }
  return logged;
}

test('metric 1: Ana creates a page; it is hers alone, its dashboard is 200 for her, 403 for Bo and 401 logged out; public routes stay open', async () => {
  await withApi({}, async (api, google) => {
    const ana = await signInAs(api.base, google, ANA);
    const bo = await signInAs(api.base, google, BO);
    assert.deepEqual([ana.status, bo.status], [201, 201]);
    assert.deepEqual(ana.body.user, { email: ANA.email, name: 'Ana', admin: false });

    // Guardrail 3: a sub (or owner) in the body is ignored; the owner is the session's.
    const created = await fetch(`${api.base}/api/pages`, json({ ...pageBody(), sub: BO.sub, ownerSub: BO.sub }, bearerHeaders(ana.token)));
    assert.equal(created.status, 201);
    const { page } = await created.json();
    assert.equal(page.slug, 'leo-2027-03');

    const mine = await (await fetch(`${api.base}/api/my/pages`, { headers: bearerHeaders(ana.token) })).json();
    assert.deepEqual(mine.pages.map((p) => p.slug), ['leo-2027-03']);
    const bos = await (await fetch(`${api.base}/api/my/pages`, { headers: bearerHeaders(bo.token) })).json();
    assert.deepEqual(bos.pages, [], "Ana's page is not in Bo's list");
    assert.equal((await fetch(`${api.base}/api/my/pages`)).status, 401);

    const dash = (token) => fetch(`${api.base}/api/pages/${page.slug}/dashboard`, { headers: headersFor(token) });
    const own = await dash(ana.token);
    assert.equal(own.status, 200);
    const body = await own.json();
    assert.equal(body.page.slug, page.slug);
    assert.equal(body.example, false);
    assert.deepEqual(body.gifts, []);
    const other = await dash(bo.token);
    assert.equal(other.status, 403);
    assert.equal((await other.json()).error, 'not_owner');
    assert.equal((await dash('')).status, 401);
    assert.equal((await dash(randomUUID().replace(/-/g, ''))).status, 401, 'a made-up token');

    // The public page, the gifts and Give: open to Ana, Bo and anyone.
    for (const token of [ana.token, bo.token, '']) {
      const pub = await fetch(`${api.base}/api/pages/${page.slug}`, { headers: headersFor(token) });
      assert.equal(pub.status, 200);
      const p = await pub.json();
      assert.equal(p.page.title, 'Leo: Birthday');
      assert.equal(p.page.example, false);
      assert.ok(!JSON.stringify(p).includes(ANA.sub) && !JSON.stringify(p).includes(ANA.email), 'no owner in the public page');
      assert.equal((await fetch(`${api.base}/api/gifts`, { headers: headersFor(token) })).status, 200);
      assert.equal((await fetch(`${api.base}/api/payments`, json(payBody(), headersFor(token)))).status, 201);
    }
    assert.equal((await fetch(`${api.base}/api/pages/no-such-page`)).status, 404);
  });
});

test('metric 1: POST /api/pages needs a session, and a key reused by another owner is refused', async () => {
  await withApi({}, async (api, google) => {
    const body = pageBody();
    const anon = await fetch(`${api.base}/api/pages`, json(body));
    assert.equal(anon.status, 401);
    assert.equal((await anon.json()).error, 'signin_required');
    const ana = await signInAs(api.base, google, ANA);
    const bo = await signInAs(api.base, google, BO);
    assert.equal((await fetch(`${api.base}/api/pages`, json(body, bearerHeaders(ana.token)))).status, 201);
    assert.equal((await fetch(`${api.base}/api/pages`, json(body, bearerHeaders(ana.token)))).status, 200, 'same owner, same key');
    assert.equal((await fetch(`${api.base}/api/pages`, json(body, bearerHeaders(bo.token)))).status, 409);
  });
});

test('metric 1: the browser journey through live.js: sign in, create, list, open, sign out, then 401', async () => {
  await withApi({}, async (api, google) => {
    const s = await signIn(api.base, google.idToken(ANA), fetch);
    assert.equal(s.ok, true);
    assert.equal(typeof s.token, 'string');
    assert.equal((await loadMe(api.base, s.token, fetch)).email, ANA.email);

    const made = await createPage(api.base, pageBody(), fetch, s.token);
    assert.equal(made.ok, true, made.message);
    const listed = await loadMyPages(api.base, s.token, fetch);
    assert.equal(listed.ok, true);
    assert.deepEqual(listed.pages.map((p) => p.slug), [made.page.slug]);

    const open = await loadDashboard(api.base, made.page.slug, s.token, fetch);
    assert.equal(open.ok, true);
    assert.ok(dashboardView(open).includes('Leo: Birthday'));

    assert.equal(await signOut(api.base, s.token, fetch), true);
    const after = await loadDashboard(api.base, made.page.slug, s.token, fetch);
    assert.deepEqual(after, { ok: false, status: 401 });
    assert.equal(await loadMe(api.base, s.token, fetch), null);

    // 401 and 403 both show "Log in to see this dashboard".
    const bo = await signIn(api.base, google.idToken(BO), fetch);
    const forbidden = await loadDashboard(api.base, made.page.slug, bo.token, fetch);
    assert.deepEqual(forbidden, { ok: false, status: 403 });
    for (const r of [after, forbidden]) assert.ok(dashboardView(r).includes(DASHBOARD_SIGNIN));
    // Signed out, Start gets 401 from the API.
    assert.equal((await createPage(api.base, pageBody(), fetch, s.token)).status, 401);
  });
});

test('metric 1: the CORS preflight from the Pages site allows DELETE and Authorization, never "*" or credentials', async () => {
  await withApi({}, async (api) => {
    for (const [p, method] of [['/api/session', 'DELETE'], ['/api/session', 'POST'], ['/api/pages/x/dashboard', 'GET']]) {
      const pre = await fetch(api.base + p, {
        method: 'OPTIONS',
        headers: { Origin: PAGES_ORIGIN, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': 'authorization' },
      });
      assert.equal(pre.status, 204, p);
      assert.equal(pre.headers.get('access-control-allow-origin'), PAGES_ORIGIN);
      assert.match(pre.headers.get('access-control-allow-methods'), /\bDELETE\b/);
      assert.match(pre.headers.get('access-control-allow-headers'), /\bAuthorization\b/i);
      assert.equal(pre.headers.get('access-control-allow-credentials'), null);
      for (const [, v] of pre.headers) assert.ok(!v.includes('*'), `${p}: ${v}`);
    }
  });
});

// A good token with its claims swapped for others, keeping the signature.
function withClaims(token, over) {
  const [head, payload, sig] = token.split('.');
  const claims = { ...JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')), ...over };
  return `${head}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${sig}`;
}

test('metric 2 + guardrail 3: sign-in is refused for every bad token, with one fixed answer', async () => {
  // Each attempt is a minute apart, so the sign-in limit never answers instead.
  let t = Date.now();
  await withApi({ now: () => t }, async (api, google) => {
    const past = Math.floor(Date.now() / 1000) - 60;
    const cases = {
      'wrong audience': google.idToken({ aud: 'other-client.apps.googleusercontent.com' }),
      'audience as a list': google.idToken({ aud: [google.clientId] }),
      'wrong issuer': google.idToken({ iss: 'https://evil.example' }),
      'issuer with a trailing slash': google.idToken({ iss: 'https://accounts.google.com/' }),
      'bad signature': google.idToken({}, { key: google.otherKey }),
      'changed claims': withClaims(google.idToken(), { sub: BO.sub }),
      'expired token': google.idToken({ exp: past }),
      'email_verified false': google.idToken({ email_verified: false }),
      'email_verified as the string "true"': google.idToken({ email_verified: 'true' }),
      'alg none': google.idToken({}, { alg: 'none' }),
      HS256: google.idToken({}, { alg: 'HS256' }),
      'HS256 keyed with the RSA public key': google.idToken({}, { alg: 'HS256', hmacSecret: google.publicPem }),
      'unknown kid': google.idToken({}, { kid: 'other-kid' }),
      'not a token': 'not-a-token',
    };
    for (const [name, credential] of Object.entries(cases)) {
      const res = await fetch(`${api.base}/api/session`, json({ credential }));
      assert.equal(res.status, 401, name);
      assert.deepEqual(await res.json(), { error: 'signin_refused', message: 'We could not sign you in with Google.' }, name);
      t += 60_000;
    }
    const s = await signInAs(api.base, google, ANA);
    assert.equal(s.status, 201, 'a good token still signs in');
  });
  // The verifier itself: other algs are refused before Google's keys are even fetched.
  const google = await startGoogle();
  try {
    const verifier = createVerifier({ clientId: google.clientId, keysUrl: google.keysUrl });
    for (const opts of [{ alg: 'none' }, { alg: 'HS256' }, { alg: 'HS256', hmacSecret: google.publicPem }]) {
      const err = await verifier.verify(google.idToken({}, opts)).catch((e) => e);
      assert.equal(err.code, 'bad_alg', JSON.stringify(opts).slice(0, 30));
    }
    assert.equal(google.fetches, 0, 'no key was looked at');
    const bad = [
      google.idToken({}, { kid: 'other-kid' }),
      google.idToken({ sub: '' }),
      google.idToken({ iss: 'accounts.google.com.evil' }),
      'a.b',
      `${'a'.repeat(5000)}.b.c`,
      undefined,
    ];
    for (const credential of bad) {
      await assert.rejects(verifier.verify(credential), (err) => err instanceof AuthError, String(credential).slice(0, 40));
    }
    for (const iss of ['accounts.google.com', 'https://accounts.google.com']) {
      assert.equal((await verifier.verify(google.idToken({ iss }))).sub, ANA.sub, iss);
    }
  } finally {
    await google.stop();
  }
});

test('metric 2: a session is refused after logout and after 12 hours', async () => {
  let t = Date.now();
  await withApi({ now: () => t }, async (api, google) => {
    const a = await signInAs(api.base, google, ANA);
    const me = (token) => fetch(`${api.base}/api/me`, { headers: bearerHeaders(token) });
    assert.equal((await me(a.token)).status, 200);
    const out = await fetch(`${api.base}/api/session`, { method: 'DELETE', headers: bearerHeaders(a.token) });
    assert.equal(out.status, 204);
    assert.equal((await me(a.token)).status, 401, 'refused after logout');
    assert.equal((await fetch(`${api.base}/api/session`, { method: 'DELETE', headers: bearerHeaders(a.token) })).status, 401, 'a second logout');

    const b = await signInAs(api.base, google, BO);
    assert.equal(Date.parse(b.body.expiresAt), t + 12 * HOUR);
    t += 12 * HOUR - 1000;
    assert.equal((await me(b.token)).status, 200, 'still open just before 12 h');
    t += 1000;
    assert.equal((await me(b.token)).status, 401, 'refused at 12 h');
    assert.equal((await fetch(`${api.base}/api/my/pages`, { headers: bearerHeaders(b.token) })).status, 401);
  });
});

test('metric 3: the 11th sign-in within a minute from one client gets 429', async () => {
  let t = 1_000_000;
  await withApi({ now: () => t }, async (api, google) => {
    const token = () => google.idToken({ exp: Math.floor(t / 1000) + 3600 });
    for (let i = 0; i < 10; i += 1) {
      assert.equal((await fetch(`${api.base}/api/session`, json({ credential: token() }))).status, 201, `sign-in ${i + 1}`);
    }
    const limited = await fetch(`${api.base}/api/session`, json({ credential: token() }));
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1, 'Retry-After');
    assert.equal((await limited.json()).error, 'rate_limited');
    // Payments keep their own budget.
    assert.equal((await fetch(`${api.base}/api/payments`, json(payBody()))).status, 201);
    t += 60_000;
    assert.equal((await fetch(`${api.base}/api/session`, json({ credential: token() }))).status, 201, 'a minute later');
  });
});

test('metric 3: refused sign-ins count too: 10 bad tokens, then a good one gets 429', async () => {
  const t = 2_000_000;
  await withApi({ now: () => t }, async (api, google) => {
    for (let i = 0; i < 10; i += 1) {
      const res = await fetch(`${api.base}/api/session`, json({ credential: google.idToken({ aud: 'nope' }) }));
      assert.equal(res.status, 401, `attempt ${i + 1}`);
    }
    const res = await fetch(`${api.base}/api/session`, json({ credential: google.idToken({ exp: Math.floor(t / 1000) + 3600 }) }));
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get('retry-after')) >= 1);
  });
});

// Every key at every depth of a JSON value.
function allKeys(value, out = []) {
  if (Array.isArray(value)) for (const v of value) allKeys(v, out);
  else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      allKeys(v, out);
    }
  }
  return out;
}

test('metric 5: /api/balances and /api/gifts carry no revenue or fee fields at any depth', async () => {
  const broker = await startBroker();
  broker.seed('campaign/demo-gift-2026-11', [{ type: 'DEPOSIT', quantity: '100.00', tradeName: 'Gift from Seed' }]);
  broker.seed(REVENUE_PORTFOLIO, [{ type: 'DEPOSIT', quantity: '5.00', tradeName: 'Gift grove fee' }]);
  const api = await startServer({ fintekkers: broker.client() });
  try {
    assert.equal((await fetch(`${api.base}/api/payments`, json(payBody()))).status, 201);
    const balances = await fetch(`${api.base}/api/balances`);
    assert.equal(balances.status, 200);
    const body = await balances.json();
    assert.equal(body.booked, true, 'a booked answer, so every field is there');
    const gifts = await (await fetch(`${api.base}/api/gifts`)).json();
    assert.equal(gifts.gifts.length, 4, 'the paid gift is listed');
    for (const [name, value] of [['balances', body], ['gifts', gifts]]) {
      const keys = allKeys(value);
      for (const banned of ['revenue', 'feeCents', 'processingCents', 'interestCents']) {
        assert.ok(!keys.includes(banned), `${name} has ${banned}`);
      }
    }
    for (const g of gifts.gifts) assert.deepEqual(Object.keys(g).sort(), ['amountCents', 'message', 'name']);
  } finally {
    await api.close();
    await broker.stop();
  }
});

test('metric 5: /api/admin/fees is 401 logged out, 403 for a non-admin and 200 with the figures for an admin', async () => {
  const broker = await startBroker();
  broker.seed('campaign/demo-gift-2026-11', [{ type: 'DEPOSIT', quantity: '100.00', tradeName: 'Gift from Seed' }]);
  broker.seed(REVENUE_PORTFOLIO, [{ type: 'DEPOSIT', quantity: '7.43', tradeName: 'Gift grove fee' }]);
  await withApi({ fintekkers: broker.client(), adminEmails: ['admin.person@example.com'] }, async (api, google) => {
    const fees = (token) => fetch(`${api.base}/api/admin/fees`, { headers: headersFor(token) });
    const anon = await fees('');
    assert.equal(anon.status, 401);
    const bo = await signInAs(api.base, google, BO);
    const forbidden = await fees(bo.token);
    assert.equal(forbidden.status, 403);
    assert.equal((await forbidden.json()).error, 'admins_only');

    // The admin list is matched against the verified email, whatever its case.
    const admin = await signInAs(api.base, google, ADMIN);
    assert.equal(admin.body.user.admin, true);
    const ok = await fees(admin.token);
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.feeBps, 500);
    assert.deepEqual([body.fees.feeCents, body.fees.processingCents, body.fees.pages], [2125, 1323, 1]);
    assert.equal(body.ledger.booked, true);
    assert.deepEqual(body.ledger.revenue, { portfolio: REVENUE_PORTFOLIO, feeCents: 743, interestCents: 0, totalCents: 743 });

    // The page's region shows the figures for the admin, "Admins only" for anyone else.
    const view = await loadAdminFees(api.base, admin.token, fetch);
    assert.equal(view.ok, true);
    assert.ok(adminFeesView(view).includes('$21.25') && adminFeesView(view).includes('$7.43'));
    for (const token of ['', bo.token]) {
      const r = await loadAdminFees(api.base, token, fetch);
      assert.equal(r.ok, false);
      assert.ok(adminFeesView(r).includes(ADMINS_ONLY));
    }
  });
  await broker.stop();
  assert.deepEqual([...parseAdminEmails(' A@x.com, ,b@Y.com ')], ['a@x.com', 'b@y.com']);
});

test('guardrail 1: no credential, session token or admin email in any log line or error body', async () => {
  const adminEmail = 'sentinel-admin@example.test';
  const seen = [];
  const record = async (res) => {
    seen.push(`${res.status} ${[...res.headers].map(([k, v]) => `${k}: ${v}`).join('\n')}\n${await res.text()}`);
  };
  const google = await startGoogle();
  const credentials = [
    google.idToken({ email: adminEmail, sub: '9' }),
    google.idToken({ email: adminEmail, aud: 'nope' }),
    google.idToken({ email: adminEmail }, { key: google.otherKey }),
    google.idToken({ email: adminEmail, email_verified: false }),
  ];
  let token;
  const logged = await capturingLogs(async () => {
    const api = await startServer({ google, adminEmails: [adminEmail] });
    try {
      const signin = await fetch(`${api.base}/api/session`, json({ credential: credentials[0] }));
      token = (await signin.json()).token;
      for (const credential of credentials.slice(1)) await record(await fetch(`${api.base}/api/session`, json({ credential })));
      await record(await fetch(`${api.base}/api/admin/fees`, { headers: { Authorization: `Bearer ${token}x` } }));
      await record(await fetch(`${api.base}/api/pages/leo-2027-03/dashboard`, { headers: bearerHeaders(token) }));
      await record(await fetch(`${api.base}/api/session`, { method: 'DELETE', headers: bearerHeaders(token) }));
      await record(await fetch(`${api.base}/api/me`, { headers: bearerHeaders(token) }));
      await record(await fetch(`${api.base}/api/pages`, json(pageBody(), bearerHeaders(token))));
    } finally {
      await api.close();
    }
    // Google's keys cannot be fetched: 503, and still nothing secret.
    await google.stop();
    const down = await startServer({ google, adminEmails: [adminEmail] });
    try {
      const res = await fetch(`${down.base}/api/session`, json({ credential: credentials[0] }));
      assert.equal(res.status, 503);
      await record(res);
    } finally {
      await down.close();
    }
  });
  assert.ok(typeof token === 'string' && token.length > 20);
  assert.ok(seen.length >= 9 && logged.length >= 1, 'answers and the failed key fetch were captured');
  for (const line of [...logged, ...seen]) {
    assert.ok(!line.includes(adminEmail), `admin email in: ${line}`);
    assert.ok(!line.includes(token), `session token in: ${line}`);
    for (const c of credentials) assert.ok(!line.includes(c.split('.')[2]), `an ID token in: ${line}`);
  }
});

test('guardrail 1: the session token is read only from the Authorization header', async () => {
  await withApi({}, async (api, google) => {
    const { token } = await signInAs(api.base, google, ANA);
    assert.equal((await fetch(`${api.base}/api/me`, { headers: bearerHeaders(token) })).status, 200);
    for (const p of [`/api/me?token=${token}`, `/api/me?access_token=${token}`]) {
      assert.equal((await fetch(api.base + p)).status, 401, p);
    }
    assert.equal((await fetch(`${api.base}/api/me`, { headers: { 'X-Token': token } })).status, 401, 'another header');
    const posted = await fetch(`${api.base}/api/pages`, json({ ...pageBody(), token }));
    assert.equal(posted.status, 401, 'a token in the body does not sign in');
    assert.equal((await fetch(`${api.base}/api/me`, { headers: { Authorization: token } })).status, 401, 'no Bearer');
  });
});

test('guardrail 1: app.js keeps the session in sessionStorage and the token out of URLs, cookies and localStorage', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /const SESSION_KEY = 'giftgrove\.session';/);
  assert.match(app, /sessionStorage\.setItem\(SESSION_KEY,/);
  assert.doesNotMatch(app, /localStorage|document\.cookie/);
  for (const line of app.split('\n')) {
    if (/location|history\.\w*State|URLSearchParams|searchParams/.test(line)) {
      assert.doesNotMatch(line, /token|session|credential/i, `the token near a URL: ${line.trim()}`);
    }
  }
  const live = await readFile(new URL('../src/live.js', import.meta.url), 'utf8');
  assert.match(live, /Authorization: `Bearer \$\{token\}`/);
  assert.doesNotMatch(live, /[?&](token|access_token)=/);
});

test("guardrail 4: Maya's dashboard opens with no token, a logged-out token and a made-up one", async () => {
  await withApi({}, async (api, google) => {
    const { token } = await signInAs(api.base, google, ANA);
    await fetch(`${api.base}/api/session`, { method: 'DELETE', headers: bearerHeaders(token) });
    for (const t of ['', token, 'made-up-token-0123456789']) {
      const res = await fetch(`${api.base}/api/pages/maya-turns-8/dashboard`, { headers: headersFor(t) });
      assert.equal(res.status, 200, t || 'no token');
      const body = await res.json();
      assert.equal(body.example, true);
      assert.equal(body.page.title, 'Maya turns 8');
      assert.equal(body.gifts.length, 3);
      assert.ok(!allKeys(body).includes('feeCents'));
    }
    const pub = await (await fetch(`${api.base}/api/pages/maya-turns-8`)).json();
    assert.equal(pub.page.example, true);
    const r = await loadDashboard(api.base, 'maya-turns-8', '', fetch);
    assert.equal(r.ok, true);
  });
});

test('client ID unset: sign-in answers 503, and the public routes and Maya work as before', async () => {
  const api = await startServer();
  try {
    const res = await fetch(`${api.base}/api/session`, json({ credential: 'x.y.z' }));
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, 'signin_not_configured');
    for (const p of ['/api/gifts', '/api/pages/maya-turns-8', '/api/pages/maya-turns-8/dashboard']) {
      assert.equal((await fetch(api.base + p)).status, 200, p);
    }
    assert.equal((await fetch(`${api.base}/api/my/pages`)).status, 401);
  } finally {
    await api.close();
  }
});
