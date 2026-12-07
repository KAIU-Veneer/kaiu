/**
 * Where the admin page lives. The one place this address is written: the admin
 * API redirects here after sign-in, and the router and the page use it too.
 * Plain value, no imports, so server code can import it.
 */
export const ADMIN_PATH = '/studio';

/** True when this address (window.location.pathname) is the admin page, with or without a trailing slash. */
export const isAdminPath = (pathname) => pathname === ADMIN_PATH || pathname === `${ADMIN_PATH}/`;
