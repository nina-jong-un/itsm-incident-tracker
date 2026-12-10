# Connecting the tracker to a real ServiceNow instance

This guide takes you from "the dashboard runs on generated sample data" to "the dashboard reads live incidents from my own ServiceNow instance". It takes about 30 minutes, and everything in it is free.

You'll do four things:

1. Get a free ServiceNow **Personal Developer Instance** (PDI).
2. Run one script in it that creates the team, the SLAs and about 220 incidents.
3. Give Vercel the instance name and a read-only user's password.
4. Check the live site.

If any step goes wrong, the site keeps working: it falls back to sample data and says why in the header.

---

## How it works (read this first, it's the interview answer)

```
Browser ──GET /api/incidents──▶ Vercel function ──REST Table API──▶ ServiceNow PDI
 (index.html)                  (api/incidents.js)  (Basic auth,      incident, task_sla,
                                reads env vars      read-only user)   sys_user_group,
        ◀────── JSON ───────────  shapes the data  ◀──────────────    sys_user_grmember
```

- **The page never talks to ServiceNow directly.** It calls `/api/incidents` on its own site. That URL is a small **serverless function** (`api/incidents.js`): code that Vercel runs on demand on its servers, with no server for you to manage.
- **The password lives only on the server**, in Vercel **environment variables**. The browser never sees it. If the password were in `index.html`, anyone could read it with "View source".
- **The integration user is read-only** (`snc_read_only` role) and API-only (it can't log in to the ServiceNow UI). This is the least access the tracker needs.
- **Vercel's CDN caches the answer for 5 minutes**, so 100 visitors make one ServiceNow call, not 100. That stands in for the "sync every 10 minutes" job in the PRD.
- **Sample data is the fallback.** Developer instances go to sleep when you don't use them. When that happens, the function reports it, and the page shows sample data with a note instead of breaking.

The function makes 5 kinds of Table API calls:

| # | Table | Why |
| --- | --- | --- |
| 1 | `sys_user_group` | Find the 3 assignment groups by name |
| 2 | `sys_user_grmember` | The roster: who counts as "us" for "Created by us" and the digest |
| 3 | `incident` | Open incidents where `assignment_group` is ours **or** `caller_id` / `opened_by` is on the roster |
| 4 | `incident` | Incidents opened or resolved in the last 8 weeks, for the trend chart |
| 5 | `task_sla` | Resolution SLA clocks: `planned_end_time`, `stage`, `has_breached`, `percentage` |

Time left = `planned_end_time` minus now. For a paused clock, time left is frozen, so it's read from `percentage` instead.

---

## Step 1: Get a Personal Developer Instance

1. Go to [developer.servicenow.com](https://developer.servicenow.com) and sign up (free).
2. Once logged in, click **Request Instance**. Pick the latest release.
3. Wait a few minutes. You'll see an instance URL like `https://dev123456.service-now.com` and an **admin** password. Save both.
4. Open the URL and log in as `admin`.

> **Keep it alive.** A PDI goes to sleep after a few hours without use, and ServiceNow reclaims instances with no login for 10 days (for instances older than 90 days). API calls from the tracker don't count as logins. Before an interview, log in to the instance once, so it's awake and the demo shows live data.

## Step 2: Load the team and sample incidents

1. In your instance, open the menu **All**, type **Scripts - Background**, and open **System Definition > Scripts - Background**.
2. Open [`servicenow/seed-pdi.js`](../servicenow/seed-pdi.js) from this repository, copy **all** of it, and paste it into the big text box.
3. Leave **in scope** as `global`. Click **Run script**.
4. It takes about a minute. The output ends with lines like this:

   ```
   *** Script: [tracker seed] Running SLA clocks on open incidents: 70 (expect about 70) ...
   *** Script: [tracker seed] DONE. Copy these into Vercel environment variables:
   *** Script: [tracker seed] SN_INSTANCE = dev123456
   *** Script: [tracker seed] SN_USER = tracker.integration
   *** Script: [tracker seed] SN_PASSWORD = aB3...#7a
   ```

5. **Copy those three values somewhere safe now.** The password is not shown again. (Running the script again makes a new password and fresh incidents.)

What the script created, so you can show it in the instance:

- **Groups:** `PRD-PO-Support`, `PRD-PM-Support`, `PRD-TECH-L2` with 3, 3 and 6 members, plus "other team" groups like Network Ops and IAM. (All > User Administration > Groups)
- **SLA definitions:** `Tracker P1 resolution (4h)` to `Tracker P4 resolution (10d)`. They use **Retroactive start** from **Opened**, so an incident opened 3 days ago gets an SLA clock that started 3 days ago. (All > Service Level Management > SLA Definitions)
- **Incidents:** about 70 open and 140 resolved, tagged with Correlation ID `incident-tracker-seed`. (All > Incident > All, filter on that)
- **User `tracker.integration`:** roles `itil` (read incidents) and `snc_read_only` (can't change anything), and "Web service access only" ticked.

Quick check in the instance: open **Incident > All**, add the filter **Assignment group is PRD-TECH-L2**, and open an incident. The **Task SLAs** tab at the bottom shows its clock.

## Step 3: Add the settings in Vercel

1. Go to [vercel.com](https://vercel.com), open the **itsm-incident-tracker** project.
2. **Settings > Environment Variables.** Add these three (Environment: tick Production, Preview and Development):

   | Name | Value |
   | --- | --- |
   | `SN_INSTANCE` | your instance name, e.g. `dev123456` |
   | `SN_USER` | `tracker.integration` |
   | `SN_PASSWORD` | the password the script printed |

   Optional, only if you used different group names: `SN_GROUP_PO`, `SN_GROUP_PM`, `SN_GROUP_TECH`.

3. Environment variables only apply to new deployments. Go to **Deployments**, open the **⋯** menu on the latest one and click **Redeploy**. (Or merge the pull request, which deploys anyway.)

> Never put these values in a file in the repo. The repo is public; Vercel's environment variables are not.

## Step 4: Check it

1. Open `https://itsm-incident-tracker.vercel.app/api/incidents`. You should see JSON starting with `{"source":"servicenow",...`. If you see `{"error":...}`, read the `message` and see the table below.
2. Open `https://itsm-incident-tracker.vercel.app/`. Under the title you should see a green **Live** badge and your instance name.
3. Click a row, then **Open in ServiceNow**: it opens that incident in your instance.
4. To show the sample data instead (for example if the instance is asleep in an interview), use `?data=sample` or click **view sample data** in the header.

## Troubleshooting

| What you see | Cause | Fix |
| --- | --- | --- |
| Header says "Sample data" with no reason | The environment variables are missing, or you didn't redeploy | Step 3 |
| "Developer instances go to sleep when unused" | The PDI is hibernating | Log in to the instance, wait until it's up, reload the site (cache may take 5 minutes) |
| "rejected the user name or password (401)" | Wrong password, or a typo in `SN_USER` | Re-run the seed script for a new password, update `SN_PASSWORD`, redeploy |
| "Assignment group ... was not found" | Seed script not run, or groups renamed | Run Step 2, or set `SN_GROUP_*` |
| Live, but every SLA says "No SLA" | SLA definitions didn't attach | Check the 4 `Tracker P#` SLA definitions are Active, then re-run the script |
| Live, but nothing is breached | Retroactive start is off, so every clock started at seed time | Open each `Tracker P#` SLA definition, tick **Retroactive start**, set **Set start to** = Opened, re-run the script |
| "Created by us" is empty, and the note mentions sys_user_grmember | The integration user can't read group members | Add the `user_admin` role to `tracker.integration` (still read-only thanks to `snc_read_only`) |

## Running it on your own computer

- **Just the page:** double-click `index.html`. It always uses sample data, because there is no `/api` on your disk.
- **Page plus API:** install [Node.js](https://nodejs.org) and the Vercel CLI (`npm i -g vercel`), then run `vercel link` once and `vercel env pull` to download the settings, then `vercel dev`. Open the address it prints.
- **Tests:** `node --test` runs the API mapping tests against a fake ServiceNow, no instance needed.
