# Admin security tests

What was attacked in the admin (`/studio` and `/api/admin`), what should happen, and what did.

**Tested on 2026-12-07, on one computer, not on the live site.** The Google sign-in client, the GitHub App and the Vercel Blob store did not exist yet. The attacks went at the real `api/admin.js`, publish script and workflow steps, with stand-ins for Google, GitHub and Blob. Everything that only the real services can show is listed under [Needs live test](#needs-live-test). **Do those once the admin is deployed, and before staff rely on it.**

Result words: **Pass** = behaved as expected. **Fixed** = failed first, was changed, passes now. **Live N** = also needs live test number N.

## Headers and visibility

| Date | Test | Expected | Result |
|---|---|---|---|
| 2026-12-07 | Public pages' headers compared with those before the admin existed (22 addresses) | Identical, same CSP | Pass. Live 1 |
| 2026-12-07 | `/studio` and `/studio/` headers | Admin CSP, `X-Robots-Tag: noindex, nofollow` | **Fixed**: `/studio/` got no security headers at all. Live 1 |
| 2026-12-07 | `/api/admin` headers | `noindex, nofollow` and `Cache-Control: no-store` | Pass. Live 1 |
| 2026-12-07 | Admin CSP | Only `https://vercel.com` and `https://*.blob.vercel-storage.com` beyond the site itself | Pass. Live 5 |
| 2026-12-07 | `/studio` in `sitemap.xml`, `robots.txt`, any public page | Absent | Pass |
| 2026-12-07 | `/studio` in public JavaScript | Absent | **Fixed**: the main script checked for the address. The admin now has its own HTML file. The main script still names the admin's code file (`assets/Studio-….js`), which it needs to load it |
| 2026-12-07 | Google Analytics on public pages and on `/studio` | Public pages as before; nothing on `/studio` | Pass (in a browser). Live 2 |

Hiding the address is tidiness, not protection. The repository is public, so assume anyone can find `/studio`.

## Secrets

| Date | Test | Expected | Result |
|---|---|---|---|
| 2026-12-07 | Built site (`dist/`) searched for every setting name and key-like text | No secret value | Pass. Two harmless matches in the admin's script are text inside the Vercel Blob library (a setting's name in an error message, a key-format check) |
| 2026-12-07 | Git history of the admin branches searched the same way | Only made-up values | Pass: placeholders in `.env.example` and test values |
| 2026-12-07 | Browser replies when a setting is missing or wrong | No value, no stack trace | Pass |
| 2026-12-07 | Server log during a normal publish, a failed one and broken settings | No token, cookie, key or email | **Fixed**: a Blob token pasted with a line break inside would have been logged in full. Log lines now pass through `scripts/lib/redact.mjs`. Live 8 |
| 2026-12-07 | Action step output during successful and failed publishes | No token, deploy hook address or email | Pass. Live 7 |
| 2026-12-07 | Commit authors and messages | No staff email | **Fixed**: with no Google display name, the part of the email before `@` was used. It is now `Staff` |

## Access

Every operation that needs a sign-in (`me`, `products`, `status`, `logout`, `upload`, `publish`) was called each way.

| Date | Test | Expected | Result |
|---|---|---|---|
| 2026-12-07 | No cookie | 401, nothing happens | Pass |
| 2026-12-07 | Expired cookie | 401 | Pass |
| 2026-12-07 | Tampered cookie: email or expiry edited, signature edited, unsigned (`alg: none`), signed with another secret, junk, the sign-in cookie used as a session | 401 | Pass |
| 2026-12-07 | Cookie for an email just removed from `ADMIN_EMAILS`, or never on it; empty list | 401, cookie cleared | Pass. Live 6 |
| 2026-12-07 | POST from another site, `Origin: null`, a look-alike address, or no `Origin` at all | 403, nothing happens | Pass |
| 2026-12-07 | Cross-site preflight, wrong method, unknown operation | Refused, no CORS permission | Pass |
| 2026-12-07 | Callback with the wrong `state`, or without the sign-in cookie, or an old sign-in cookie | No session | Pass |
| 2026-12-07 | Replaying a used code; using another sign-in's code | No session | Pass (Google stand-in). Live 6 |
| 2026-12-07 | Google account not on the list | `not_allowed`, no session | Pass. Live 6 |
| 2026-12-07 | Changing the redirect address through the request | Not possible | Pass |

## Uploads

| Date | Test | Expected | Result |
|---|---|---|---|
| 2026-12-07 | Upload token while signed out | 401 | Pass |
| 2026-12-07 | Token for a path outside the job (23 paths, including `../`, other folders, source files) | Refused | Pass |
| 2026-12-07 | Token for SVG, GIF, HTML, HEIC, PDF | Refused | Pass |
| 2026-12-07 | Token asking for a bigger size or other types than allowed | Ignored: PNG/JPEG/WebP only, 20 / 30 / 40 MB | Pass |
| 2026-12-07 | 200 MB file | Refused | Pass for the token's cap and for the publish step. Blob's own enforcement: Live 4 |
| 2026-12-07 | HTML, SVG, PHP or damaged file renamed `.png`, stored directly | Publish step rejects, nothing committed | **Fixed**: the file's first bytes are now checked before the image library opens it, and the library (`sharp`) was updated for a security advisory in its SVG reader |
| 2026-12-07 | Decompression bomb: 243 KB PNG, 256 megapixels | Rejected | Pass: "the image is too large to process" |
| 2026-12-07 | Token request with no payload | Plain error | **Fixed**: answered 500, now 400 |

## Injection

Text used: `<script>alert(1)</script>`, `"; rm -rf /`, `$(whoami)`, `` `id` ``, `${{ github.token }}`, `$&` and `$1`, `../../src/App`. Also placed in the Google display name.

| Date | Test | Expected | Result |
|---|---|---|---|
| 2026-12-07 | As a veneer name | Refused | Pass: all seven |
| 2026-12-07 | `<` or `>` in any text field | Refused | Pass |
| 2026-12-07 | The rest in the other text fields | Literal text | Pass |
| 2026-12-07 | Shell: did anything run? | No | Pass: no command output anywhere |
| 2026-12-07 | Commit message | Literal text, no `<` `>` | Pass |
| 2026-12-07 | File paths: any file created or changed outside the catalogue and photo folders? | None | Pass |
| 2026-12-07 | `products.json` | Exactly as typed | Pass |
| 2026-12-07 | Product page and admin form in a browser | Shown as text, no new elements | Pass |
| 2026-12-07 | Prerendered `<noscript>` and structured data | Escaped, still valid | Pass |
| 2026-12-07 | Action log: text posing as a workflow command (`::error::`) | Stays inside one line | Pass |
| 2026-12-07 | Hostile veneer ids, job ids, file names; image paths and `requestedBy` sent by the browser | Refused or ignored | Pass |

## Workflow

Run as a rehearsal: a local repository stood in for GitHub, jobs were made through the real API, and each step ran as the workflow runs it.

| Date | Test | Expected | Result |
|---|---|---|---|
| 2026-12-07 | Malformed `job_id` (13 kinds), through the workflow's own check script | Stops at the first step | Pass. Live 7 |
| 2026-12-07 | Job file edited to name other paths (6 kinds) | Rejected, nothing committed | Pass |
| 2026-12-07 | A file outside the allowed folders changed during a run (source, workflow, `package.json`, script) | Path guard stops it | Pass |
| 2026-12-07 | Two jobs one after the other, as the queue runs them | Both published | Pass. Live 7 |
| 2026-12-07 | `main` moving during a run | Retried; if the same lines changed, fails and pushes nothing | Pass |
| 2026-12-07 | Push token within reach of install, photo conversion or build | Only the commit step has it; not in `.git/config`; sent to github.com only | **Fixed**. Live 7 |
| 2026-12-07 | Actions used by the workflows | Pinned to a commit | **Fixed** |

## Abuse

| Date | Test | Expected | Result |
|---|---|---|---|
| 2026-12-07 | Rapid requests from one address | Refused (429) after 30 `login`, 30 `callback`, 150 `upload`, 30 `publish` per 10 minutes | Pass. Live 3 |
| 2026-12-07 | A flood against the limiter's own memory | Bounded per address | **Fixed** |

**This limiter is best-effort.** It counts inside one running copy of the function: Vercel may run several, and forgets the counts when one stops. Signed-out `upload` and `publish` requests are refused with 401 before they are counted. The real protection against floods is the [firewall](firewall.md).

## Dependencies

| Date | Test | Expected | Result |
|---|---|---|---|
| 2026-12-07 | `npm audit --omit=dev` | Nothing high or critical with a fix | **Fixed**: `react-router-dom` moved to version 7 (none of its four advisories could be used against this site). 0 left |
| 2026-12-07 | `npm audit` (build and development tools too) | Recorded | 2 left, in Vite and esbuild. They affect only the development server (`npm run dev`) on a developer's computer, not the website. Fixing them means Vite 8, a breaking upgrade |

## Known limits

- **Signing out only removes the cookie from that browser.** A copied cookie keeps working until it expires (8 hours). To end every session at once, change `SESSION_SECRET` in Vercel and redeploy.
- **Removing someone** from `ADMIN_EMAILS` takes effect after a redeploy, because Vercel gives new settings only to new deployments. Their next click then signs them out.
- **Anyone on the list can publish and delete.** There are no roles. Every change is a git commit, so it can be undone.
- Security of the Google, GitHub and Vercel accounts themselves matters more than anything above: use two-step verification on all three.

## Needs live test

Replace `https://www.kaiuveneer.co.id` if the site's address differs. Commands are for Windows PowerShell. Do 1 to 8 **before** setting up the firewall, which would otherwise get in the way of 3.

### 1. Headers

```powershell
curl.exe -sI https://www.kaiuveneer.co.id/
```

```powershell
curl.exe -sI https://www.kaiuveneer.co.id/studio
```

```powershell
curl.exe -sI https://www.kaiuveneer.co.id/studio/
```

```powershell
curl.exe -sI "https://www.kaiuveneer.co.id/api/admin?op=me"
```

Expected: all four have `content-security-policy`, `x-frame-options` and `strict-transport-security`. The two `/studio` answers also have `x-robots-tag: noindex, nofollow`, and their CSP mentions `blob.vercel-storage.com`. The first has neither. The last has `x-robots-tag` and `cache-control: no-store`.

If not: fix the `source` patterns in `vercel.json`. Vercel reads them with path-to-regexp, which treats a trailing slash as a different address.

### 2. The admin page itself and Analytics

1. The second command above must start with `HTTP/2 200` (or `HTTP/1.1 200`).
2. Open `/studio` in a browser with developer tools open on the Network tab. Filter for `google`. Expected: no request. Open the home page: requests to `googletagmanager.com` appear as before.

If `/studio` answers 404 or shows the public "page not found": check that the deployment's output has `studio/index.html`. If it does, add to `vercel.json`: `"rewrites": [{ "source": "/studio", "destination": "/studio/index.html" }]`.

### 3. Function starts, and the rate limiter sees real addresses

```powershell
curl.exe -s "https://www.kaiuveneer.co.id/api/admin?op=me"
```

Expected: `{"ok":false,"error":"not_signed_in"}`. If it says `FUNCTION_INVOCATION_FAILED`, the function's bundle is missing a file it imports (it reads `src/products.json` through `src/productSchema.js`, and two files in `scripts/lib/`). Add to `vercel.json`: `"functions": { "api/admin.js": { "includeFiles": "{src,scripts/lib}/**" } }`.

In the Vercel dashboard, open the deployment's list of functions. Expected: `api/admin` and `api/contact` only. Files in `api/_lib/` are not meant to become functions of their own (Vercel skips paths starting with `_`). If they do appear, move them out of `api/`.

```powershell
1..35 | ForEach-Object { curl.exe -s -o NUL -w "%{http_code}`n" -H "x-forwarded-for: 10.0.0.$_" "https://www.kaiuveneer.co.id/api/admin?op=login" }
```

Expected: `302` thirty times, then `429`. This pretends to be 35 different visitors; Vercel should overwrite that header with the real address. If there is never a 429, run it again without the `-H` part. If 429 appears then, the header can be faked: change `clientIp` in `api/_lib/http.js` to read `x-real-ip`. If neither shows a 429, Vercel is probably spreading requests over several copies; that is the limiter's known weakness, and the firewall covers it.

### 4. Blob refuses what the token does not allow

1. Sign in on `/studio`. In developer tools, open the Console and run:

   ```js
   const pathname = `admin-uploads/${crypto.randomUUID()}/swatch.png`;
   const r = await fetch('/api/admin?op=upload', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'blob.generate-client-token', payload: { pathname, multipart: false, clientPayload: null } }) });
   console.log(pathname, (await r.json()).clientToken);
   ```

2. In the project folder on a computer, save this as `blob-check.mjs`, paste in the two printed values, and run `node blob-check.mjs`:

   ```js
   import { put } from '@vercel/blob/client';
   const pathname = 'PASTE';
   const token = 'PASTE';
   const attempt = async (label, path, body, contentType) => {
     try {
       await put(path, body, { access: 'private', token, contentType });
       console.log('ACCEPTED (bad):', label);
     } catch (error) {
       console.log('refused (good):', label, '-', error.message.slice(0, 100));
     }
   };
   await attempt('200 MB file', pathname, Buffer.alloc(200 * 1024 * 1024), 'image/png');
   await attempt('SVG type', pathname, '<svg/>', 'image/svg+xml');
   await attempt('another path', 'admin-jobs/x/job.json', '{}', 'image/png');
   ```

3. Expected: three "refused" lines. Delete `blob-check.mjs` afterwards. The token stops working after 30 minutes; do not send it to anyone.

If any is accepted, stop using the admin and check the options passed in the `upload` function of `api/admin.js` against the current `@vercel/blob` documentation.

### 5. A real publish from start to finish

Add a test veneer with a swatch, a hi-res sheet and a room view, watch it finish, then delete it. Expected: photo previews show, uploads succeed, no "Content Security Policy" errors in the browser console. If uploads are blocked by the CSP, the console names the address to add to `connect-src` in the `/studio` rule of `vercel.json`.

`npm run admin:smoke -- --url https://www.kaiuveneer.co.id` also checks the sign-in refusal, the catalogue and one small upload. It needs the live `SESSION_SECRET` in `.env.local` on that computer, so remove it again afterwards. Do not add `--publish` against the live branch.

### 6. Google sign-in

1. Sign in with an address on the list: it works.
2. Sign in with a Google account that is not on the list: refused with a message, and no session.
3. After signing in, find the `op=callback` address in the browser history and open it again: it must return to `/studio?error=login_failed`.
4. Remove one address from `ADMIN_EMAILS`, redeploy, and click something as that person: they are signed out. Add it back.

### 7. The GitHub workflow

1. In GitHub, Actions > Publish product > Run workflow, with job id `../x`. Expected: fails at "Check the job id".
2. Open the log of the publish from test 5. The "Commit and push" step must have succeeded. Search the whole log for `@`, `ghs_`, `vercel_blob_rw` and `hooks`: no email address, token or deploy hook address.
3. Look at the commit on GitHub: the message shows a name, not an email.
4. Publish two small changes within a few seconds. Expected: they run one after the other and neither is cancelled.

If the push fails with an authentication error, check that `main` allows the Actions token to push (Settings > Branches or Rules), and Settings > Actions > General > Workflow permissions. If GitHub rejects the workflow file over `queue`, delete that line; then only the newest waiting run is kept.

### 8. Vercel logs

After tests 5 and 6, open the project's Logs in Vercel and search for `@`, `Bearer`, `ghs_` and `vercel_blob_rw`. Expected: no secret and no email address. If you find one, change that secret.

## Running the checks again

```powershell
npm test
```

```powershell
npm audit --omit=dev
```

`tests/security.test.mjs`, `tests/adminApi.test.mjs`, `tests/adminJob.test.mjs` and `tests/publishProduct.test.mjs` keep the protections above from being undone by accident. The attack scripts and stand-in services used on 2026-12-07 were temporary tools and are not in the repository.
