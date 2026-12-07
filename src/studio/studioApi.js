/**
 * The admin page's one way of talking to /api/admin.
 *
 * Every reply is JSON. A failure is { ok: false, error: '<code>' } (the codes
 * are listed in README.md, "The admin API"); this turns it into an ApiError
 * with `status`, `code` and, for a refused form (422), `errors` keyed by field
 * with an English and an Indonesian message each.
 *
 * Two failures get special care:
 *   401  the session has ended. onSignedOut() is called first, so the page can
 *        show "you have been signed out" over whatever is on screen without
 *        losing it, and then the call still fails with code 'not_signed_in'.
 *   0    no answer at all (offline, or the server returned a web page instead
 *        of JSON): code 'network' or 'server_error'.
 */
import { ADMIN_PATH, isAdminPath } from '../adminPath.js';

export { isAdminPath };

export const API_PATH = '/api/admin';

export class ApiError extends Error {
  constructor(status, code, errors = null) {
    super(`${code} (${status})`);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.errors = errors;
  }
}

/** Where the "Sign in with Google" button goes. A full-page navigation, not a fetch. */
export const LOGIN_URL = `${API_PATH}?op=login`;

/** The ?error= values the sign-in redirect can bring back to the admin page. */
export const LOGIN_ERRORS = ['not_allowed', 'login_failed', 'server_error'];

/** Reads `?error=` from the page address, returning one of LOGIN_ERRORS or null. */
export function loginErrorFromUrl(search) {
  const value = new URLSearchParams(search).get('error');
  return LOGIN_ERRORS.includes(value) ? value : null;
}

export function createApi({ fetchImpl = (...args) => fetch(...args), onSignedOut = () => {} } = {}) {
  async function call(op, { method = 'GET', query = {}, body } = {}) {
    const params = new URLSearchParams({ op, ...query });
    let res;
    try {
      res = await fetchImpl(`${API_PATH}?${params}`, {
        method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
        credentials: 'same-origin',
      });
    } catch {
      throw new ApiError(0, 'network');
    }

    let data = null;
    try {
      data = await res.json();
    } catch {
      // A page that is not JSON (a 502 from the host, or no API running) is a server problem.
      throw new ApiError(res.status || 0, 'server_error');
    }

    if (res.ok && data?.ok) return data;
    const code = typeof data?.error === 'string' ? data.error : 'server_error';
    if (res.status === 401) onSignedOut();
    throw new ApiError(res.status, code, data?.errors && typeof data.errors === 'object' ? data.errors : null);
  }

  return {
    get: (op, query) => call(op, { query }),
    post: (op, body = {}) => call(op, { method: 'POST', body }),
  };
}
