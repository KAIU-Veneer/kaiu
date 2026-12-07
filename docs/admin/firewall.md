# Vercel firewall for the admin

The firewall is set in the Vercel website, not in the code, so someone has to do this once. It takes about 15 minutes. Checked against Vercel's documentation on 2026-12-07; if a button has moved, see <https://vercel.com/docs/vercel-firewall>.

You need a Vercel login that can change the project (team member, project administrator or Security role).

Do the live tests in [security-tests.md](security-tests.md) first: rule 1 would interfere with one of them.

## Which plan is the project on?

Look under the team's **Settings > Billing**.

| | Hobby (free) | Pro | Enterprise |
|---|---|---|---|
| Custom rules (in total) | 3 | 40 | 250 |
| Of which rate-limit rules | 1 | 40 | 250 |
| "Block for 10 minutes" after the limit | No | Yes | Yes |
| Attack Mode | Yes | Yes | Yes |

Both rules below fit on every plan. On Pro, rate limiting is charged by use; Vercel shows the price the first time you add such a rule. (Vercel's Hobby plan is meant for non-commercial use, so check that a company website should be on it.)

## Rule 1: limit requests to the admin's server

1. Open the project in Vercel and choose **Firewall** in the sidebar.
2. Click **⋯ > Configure**, then **Add New… > Rule** (some screens say **+ New Rule**).
3. Name: `Limit admin API`.
4. **If**: Request Path, **Starts with**, `/api/admin`.
5. **Then**: **Rate Limit**. The first time, a pricing box appears; click **Continue**.
6. Set:
   - Algorithm: **Fixed Window**
   - **Time Window**: 60 seconds
   - **Request Limit**: 120
   - Counting key: **IP**
   - Action when over the limit: **Log** for now
7. **Save Rule**, then **Review Changes**, then **Publish**. It applies at once; no redeploy.
8. After a few days of normal work, open the rule's traffic. If staff never come near the limit, edit the rule: change the action to **Deny** and, on Pro or Enterprise, choose **Add Persistent Action > 10 minutes**.

**Why 120 and not 60.** Staff in one office share one address. While an update is being published, each open admin page asks for progress every 5 seconds (12 a minute), and adding a veneer with many photos asks once per photo (up to 14). Three people working at once can pass 60.

**On Hobby** there is no 10-minute block: choose the default action (answer "429 Too Many Requests") or **Deny**. The limit still applies each minute.

**If rate limiting is not offered at all** on your plan, you are not unprotected: only people on `ADMIN_EMAILS` can change anything, and the server has its own simpler limiter. During an attack, use Attack Mode (below), or add a custom rule that **Challenges** or **Denies** the addresses doing it.

**Do not put a Challenge on `/api/admin`.** The admin page calls it in the background and cannot answer a challenge, so it would stop working.

## Rule 2: check visitors to the admin page

A challenge makes the browser prove it is a real browser before the page loads. A person sees "Vercel Security Checkpoint" for a moment, then nothing more for an hour. Scripts and scanners are stopped.

1. **Firewall > ⋯ > Configure > Add New… > Rule**.
2. Name: `Challenge studio`.
3. **If**: Request Path, **Starts with**, `/studio`.
4. **Then**: **Challenge**.
5. **Save Rule > Review Changes > Publish**.
6. Open `/studio` in a private window: the checkpoint appears briefly, then the sign-in page. Sign in and add or edit something to be sure everything still works.

The browser needs JavaScript, which the admin needs anyway.

## Attack Mode (formerly "Attack Challenge Mode")

This challenges **every** visitor to the **whole** website. Turn it on only while an attack is happening:

- the site is slow or down and the Firewall traffic graph shows a sudden flood;
- Vercel warns you of an attack, or usage and cost jump with no reason;
- many automated attempts on `/api/admin` that rule 1 does not stop (for example from many addresses).

Turn on: **Firewall > ⋯ > Enable Attack Mode > Enable for 1 Hour** (6 and 24 hours are also offered). Turn off: **⋯ > Disable Attack Mode**.

It is free on all plans, and Vercel does not bill the requests or data transfer of traffic it blocks or challenges. Known search engines are still let through. Real visitors see the checkpoint once; unusual automated tools (and `npm run admin:smoke`) are blocked while it is on.

## If a rule breaks something

**Firewall > ⋯ > View Audit Log > Restore** goes back to an earlier set of rules. Or edit the rule and switch it off, then Publish.

## Check once a month

Open **Firewall** and look at the traffic: sudden spikes, and whether either rule is blocking your own staff.
