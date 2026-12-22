# gift-grove-site

Gift grove is a **demo** app: families make a gift page for a child's milestone,
guests chip in by card, and the gifts are invested in a short-term Treasury fund
until payout. Every page says "Demo site: no real gifts or payments". Nothing
calls Stripe or FinTekkers. The "Maya turns 8" page and its seed gifts are the
mock in `src/data.js`; gifts paid on the Give page (mock test-mode checkout,
test cards `4242 4242 4242 4242` and the decline card `4000 0000 0000 0002`)
are saved in the app's own store, `data/store.json` (set `GIFTGROVE_STORE` to
move it).

## Run it

Needs Node 20 or later. There are no dependencies.

```sh
npm start        # http://localhost:3000 (set PORT to change)
npm test         # node:test; starts the server on a free port
```

## Screens

| Path | Screen |
|---|---|
| `/` | Home |
| `/start` | Start a gift page (`?bank=connected` shows the test bank) |
| `/g/maya-turns-8` | Public gift page |
| `/g/maya-turns-8/give?amount=25\|50\|100\|250` | Give (Pay posts here) |
| `/g/maya-turns-8/thanks?payment=<id>` | Thank-you |
| `/api/quote?gift=<cents>` | JSON fee breakdown |
| `/dashboard/maya-turns-8` | My gift page |
| `/team/fees` | Fee revenue |

## Layout

- `server.js`: `node:http` router, static allow-list and security headers (CSP, noindex).
- `src/layout.js`: the shared page shell (noindex, viewport, demo note, header, footer).
- `src/fees.js`: `quote(amountCents, { feeBps })`, the fee maths in integer cents. Also served to the browser at `/fees.js`. The fee rate is `feeBps` in `config/fees.json` (500 = 5%).
- `src/mockPayments.js`: the mock test-card charge. Keeps the last 4 digits only.
- `src/events.js`, `src/handlers/savePayment.js`: each paid gift emits one in-process `payment.succeeded` event; the save handler (always first) writes it to `src/store.js`.
- `src/summary.js`: the Give summary, rendered by the server and by `public/app.js`.
- `src/data.js`: the mock gift page, its gifts and the TBIL close.
- `src/pages/`: one module per screen.
- `public/`: the one stylesheet, `app.js`, `robots.txt`, illustrations and self-hosted fonts.

Fonts are Fraunces and Plus Jakarta Sans, under the SIL Open Font License
(`public/fonts/OFL.txt`). The illustrations are original to this repo.
