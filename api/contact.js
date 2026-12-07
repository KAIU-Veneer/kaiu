/**
 * POST /api/contact
 *
 * Server-side handler for the contact form. The browser never sees where
 * submissions are stored: it posts here, this function validates the payload
 * and forwards it to the Google Apps Script endpoint held in an env var.
 *
 * Required env var:
 *   CONTACT_SHEET_ENDPOINT  Google Apps Script web app URL (server-only secret)
 * Optional env var:
 *   ALLOWED_ORIGINS         Comma-separated origins allowed to post here.
 *                           Defaults to the Vercel deployment's own origin.
 */

import { clientIp, createRateLimiter, originAllowed, readJsonBody } from './_lib/http.js';

const MAX_BODY_BYTES = 8 * 1024;

const LIMITS = {
  name: 100,
  email: 254,
  phone: 40,
  projectType: 40,
  message: 4000,
};
const PROJECT_TYPES = new Set(['residential', 'commercial', 'hospitality', 'office', 'other']);

// Best-effort throttle (api/_lib/http.js explains the limits of it). Treat the
// Apps Script side as the real backstop.
const rateLimited = createRateLimiter({ max: 5, windowMs: 10 * 60 * 1000 });

/** Strip control characters (including CRLF) so nothing can forge sheet rows. */
function clean(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }

  if (!originAllowed(req)) {
    return res.status(403).json({ ok: false, error: 'forbidden' });
  }

  const endpoint = process.env.CONTACT_SHEET_ENDPOINT;
  if (!endpoint) {
    console.error('CONTACT_SHEET_ENDPOINT is not configured');
    return res.status(500).json({ ok: false, error: 'server_error' });
  }

  if (rateLimited(clientIp(req))) {
    return res.status(429).json({ ok: false, error: 'rate_limited' });
  }

  let body;
  try {
    body = await readJsonBody(req, MAX_BODY_BYTES);
  } catch {
    return res.status(400).json({ ok: false, error: 'invalid_payload' });
  }
  if (!body || typeof body !== 'object') {
    return res.status(400).json({ ok: false, error: 'invalid_payload' });
  }

  // Honeypot: real people leave it empty. Report success so bots do not retry.
  if (clean(body.company, 100)) {
    return res.status(200).json({ ok: true });
  }

  const name = clean(body.name, LIMITS.name);
  const email = clean(body.email, LIMITS.email);
  const phone = clean(body.phone, LIMITS.phone);
  const projectType = clean(body.projectType, LIMITS.projectType).toLowerCase();
  const message = clean(body.message, LIMITS.message);

  const invalid = [];
  if (name.length < 3) invalid.push('name');
  if (!isEmail(email)) invalid.push('email');
  if (message.length < 2) invalid.push('message');
  if (!/^[\d\s+()-]{6,}$/.test(phone)) invalid.push('phone');
  if (!PROJECT_TYPES.has(projectType)) invalid.push('projectType');
  if (invalid.length) {
    return res.status(400).json({ ok: false, error: 'validation_failed', fields: invalid });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      // Same field names the Apps Script already receives, so the sheet
      // keeps working untouched.
      body: JSON.stringify({ name, email, phone, projectType, message }),
      signal: controller.signal,
      redirect: 'follow',
    });

    if (!upstream.ok) {
      console.error('Contact upstream responded', upstream.status);
      return res.status(502).json({ ok: false, error: 'upstream_error' });
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    // Log server-side only; the client gets a generic message.
    console.error('Contact upstream failed:', err?.name || 'Error');
    return res.status(502).json({ ok: false, error: 'upstream_error' });
  } finally {
    clearTimeout(timeout);
  }
}
