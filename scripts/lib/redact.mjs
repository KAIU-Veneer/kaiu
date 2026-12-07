/**
 * Makes an error message safe to log. The HTTP library quotes a whole header
 * when its value is malformed, so a token pasted with a line break in it would
 * otherwise be written to the Vercel or GitHub log in full:
 *
 *   Headers.append: "Bearer vercel_blob_rw_..." is an invalid header value.
 *
 * Used by the admin API (api/admin.js) and the publish Action's steps.
 */

/** The env vars whose values must never be logged. */
const SECRET_NAMES = ['SESSION_SECRET', 'GOOGLE_CLIENT_SECRET', 'GITHUB_APP_PRIVATE_KEY', 'BLOB_READ_WRITE_TOKEN', 'PUSH_TOKEN', 'VERCEL_DEPLOY_HOOK'];

export function redact(message, env = process.env) {
  // Whatever follows "Bearer" or "basic" in a quoted header is a credential.
  let text = String(message ?? '').replace(/\b(Bearer|basic) [\s\S]*/i, '$1 [hidden]');
  for (const name of SECRET_NAMES) {
    // Line by line, so each half of a broken value is caught too.
    for (const line of String(env[name] ?? '').split(/\r?\n|\\n/)) {
      const part = line.trim();
      if (part.length >= 8 && !part.startsWith('-----')) text = text.split(part).join('[hidden]');
    }
  }
  return text.replace(/[^\s"'<>():,;]+@[^\s"'<>():,;]+\.[A-Za-z]{2,}/g, '[email]');
}
