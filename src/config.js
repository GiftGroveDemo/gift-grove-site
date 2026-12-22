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
