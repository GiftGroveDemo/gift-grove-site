// The page shell, used only by the build (never sent to the browser). Every
// page goes through page(), so none can miss the noindex tag, the viewport
// tag, the demo note or the footer.
import { esc, site, LOGO, authHTML } from './layout.js';

// Header links. Only pages the build writes belong here; the link test checks
// that every one resolves to a file in docs/. Fee revenue is never linked.
export const NAV = [
  { key: 'home', href: site('/'), label: 'Home' },
  { key: 'start', href: site('/start/'), label: 'Start a gift page' },
  { key: 'gift', href: site('/g/maya-turns-8/'), label: 'Example page' },
  { key: 'my', href: site('/my/'), label: 'My gift pages' },
];

// The only Google origins Sign in with Google needs (Google Identity Services).
export const GIS_SCRIPT = 'https://accounts.google.com/gsi/client';
export const GIS_STYLE = 'https://accounts.google.com/gsi/style';
export const GIS_FRAME = 'https://accounts.google.com/gsi/';

// The page CSP: scripts, styles and images from the site itself, and requests
// only to the Gift grove API (none at all when no API base is set). With a
// Google client ID, it adds only the Google Identity Services sources.
export function csp(apiBase = '', googleClientId = '') {
  if (!googleClientId) {
    return `default-src 'self'; img-src 'self' data:; connect-src ${apiBase || "'none'"}; object-src 'none'; base-uri 'none'; form-action 'self'`;
  }
  const connect = [apiBase, GIS_FRAME].filter(Boolean).join(' ');
  return `default-src 'self'; script-src 'self' ${GIS_SCRIPT}; style-src 'self' ${GIS_STYLE}; frame-src ${GIS_FRAME}; img-src 'self' data:; connect-src ${connect}; object-src 'none'; base-uri 'none'; form-action 'self'`;
}

// apiBase is the public Gift grove API origin, set at build time ('' = no API).
// googleClientId is the public Google client ID ('' = sign-in not set up).
export function page({ title, body, active = '', apiBase = '', googleClientId = '' }) {
  const nav = NAV.map(
    (n) => `<li><a href="${n.href}"${n.key === active ? ' aria-current="page"' : ''}>${esc(n.label)}</a></li>`,
  ).join('') + `<li class="nav-auth" data-auth>${authHTML(null, Boolean(googleClientId))}</li>`;
  const gis = googleClientId ? `\n<script src="${GIS_SCRIPT}" async></script>` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta http-equiv="Content-Security-Policy" content="${esc(csp(apiBase, googleClientId))}">
<meta name="giftgrove-api" content="${esc(apiBase)}">
<meta name="giftgrove-google-client" content="${esc(googleClientId)}">
<title>${esc(title)} · Gift grove</title>
<link rel="stylesheet" href="${site('/styles.css')}">
<script type="module" src="${site('/app.js')}"></script>${gis}
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<p class="demo-note" role="note">Demo site: no real gifts or payments</p>
<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="${site('/')}">${LOGO}<span class="wordmark">Gift grove</span></a>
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
