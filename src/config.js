// Server-side settings. Read once when the server is created.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isFeeBps } from './fees.js';

export const FEE_CONFIG_FILE = fileURLToPath(new URL('../config/fees.json', import.meta.url));

// The Gift grove fee rate in basis points, from config/fees.json.
export function loadFeeBps(file = FEE_CONFIG_FILE) {
  const config = JSON.parse(readFileSync(file, 'utf8'));
  const feeBps = config && Object.hasOwn(config, 'feeBps') ? config.feeBps : undefined;
  if (!isFeeBps(feeBps)) throw new Error(`${file}: feeBps must be an integer from 0 to 10000`);
  return feeBps;
}

export const API_CONFIG_FILE = fileURLToPath(new URL('../config/api.json', import.meta.url));

const HTTPS_ORIGIN_RE = /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/;

// The hosted Gift grove API origin, from config/api.json. Only `npm run build`
// reads it; preview never does. The file holds apiBase and nothing else.
export function loadApiBase(file = API_CONFIG_FILE) {
  let config;
  try {
    config = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${file}: ${err.message}`);
  }
  const ok = config !== null && typeof config === 'object' && !Array.isArray(config) &&
    Object.keys(config).length === 1 && Object.hasOwn(config, 'apiBase') &&
    typeof config.apiBase === 'string' && HTTPS_ORIGIN_RE.test(config.apiBase);
  if (!ok) throw new Error(`${file}: apiBase must be a bare https origin (no path, no trailing slash) and the only key`);
  return config.apiBase;
}

export const GOOGLE_CONFIG_FILE = fileURLToPath(new URL('../config/google.json', import.meta.url));

export const GOOGLE_CLIENT_ID_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

// The public Google OAuth client ID for Sign in with Google, from
// config/google.json ('' = sign-in not set up). Only `npm run build` reads it.
// It is public config: there is no client secret anywhere.
export function loadGoogleClientId(file = GOOGLE_CONFIG_FILE) {
  let config;
  try {
    config = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${file}: ${err.message}`);
  }
  const ok = config !== null && typeof config === 'object' && !Array.isArray(config) &&
    Object.keys(config).length === 1 && Object.hasOwn(config, 'clientId') && typeof config.clientId === 'string' &&
    (config.clientId === '' || GOOGLE_CLIENT_ID_RE.test(config.clientId));
  if (!ok) throw new Error(`${file}: clientId must be empty or a Google client ID (…apps.googleusercontent.com) and the only key`);
  return config.clientId;
}

export const TBIL_CLOSES_FILE = fileURLToPath(new URL('../config/tbil-closes.json', import.meta.url));

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CLOSE_RE = /^\d{1,6}\.\d{1,4}$/;

export function isIsoDate(s) {
  if (typeof s !== 'string' || !ISO_DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Real, dated TBIL closes from config/tbil-closes.json (tests pass their own):
// an array of { date, close, settle, source } -> Map(date -> entry). Throws on
// a bad date, a close that is not a 1-4 decimal string, or a missing source.
export function closesMap(entries, where = 'TBIL closes') {
  if (!Array.isArray(entries)) throw new Error(`${where}: closes must be a list`);
  const map = new Map();
  for (const e of entries) {
    const ok = e !== null && typeof e === 'object' && isIsoDate(e.date) && isIsoDate(e.settle) && e.settle >= e.date &&
      typeof e.close === 'string' && CLOSE_RE.test(e.close) && typeof e.source === 'string' && e.source.trim() !== '';
    if (!ok) throw new Error(`${where}: each close needs an ISO date and settle, a 1-4 decimal close and a source`);
    if (map.has(e.date)) throw new Error(`${where}: ${e.date} is listed twice`);
    map.set(e.date, Object.freeze({ date: e.date, close: e.close, settle: e.settle, source: e.source }));
  }
  return map;
}

export function loadTbilCloses(file = TBIL_CLOSES_FILE) {
  const config = JSON.parse(readFileSync(file, 'utf8'));
  return closesMap(config && Object.hasOwn(config, 'closes') ? config.closes : undefined, file);
}
