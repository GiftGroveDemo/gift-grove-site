// A fixed-window rate limit per client, in memory. Used on the payment
// endpoint: 20 requests a minute from one client.

export function createLimiter({ limit = 20, windowMs = 60000, now = Date.now } = {}) {
  const windows = new Map(); // key -> { start, count }
  return {
    // { ok: true } or { ok: false, retryAfterS } for one request from key.
    hit(key) {
      const t = now();
      // Drop every expired window on each hit, so the map only ever holds
      // the clients seen in the last windowMs.
      for (const [k, w] of windows) if (t - w.start >= windowMs) windows.delete(k);
      let w = windows.get(key);
      if (!w) {
        w = { start: t, count: 0 };
        windows.set(key, w);
      }
      w.count += 1;
      if (w.count <= limit) return { ok: true };
      return { ok: false, retryAfterS: Math.max(1, Math.ceil((w.start + windowMs - t) / 1000)) };
    },
  };
}

// The client a request counts against: its socket address. X-Forwarded-For
// is only read when the API runs behind a proxy it trusts (TRUST_PROXY=1);
// then the last entry is the one that proxy added, so a client cannot forge it.
export function clientKey(req, trustProxy) {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    const last = typeof xff === 'string' ? xff.split(',').pop().trim() : '';
    if (last) return last;
  }
  return req.socket.remoteAddress ?? 'unknown';
}
