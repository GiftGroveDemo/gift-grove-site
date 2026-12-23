// The pieces of the pages shared by the build and the browser (served at
// /layout.js). The page shell itself, page(), is build-only: src/shell.js.
import { esc } from './html.js';
import { formatWhole } from './fees.js';
import { giftPage } from './data.js';

export { esc };

// The site is published on GitHub Pages under this path, so every link and
// asset carries it: site('/start/') is '/gift-grove-site/start/'.
export const BASE = '/gift-grove-site';
export const site = (p) => BASE + p;

// A gift page's screen: '' (its public page), 'give', 'thanks' or 'dashboard'.
// The demo page keeps its own built paths; every created page shares one
// built screen each, which reads the slug from ?p= (GitHub Pages can only
// serve files that existed at build time).
export function pageUrl(slug, screen = '') {
  if (slug === giftPage.slug) {
    return site(screen === 'dashboard' ? `/dashboard/${slug}/` : `/g/${slug}/${screen ? `${screen}/` : ''}`);
  }
  const dir = screen === 'dashboard' ? '/dashboard/' : `/g/${screen ? `${screen}/` : ''}`;
  return site(`${dir}?p=${encodeURIComponent(slug)}`);
}

export const SIGNIN_NOT_SET_UP = 'Sign-in is not set up';

// The nav's sign-in slot: Log out for a signed-in organiser (user from the
// API), the place app.js renders Google's button into, or a note when no
// Google client ID was built in.
export function authHTML(user, configured) {
  if (user) {
    const who = user.name || user.email;
    return `<span class="auth-who">${esc(who)}</span> <button class="btn btn-ghost" type="button" data-sign-out>Log out</button>`;
  }
  if (!configured) return `<span class="hint">${esc(SIGNIN_NOT_SET_UP)}</span>`;
  return '<div class="gis-button" data-gis-button></div>';
}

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
