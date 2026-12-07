/**
 * Talks to GitHub as a GitHub App, never with a personal token.
 *
 *   readRepoFiles  reads files from the repository's branch (the catalogue)
 *   dispatchWorkflow   starts the "Publish product" workflow for a job
 *
 * How it signs in: the App's private key signs a 9-minute JWT; GitHub swaps it
 * for an installation token that lives one hour and is limited here to the two
 * permissions this code needs: Contents (read) and Actions (write). A fresh
 * token is requested per call, so nothing is stored.
 *
 * Settings: GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, GITHUB_APP_INSTALLATION_ID,
 * GITHUB_REPO ("owner/name"), optional GITHUB_BRANCH (default main).
 */
import { createPrivateKey } from 'node:crypto';
import { SignJWT } from 'jose';
import { ConfigError, required, targetBranch } from './config.js';

const API = 'https://api.github.com';
export const WORKFLOW_FILE = 'publish-product.yml';

/**
 * The private key as a PEM. GitHub gives a .pem file; in an env var it can be
 * pasted as it is, with its line breaks written as \n, or as base64 of the file.
 */
export function normalizePem(value) {
  let pem = String(value || '').trim();
  if (!pem.includes('BEGIN')) pem = Buffer.from(pem, 'base64').toString('utf8');
  return pem.replace(/\\n/g, '\n').trim();
}

export function githubSettings(env = process.env) {
  const repo = required(env, 'GITHUB_REPO');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new ConfigError('GITHUB_REPO must look like owner/name');
  const appId = required(env, 'GITHUB_APP_ID');
  const installationId = required(env, 'GITHUB_APP_INSTALLATION_ID');
  if (!/^\d+$/.test(appId) || !/^\d+$/.test(installationId)) throw new ConfigError('GITHUB_APP_ID and GITHUB_APP_INSTALLATION_ID must be numbers');
  let key;
  try {
    key = createPrivateKey(normalizePem(required(env, 'GITHUB_APP_PRIVATE_KEY')));
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError('GITHUB_APP_PRIVATE_KEY is not a valid private key');
  }
  return { repo, appId, installationId, key, branch: targetBranch(env) };
}

async function github(fetchImpl, path, { token, method = 'GET', body, accept = 'application/vnd.github+json' }) {
  const res = await fetchImpl(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'kaiu-admin',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  return res;
}

/** A one-hour token for the App's installation, limited to what this code does. */
export async function installationToken(settings, { fetchImpl = fetch, now } = {}) {
  const iat = Math.floor((now ?? Date.now()) / 1000);
  const appJwt = await new SignJWT({})
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(settings.appId)
    .setIssuedAt(iat - 30) // GitHub allows a little clock drift, no more
    .setExpirationTime(iat + 9 * 60)
    .sign(settings.key);
  const res = await github(fetchImpl, `/app/installations/${settings.installationId}/access_tokens`, {
    token: appJwt,
    method: 'POST',
    body: {
      repositories: [settings.repo.split('/')[1]],
      permissions: { contents: 'read', actions: 'write' },
    },
  });
  if (res.status !== 201) throw new Error(`GitHub refused an installation token (${res.status})`);
  const data = await res.json();
  if (typeof data?.token !== 'string') throw new Error('GitHub sent no installation token');
  return data.token;
}

/**
 * The text of each file on the target branch, in the order asked (null for a
 * file that does not exist). One installation token serves all of them.
 */
export async function readRepoFiles(settings, paths, { fetchImpl = fetch, now } = {}) {
  const token = await installationToken(settings, { fetchImpl, now });
  const out = [];
  for (const path of paths) {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    const res = await github(fetchImpl, `/repos/${settings.repo}/contents/${encoded}?ref=${encodeURIComponent(settings.branch)}`, {
      token,
      accept: 'application/vnd.github.raw+json', // the file itself, however large
    });
    if (res.status === 404) out.push(null);
    else if (!res.ok) throw new Error(`GitHub answered ${res.status} reading ${path}`);
    else out.push(await res.text());
  }
  return out;
}

/** Starts the publish workflow for a job. The job_id is its only input. */
export async function dispatchWorkflow(settings, jobId, { fetchImpl = fetch, now } = {}) {
  const token = await installationToken(settings, { fetchImpl, now });
  const res = await github(fetchImpl, `/repos/${settings.repo}/actions/workflows/${WORKFLOW_FILE}/dispatches`, {
    token,
    method: 'POST',
    body: { ref: settings.branch, inputs: { job_id: jobId } },
  });
  if (res.status !== 204) throw new Error(`GitHub refused to start the workflow (${res.status})`);
}
