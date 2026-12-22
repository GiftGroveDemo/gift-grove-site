// Shared page shell. Every page goes through page(), so none can miss the
// noindex tag, the viewport tag, the demo note or the footer.
import { esc } from './html.js';
import { formatWhole } from './fees.js';

export { esc };

// Header links. Only routes the server registers belong here; the link test
// checks that every one answers 200.
export const NAV = [
  { key: 'home', href: '/', label: 'Home' },
  { key: 'start', href: '/start', label: 'Start a gift page' },
  { key: 'gift', href: '/g/maya-turns-8', label: 'Example page' },
  { key: 'dashboard', href: '/dashboard/maya-turns-8', label: 'My gift page' },
  { key: 'fees', href: '/team/fees', label: 'Fee revenue' },
];

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// '2026-12-25' -> '25 December 2026', or '25 Dec 2026' when short.
export function formatDate(iso, { short = false } = {}) {
  const [y, m, d] = iso.split('-').map(Number);
  const month = MONTHS[m - 1];
  return `${d} ${short ? month.slice(0, 3) : month} ${y}`;
}

export const LOGO = `<svg class="logo-mark" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true" focusable="false">
  <circle cx="16" cy="16" r="16" fill="#e3ebdf"/>
  <path d="M16 26V15" stroke="#1f3d2b" stroke-width="2.4" stroke-linecap="round" fill="none"/>
  <path d="M16 16c-1-4.6-4.4-7-9-6.6.3 4.6 3.9 7.4 9 6.6z" fill="#3c6b4f"/>
  <path d="M16 13.5c.6-4.4 3.8-7 8.6-7 .1 4.8-3.3 7.6-8.6 7z" fill="#1f3d2b"/>
  <path d="M10 26h12" stroke="#e6893b" stroke-width="2.4" stroke-linecap="round"/>
</svg>`;

// Raised amount, progress bar and gift count for a gift page.
export function giftProgress(page, s) {
  return `<p class="raised"><strong>${formatWhole(s.givenCents)}</strong> of ${formatWhole(page.goalCents)}</p>
<progress class="bar" value="${s.givenCents / 100}" max="${page.goalCents / 100}" aria-label="${esc(`${formatWhole(s.givenCents)} of ${formatWhole(page.goalCents)} raised`)}">${s.pct}%</progress>
<p class="meta">${s.count} gifts · payout ${formatDate(page.payoutDate)}</p>`;
}

export function page({ title, body, active = '' }) {
  const nav = NAV.map(
    (n) => `<li><a href="${n.href}"${n.key === active ? ' aria-current="page"' : ''}>${esc(n.label)}</a></li>`,
  ).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)} · Gift grove</title>
<link rel="stylesheet" href="/styles.css">
<script type="module" src="/app.js"></script>
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<p class="demo-note" role="note">Demo site: no real gifts or payments</p>
<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="/">${LOGO}<span class="wordmark">Gift grove</span></a>
    <nav aria-label="Main"><ul class="nav-list">${nav}</ul></nav>
  </div>
</header>
<main id="main" class="wrap">
${body}
</main>
<footer class="site-footer">
  <div class="wrap">
    <p>© 2026 Gift grove · a FinTekkers demo</p>
    <p>Payments shown in test mode. No real money moves.</p>
  </div>
</footer>
</body>
</html>
`;
}
