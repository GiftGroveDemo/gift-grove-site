# gift-grove-site

Gift grove is a **demo** app: families make a gift page for a child's milestone,
guests chip in by card, and the gifts are invested in a short-term Treasury fund
until payout. Every page says "Demo site: no real gifts or payments". Nothing
calls Stripe. The Gift grove API books each gift into FinTekkers as tenant
`giftgrove` (see [FinTekkers bookings](#fintekkers-bookings)); the pages never
call FinTekkers. The "Maya turns 8" page and its seed gifts are the
mock in `src/data.js`; gifts paid on the Give page (mock test-mode checkout,
test cards `4242 4242 4242 4242` and the decline card `4000 0000 0000 0002`)
are saved in the API's own store, `data/store.json` (set `GIFTGROVE_STORE` to
move it).

It comes in two parts:

- **The site**: static HTML, CSS and JavaScript, published by GitHub Pages
  from `main` `/docs` at https://giftgrovedemo.github.io/gift-grove-site/.
- **The Gift grove API**: a small Node server (`server.js`) for payments, the
  fee model, the gift store, the `payment.succeeded` event and every FinTekkers
  booking and read-back. The pages call it at an API base set at build time. It
  keeps every secret; the site holds none.

The Gift grove API is hosted, and the published pages call it. `npm run build`
takes its address from `config/api.json` (`apiBase`, a bare https origin and
the only key in that file); `GIFTGROVE_API_BASE` overrides it, and an empty
value builds a site with no API. When the address changes, edit that one line,
run `npm run build` and commit `docs/`.

When the API cannot be reached (or the site has no API base), the pages still
render: they show the seed gifts labelled **Demo data**, and Pay says
"Payments are unavailable right now."

## Run it

Needs Node 20 or later. The API's only dependencies are the FinTekkers client
packages (`@fintekkers/ledger-models`, `@grpc/grpc-js`, `google-protobuf`);
the site has none.

```sh
npm ci           # install the FinTekkers client packages
npm start        # the Gift grove API on port 3000 (set PORT to change)
npm run build    # rebuild docs/ (commit the result)
npm run preview  # build into a temp folder and serve it under /gift-grove-site/ on port 8080
npm test         # node:test; starts servers on free ports
```

To try the site against a local API, run both:

```sh
npm start
GIFTGROVE_API_BASE=http://localhost:3000 npm run preview
# then open http://localhost:8080/gift-grove-site/
```

Plain `npm run preview` has no API base: it never reads `config/api.json`, so
a local preview never calls the hosted API. Plain `npm run build` does point
at the hosted API.

`npm run preview` never writes to `docs/`. Never edit `docs/` by hand and never
build it with a local API base: run plain `npm run build`. The tests check that
`docs/` is exactly what the build makes and that it has no localhost address.

## Settings

| Variable | Used by | Default | Meaning |
|---|---|---|---|
| `PORT` | API, preview | 3000 (API), 8080 (preview) | Port to listen on. |
| `GIFTGROVE_STORE` | API | `data/store.json` | The store file: payments, created gift pages, booking jobs and organiser sessions (hashed). |
| `FINTEKKERS_API_KEY` | API | unset | The tenant `giftgrove` key, from the tenant secrets only. Never commit it, log it or pass it to the build. Unset means bookings are off: jobs stay pending and `/api/balances` answers 503. |
| `GIFTGROVE_BOOKINGS` | API | unset | Set to `0` to turn bookings off even with a key (the kill switch). Checkout is unaffected. |
| `ALLOWED_ORIGIN` | API | `https://giftgrovedemo.github.io` | Comma-separated origins allowed by CORS. Local origins (`http://localhost:<port>`, `http://127.0.0.1:<port>`) are always allowed. `*` is refused at startup. |
| `TRUST_PROXY` | API | unset | Set to `1` only behind a proxy you run: the rate limit then counts clients by the last `X-Forwarded-For` entry instead of the socket address. |
| `GIFTGROVE_API_BASE` | build, preview | build: `apiBase` from `config/api.json`; preview: empty | The public API origin written into the pages, for example `https://api.example`. Overrides `config/api.json`. Empty means no API. Plain `http` is only accepted for localhost. |
| `GIFTGROVE_GOOGLE_CLIENT_ID` | API, build | API: unset; build: `clientId` from `config/google.json` | The public Google OAuth client ID for Sign in with Google (there is no client secret). The API checks ID tokens against it; the build writes it into the pages. Unset or empty means sign-in is off: `POST /api/session` answers 503 and the nav says "Sign-in is not set up". |
| `GIFTGROVE_ADMIN_EMAILS` | API | unset | Comma-separated verified Google emails that may see Fee revenue. Set it on the hosted API only: never in the repo, the build, a PR or a log. |

The build injects two public values: the API base and the Google client ID.
The page's Content-Security-Policy allows requests to the API origin only (none
when empty). With a client ID it also allows only the Google Identity Services
sources sign-in needs: `https://accounts.google.com/gsi/client` (script),
`https://accounts.google.com/gsi/style` (style) and
`https://accounts.google.com/gsi/` (frame and connect).

## Organiser accounts

Organisers sign in with Google from the nav; guests never need an account to
open a public gift page or give. The browser sends Google's ID token to
`POST /api/session` once. The API checks it itself (`src/auth.js`, `node:crypto`
only): an RS256 signature by one of Google's published keys, `aud` is the client
ID, `iss` is `accounts.google.com` or `https://accounts.google.com`, `exp` has
not passed and `email_verified` is true. It then gives back its own random
session token, which lasts 12 hours; the store keeps only its SHA-256 hash. The
browser keeps the token in `sessionStorage` (one tab) and sends it only as
`Authorization: Bearer`. An organiser is their Google `sub`; email and name are
for display. Log out ends the session on the API.

Each gift page belongs to the organiser who started it. Only they can open its
dashboard (`/dashboard/?p=<slug>`, or `?page=<slug>`); everyone else gets "Log in
to see this dashboard". Maya's example dashboard stays open to everyone. Fee revenue is at
`/admin/fees/`, which no page links to, and its figures come only from
`GET /api/admin/fees`, for the emails in `GIFTGROVE_ADMIN_EMAILS`.

## Pages

| Path under `/gift-grove-site` | Screen |
|---|---|
| `/` | Home |
| `/start/` | Start a gift page (`?bank=connected` shows the test bank) |
| `/g/maya-turns-8/` | Public gift page |
| `/g/maya-turns-8/give/?amount=25\|50\|100\|250` | Give |
| `/g/maya-turns-8/thanks/?payment=<id>` | Thank-you |
| `/g/?p=<slug>` | A created page's public page (`&created=1` just after Start: "Your gift page is ready", for its owner) |
| `/g/give/?p=<slug>` | A created page's Give |
| `/g/thanks/?p=<slug>&payment=<id>` | A created page's thank-you |
| `/my/` | My gift pages (the signed-in organiser's pages, and the example) |
| `/dashboard/?p=<slug>` | A created page's dashboard, for its owner only (`?page=<slug>` too) |
| `/dashboard/maya-turns-8/` | Example dashboard, open to everyone |
| `/admin/fees/` | Fee revenue, for admins only. Not linked from any page. |

Created pages share one built file per screen, which reads the page from
`?p=` (GitHub Pages can only serve files that existed at build time), so a
page made after the build works at once. `src/screens.js` checks the slug,
loads the page from `GET /api/pages/<slug>` and only then its gifts or
balances. A missing, bad or unknown slug shows "We couldn't find that gift
page" and never the demo page.

## API

Every answer is JSON, with `X-Robots-Tag: noindex, nofollow`.

| Endpoint | Answer |
|---|---|
| `GET /api/quote?gift=<cents>` | The fee breakdown. |
| `GET /api/gifts?page=<slug>` | Public. `{ pageId, feeBps, gifts }`: the page's paid gifts (after the seed gifts for `maya-turns-8`, which is also the page without `page`), each only `{ name, amountCents, message }`. 404 for an unknown page or a bad slug. |
| `POST /api/payments` | JSON `{ page, amount, name, message, payWith, idempotencyKey }`; without `page` it is for `maya-turns-8`. The gift and fee book to that stored page's portfolio and Gift grove revenue; any portfolio in the body is ignored. 404 for an unknown page. 201 `{ payment }` for a new gift, 200 for a repeat of the same key, 402 for the decline card, 400/409/413/415 for bad requests, 429 (with `Retry-After`) after 20 a minute from one client. |
| `GET /api/payments/<id>` | `{ payment }`, or 404. Never the card number or the payment reference. |
| `POST /api/pages` | Signed in. JSON `{ who, occasion, date, goalCents, payoutDate, note, idempotencyKey }` (`note` optional, up to 500 characters). Creates a gift page owned by the organiser and queues its one FinTekkers portfolio, `campaign/<slug>`. 201 `{ page }`, 200 for a repeat of the same key by the same owner, 401 `signin_required`, 400 `invalid_page`/`invalid_key`, 409 `slug_taken`/`key_reused`, 413/415/403/429 as for payments. |
| `GET /api/pages/<slug>` | Public: `{ page: { slug, title, child, occasion, date, note, goalCents, payoutDate, example, isOwner } }`, never its owner. `isOwner` is true only for the owner's own session. 404 for an unknown page or a bad slug. |
| `GET /api/pages/<slug>/dashboard` | `{ page, gifts, example }`. Open to everyone for `maya-turns-8`; otherwise 401 `signin_required` signed out, 404 for an unknown page, 403 `not_owner` for anyone but the owner. |
| `POST /api/session` | JSON `{ credential }` (Google's ID token). 201 `{ token, expiresAt, user: { email, name, admin } }`, 401 `signin_refused` for any bad token, 429 (with `Retry-After`) after 10 a minute from one client, 503 `signin_not_configured` with no client ID or `signin_unavailable` when Google's keys cannot be fetched. |
| `DELETE /api/session` | Signed in. Logs out: 204, or 401. |
| `GET /api/me` | Signed in. `{ user }`, or 401. |
| `GET /api/my/pages` | Signed in. `{ pages }`, the organiser's own, newest first, or 401. |
| `GET /api/admin/fees` | Admins only. `{ feeBps, fees, ledger }`: the fee totals by page, and the "Gift grove revenue" portfolio as read back from FinTekkers (`{ booked, revenue, pending, status, readAt }`, or null when it cannot be read). 401 signed out, 403 `admins_only` for anyone else. |
| `GET /api/balances?page=<slug>` | A page's balances (`maya-turns-8` without `page`). Open to everyone for the demo page; a created page's only for its owner: 401 `signin_required` signed out, 403 `not_owner` for anyone else. The demo page's (`campaign/demo-gift-2026-11`) balances as read back from FinTekkers, never the revenue: `{ booked: true, page, close, pending, status, readAt }`, or `{ booked: false, pending, status, readAt }` before the portfolio exists. `status` is `live`, or `stale` when the last read failed: the figures are then the last good read, from `readAt`. A created page's are from its own `campaign/<slug>`. 404 for an unknown page or a bad slug, 503 "Booked balances are unavailable right now." when bookings are off or nothing has been read yet. |
| `OPTIONS /api/*` | CORS preflight: 204 for an allowed origin (methods `GET, POST, DELETE`, headers `Content-Type, Authorization`), 403 otherwise. |

"Signed in" means the request carries `Authorization: Bearer <session token>`.
The token is never read from a URL or a body.

## Layout

- `build.js`: renders the pages into `docs/` and copies `public/` and the browser modules from `src/`.
- `preview.js`: serves a built site under `/gift-grove-site/`, as Pages does.
- `server.js`: the Gift grove API, a `node:http` router.
- `src/cors.js`, `src/rateLimit.js`: the API's CORS allow-list and per-client rate limit.
- `src/shell.js`: the page shell, build only (noindex, CSP, viewport, demo note, header with nav, footer).
- `src/layout.js`: the pieces shared with the browser: the `/gift-grove-site` base path, dates, the nav's sign-in slot.
- `src/auth.js`: checks Google ID tokens and makes session tokens, for the API.
- `config/google.json`: `clientId`, the public Google client ID `npm run build` writes into the pages. Set to the live public ID `290113601275-3g2n23dbvn4d7ubqr5c300ffclcvdgb3.apps.googleusercontent.com`. Set it to `""` to turn sign-in off.
- `src/regions.js`: the parts of pages that show gifts, rendered by the build (demo data) and by the browser (live data).
- `src/live.js`: the browser's calls to the API and the pure steps around them. `public/app.js` connects them to the page.
- `src/fees.js`: `quote(amountCents, { feeBps })`, the fee maths in integer cents. The fee rate is `feeBps` in `config/fees.json` (500 = 5%).
- `src/mockPayments.js`: the mock test-card charge. Keeps the last 4 digits only.
- `src/events.js`, `src/handlers/savePayment.js`: each paid gift emits one in-process `payment.succeeded` event; the save handler (always first) writes it to `src/store.js`.
- `src/handlers/queueBookings.js`, `src/handlers/bookingWorker.js`, `src/handlers/ledgerSteps.js`: the FinTekkers booking jobs, the worker that sends them, and the pure booking steps (below).
- `src/handlers/fintekkersClient.js`: the one FinTekkers client. The only file that names the host or reads the key.
- `src/money.js`: exact prices, TBIL units and interest in `BigInt`, from decimal strings. Shared by `src/data.js` and the API.
- `config/tbil-closes.json`: the real, dated TBIL closes the sweep and payout book at.
- `config/api.json`: `apiBase`, the hosted API origin that `npm run build` writes into the pages. Read by `loadApiBase()` in `src/config.js`.
- `src/summary.js`: the Give summary, rendered by the build and by `public/app.js`.
- `src/data.js`: the mock gift page, its gifts and the TBIL close. The holdings on the example dashboard and the booked revenue on Fee revenue are only ever FinTekkers' read-back.
- `src/pages/`: one module per screen.
- `public/`: the one stylesheet, `app.js`, `robots.txt`, illustrations and self-hosted fonts.

## FinTekkers bookings

The Gift grove API books every gift into FinTekkers as tenant `giftgrove`,
through `api.fintekkers.org` (gRPC over TLS, with the `@fintekkers/ledger-models`
client). The pages never call FinTekkers and never hold the key.

**How it works.**

1. A paid gift emits `payment.succeeded`. The save handler stores it; then
   `queueBookings.js` writes two jobs to the store: `<paymentId>:deposit` and
   `<paymentId>:fee`. No network call happens at checkout, so a FinTekkers
   outage never fails a payment.
2. The booking worker (in the API process, every 10 s) runs each pending job
   once every job in its `after` list is done. Each transaction's uuid is
   `uuid5('tx:' + job key)` and each portfolio's is `uuid5('portfolio:' + name)`.
   Before a create, the worker searches FinTekkers for that uuid and skips the
   create if it is there. A retry, a restart or even a wiped store books once.
3. Failures back off (2 s doubling, up to 5 min). After 8 tries a job is
   `failed` until the next boot. A missing USD (`CASH`/`USD`) or TBIL
   (`EXCH_TICKER`/`TBIL`) fails the job at once with a clear message; the API
   never creates securities.
4. `GET /api/balances` reads the portfolios back and sums their transactions.
   FinTekkers builds the cash leg of each BUY and SELL; each cash movement is
   counted once. The TBIL price is FinTekkers' latest in the past week (a CLOSE
   first; never a trade report or placeholder), else the latest real close in
   `config/tbil-closes.json`, always with its date. It makes read calls only,
   for the demo campaign and the revenue portfolio only. Each read has 3 s;
   its result, good or failed, is kept for 30 s and shared by every request in
   that time. After a failure the last good figures are sent as `stale`, with
   their `readAt`; the pages show them with "Last read <date>, <time> UTC", or
   "unavailable" when nothing has been read since the API started.

**What is booked.** Every transaction is `EXECUTED`, with trade and settlement
dates, and no child transactions (FinTekkers builds the cash leg of a trade).

| Job | Type | Portfolio | Security | Role | `trade_name` |
|---|---|---|---|---|---|
| deposit | `DEPOSIT` | `campaign/<page>` | USD, price 1 | `CUSTOMER_PRINCIPAL` | `Gift from <name>` |
| fee | `DEPOSIT` | `Gift grove revenue` | USD | `BUSINESS_INCOME` | `Gift grove fee` |
| sweep | `BUY` | page | TBIL | `CUSTOMER_PRINCIPAL` | `Sweep to TBIL` |
| payout: sell | `SELL` | page | TBIL | `CUSTOMER_PRINCIPAL` | `TBIL sale` |
| payout: interest out | `WITHDRAWAL` | page | USD | `CUSTOMER_PRINCIPAL` | `Interest to revenue` |
| payout: interest in | `DEPOSIT` | revenue | USD | `BUSINESS_INCOME` | `TBIL interest` |
| payout: withdrawal | `WITHDRAWAL` | page | USD | `CUSTOMER_PRINCIPAL` | `Payout` |

Card processing passes straight through: it is kept on the job for the audit
trail and booked nowhere. The three seed gifts book too (on 22 Nov, with the
default 5% fee: 21.25 in total). The demo page's portfolio is
`campaign/demo-gift-2026-11`.

**Sweep and payout** (LS-289, MDI-241/MDI-250):

- **Sweep:** once the sweep date (24 Nov 2026 for the demo) has a close in
  `config/tbil-closes.json` and no deposit on the page is still booking, the
  page's cash gifted on or before that date buys TBIL: shares = cash / close,
  rounded down to 0.0001. The demo's 425.00 at 49.81 buys 8.5324.
- **Late gifts:** a gift traded after the sweep date (for the demo, any gift
  paid after 24 Nov, including every gift paid today) stays as cash until the
  payout, and is in the payout total.
- **Payout:** on the payout date (24 Dec 2026 for the demo), and only once
  `config/tbil-closes.json` has a real close for that day, the worker sells the
  swept units, moves the interest (units x (sale - buy), rounded half-up to the
  cent) from the page to revenue, and pays out the full gift total. Each step
  waits for the one before.
- **Residue:** units are kept to 4 decimals, so about 0.0026 of cash is left in
  the page after the payout (0.00 to the cent). Nothing is booked to clear it.
- Only real closes with their dates and source go in `config/tbil-closes.json`.
  The tests use their own sale price, which lives in `test/` only.

**Limits.** Pages created before GGS-18 have no owner, so their dashboards
answer 403 for everyone. Gifts paid after the payout
date book as cash and are not paid out again. One API instance only: one JSON
store and one worker.

**Tests.** `test/bookings.test.js` runs every booking against
`test/mockBroker.js`, a gRPC mock of FinTekkers on a free loopback port that
checks the key and tenant on every call and builds trade cash legs. No test
reads `FINTEKKERS_API_KEY`, and none reaches `api.fintekkers.org`. They cover:

1. Ana's $100 through the checkout books one 100.00 `Gift from Ana` deposit to
   the page and one 5.00 fee to revenue, and nothing for processing.
2. Re-emitting the event, repeating the POST, restarting, and a crash after
   FinTekkers accepted a transaction all book nothing more.
3. With FinTekkers down, checkout still answers 201; the job books once later.
4. A missing TBIL fails the sweep with a clear message and creates nothing.
5. Each created page gets one portfolio, also on a retry or restart, and its
   gifts book only to it; 200 for a repeated key, 409 for a taken slug.
6. Start's created, taken and offline answers each show their own text.
7. The key never appears in errors, logs, stored jobs or API answers.
8. The demo sweep and payout: one BUY of 8.5324 at 49.81 for 425.00, then the
   SELL, 1.32 interest out and in, and a 425.00 payout, in that order.
9. A late gift is not swept and is in the payout total; the sweep waits while a
   deposit is still booking.
10. No payout until a close exists for the payout date; then it runs once.
11. The dashboard and Fee revenue show the broker's figures (also right after a
    payment the worker has not booked), and say "Not yet booked" or
    "unavailable" otherwise; an empty store against a full broker books nothing.

`test/holdings.test.js` (GGS-8) checks the dashboard's holdings and Value
today and Fee revenue's revenue balance against a stub broker: the exact
figures with "Demo data", the stale and unavailable states, the cache, the
read-only calls and that the key reaches no answer, header or log.

**Live run (owner, after BS-57).** The one live booking is the owner's:

1. Start from a clean store (move `data/store.json` aside), with
   `FINTEKKERS_API_KEY` set from the tenant secrets.
2. Run `npm start` and wait until `GET /api/balances` shows `pending: 0`.
3. Copy the portfolio and transaction ids from `bookings[]` in
   `data/store.json` (`uuid` and `fintekkersId`).
4. Check that `GET /api/balances` shows `page.giftedCents: 42500`, and that
   `page.cashCents` is about 0 after the sweep, not 425.00.

On Pages, `noindex` comes from the meta tag on every page only: Pages cannot
send an `X-Robots-Tag` header, and crawlers only read `robots.txt` at the domain
root.

Fonts are Fraunces and Plus Jakarta Sans, under the SIL Open Font License
(`public/fonts/OFL.txt`). The illustrations are original to this repo.
