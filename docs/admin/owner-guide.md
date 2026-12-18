# KAIU Studio: guide for the account owners

This guide is for the one or two people who **own the accounts** behind the KAIU website and its admin page (KAIU Studio). You do not need to be a programmer. Every task below is written as clicks and copy-and-paste.

It is written in English because the dashboards you will use (Vercel, GitHub, Google Cloud) are in English. Staff who only add or change veneers need the [staff guide](staff-guide.md) instead (Indonesian first, then English).

## Contents

1. [How it works, in one page](#1-how-it-works-in-one-page)
2. [The accounts, and who should own them](#2-the-accounts-and-who-should-own-them)
3. [Setting it all up the first time](#3-setting-it-all-up-the-first-time)
4. [Adding or removing a staff member](#4-adding-or-removing-a-staff-member)
5. [Every setting and secret, and how to change it](#5-every-setting-and-secret-and-how-to-change-it)
6. [If something goes wrong](#6-if-something-goes-wrong)
7. [What it costs](#7-what-it-costs)
8. [If you ever hire a developer](#8-if-you-ever-hire-a-developer)

Fill in this table and keep a copy somewhere safe (not in the repository, because the repository is public):

| | |
|---|---|
| Owner 1 (name, phone, email) | |
| Owner 2 (name, phone, email) | |
| Where the passwords are kept | |
| Domain registrar and who holds that login | |

## 1. How it works, in one page

1. A staff member opens **https://www.kaiuveneer.co.id/studio** and signs in with Google. Only Google email addresses listed in the setting `ADMIN_EMAILS` are let in.
2. They fill in a form and choose photos. The photos go straight to a private storage area called **Vercel Blob**.
3. When they press **Publish**, the server saves the request there and tells **GitHub** to run a program (a "GitHub Action" called *Publish product*).
4. That program checks everything again, converts the photos, updates the catalogue file `src/products.json`, tries a test build of the website, and only if all of that works saves **one commit** to the `main` branch of the repository `KAIU-Veneer/kaiu`.
5. **Vercel** sees the new commit on `main` and rebuilds the live website. A change shows on the site about 3 to 7 minutes after Publish.

Things worth knowing:

- **Nothing changes on the website if a step fails.** Failed publishes are safe.
- **Every change is a commit.** The repository's history is the full record of who changed what and when, and every change can be undone.
- **The repository is public.** Anyone can read it. That is why commit messages show only the staff member's **display name** (for example "Add Athens Honey Oak (by Siti)"), never an email address, and why secrets are never stored in it.
- The pieces that hold secrets are Vercel (settings), GitHub (one secret), Google Cloud and the GitHub App. Section 5 lists them all.
- The technical description is in the [README](../../README.md#publishing-from-the-admin-page-the-github-action) for a developer.

## 2. The accounts, and who should own them

KAIU Studio uses six accounts or services. **Make at least two people owners of each**, so that losing one person never locks the company out. Turn on **two-step verification** (a code on the phone) on the Google, GitHub and Vercel logins. Those accounts can change the website, so they matter more than anything else here.

| What | What it is for | Where | Who should own it |
|---|---|---|---|
| **GitHub organisation and repository** | Holds the website's files and the history of every change. Runs the publish program. | github.com, organisation `KAIU-Veneer`, repository `kaiu` | A company-owned GitHub account, with a second **Owner** added under the organisation's **People** page. Not a former developer's personal account. |
| **Vercel project and plan** | Builds and serves the website. Holds the settings (including the secrets) and the Blob store. | vercel.com | A company login, with a second **Owner** added under **Team Settings > Members**. Also holds the billing card. |
| **Google Cloud project with the OAuth client** | Makes "Sign in with Google" work. | console.cloud.google.com | A company Google account (not a personal one) that more than one person can open, and a second **Owner** under **IAM & Admin > IAM**. |
| **The GitHub App "KAIU Admin"** | Lets the server read the catalogue and start the publish program, without using anyone's personal login. | GitHub organisation > Settings > Developer settings > GitHub Apps | Belongs to the organisation, so the organisation's owners manage it. Check that at least two people are organisation owners. |
| **The Blob store** | Private storage for photos on their way in and for publish requests. | Vercel > the project > Storage | Part of the Vercel project, so the Vercel owners manage it. |
| **The domain registrar** | Where `kaiuveneer.co.id` is registered. Without it the website address stops working. | Wherever the domain was bought | A company login, with the renewal date in a shared calendar. |

The contact form uses one more thing, a Google Sheet with a small script behind it. It has nothing to do with KAIU Studio, but keep the Google account that owns it in the same safe place.

## 3. Setting it all up the first time

The accounts and services above must exist before the admin works. If someone already set them up, skip to [section 4](#4-adding-or-removing-a-staff-member); this section is also your checklist if something is ever rebuilt from scratch.

**The order matters.** Do the steps in this order:

1. Accounts, owners and two-step verification (section 2).
2. Create the Blob store.
3. Create the Google sign-in client.
4. Create the GitHub App.
5. Add the one GitHub secret.
6. Set the settings in Vercel.
7. Deploy.
8. Run the live tests.
9. Set up the firewall.

### Step 2. The Blob store

1. In Vercel, open the KAIU project, then **Storage** > **Create** > **Blob**.
2. Choose access **Private**, give it any name, and **connect it to the project** (Production at least).
3. Vercel now adds a setting called `BLOB_READ_WRITE_TOKEN` to the project. You need the same value in step 5.

### Step 3. Google sign-in

1. Open [Google Cloud Console](https://console.cloud.google.com/) with the company Google account. Create a project (or choose one), for example "KAIU".
2. **APIs & Services > OAuth consent screen**: User type **External** (Internal if the company uses Google Workspace). App name `KAIU Admin`, add a support email. Then **publish the app** ("In production"). It only asks for the basic `openid`, `email` and `profile`, which need no Google review. (If it stays in "Testing", every staff address must be added as a test user, and the sign-in stops working for others.)
3. **APIs & Services > Credentials > Create credentials > OAuth client ID > Web application.**
4. Leave **Authorized JavaScript origins** empty.
5. Under **Authorized redirect URIs**, add exactly this, character for character:

   ```
   https://www.kaiuveneer.co.id/api/admin?op=callback
   ```

   For trying things on a developer's own computer you may also add `http://localhost:5173/api/admin?op=callback`. Staff do not need it.
6. Create it. Copy the **Client ID** and the **Client secret** (you need them in step 6).

Why `www`: the plain address `kaiuveneer.co.id` sends visitors on to `www.kaiuveneer.co.id`, and Google is only told about the `www` address. So **staff must always open `https://www.kaiuveneer.co.id/studio`**. Tell them so.

### Step 4. The GitHub App

1. On GitHub open the `KAIU-Veneer` organisation > **Settings** > **Developer settings** > **GitHub Apps** > **New GitHub App**.
2. Name `KAIU Admin`. Homepage: the website address.
3. Under Webhook, **untick "Active"**.
4. Under **Repository permissions** set **Contents: Read-only** and **Actions: Read and write**. Nothing else. (Metadata: Read-only is added by itself.)
5. "Where can this GitHub App be installed?": **Only on this account**.
6. Create the app. Note the **App ID** shown at the top of its page.
7. On the same page, under **Private keys**, press **Generate a private key**. A `.pem` file downloads. Keep it safe: it is a password.
8. Left menu **Install App** > the `KAIU-Veneer` organisation > **Install** > **Only select repositories** > `kaiu`.
9. After installing, look at the address in your browser: it ends in `/settings/installations/<number>`. That number is the **installation ID**.

### Step 5. The GitHub secret

In the repository on GitHub: **Settings > Secrets and variables > Actions > New repository secret**. Name `BLOB_READ_WRITE_TOKEN`, value: the same token Vercel made in step 2 (Vercel > Storage > the Blob store > the `.env.local` tab shows it).

Optional second secret `VERCEL_DEPLOY_HOOK`: see [section 5](#5-every-setting-and-secret-and-how-to-change-it).

Also check **Settings > Actions > General > Workflow permissions**: it must be **Read and write permissions**, otherwise the publish program cannot save its commit.

### Step 6. The settings in Vercel

Vercel > the project > **Settings > Environment Variables**. Add each setting from the table in [section 5](#5-every-setting-and-secret-and-how-to-change-it) for the **Production** environment. Mark the secret ones **Sensitive**. For `SESSION_SECRET`, see the instructions in [`.env.example`](../../.env.example) or [section 5](#5-every-setting-and-secret-and-how-to-change-it).

### Step 7. Deploy

New settings only reach a website when it is **deployed again**. Do the [redeploy steps](#part-b-redeploy) below.

### Step 8. Run the live tests

Before staff rely on the admin, someone must run the **eight "Needs live test" checks** in [security-tests.md](security-tests.md#needs-live-test). They show things that could not be tried without the real accounts: the security headers, that sign-in works and refuses strangers, that uploads are limited, that a real publish works from start to finish, and that logs hold no secrets. A developer or a technical friend can do this in an hour. **Do these before the firewall (step 9)**, because the firewall would get in the way of one of them.

If a test fails, the document says what to change.

### Step 9. Set up the firewall

Follow [firewall.md](firewall.md). It takes about 15 minutes in the Vercel website and adds a speed limit on the admin's server and a "are you a real browser" check on the admin page.

### Last check

Ask one staff member to sign in on `https://www.kaiuveneer.co.id/studio`, add a test veneer, and watch it go live. Then delete (or hide) it.

## 4. Adding or removing a staff member

Who may sign in is decided by one setting in Vercel: **`ADMIN_EMAILS`**. It is a list of Google email addresses separated by commas, for example:

```
siti@example.com,budi@example.com
```

Capital letters do not matter and spaces around the commas are ignored. The address must be the Google account the person will sign in with (a Gmail address, or a company address that is a Google account).

> **Important: the change only takes effect after a redeploy.** Vercel gives new settings only to a website that is deployed again. If you edit `ADMIN_EMAILS` and do nothing more, nothing changes. Do **both** parts below.

### Part A. Edit the list

1. Open [vercel.com](https://vercel.com) and sign in. Open the KAIU project.
2. Click **Settings** (top bar), then **Environment Variables** (left menu).
3. Find **`ADMIN_EMAILS`**. Click the **⋯** (three dots) at the right of its row and choose **Edit**.
4. In the value box:
   - to **add** someone, put a comma after the last address and type the new one;
   - to **remove** someone, delete their address and its comma.
   Keep at least one address in it. (An empty list locks everybody out.)
5. Make sure **Production** is ticked, then press **Save**. If Vercel offers a **Redeploy** button in a message at the bottom of the screen, you may use it and skip Part B.

### Part B. Redeploy

1. Click **Deployments** (top bar of the project).
2. Find the **top row marked "Production"** (the newest one that says **Ready**). Do not pick one marked "Preview".
3. At the right end of that row click the **⋯** (three dots) and choose **Redeploy**.
4. A box opens. Leave the options as they are and press **Redeploy**.
5. Wait. The row changes to **Building**, then **Ready**. This takes about 1 to 3 minutes.

### Part C. Check it

- **For a new person:** ask them to open `https://www.kaiuveneer.co.id/studio` and sign in. They should see the list of veneers.
- **For a removed person:** their next click in KAIU Studio signs them out and they cannot sign in again. Access is checked on **every request**, so no one needs to wait for their 8-hour session to expire.

If someone must be locked out **at once** (for example, they left on bad terms) do Parts A and B straight away. If you are worried a login was stolen, also change `SESSION_SECRET` (section 5) before redeploying. That signs **everybody** out, who then sign in again.

Also tell the person you removed that they no longer have access, and remove them from the GitHub organisation and Vercel team if they were members.

## 5. Every setting and secret, and how to change it

There are two places for secrets:

- **Vercel**: project **Settings > Environment Variables**. This is what the admin's server reads.
- **GitHub**: repository **Settings > Secrets and variables > Actions**. This is what the publish program reads.

After **any** change to a Vercel setting, [redeploy](#part-b-redeploy). Never paste a secret in an email, a chat, an issue or the repository. The repository is public.

| Name | Where | What it is | Secret? |
|---|---|---|---|
| `PUBLIC_SITE_URL` | Vercel | The website address, `https://www.kaiuveneer.co.id`, no slash at the end. Used to build the Google sign-in return address. | No |
| `GOOGLE_CLIENT_ID` | Vercel | Identifies your Google sign-in client. | No, but keep tidy |
| `GOOGLE_CLIENT_SECRET` | Vercel | The password for that client. | **Yes** |
| `ADMIN_EMAILS` | Vercel | The list of staff emails ([section 4](#4-adding-or-removing-a-staff-member)). | Private |
| `SESSION_SECRET` | Vercel | Signs the "you are signed in" cookie. At least 32 random characters. | **Yes** |
| `BLOB_READ_WRITE_TOKEN` | Vercel **and** GitHub (same value in both) | The key to the Blob store. | **Yes** |
| `GITHUB_APP_ID` | Vercel | The number of the GitHub App. | No |
| `GITHUB_APP_INSTALLATION_ID` | Vercel | The number of the App's installation on the repository. | No |
| `GITHUB_APP_PRIVATE_KEY` | Vercel | The App's `.pem` key, pasted whole. | **Yes** |
| `GITHUB_REPO` | Vercel | `KAIU-Veneer/kaiu` | No |
| `GITHUB_BRANCH` | Vercel (optional) | The branch to publish to. Leave unset for `main`. | No |
| `BLOB_ACCESS` | Vercel (optional) | Only if the Blob store was created public. Leave unset. | No |
| `ALLOWED_ORIGINS` | Vercel (optional) | If set, it must include `https://www.kaiuveneer.co.id`. Leave unset. | No |
| `CONTACT_SHEET_ENDPOINT` | Vercel | For the contact form, not for KAIU Studio. | Private |
| `VERCEL_DEPLOY_HOOK` | GitHub (optional) | A web address that makes Vercel deploy. Only needed if Vercel ever stops deploying the publish program's commits (it deploys them today, because the repository is public). | **Yes** |

The publish program also uses GitHub's own built-in key for saving its commit; there is nothing for you to store.

### How to change each secret ("rotating")

Change a secret when someone who knew it leaves, when you think it leaked, or once a year as housekeeping. For each, the safe order is: **make the new one, put it in, redeploy, test, then remove the old one**. Then try signing in and publishing something small.

**`SESSION_SECRET`** (rotating it signs everybody out)

1. Make a new random value. Easiest: use a password manager's generator for **64 characters**. Or, if a developer has Node installed: `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"`.
2. Vercel > Settings > Environment Variables > `SESSION_SECRET` > ⋯ > Edit > paste > Save.
3. [Redeploy](#part-b-redeploy).
4. Everyone is signed out and simply signs in again. This is also the way to **end all sessions at once**.

**`GOOGLE_CLIENT_SECRET`**

1. Google Cloud Console > **APIs & Services > Credentials** > click the OAuth client.
2. Under **Client secrets** press **Add secret**. Copy the new value.
3. Vercel: edit `GOOGLE_CLIENT_SECRET`, paste, Save, [redeploy](#part-b-redeploy).
4. Test signing in. Then go back to Google and **Disable** (and later delete) the old secret.

**`GITHUB_APP_PRIVATE_KEY`**

1. GitHub > organisation > **Settings > Developer settings > GitHub Apps** > **Edit** next to *KAIU Admin*.
2. Under **Private keys** press **Generate a private key**. A new `.pem` file downloads.
3. Open it in a plain text editor (Notepad), copy **everything** including the `BEGIN` and `END` lines.
4. Vercel: edit `GITHUB_APP_PRIVATE_KEY`, paste, Save, [redeploy](#part-b-redeploy).
5. Publish a small test change. When it works, return to the GitHub App page and **Delete** the old key. Delete the downloaded `.pem` file from your computer once the value is saved in your password manager.

**`BLOB_READ_WRITE_TOKEN`** (two places, same value)

1. Vercel > the project > **Storage** > the Blob store. Look for the token settings (the exact button, "Rotate" or "Regenerate", may be named differently as Vercel changes its screens). Make a new read-write token. If Vercel updates the project setting by itself, check that it did.
2. Copy the new value into the GitHub secret `BLOB_READ_WRITE_TOKEN` (repository > Settings > Secrets and variables > Actions > click it > Update secret).
3. [Redeploy](#part-b-redeploy).
4. Publish a small test change.

If the two copies ever differ, uploads work but publishing fails in the Actions tab (see section 6).

**`VERCEL_DEPLOY_HOOK`:** Vercel > Settings > Git > Deploy Hooks: delete the old hook, create a new one for `main`, and put the new address in the GitHub secret.

## 6. If something goes wrong

Start with the simplest question: **is the website itself broken, or did one publish just not work?**

### A publish failed ("This did not work")

Nothing on the website changed, so there is no damage. The staff guide tells staff what each message means. Most are fixed by exporting the photo again. If the same message keeps coming back for something that looks fine, look at the log (below).

### Publishing keeps failing, or stays stuck on "Processing"

Look in this order:

1. **The Actions tab.** On GitHub open the `kaiu` repository, click **Actions**, then **Publish product** in the left list. The newest runs are at the top.
   - A **red cross** means it failed. Click the run, then click the red step. The log names the problem, in plain words. It never shows secrets.
   - A **yellow dot** means it is still running or waiting in line (jobs run one at a time). Wait; a run may take up to a few minutes.
   - **No run at all** after someone pressed Publish: the GitHub App key may be wrong or expired (see "An expired or wrong key" below), or GitHub is down ([githubstatus.com](https://www.githubstatus.com/)).
   - To **retry** a failed run, open it and press **Re-run failed jobs** (top right). Staff can also simply press Publish again.
2. **Is Actions switched on?** GitHub switches off scheduled jobs after 60 days with no activity in a repository. If the daily clean-up job (*Clean up admin uploads*) shows a banner saying it is disabled, open it in the Actions tab and press **Enable workflow**. Publishing is not affected, but old uploads would pile up.
3. **The Blob store being full.** In Vercel > Storage > the Blob store, look at the usage. Uploads and publish records are deleted automatically (uploads after a finished publish or after 24 hours, records after 30 days), so the store should stay almost empty. If it shows a lot of data, or Vercel reports a limit reached, uploading fails with "could not be uploaded". Delete old files in that store or move to a higher plan.
4. **An expired or wrong key.** Keys do not expire by themselves, but they stop working when someone deletes or regenerates them, or when the two copies of the Blob token differ.
   - Staff see "GitHub is not answering" or a server error at the moment of pressing Publish: check `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID` and `GITHUB_APP_PRIVATE_KEY` in Vercel. Make sure the App is still installed on the repository (organisation Settings > GitHub Apps > Installed).
   - The run starts but fails in its first steps: check the GitHub secret `BLOB_READ_WRITE_TOKEN` matches the Vercel one.
   - The run fails at the very end ("Commit and push"): check Settings > Actions > General > Workflow permissions is **Read and write**, and that nobody added a rule on `main` that blocks the publish program (Settings > Branches or Rules).
5. **Vercel did not rebuild.** The publish run shows green, but the website is unchanged after 10 minutes: look at Vercel > Deployments. A **Failed** row shows the build error. A developer is needed for that. As a fallback, press **Redeploy** on the newest Production row.

### The website shows something wrong (a bad photo, wrong text)

Fix it the way you made it. This is the **safest and fastest**:

- Open KAIU Studio, **Edit** the veneer, correct the text or photo, and Publish; or
- **Hide** the veneer until it is sorted out.

### Undoing a publish

There are two ways. Use the first one only for an emergency. Both are safe.

**1. Vercel Instant Rollback: an emergency brake for the live website**

Use it when the website itself looks broken and you need the old version back within seconds. (This should be very rare: the publish program does a test build before saving, so a change that would break the site is refused.)

1. Vercel > the project > **Overview**. In the **Production Deployment** box press **Instant Rollback**.
2. Choose the earlier deployment you want (the one from before the problem; the list shows each change's description and time) and press **Continue**, then **Confirm Rollback**.
3. The website goes back immediately.

> **Warning.** After a rollback, Vercel **stops putting new changes live automatically**. Staff will see "Live" in KAIU Studio, but the website will not change, until you tell Vercel to go back to normal. On the project's **Overview** page press **Manage** in the Production Deployment box, choose the newest deployment and press **Confirm** (Vercel calls this undoing a rollback). Also, a rollback does **not** remove the bad change from the repository: the next deploy would bring it back. So after an emergency rollback, always do the second step.
> Vercel's own guide: <https://vercel.com/docs/instant-rollback>.

**2. Revert the change in the repository: the permanent undo**

Every publish is one commit with a title like "Add Athens Honey Oak (by Siti)", made by **KAIU Admin**. Undoing it means making a new commit that cancels it.

- *GitHub's website has no "Revert" button for these commits* (the button exists only for merged pull requests, and the publish program saves straight to `main`). So the permanent undo takes one of these:
  - **A developer** runs `git revert <commit>` and pushes. This is a one-minute job for anyone who knows git.
  - **GitHub Desktop** (free app, no command line): clone the repository, open the **History** tab, right-click the commit, choose **Revert Changes in Commit**, then press **Push origin**. Vercel redeploys. Only do this if you are comfortable with it.
  - **For a text mistake only:** on GitHub open `src/products.json`, click the pencil (**Edit**), correct the text of that veneer, and **Commit changes**. Do not edit anything else by hand.
- To **find** the commit: repository > **Commits** (or the history of `src/products.json`). Each commit lists the files it changed.
- **A deleted veneer** can be brought back this way: its commit holds the old catalogue entry and the photos.

### The command-line fallback (for a developer)

If KAIU Studio or the GitHub Action is down for good, a developer can do exactly what the admin does, by hand, on their own computer:

```powershell
node scripts/publish-product.mjs "C:/path/to/job-folder" --dry-run
node scripts/publish-product.mjs "C:/path/to/job-folder"
```

The job folder holds a `job.json` (add, change, hide or delete) and the photos. The `--dry-run` form checks everything and changes nothing. Afterwards the developer checks the result with `npm run dev` and commits and pushes; Vercel deploys. The full steps are in the README: [Publishing a veneer from the command line](../../README.md#publishing-a-veneer-from-the-command-line-the-manual-fallback).

### Other emergencies

- **A staff login may be stolen:** remove that address ([section 4](#4-adding-or-removing-a-staff-member)), change `SESSION_SECRET` ([section 5](#5-every-setting-and-secret-and-how-to-change-it)), redeploy, and change that person's Google password.
- **A secret may have leaked** (for example, it was pasted in a chat or committed): rotate it now ([section 5](#5-every-setting-and-secret-and-how-to-change-it)). A leaked GitHub App key or Blob token should be treated as urgent.
- **Someone is hammering the admin** (strange traffic spike, a warning from Vercel): use Attack Mode, as explained in [firewall.md](firewall.md#attack-mode-formerly-attack-challenge-mode).
- **Sign-in suddenly fails for everyone** with "not set up correctly": a setting in Vercel was deleted or changed. Compare with the table in section 5, then redeploy. The Vercel function log names the missing setting (Vercel > project > Logs).

## 7. What it costs

Prices change, so this guide gives the shape, not figures. Check the current prices at the links.

| Service | What to expect |
|---|---|
| **Vercel** ([pricing](https://vercel.com/pricing)) | The website itself already costs whatever plan it is on. Each publish makes one extra deployment (one extra website build). The free *Hobby* plan is meant for non-commercial use, so a company site should be on **Pro** (paid, per team member). Check this with the person who set up the account. On Pro, the firewall's rate limiting is charged by use; Vercel shows the price the first time you add that rule. |
| **Vercel Blob** ([pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing)) | Charged by amount stored and amount transferred. Here it holds photos only for minutes to hours (deleted after publishing or after 24 hours) and small publish records for 30 days. Expect very small or zero charges. A large number of big uploads in a month is the only thing that moves it. |
| **GitHub** ([pricing](https://github.com/pricing)) | The repository is public, and **GitHub Actions minutes are free for public repositories**, so publishing costs nothing. A free GitHub organisation is enough. If the repository is ever made **private**, Actions minutes become limited by the plan (each publish takes a few minutes), and two things then need attention: the optional `VERCEL_DEPLOY_HOOK` secret (Vercel blocks commits it does not recognise on private repositories) and the free plan's minutes. |
| **Google Cloud** | Free for this use: sign-in only needs the OAuth client. |
| **Domain** | Yearly renewal at the registrar. |

Check the **Usage** pages in Vercel and GitHub (Settings > Billing) every few months. A sudden jump with no reason is a reason to look at the firewall's traffic ([firewall.md](firewall.md#check-once-a-month)).

## 8. If you ever hire a developer

Give them:

- Access to the GitHub repository `KAIU-Veneer/kaiu` and the Vercel project (and, for setup work only, Google Cloud). Remove their access when the work ends.
- The [README](../../README.md): it explains how the website is built, every build script, and these sections written for developers: [The admin API](../../README.md#the-admin-api-sign-in-uploads-publishing), [The admin page](../../README.md#the-admin-page-studio), [Publishing from the admin page](../../README.md#publishing-from-the-admin-page-the-github-action), and the [command-line fallback](../../README.md#publishing-a-veneer-from-the-command-line-the-manual-fallback).
- [security-tests.md](security-tests.md), the record of what was attacked and what still needs a live test, and [firewall.md](firewall.md).
- This guide and the [staff guide](staff-guide.md), so they know what the people using it expect.
- The original build notes for KAIU Studio, if you have them. They were kept by the original developer in a folder called `admin-build`, and are not stored in the repository. The README and the comments at the top of every file hold what a developer needs; the git history shows each step of the build.

Good to know for a developer:

- Every word in KAIU Studio, in both languages, is in `src/studio/studioText.js`.
- The rules each veneer must follow are in `src/productSchema.js`, and the photo limits are in `src/uploadLimits.js`.
- The things KAIU Studio cannot do (new room renders in Blender, projects, page text, new collections) are listed at the end of the [staff guide](staff-guide.md#10-what-kaiu-studio-cannot-do). Those are developer jobs.
- Tests run with `npm test`. The security checks are described in [security-tests.md](security-tests.md#running-the-checks-again).
