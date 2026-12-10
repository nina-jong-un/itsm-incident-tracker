# How this project was built and deployed

A step-by-step walkthrough of how this project went from an idea to a live link. It's written so you can redo it yourself and explain it in an interview.

The short version: **PRD first, then a single-file HTML prototype with generated sample data, then GitHub for the code and Vercel for hosting, then a serverless function that feeds it live data from a ServiceNow developer instance.**

---

## Part 1: Product thinking (the PRD)

The prototype came second. Writing the PRD first decided what the prototype had to show.

1. **Start from the pain, not the features.** The 6 requested features were turned into 4 problems: no combined view, incidents raised by us get lost, breaches found too late, missing assignee and caller context. Every feature then traces back to a problem.
2. **Name the personas.** PM, PO, Tech lead, engineer and Head of Product each use the tracker differently (daily triage vs. a weekly glance). This decided the default view (Overall) and why the digest exists at all.
3. **Write user journeys.** One concrete story per persona ("Lena opens the Tech view, spots an unassigned P1 with 3 hours left..."). Journeys are what you click through in a demo.
4. **Turn features into requirements with acceptance criteria.** For example, FR-6: "counts across sub-groups sum to Overall". A requirement you can't test is a wish.
5. **Map everything to real ServiceNow fields.** This is the FDE part. "Who is it assigned to" becomes `incident.assigned_to`, and "time left before breach" becomes `task_sla.planned_end_time - now`. It shows you know how the platform actually stores data.
6. **Make the tricky definitions explicit.** What "at risk" means (less than 25% of SLA left), what happens to paused SLAs, and how sorting works (`breached first, then time left, then priority`).
7. **Close with metrics, scope, risks and open questions.** North-star metric: SLA breach rate. Out of scope: editing tickets (stays read-only).

**Interview line:** *"I designed the data model against ServiceNow's `incident` and `task_sla` tables before building any UI, so the prototype only shows things the real API can supply."*

---

## Part 2: Building the prototype

### Step 1: Choose the simplest tech that works

| Choice | Why |
| --- | --- |
| **One `index.html` file** (HTML + CSS + JavaScript, no framework) | No build step, no dependencies. It opens by double-clicking and deploys anywhere. For a clickable prototype, React would add setup without adding value. |
| **Generated sample data in the page** | Real ServiceNow data is confidential. Generating fake data in code means realistic volume without any real tickets. |
| **Hand-drawn charts** (HTML bars + one SVG line chart) | No chart library to load. Full control over the look. |
| **Google Fonts** (Outfit + Inter) | The one external dependency, for a polished look. |

**Interview line:** *"It's a prototype, so I optimised for speed of iteration and zero setup over production architecture. The PRD describes the production architecture separately."*

### Step 2: Structure the page

The file has three parts:

1. **`<style>`**: all the CSS. Colours are CSS variables (`--br` for breached red, `--rk` for at-risk orange, `--ok` for on-track blue), so changing the palette or supporting dark mode means changing one line each.
2. **`<body>` HTML skeleton**: header band (title, tabs, scope toggle, KPI tiles), a 2×2 chart grid, the queue table, a hidden digest view, and a side drawer for incident details. These are mostly empty containers with ids, such as `<div id="kpis">`.
3. **`<script>`**: generates the data, then fills those containers.

### Step 3: Generate believable mock data

Look for `const INC=[]` in the script.

- **A seeded random number generator** (`seed*16807 % 2147483647`). It gives "random" numbers that are the **same on every load**, so the demo never changes between screenshots and interviews.
- **A fixed "now"**: `Thu 10 Dec 2026, 09:00`. SLA countdowns are computed against it, so they don't drift.
- **A roster per sub-group**: 3 PO, 3 PM, 6 Tech people, each tied to an assignment group (`PRD-PO-Support`, `PRD-PM-Support`, `PRD-TECH-L2`).
- **Realistic ticket titles per group**: PO gets functional issues ("Wrong VAT on invoice PDF"), Tech gets system issues ("Kafka consumer lag").
- **Priority weights per group**: Tech gets more P1s and P2s than PO.
- **SLA targets by priority**: P1 4h, P2 1 day, P3 5 days, P4 10 days. Each ticket gets a random "fraction of SLA used". Above 1.0 means breached.
- **16 "raised by us" tickets** owned by other teams (Network Ops, IAM, and so on), to feed the "Created by us" toggle.

Each incident object mirrors ServiceNow fields: `ag` (assignment_group), `to` (assigned_to), `caller` (caller_id), `by` (opened_by), `left` (hours until `planned_end_time`).

### Step 4: Business logic in small functions

| Function | What it does |
| --- | --- |
| `STATUS(i)` | Breached if time left < 0, Paused if On Hold, At risk if under 25% of the SLA left, otherwise On track |
| `scoped()` | Applies the two filters that drive everything: **tab** (Overall/PO/PM/Tech) and **scope** (assigned to us = by `assignment_group`; created by us = caller or opener is in the roster) |
| `slaKey(i)` | The sort key. Most negative (most overdue) first; "no SLA" last |
| `leftTxt(i)` | Turns hours into "Breached 3h ago", "2d 4h left" or "52m (paused)" |

### Step 5: One `render()` that redraws everything

When you click a tab or the toggle, the page doesn't patch individual widgets. It calls `render()`, which recomputes the filtered list and redraws the tiles, headline, charts and table from it. That's why every chart always agrees with the table (requirement FR-6).

- **Headline**: written from the data ("3 incidents have breached and 15 more breach within 24 hours...").
- **SLA health bar**: a row of coloured `div`s whose widths are proportional to counts.
- **Load chart**: in Overall it groups by sub-group. Inside a sub-group it groups by assignee, which is the view a lead uses to rebalance work.
- **Trend chart**: an SVG drawn at the panel's actual pixel size, redrawn on resize (`ResizeObserver`).
- **Table**: built as an HTML string. Clicking a column header flips the sort. Clicking a row opens the detail drawer with the raw ServiceNow field names.

### Step 6: Navigation with the URL hash

`#overall`, `#po`, `#pm`, `#tech` and `#digest` are views. Changing the hash triggers `route()`. This means every view has its own shareable link, and the browser back button works without a framework.

### Step 7: The weekly digest preview

The `#digest` view renders what the Monday email would look like: the subject line (with live counts), a greeting, a "Yours" callout, a summary by sub-group, the main table sorted by SLA time left, and "raised by us, owned elsewhere". The **Preview as** dropdown re-renders it for any team member and highlights their own rows. That's the personalisation requirement (FR-5.1). In production, the same HTML would be sent by a scheduled job.

### Step 8: Test it

- Opened the page in a headless browser (Playwright) at laptop, tablet and phone widths. Took screenshots and checked the console for errors.
- Fixed what the screenshots showed: SLA durations were too short to look realistic, an axis label was clipped, and the legend wrapped badly.
- Those screenshots became the images in the README.

---

## Part 3: Deploying it

### Step 1: Put the files in a sensible layout

```
index.html            <- the prototype (at the root, so hosts serve it as the home page)
README.md             <- the case study recruiters read first
docs/PRD.md           <- full product spec
docs/HOW_IT_WAS_BUILT.md
docs/images/*.png     <- screenshots and the architecture diagram
```

### Step 2: Create the GitHub repository

You created an empty repo on github.com named `itsm-incident-tracker`. Claude was then given access through the Claude GitHub app.

### Step 3: Commit and push

These are the git commands used, which you can reuse for any project:

```bash
git clone https://github.com/<you>/itsm-incident-tracker   # download the empty repo
cd itsm-incident-tracker
# copy index.html, README.md and docs/ into this folder
git checkout -b main                 # create the main branch
git add -A                           # stage every file
git commit -m "Add incident tracker PRD, prototype and case study"
git push -u origin main              # upload to GitHub
```

A **commit** is a saved snapshot of the files. A **push** uploads your snapshots to GitHub.

### Step 4: Deploy on Vercel

1. vercel.com → sign in with GitHub → **Add New → Project** → import `itsm-incident-tracker`.
2. Vercel sees there is no framework or build command, so it serves `index.html` as a static site.
3. Click **Deploy**. Within seconds you get `itsm-incident-tracker.vercel.app`.

**The best part:** Vercel watches the repo. Every `git push` to `main` redeploys the site automatically. That's how the README update with the live link went out with no extra work. This is called **continuous deployment**.

### Step 5: Make it public

Change the repo's visibility to Public in GitHub settings so recruiters can read the code and the README. The Vercel site is public either way.

---

## Part 4: Connecting real ServiceNow data

The prototype answered "what should it show?". This part answers the interview question "does it actually work?". The full setup steps are in [SERVICENOW_SETUP.md](SERVICENOW_SETUP.md). This section explains the decisions.

### Step 1: Get a real instance for free

ServiceNow gives every developer a free **Personal Developer Instance (PDI)**: a full ServiceNow with admin rights. It's the same platform customers run, so the Table API, ACLs and SLA engine behave like production.

### Step 2: Fill it with believable data, inside ServiceNow

[`servicenow/seed-pdi.js`](../servicenow/seed-pdi.js) is a **background script**: server-side JavaScript you paste into *System Definition > Scripts - Background*. It uses **GlideRecord**, ServiceNow's API for reading and writing tables, which is the first thing any ServiceNow developer learns.

- It creates the 3 assignment groups, the 12-person roster (`sys_user_grmember`), callers and "other teams".
- It creates **4 SLA definitions** (`contract_sla`), P1 4h to P4 10d, with **Retroactive start = Opened**. Without that, every SLA clock would start at the moment the script ran, and nothing would be breached. With it, an incident backdated to 3 days ago gets a clock that started 3 days ago, so the SLA engine itself works out which ones are breached or at risk.
- Open incidents are inserted **with business rules on**, so ServiceNow calculates priority from impact and urgency and attaches the SLA, exactly as for a real ticket.
- Resolved history is inserted **with business rules off** (`setWorkflow(false)`), because otherwise ServiceNow would stamp `resolved_at` with today's date. Each gets a completed `task_sla`, as the engine would have created at the time.
- It tags everything with `correlation_id` so it can clean up after itself on a re-run.
- It creates the **integration user** with `itil` + `snc_read_only` and "web service access only": the least privilege the tracker needs.

**Interview line:** *"I let the platform do the work: the SLA engine computes the breach state from retroactive SLA definitions, instead of me faking breach flags."*

### Step 3: Keep the password off the browser with a serverless function

A static page can't hold a password: anyone can read it with View source. So the page calls its own URL, `/api/incidents`, and **Vercel runs [`api/incidents.js`](../api/incidents.js) on its servers**. Any file in an `api/` folder becomes a URL like this, with no server to manage. That's what "serverless" means.

The function reads `SN_INSTANCE`, `SN_USER` and `SN_PASSWORD` from **environment variables** set in the Vercel dashboard, never in the repo.

### Step 4: Query the Table API

The logic is in [`api/_servicenow.js`](../api/_servicenow.js) (the underscore stops Vercel from turning it into a URL). Every call is `GET https://<instance>.service-now.com/api/now/table/<table>` with an **encoded query** in `sysparm_query`:

| Call | Encoded query (simplified) |
| --- | --- |
| The 3 groups | `nameINPRD-PO-Support,PRD-PM-Support,PRD-TECH-L2` |
| The roster | `groupIN<group ids>^user.active=true` |
| Open incidents, assigned to us **or** created by us | `active=true^assignment_groupIN<ids>` `^NQ` `active=true^caller_idIN<roster>` `^NQ` `...opened_byIN<roster>` |
| 8 weeks of history | `opened_at>=javascript:gs.daysAgoStart(56)^...` (and the same for `resolved_at`) |
| SLA clocks | `taskIN<incident ids>^sla.target=resolution^stage!=cancelled` |

Things worth knowing, and worth saying in an interview:

- `^` means AND, `^OR` means OR on one field, and **`^NQ` starts a new OR'd query**. That's how "assigned to us OR raised by us" fits in one call.
- `sysparm_fields` asks only for the columns needed. Smaller, faster responses.
- `sysparm_display_value=all` returns both the raw value (`"2"`, a sys_id, a UTC date) and the label (`"In Progress"`, `"Dev Patel"`). Raw values are for logic, labels are for the screen.
- **Dot-walking:** `sla.duration` reads a field on the referenced SLA definition without a second call.
- Dates come back in **UTC** as `2026-12-10 09:00:00`, so the code adds a `Z` before parsing.
- Results come in pages of up to 1,000 (`sysparm_limit`, `sysparm_offset`). The code follows the pages.
- SLA ids are sent in batches of 80 to keep URLs short.
- **Several SLAs can apply to one incident** (a developer instance has its own demo SLAs). The code keeps the one closest to breaching.
- A **paused** clock's `planned_end_time` isn't meaningful until it resumes, so time left comes from `percentage` instead.

### Step 5: Keep the demo working when ServiceNow isn't

- **Caching:** the function sets `Cache-Control: s-maxage=300`, so Vercel's CDN reuses one answer for 5 minutes. This protects the instance and makes the page fast.
- **Clear errors:** a sleeping PDI answers with an HTML page instead of JSON, a wrong password gives 401. The function turns each into a plain message.
- **Fallback:** the page tries `/api/incidents` for up to 10 seconds. If it fails, it draws the generated sample data and shows the reason in the header. `?data=sample` forces sample mode.
- **Same shape for both:** the API returns incidents in the exact shape the sample generator produces, so `render()`, the charts and the digest didn't change. Only the data source did.

### Step 6: Test without an instance

[`tests/servicenow.test.js`](../tests/servicenow.test.js) gives the code a **fake `fetch`** that answers like ServiceNow would. Run `node --test`. It checks picking the closest SLA, paused clocks, created-by-us, priority 5 shown as P4, a sleeping instance and a bad password.

**Interview line:** *"The integration is read-only, least-privilege, cached, and degrades to sample data, so the demo works even when my developer instance is asleep. In a customer deployment I'd swap Basic auth for OAuth and the CDN cache for a scheduled sync into a store, as in the PRD."*

---

## How to change something yourself

1. Edit `index.html` (for example, change a colour variable at the top of `<style>` or add a ticket title to `DESC`).
2. Open it in your browser to check.
3. `git add -A && git commit -m "Describe the change" && git push`
4. Vercel redeploys in under a minute.

## Questions you might get in an interview

- **"Why not build it in ServiceNow directly?"** You could: Performance Analytics for the charts plus a Flow Designer scheduled email for the digest. The PRD lists this as an open question. An external app was chosen for the prototype because it's faster to iterate on and easier to share.
- **"Does it work with real ServiceNow?"** Yes. It reads a live developer instance through the Table API (`incident`, `task_sla`, `sys_user_group`, `sys_user_grmember`) with a read-only integration user. The credentials stay in a serverless function.
- **"What would you change for a real customer?"** OAuth instead of Basic auth, a scheduled sync into a database filtered on `sys_updated_on` instead of a 5-minute cache, and paging for large volumes. Possibly build it natively with Performance Analytics instead.
- **"Why not call ServiceNow from the browser?"** The password would be visible to anyone, and the browser would be blocked by CORS anyway.
- **"Why sort by SLA time left instead of priority?"** Because a P3 that breaches in 20 minutes needs attention before a P2 with 3 days left. Priority sets the SLA; time left sets the order of work.
- **"How do you know it worked?"** North star: SLA breach rate down 30% in 90 days, with digest open rate and weekly active users as adoption signals.
