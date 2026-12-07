/**
 * Settings for the admin API, read from environment variables.
 *
 * Nothing here has a default for a secret: a missing or malformed setting
 * throws ConfigError, the handler logs which one (never its value) and the
 * browser gets only a generic "server_error". The admin therefore fails closed.
 * .env.example explains every variable.
 */

/** A missing or unusable setting. The message names the variables, never their values. */
export class ConfigError extends Error {}

/** Returns env[name] if it is set, otherwise throws ConfigError naming it. */
export function required(env, name) {
  const value = typeof env[name] === 'string' ? env[name].trim() : '';
  if (!value) throw new ConfigError(`${name} is not set`);
  return value;
}

/** The lower-cased emails allowed to sign in (ADMIN_EMAILS, comma separated). */
export function adminEmails(env = process.env) {
  return new Set(
    String(env.ADMIN_EMAILS || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  );
}

/** True if this email is on the allowlist right now. */
export function isAllowedEmail(email, env = process.env) {
  return typeof email === 'string' && adminEmails(env).has(email.trim().toLowerCase());
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The public address of the site, from PUBLIC_SITE_URL, without a trailing
 * slash. It must be https unless it is a local address. It builds the OAuth
 * redirect URI and the page people return to after signing in.
 */
export function siteUrl(env = process.env) {
  const raw = required(env, 'PUBLIC_SITE_URL');
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError('PUBLIC_SITE_URL is not a valid address');
  }
  const local = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new ConfigError('PUBLIC_SITE_URL must start with https:// (http:// only for localhost)');
  }
  return url.origin;
}

/** The redirect URI registered with Google. */
export const redirectUri = (env = process.env) => `${siteUrl(env)}/api/admin?op=callback`;

/** Cookies get the Secure flag everywhere except on a local http address. */
export const cookiesSecure = (env = process.env) => siteUrl(env).startsWith('https:');

/** The branch the catalogue is read from and the workflow runs on. */
export const targetBranch = (env = process.env) => (env.GITHUB_BRANCH || 'main').trim();
