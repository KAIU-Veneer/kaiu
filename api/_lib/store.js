/**
 * The Vercel Blob store the admin shares with the publish GitHub Action.
 * It reuses scripts/lib/adminBlob.mjs, which names every path in the store
 * and does the reading, writing and listing, so the API and the Action agree
 * on the layout by construction.
 *
 * The store is private and is read with useCache: false (the CDN may
 * otherwise serve a status up to a minute old). Settings: BLOB_READ_WRITE_TOKEN
 * (and BLOB_ACCESS if the store is public; see adminBlob.mjs).
 *
 * ADMIN_BLOB_LOCAL_DIR (a folder standing in for the store) is for tests on a
 * computer. It is refused on Vercel, so a stray setting cannot leave a
 * deployed site writing to disk.
 */
import { openStore } from '../../scripts/lib/adminBlob.mjs';
import { ConfigError } from './config.js';

export async function openAdminStore(env = process.env) {
  if (env.ADMIN_BLOB_LOCAL_DIR && (env.VERCEL || env.VERCEL_ENV)) {
    throw new ConfigError('ADMIN_BLOB_LOCAL_DIR must not be set on Vercel');
  }
  try {
    return await openStore(env);
  } catch (error) {
    throw new ConfigError(error?.message || 'The Blob store is not configured');
  }
}
