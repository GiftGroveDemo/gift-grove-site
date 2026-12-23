// CORS for the Gift grove API. Only the configured origins (the GitHub Pages
// site by default) and local development origins may call it. The allow
// header always echoes one exact origin, never "*".

export const PAGES_ORIGIN = 'https://giftgrovedemo.github.io';

const ORIGIN_RE = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/;
const LOCAL_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

// ALLOWED_ORIGIN: a comma-separated list of origins. Throws on "*" or on
// anything that is not a bare origin, so a bad setting stops the API at startup.
export function parseOrigins(value) {
  if (value === undefined || value.trim() === '') return [PAGES_ORIGIN];
  const origins = value.split(',').map((o) => o.trim()).filter(Boolean);
  for (const origin of origins) {
    if (origin.includes('*')) throw new Error('ALLOWED_ORIGIN must list exact origins, never "*"');
    if (!ORIGIN_RE.test(origin)) throw new Error(`ALLOWED_ORIGIN: "${origin}" is not an origin like ${PAGES_ORIGIN}`);
  }
  return origins;
}

export function isAllowedOrigin(origin, allowed) {
  return typeof origin === 'string' && (allowed.includes(origin) || LOCAL_RE.test(origin));
}

// The CORS headers for a request's Origin, or null when it is not allowed.
export function corsHeaders(origin, allowed) {
  return isAllowedOrigin(origin, allowed) ? { 'Access-Control-Allow-Origin': origin } : null;
}
