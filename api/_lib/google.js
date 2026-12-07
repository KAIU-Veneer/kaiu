/**
 * Google sign-in, server side (the OAuth "authorization code" flow).
 *
 *   authorizationUrl   where to send the browser to sign in
 *   exchangeCode       swaps the one-time code for an ID token, from the server
 *   verifyIdToken      checks that token against Google's published keys
 *
 * The browser never sees the client secret or any token. Everything that
 * touches the network takes an optional replacement (fetchImpl, keys), which
 * is how the tests run without Google.
 */
import { createRemoteJWKSet, jwtVerify } from 'jose';

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

/** Google's signing keys; jose fetches them once and caches them. */
let googleKeys;
const defaultKeys = () => (googleKeys ??= createRemoteJWKSet(new URL(JWKS_URL)));

export function authorizationUrl({ clientId, redirectUri, state, nonce, codeChallenge }) {
  const url = new URL(AUTH_ENDPOINT);
  const params = {
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'select_account', // staff often have several Google accounts
  };
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

/** Swaps the authorization code for tokens. Returns the ID token string; throws if Google refuses. */
export async function exchangeCode({ code, codeVerifier, clientId, clientSecret, redirectUri, fetchImpl = fetch }) {
  const res = await fetchImpl(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      code_verifier: codeVerifier,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Google token endpoint answered ${res.status}`);
  const body = await res.json();
  if (typeof body?.id_token !== 'string') throw new Error('Google sent no id_token');
  return body.id_token;
}

/**
 * Verifies the ID token and returns { email, name }. Checks the signature
 * (against Google's keys), the issuer, the audience (our client id), the
 * expiry, the nonce and that Google has verified the email. Throws otherwise.
 * `keys` is a jose key resolver; `now` is milliseconds, for tests.
 */
export async function verifyIdToken(idToken, { clientId, nonce, keys = defaultKeys(), now }) {
  const { payload } = await jwtVerify(idToken, keys, {
    issuer: ISSUERS,
    audience: clientId,
    algorithms: ['RS256'],
    currentDate: new Date(now ?? Date.now()),
  });
  if (typeof nonce !== 'string' || payload.nonce !== nonce) throw new Error('nonce does not match');
  // Google sends a boolean; some older tokens carried the string "true".
  if (payload.email_verified !== true && payload.email_verified !== 'true') throw new Error('email is not verified');
  if (typeof payload.email !== 'string' || !payload.email.includes('@')) throw new Error('no email in token');
  return { email: payload.email.trim().toLowerCase(), name: typeof payload.name === 'string' ? payload.name : '' };
}
