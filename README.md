# gift-grove-site

Gift grove is a **demo** app: families make a gift page for a child's milestone,
guests chip in by card, and the gifts are invested in a short-term Treasury fund
until payout. Every page says "Demo site: no real gifts or payments". Nothing
calls Stripe or FinTekkers. The "Maya turns 8" page and its seed gifts are the
mock in `src/data.js`; gifts paid on the Give page (mock test-mode checkout,
test cards `4242 4242 4242 4242` and the decline card `4000 0000 0000 0002`)
are saved in the API's own store, `data/store.json` (set `GIFTGROVE_STORE` to
move it).

It comes in two parts:

- **The site**: static HTML, CSS and JavaScript, published by GitHub Pages
  from `main` `/docs` at https://giftgrovedemo.github.io/gift-grove-site/.
- **The Gift grove API**: a small Node server (`server.js`) for payments, the
  fee model, the gift store and the `payment.succeeded` event. The pages call it
  at an API base set at build time. It keeps every secret; the site holds none.

No API is hosted yet, so the published site has no API base: it shows the seed
gifts labelled **Demo data**, and Pay says "Payments are unavailable right now."
The same happens whenever the API cannot be reached.

## Run it

Needs Node 20 or later. There are no dependencies.

```sh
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

`npm run preview` never writes to `docs/`. Never edit `docs/` by hand and never
build it with a local API base: run plain `npm run build`. The tests check that
`docs/` is exactly what the build makes and that it has no localhost address.

## Settings

| Variable | Used by | Default | Meaning |
|---|---|---|---|
| `PORT` | API, preview | 3000 (API), 8080 (preview) | Port to listen on. |
| `GIFTGROVE_STORE` | API | `data/store.json` | The payments store file. |
| `ALLOWED_ORIGIN` | API | `https://giftgrovedemo.github.io` | Comma-separated origins allowed by CORS. Local origins (`http://localhost:<port>`, `http://127.0.0.1:<port>`) are always allowed. `*` is refused at startup. |
| `TRUST_PROXY` | API | unset | Set to `1` only behind a proxy you run: the rate limit then counts clients by the last `X-Forwarded-For` entry instead of the socket address. |
| `GIFTGROVE_API_BASE` | build, preview | empty | The public API origin written into the pages, for example `https://api.example`. Empty means no API. Plain `http` is only accepted for localhost. |

The API base is the only value the build injects. It is public, and the page's
Content-Security-Policy allows requests to that origin only (none when empty).

## Pages

| Path under `/gift-grove-site` | Screen |
|---|---|
| `/` | Home |
| `/start/` | Start a gift page (`?bank=connected` shows the test bank) |
| `/g/maya-turns-8/` | Public gift page |
| `/g/maya-turns-8/give/?amount=25\|50\|100\|250` | Give |
| `/g/maya-turns-8/thanks/?payment=<id>` | Thank-you |
| `/dashboard/maya-turns-8/` | My gift page |
| `/team/fees/` | Fee revenue |

## API

Every answer is JSON, with `X-Robots-Tag: noindex, nofollow`.

| Endpoint | Answer |
|---|---|
| `GET /api/quote?gift=<cents>` | The fee breakdown. |
| `GET /api/gifts` | `{ pageId, feeBps, gifts }`: the seed gifts and the paid ones. |
| `POST /api/payments` | JSON `{ amount, name, message, payWith, idempotencyKey }`. 201 `{ payment }` for a new gift, 200 for a repeat of the same key, 402 for the decline card, 400/409/413/415 for bad requests, 429 (with `Retry-After`) after 20 a minute from one client. |
| `GET /api/payments/<id>` | `{ payment }`, or 404. Never the card number or the payment reference. |
| `OPTIONS /api/*` | CORS preflight: 204 for an allowed origin, 403 otherwise. |

## Layout

- `build.js`: renders the pages into `docs/` and copies `public/` and the browser modules from `src/`.
- `preview.js`: serves a built site under `/gift-grove-site/`, as Pages does.
- `server.js`: the Gift grove API, a `node:http` router.
- `src/cors.js`, `src/rateLimit.js`: the API's CORS allow-list and per-client rate limit.
- `src/layout.js`: the shared page shell (noindex, CSP, viewport, demo note, header, footer) and the `/gift-grove-site` base path.
- `src/regions.js`: the parts of pages that show gifts, rendered by the build (demo data) and by the browser (live data).
- `src/live.js`: the browser's calls to the API and the pure steps around them. `public/app.js` connects them to the page.
- `src/fees.js`: `quote(amountCents, { feeBps })`, the fee maths in integer cents. The fee rate is `feeBps` in `config/fees.json` (500 = 5%).
- `src/mockPayments.js`: the mock test-card charge. Keeps the last 4 digits only.
- `src/events.js`, `src/handlers/savePayment.js`: each paid gift emits one in-process `payment.succeeded` event; the save handler (always first) writes it to `src/store.js`.
- `src/summary.js`: the Give summary, rendered by the build and by `public/app.js`.
- `src/data.js`: the mock gift page, its gifts and the TBIL close. The holdings stay demo data, labelled so.
- `src/pages/`: one module per screen.
- `public/`: the one stylesheet, `app.js`, `robots.txt`, illustrations and self-hosted fonts.

On Pages, `noindex` comes from the meta tag on every page only: Pages cannot
send an `X-Robots-Tag` header, and crawlers only read `robots.txt` at the domain
root.

Fonts are Fraunces and Plus Jakarta Sans, under the SIL Open Font License
(`public/fonts/OFL.txt`). The illustrations are original to this repo.
