/**
 * Request helpers shared by the serverless functions in api/ (contact form and
 * admin). Files starting with "_" under api/ are helpers, not endpoints.
 *
 *   clientIp           the caller's address, for rate limiting
 *   originAllowed      the same-origin check that stops another site posting here
 *   createRateLimiter  a best-effort per-key throttle
 *   readJsonBody       the request body as JSON, with a size cap
 *   sendJson           a JSON reply that is never cached
 */

export function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length) return forwarded.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

/**
 * The origins allowed to post: ALLOWED_ORIGINS (comma separated) if set,
 * otherwise this request's own origin, which makes the check a same-origin one.
 */
export function allowedOrigins(req, env = process.env) {
  const configured = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (configured.length) return configured;

  // Set ALLOWED_ORIGINS in production to pin it to your real domains.
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (!host) return [];
  const proto = req.headers['x-forwarded-proto'] || (req.socket?.encrypted ? 'https' : 'http');
  return [`${proto}://${host}`];
}

/** Same-origin check, so another site cannot post through this endpoint. */
export function originAllowed(req, env = process.env) {
  const allowed = allowedOrigins(req, env);
  if (!allowed.length) return true;

  const origin = req.headers.origin;
  if (origin) return allowed.includes(origin);

  // Some browsers omit Origin on same-origin form posts; fall back to Referer.
  const referer = req.headers.referer;
  if (referer) {
    try {
      return allowed.includes(new URL(referer).origin);
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Best-effort throttle: returns a function limited(key) that is true once
 * `key` has been seen more than `max` times within `windowMs`.
 *
 * Serverless instances are recycled and requests can be spread across several
 * of them, so this thins out floods rather than guaranteeing a ceiling. The
 * real limit is the Vercel firewall rule on /api/admin (batch 6); this only
 * covers the gap while that rule is missing.
 */
export function createRateLimiter({ max, windowMs }) {
  const hits = new Map();
  return function limited(key, now = Date.now()) {
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
    recent.push(now);
    // Only the newest max + 1 are needed to know the answer. Keeping no more
    // stops a flood from one address growing the list without limit.
    hits.set(key, recent.length > max + 1 ? recent.slice(-(max + 1)) : recent);

    // Keep the map from growing without bound on a long-lived instance.
    if (hits.size > 5000) {
      for (const [k, times] of hits) {
        if (times.every((t) => now - t >= windowMs)) hits.delete(k);
      }
    }
    return recent.length > max;
  };
}

/** The JSON body of a request. Throws if it is not valid JSON or is over maxBytes. */
export async function readJsonBody(req, maxBytes) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body) > maxBytes) throw new Error('payload too large');
      return JSON.parse(req.body);
    }
    return req.body;
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('payload too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/** Sends a JSON reply. Nothing the API says may be cached by a browser or CDN. */
export function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}
