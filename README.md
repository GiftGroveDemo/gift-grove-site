# gift-grove-site

Gift grove is a **demo** app: families make a gift page for a child's milestone,
guests chip in by card, and the gifts are invested in a short-term Treasury fund
until payout. Every page says "Demo site: no real gifts or payments". Nothing
calls Stripe or FinTekkers yet; all data is the "Maya turns 8" mock in
`src/data.js`.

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
| `/g/maya-turns-8/thanks` | Thank-you |
| `/dashboard/maya-turns-8` | My gift page |
| `/team/fees` | Fee revenue |

## Layout

- `server.js`: `node:http` router, static allow-list and security headers (CSP, noindex).
- `src/layout.js`: the shared page shell (noindex, viewport, demo note, header, footer).
- `src/fees.js`: `quote(amountCents)`, the fee maths in integer cents. Also served to the browser at `/fees.js`.
- `src/summary.js`: the Give summary, rendered by the server and by `public/app.js`.
- `src/data.js`: the mock gift page, its gifts and the TBIL close.
- `src/pages/`: one module per screen.
- `public/`: the one stylesheet, `app.js`, `robots.txt`, illustrations and self-hosted fonts.

Fonts are Fraunces and Plus Jakarta Sans, under the SIL Open Font License
(`public/fonts/OFL.txt`). The illustrations are original to this repo.
