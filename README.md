# KAIU Website (React + Vite)

A React recreation of the KAIU wood veneer marketing site, styled per the KAIU Design System (Gothic A1 + Inter, warm brown palette, pill buttons).

## Run it

```
npm install
cp .env.example .env      # then fill in CONTACT_SHEET_ENDPOINT
npm run dev
```

Then open the printed localhost URL. `npm run build` produces a static `dist/` folder plus the serverless functions in `api/`.

The dev server runs the `api/` functions itself (see the `kaiu-api-routes` plugin in `vite.config.js`), so the contact form works locally without the Vercel CLI.

## Structure

- `src/App.jsx` is the shell (header/footer) plus `react-router-dom` routes.
- `src/pages/` holds one `.jsx` and matching `.css` per page: `Home`, `About`, `Products`, `ProductDetail`, `Projects`, `ProjectDetail`, `Services`, `Contact`, `NotFound`.
- `src/products.json` is the veneer catalogue: one object per veneer, in the order the site lists them, with the Indonesian text in the `id`-prefixed fields. It is plain JSON (2-space indentation, trailing newline) so the admin page can edit it safely. A veneer with `"hidden": true` stays in the file but disappears from the public site: the listings, home page, project and service links, sitemap and prerendered pages, and its address shows the not-found page.
- `src/data.js` reads the catalogue and exports it as `PRODUCTS` (visible veneers, what every page uses) and `ALL_PRODUCTS` (hidden ones too, for the admin). It also holds the projects, the services list and the collection taglines. Edit copy here.
- `src/productSchema.js` holds the rules every veneer follows (fields, lengths, collections, tones, how a name becomes its id and file names) and `validateProduct`, shared by the admin page, its API and the publish script.
- `src/components/` holds `Header`, `Footer`, `Component1` (nav link), `LanguageSwitch`, `ProductVisual`, `RoomViews`, `WhatsAppButton`, and `Shared.jsx` (Swatch, ProjectCard, woodgrain filter).
- `src/index.css` holds the design tokens (colors, type, spacing scale) plus shared classes (`.eyebrow`, `.pill-btn`, `.swatch`, `.project-card`, `.page-section`, etc.) reused across pages.
- `scripts/build-room-renders.mjs` publishes the room renders you make by hand (`npm run rooms:renders`).
- `scripts/build-room-views.mjs` renders and composites room images for veneers you have not rendered (`npm run rooms`, `npm run rooms:render`), using the Blender scripts in `scripts/blender/`.
- `scripts/build-veneer-textures.mjs` makes web copies of the hi-res sheets for the page preview (`npm run textures`).
- `scripts/build-image-sizes.mjs` writes the narrow display copies of the swatches and project photographs (`npm run images`). `src/imageSrc.js` is what the pages use to offer them.
- `scripts/build-sitemap.mjs` writes `public/sitemap.xml` and `public/robots.txt` from the catalogue (`npm run sitemap`, and the first half of `npm run build`).
- `scripts/lib/prerenderHtml.mjs` rewrites the built `index.html` for each page during `npm run build`.
- `scripts/publish-product.mjs` adds, changes, hides or deletes one veneer; `scripts/admin-job.mjs` holds the other steps of the GitHub Action that runs it for the admin page (see "Publishing from the admin page").
- `tests/` holds the tests (`npm test`, which runs Node's built-in `node --test`).
- `scripts/build-icons.mjs` writes `favicon.ico`, `icon-192.png` and `apple-touch-icon.png` from the logo (`npm run icons`). Run it if the logo changes.
- `api/` holds the server-side functions. They run on Vercel in production and inside the dev server locally.
- `public/assets/` holds the logo, icons, and veneer imagery.

Every page and component owns its own CSS file, imported at the top of its `.jsx`. Only truly per-item dynamic values (a product's swatch color, a project's gradient) stay as inline `style`, since those come from data, not design.

## Admin (adding and changing veneers without a developer)

Staff add, edit, hide, unhide and delete veneers, with their photos, at **`https://www.kaiuveneer.co.id/studio`** (the `www` address: Google's sign-in is only registered there). No git, terminal or GitHub is needed. This replaces editing `src/products.json` and running the image scripts by hand, which still works (see "Giving a veneer its sheet and room images" and the command-line fallback below).

How it works:

1. **Sign in with Google.** Only the emails in the `ADMIN_EMAILS` setting get in. The session is a signed cookie that lasts 8 hours, and the list is checked on every request.
2. **Fill in the form and choose photos.** The page (`src/studio/`, English and Indonesian) checks the photos, and sends them straight to a private **Vercel Blob** store.
3. **Publish.** The server (`api/admin.js`) saves the request in Blob and starts a **GitHub Action** (`.github/workflows/publish-product.yml`) through a GitHub App.
4. **The Action** runs `scripts/publish-product.mjs`, which checks and converts the photos and updates `src/products.json`, `src/roomViews.json` and the photo folders, tests `npm run build`, and makes one commit on `main` titled with the action, the veneer and the person's display name (never an email: the repository is public). Vercel deploys it.
5. **The page follows** the job (Uploading, Waiting, Processing, Live). A change is on the site about 3 to 7 minutes after Publish.

Photo rules (from `src/uploadLimits.js`): swatch at least 900 x 1100 px, up to 20 MB, and **4:5** (the public product card shows every swatch in a 4:5 frame and stretches other shapes); hi-res sheet long side at least 1500 px and short side at least 350 px, up to 30 MB; room views within 2% of 4:5, at least 1000 x 1250 px, stored at 1080 x 1350, up to 40 MB and 12 per veneer. PNG, JPEG or WebP only. New room renders still need Blender and the room `.blend` (see "Room views").

**Guides**

- [Staff guide](docs/admin/staff-guide.md): for the people adding products. Indonesian first, then English, with screenshots.
- [Owner guide](docs/admin/owner-guide.md): for the people who own the accounts. Accounts, one-time setup order, adding and removing staff (an `ADMIN_EMAILS` change needs a **redeploy** in Vercel), every secret and how to rotate it, undoing a publish, costs, troubleshooting.
- [Security tests](docs/admin/security-tests.md), including the "Needs live test" checklist to run once after the first deploy, and [Vercel firewall](docs/admin/firewall.md).

**Where the technical details are**, further down in this file: [Publishing from the admin page](#publishing-from-the-admin-page-the-github-action) (the Action, its secrets), [The admin API](#the-admin-api-sign-in-uploads-publishing) (operations, sessions, settings, one-time setup), [The admin page](#the-admin-page-studio) (the screens, `vercel.json` headers, what is kept in the browser), and [the command-line fallback](#publishing-a-veneer-from-the-command-line-the-manual-fallback).

**One-time setup, in order:** create the Google OAuth client, the GitHub App and the private Blob store; set the environment variables in Vercel (and the GitHub secret `BLOB_READ_WRITE_TOKEN`); deploy; run the eight live tests in `docs/admin/security-tests.md`; then set up the firewall. The steps, with the exact redirect address, are in the owner guide (section 3) and under "The admin API" below.

## Spacing

All page padding, section rhythm, and grid gutters come from tokens defined once in `src/index.css`:

`--page-x`, `--page-top`, `--page-bottom`, `--section-y`, `--stack`, `--gap-grid`, `--gap-split`, `--header-y`, `--footer-y`, and the `--space-xs` through `--space-xl` scale.

Those tokens are redefined at two breakpoints (900px and 640px) and nowhere else, so a page CSS file never hardcodes a pixel gutter and never needs its own padding media query. Pages apply padding through the shared `.page-section`, `.page-section-head`, and `.page-section-body` classes.

## Routes

`/` `/about` `/products` `/products/:id` `/projects` `/projects/:id` `/services` `/contact`

Anything else renders the custom 404 page (`src/pages/NotFound.jsx`). `vercel.json` has no catch-all rewrite: every page is prerendered to its own file, and Vercel answers an address with no file of its own with the built `dist/404.html` and a real 404 status. (`/studio`, the admin page, is not a route of this router; see "Admin" below.)

## Contact form and secrets

The form posts to `/api/contact` on this same origin. That function validates the submission and forwards it to the Google Apps Script endpoint, which writes a row to the connected Google Sheet.

The Apps Script URL lives in the `CONTACT_SHEET_ENDPOINT` environment variable and is only ever read on the server, so it never ships in the browser bundle. Set it in the Vercel project settings (Production, Preview, and Development) and in a local `.env` for development. `ALLOWED_ORIGINS` is optional and defaults to the deployment's own origin.

Never commit a real `.env`. Only `.env.example` is tracked.

## Room views

A product page shows a **View in Room** button once that veneer has room images. They are Cycles renders of one shared room with the veneer on the feature wall, and visitors step between the camera angles, one image per view.

Images come from either of two places, and hand renders always win:

1. **Renders you make** (`npm run rooms:renders`). Put the PNGs in `photos-src/room-renders`, named `<VENEER NAME> <n>.png` (`ATHENS CIDER OAK 1.png`, `... 2.png`, ...). The numbers are the order the views appear; a veneer can have any number of them. The folder sits outside `public/` because the PNGs are hundreds of megabytes and only the WebPs belong in the site.
2. **Composites** (`npm run rooms`), for veneers with a hi-res sheet but no render of their own. Rendering every veneer from every camera would take hours, so the room is rendered once and each sheet is composited onto it:
   - **Render once** (`npm run rooms:render`, a few minutes on the GPU). Blender opens the room `.blend` in the background, never saving it, and renders every camera twice: once with the wall a dark grey and once a light grey. It also saves the texture coordinates the wall's Mapping node produces, and a mask of where the wall is. Because light scales with a surface's colour, the two renders give how much light each pixel receives per unit of wall colour: the sun streak, shadows, and the wall's bounce light.
   - **Composite per veneer** (a few seconds each). The sheet is sampled exactly as Blender's Image Texture node would, multiplied by that light, and passed through the `.blend`'s own colour settings (AgX, exposure). The only thing a composite can't reproduce is a veneer's colour being reflected in shiny objects; bounce light onto the floor and ceiling uses the sheet's average colour.

Both write `public/assets/room-views/<VENEER NAME>/<n>.webp` and then rebuild `src/roomViews.json`, which lists each veneer and how many views it has. A product finds its folder by its hi-res sheet name, or failing that by its own name in capitals. The viewer is `src/components/RoomViews.jsx`.

### Giving a veneer its sheet and room images

> Staff normally do this from the admin page now (see "Admin" above). The by-hand steps below are for a developer, for example to make Blender room views or to bulk-add veneers.

Everything is keyed on the veneer's name in capitals. A file called
`BERLIN PEARL STRIPES.png` belongs to the product named `Berlin Pearl Stripes`,
and nothing matches up if the two disagree, so start by checking the name
against `src/products.json`.

Say you shot `BERLIN PEARL STRIPES` and rendered it from three cameras:

1. **The sheet.** Copy the plank photo into `public/assets/hires/`:

   ```
   cp "../image components/photo plank/BERLIN PEARL STRIPES.png" "public/assets/hires/"
   ```

2. **Point the product at it.** In `src/products.json`, find that product and
   add one line above its `"image"` line:

   ```json
   "hiResImage": "/assets/hires/BERLIN PEARL STRIPES.png",
   ```

   This is what "Download Hi-Res" serves and what the preview below the swatch
   shows. A product with no `hiResImage` simply has neither.

3. **The renders.** Copy them into `photos-src/room-renders/`, keeping the
   `<VENEER NAME> <n>.png` naming. The numbers are the order the views appear on
   the site, and a veneer can have as many or as few as you rendered:

   ```
   cp "../image components/new model/BERLIN PEARL STRIPES "*.png photos-src/room-renders/
   ```

4. **Build the images.** Each command only processes what is new:

   ```
   npm run textures
   npm run rooms:renders
   npm run images
   ```

   The first makes the web-sized copy of the sheet; the second converts the
   renders to WebP and rewrites `src/roomViews.json`, which is how a product page
   knows it has a **View in Room** button; the third writes the narrow copies of
   the swatch that the card grids display.

5. **Look at it.** `npm run dev`, then open the product page and click through
   the room views.

6. **Ship it.** Commit `src/products.json`, `src/roomViews.json` and the new files
   under `public/assets/`, then push. Vercel deploys from `main`.

Nothing here needs Blender. `npm run rooms` is only for veneers you have *not*
rendered: it composites the sheet onto the room instead, and it skips any veneer
that has renders of its own. It also skips any veneer whose room views were
published from the admin page: the publish script leaves a `.admin-room-views`
file in that veneer's folder, and hand renders uploaded there are never
replaced by a composite. Delete that file to let `npm run rooms` composite the
veneer again.

### Publishing a veneer from the command line (the manual fallback)

The admin page's **Publish** runs `scripts/publish-product.mjs` in a GitHub
Action. The same script works by hand, which is the way to add, change, hide or
delete a veneer if the admin page is ever broken. It does every step above in
one go: it checks the details and the photographs, converts them (swatch to
WebP with its `w400`/`w800` copies, the hi-res sheet re-encoded with its web
copy, room views to WebP), updates `src/roomViews.json` and `src/products.json`,
and only writes inside those two files and the four photograph folders.

1. Make a folder anywhere outside the repo, holding the photographs and a
   `job.json`:

   ```json
   {
     "jobId": "athens-new-oak",
     "action": "create",
     "product": {
       "name": "Athens New Oak",
       "collection": "athens",
       "tones": ["warm"],
       "species": "White Oak (Quercus alba)",
       "idSpecies": "Oak Putih (Quercus alba)",
       "longDesc": "...",
       "idLongDesc": "..."
     },
     "files": {
       "swatch": "swatch.png",
       "hires": "sheet.png",
       "renders": ["room-1.png", "room-2.png", "room-3.png"]
     }
   }
   ```

   - `action` is `create`, `update`, `hide`, `unhide` or `delete`. The fields
     are the ones in `src/productSchema.js` (`bestFor`, `finish`, `dimension`
     and their Indonesian `id...` versions are optional).
   - `update` names the veneer by `"id"` and changes only what it is given: a
     missing file keeps the current photograph, `"renders": []` removes the
     room views. Replacing a photograph adds or raises its `?v=` for you.
   - `hide`, `unhide` and `delete` need only `"product": { "id": "..." }`.
     Delete refuses a veneer that a project or the site's code still uses;
     hide it instead.
   - Photographs may be PNG, JPEG or WebP. The minimum sizes and file-size caps
     are at the top of the script, with the reasons.

2. Try it without changing anything, then for real:

   ```
   node scripts/publish-product.mjs "C:/path/to/job-folder" --dry-run
   node scripts/publish-product.mjs "C:/path/to/job-folder"
   ```

   It prints what it wrote and saves the details, or the reasons it refused (in
   English and Indonesian), in `result.json` in the job folder. On a refusal
   nothing has been changed.

3. Check it with `npm run dev`, then commit the changed files (`git status`
   lists them) and push. Vercel deploys from `main`.

Source photographs stay out of `public/`, which is copied into the build as is.
Keep the originals in `photos-src/` (git-ignored) or in your own folders outside
the repo.

### Publishing from the admin page (the GitHub Action)

When someone presses **Publish**, the admin API saves the job to Vercel Blob
and starts `.github/workflows/publish-product.yml` with the job's id. The
workflow downloads the job, runs `scripts/publish-product.mjs`, checks that
only `src/products.json`, `src/roomViews.json` and the four photograph folders
changed, runs `npm run build` as a test, then makes one commit on `main` as
"KAIU Admin", titled with the action, the veneer and the person's name (for example
`Add Athens Oak (by Siti)`; never their email address, because the repository is
public). Vercel deploys it. If any step fails, nothing is committed. It
reports back in `admin-jobs/<id>/status.json` (the format is at the top of the
workflow) and deletes the uploads. Runs wait their turn, one at a time. Each
step is a command in `scripts/admin-job.mjs`.

`.github/workflows/cleanup-admin-uploads.yml` runs every day. It deletes
uploads older than 24 hours and job records older than 30 days. GitHub pauses
scheduled workflows after 60 days with no commits; re-enable it from the
Actions tab if that happens.

Setup, in the GitHub repository's **Settings > Secrets and variables > Actions**:

- `BLOB_READ_WRITE_TOKEN` (required): the same value as the Vercel project's
  env var (Vercel > Storage > the Blob store > `.env.local` tab). The store is
  expected to be **private**; if it was created public, change `BLOB_ACCESS`
  at the top of both workflows.
- `VERCEL_DEPLOY_HOOK` (optional): a deploy hook URL for `main` (Vercel >
  Project Settings > Git > Deploy Hooks). This is only needed if Vercel stops
  deploying the bot's commits. Today it deploys them: the repository is public,
  and Vercel checks commit authors only on private repositories. If the
  repository is made private, either add this secret, or the bot's commits
  will show "Deployment blocked" in Vercel.

`main` has no branch protection today. If you add any (required reviews, status
checks, signed commits, or a ruleset that limits who can push), the workflow's
push will be refused. In that case, allow GitHub Actions to bypass it.

To see what a run did, open the repository's **Actions** tab, then **Publish
product**. The log shows the action and the veneer's name, never the job's
details or any secret. To run a job by hand, use **Run workflow** with its id;
the job and its photos must still be in Blob.

### The admin API (sign-in, uploads, publishing)

`/api/admin?op=<name>` (`api/admin.js`, helpers in `api/_lib/`) is the server side of the admin page. Staff sign in with Google; only the addresses in `ADMIN_EMAILS` get in. Nothing is committed from here: **Publish** writes a job to Vercel Blob and starts the GitHub Action above through a GitHub App.

| `op` | Method | Needs sign-in | What it does |
|---|---|---|---|
| `login` | GET | no | sends the browser to Google |
| `callback` | GET | no | Google's return: checks it, starts the session, redirects to `/studio` (or `/studio?error=not_allowed` / `login_failed` / `server_error`) |
| `me` | GET | yes | `{ ok, email, name }` |
| `logout` | POST | yes | ends the session |
| `products` | GET | yes | `{ ok, products, photos }`: every veneer, hidden ones included, read from `src/products.json` on the branch through GitHub (so it is fresh before a deploy finishes); `photos[id]` = `{ hiRes, roomViews }` |
| `upload` | POST | yes | Blob client-upload token, see below |
| `publish` | POST | yes | `{ jobId?, action, product, files? }` becomes `admin-jobs/<jobId>/job.json`, `status.json` = `queued`, then the workflow starts; answers `{ ok, jobId }` |
| `status` | GET | yes | `{ ok, status }`: that job's `status.json` (`&jobId=<id>`) |

Errors are `{ ok: false, error: '<code>' }` (`not_signed_in` 401, `forbidden` 403, `rate_limited` 429, `validation_failed` 422 with `errors` per field in English and Indonesian, `server_error` 500 and so on). Nothing is cached, and no reply contains a stack trace or a setting.

**Sessions.** A signed cookie (`kaiu_session`, HS256 with `SESSION_SECRET`): HttpOnly, Secure (not on localhost), `SameSite=Strict`, 8 hours, never renewed. Every request re-checks the address against the current `ADMIN_EMAILS`, so removing someone locks them out at once. A Strict cookie is not sent on the navigation Google's redirect starts, so `/studio` itself loads without it; the page's first API call (`op=me`) carries it. Never make the `/studio` page depend on the cookie. Sign-in itself uses a 10-minute cookie (`kaiu_oauth`, `SameSite=Lax`) holding `state`, `nonce` and a PKCE verifier; the ID token is verified against Google's keys (issuer, audience, expiry, nonce, verified email).

**Uploads.** The browser sends the photo straight to Blob with `upload()` from `@vercel/blob/client` (`handleUploadUrl: '/api/admin?op=upload'`, `access: 'private'`). The server only accepts these paths, under a job folder `admin-uploads/<jobId>/` where `<jobId>` is a UUID the browser makes with `crypto.randomUUID()`: `swatch.<ext>`, `hires.<ext>`, `render-1.<ext>` to `render-12.<ext>`, with `<ext>` = `png`, `jpg`, `jpeg` or `webp`. Names are fixed so the browser cannot choose its own; they are what `files` in the publish request must say. Size caps (20, 30 and 40 MB) come from `src/uploadLimits.js`, the same limits the publish script uses. A job id is used once: after Publish the job's files cannot be replaced.

**Commit messages are public** (the repository is public), so `job.json` carries `requestedByName` (the Google display name, or `Staff` when there is none or it contains `@`) for the message, and the email only in `requestedBy`, which stays in the private Blob store.

Settings (all in `.env.example`; set them in Vercel for Production, and in `.env.local` to try it locally): `PUBLIC_SITE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ADMIN_EMAILS`, `SESSION_SECRET`, `BLOB_READ_WRITE_TOKEN`, `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_REPO`; optional `GITHUB_BRANCH`, `BLOB_ACCESS`, `ALLOWED_ORIGINS`. A missing one makes the request fail with `server_error`, and the function log says which.

**One-time setup**

1. **Blob store.** Vercel > the project > Storage > Create > Blob, access **Private**, connect it to the project. That creates `BLOB_READ_WRITE_TOKEN`; copy the same value to the GitHub secret of the same name (see the GitHub Action section).
2. **Google sign-in.** In [Google Cloud Console](https://console.cloud.google.com/) pick or create a project > APIs & Services > OAuth consent screen: User type External (Internal if the company uses Google Workspace), app name `KAIU Admin`, a support email. Publish the app ("In production"): it only asks for `openid`, `email` and `profile`, which need no Google review. (While it stays in "Testing", every staff address must be added as a test user.) Then Credentials > Create credentials > OAuth client ID > Web application. Leave "Authorized JavaScript origins" empty. Under **Authorized redirect URIs** add exactly `https://www.kaiuveneer.co.id/api/admin?op=callback` and, for local testing, `http://localhost:5173/api/admin?op=callback`. The apex `kaiuveneer.co.id` redirects to `www`, so staff must open `/studio` on `www`. Copy the client id and secret.
3. **GitHub App.** On GitHub, the `KAIU-Veneer` organisation > Settings > Developer settings > GitHub Apps > New GitHub App: name `KAIU Admin`, homepage the site, **untick Webhook > Active**, repository permissions **Contents: Read-only** and **Actions: Read and write** (nothing else; Metadata read is added automatically), "Only on this account". Create it, note the **App ID**, then "Generate a private key" (a `.pem` downloads). Then Install App > the organisation > "Only select repositories" > `kaiu`. The number at the end of the installation's address (`.../settings/installations/<number>`) is the installation id.
4. **Vercel environment variables** (Project Settings > Environment Variables, Production; mark the secrets Sensitive): `PUBLIC_SITE_URL=https://www.kaiuveneer.co.id`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ADMIN_EMAILS`, `SESSION_SECRET` (make it with the command in `.env.example`), `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID`, `GITHUB_APP_PRIVATE_KEY` (paste the whole `.pem`), `GITHUB_REPO=KAIU-Veneer/kaiu`. Redeploy so they take effect. If you set `ALLOWED_ORIGINS`, it must include `https://www.kaiuveneer.co.id`.

Preview deployments cannot sign in: Google only accepts the registered redirect addresses.

**Trying it.** `npm test` covers everything with Google, GitHub and Blob replaced. With the settings in `.env.local` and `npm run dev` running, `npm run admin:smoke` signs itself in with a locally minted cookie (so it skips Google), then checks that protected ops refuse an anonymous request, `me`, `products` and a real test upload to Blob. `npm run admin:smoke -- --publish` goes on to start the real workflow with a test veneer: set `GITHUB_BRANCH` to a test branch first. Google sign-in itself can only be tried by hand in a browser.

### The admin page (`/studio`)

The staff page in front of the admin API: sign in with Google, see every veneer (hidden ones too), add one, edit one (description, swatch, hi-res sheet, room views), hide, unhide or delete. It is in English and Indonesian (the ID / EN switch remembers the choice), and works on a phone.

- **Where the code is.** `src/studio/` and nothing else. The build writes `dist/studio/index.html` for it (`adminShell` in `scripts/lib/prerenderHtml.mjs`): a bare page with a marker, no Analytics and nothing for search engines. `src/main.jsx` loads the admin with a dynamic `import()` only when it sees the marker (the dev server checks the address instead), so it is its own chunk: a visitor to the public site never downloads it, and `tests/studio.test.mjs` fails if any public file imports it. `Studio.jsx` is the frame (language, who is signed in, the catalogue, the "you have been signed out" notice); `ProductList.jsx`, `ProductForm.jsx` (form, then preview, then progress) and `JobScreen.jsx` are the screens; `studioText.js` holds every word in both languages.
- **Not findable.** It is not linked, not in `sitemap.xml` or `robots.txt`, its HTML file has no content to index, and it carries `noindex` in the page and as an `X-Robots-Tag` header. This is tidiness, not protection: assume anyone can find the address. The protection is the sign-in.
- **`vercel.json`.** `/studio(/.*)?` has its own header rule: the same security headers as the site, with a Content-Security-Policy that also allows `blob:` images (photo previews) and `connect-src` to `https://vercel.com` and `https://*.blob.vercel-storage.com` (uploads). The site-wide rule excludes `/studio` with a negative lookahead (`/((?!studio(?:/|$)).*)`), so no two rules ever fight over one header. If the page cannot preview photos or upload, look here first.
- **Photos are checked in the browser** before anything is sent (type, size, pixels, 4:5 shape for room views), because the Blob upload hides the server's reason for a refusal. The limits come from `src/uploadLimits.js`, the same file the publish script uses. PNG and JPEG room views are made smaller in the browser (WebP) before upload; if that fails the original is sent.
- **What is kept in the browser.** `localStorage`: `kaiu-studio-lang`, `kaiu-studio-job` (the update in progress, 24 hours, no email, so a reload picks it up again), `kaiu-studio-draft` (the form, 12 hours, text only). Nothing is stored about who is signed in; the session cookie belongs to the server.
- **"Live" means committed.** The progress screen follows `status.json` from the workflow; `success` means the commit is on the branch. The website shows it after Vercel's next deploy (a minute or two). A job stuck in "processing" for 40 minutes, or "waiting" for 3 hours, is reported as lost with an offer to go back; nothing on the website is changed by a failed job.
- **Security.** What was attacked and what still needs trying on the live site: `docs/admin/security-tests.md`. Firewall rules to set up in the Vercel dashboard: `docs/admin/firewall.md`.
- **Trying it without Google, Blob or GitHub.** `npm test` covers the logic. To look at the page, run `npm run dev`, mint a session cookie with the same secret the API uses (the code is in `scripts/admin-smoke.mjs`), and set it in the browser; Google sign-in itself can only be tried by hand.

### Changing the room

Edit the room `.blend` (cameras, lighting, furniture), then run `npm run rooms:render`. It re-renders the passes and re-composites every veneer that has no hand render.

- The veneer wall needs its own material (`Material.001`, or `KAIU_Veneer`) with an Image Texture fed through a Mapping node. Sheet placement and scale come from that Mapping node.
- Every camera in the file becomes a view. Set their order on the site with `VIEW_ORDER` in `scripts/build-room-views.mjs`.
- The `.blend` is read from `ROOM_BLEND` (default: two folders above this repo) and Blender from `BLENDER` (default: the Blender 5.2 install path). Render passes go to `models-src/room-passes/`, which is git-ignored.

## Photographs on the page

Every photograph is stored once at full size and displayed through smaller
copies. A swatch original is about 2160px wide because that is what **Download
Hi-Res** hands over for a veneer with no separate hi-res sheet, and a project
photograph is 1600px so it still holds up opened large — but a card draws them
at two or three hundred pixels, so sending the original costs several times the
bytes it needs.

`npm run images` writes the narrow copies beside each original, in a folder
named for their width:

```
public/assets/image/w400/<NAME>.webp
public/assets/image/w800/<NAME>.webp
public/assets/projects/<project>/w800/<n>.webp
```

The pages never name those paths themselves. `src/imageSrc.js` builds the
`src` and `srcset` for each place a photograph appears, and the browser takes
the small copy on an ordinary screen and a larger one on a dense screen. So:

- **Adding a swatch or a project photograph.** Drop the full-size WebP in
  `public/assets/image/` or `public/assets/projects/<project>/`, run
  `npm run images`, and commit the originals together with the new `w400`/`w800`
  files. The command only touches what is new or changed.
- **Replacing one under a name that already exists.** Run `npm run images`
  again, and add a `?v=2` (then `?v=3`, ...) to that photograph's address: a
  swatch's `image` in `src/products.json`, a project photograph's `src` in
  `src/data.js`. Anyone who has already seen the old one is holding it in their
  browser cache for a day, and the query is what tells them to fetch yours.

## What a search engine sees

Every route is served the same `index.html`, so without help all 225 pages
would carry one title and one description. `src/useDocumentMeta.js` gives each
page its own, and the wording lives in two places:

- the fixed pages take theirs from `meta` in `src/LanguageContext.jsx`, in both
  languages;
- a veneer and a project take theirs from their own record in
  `src/products.json` and `src/data.js`,
  through the helpers in `src/siteMeta.js`.

The hook also writes the canonical link, which names the one address a page
should be known by. `SITE_URL` in `src/siteMeta.js` is that address, and it has
to stay as the host that answers rather than the one that redirects — the apex
`kaiuveneer.co.id` sends a 308 to `www.kaiuveneer.co.id`, so `www` is what
belongs there. Change it in that one file and the sitemap follows.

`npm run sitemap` writes `public/sitemap.xml` and `public/robots.txt`, and
`npm run build` runs it first so a deploy cannot ship a sitemap that disagrees
with the catalogue. Both files are generated but committed, so `npm run dev`
serves them and a change to either shows up in review.

The sitemap earns its place here more than on most sites: the collections page
shows four veneers and keeps the rest behind a **Show more** button, and a
crawler does not press buttons. Four of 216 veneers are reachable by following
links; the sitemap is what tells a search engine about the other 212.

Still to do, in the order worth doing it:

1. Verify the domain in Google Search Console and submit the sitemap. Until
   that is connected, nothing here can be measured.
2. A Google Business Profile for the Pluit studio.
3. Open Graph and Twitter tags, so a link shared on WhatsApp or Instagram
   carries a picture and a title.
4. `/id/` URLs and `hreflang`. The language switch is state on one address, so
   only one version of each page can be indexed.

## Notes

- Products list paginates with a "Show More" button, and can be filtered by collection or searched.
- Clicking any product or project card opens a detail page; use the back link to return.
- Site copy is bilingual (EN/ID) via `src/LanguageContext.jsx`, toggled by the pill in the header.
