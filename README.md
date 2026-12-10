# ITSM incident tracker: a PM / FDE case study

A product spec and clickable prototype for a ServiceNow incident tracker. It gives a product team split into **P.O, P.M and Tech** sub-groups one place to see every incident assigned to them or raised by them, **ranked by how close each one is to breaching its SLA**.

**Live prototype:** [itsm-incident-tracker.vercel.app](https://itsm-incident-tracker.vercel.app/)  ·  **Full PRD:** [docs/PRD.md](docs/PRD.md)  ·  **How it was built:** [docs/HOW_IT_WAS_BUILT.md](docs/HOW_IT_WAS_BUILT.md)

![Dashboard, overall view](docs/images/dashboard-overall.png)

## The problem

A product team gets a high volume of ServiceNow incidents across three assignment groups, each with its own SLA clock. Each sub-group watched its own list view, so:

- nobody saw the combined picture, or which sub-group was overloaded
- incidents the team **raised** against other teams were lost once they left our queue
- breaches were found after the fact, because default lists sort by date or priority, **not by SLA time left**
- assignee and caller context was a click deep, so follow-ups went to the wrong person

## What I designed

| # | Requirement | How the prototype handles it |
| --- | --- | --- |
| 1 | Track every ticket assigned to our assignment groups | Ingests incidents where `assignment_group` is one of the team's 3 groups |
| 2 | Visualise the data | KPI tiles, SLA health bar, load by sub-group and priority, 8-week opened vs resolved trend, ageing buckets |
| 3 | Track incidents assigned to us **and** created by us | Scope toggle; "Created by us" means a roster member is the `caller_id` or `opened_by` |
| 4 | Show assignee and caller | Both on every row; unassigned P1/P2 flagged in red |
| 5 | Weekly email of unresolved tickets ordered by SLA time left | Digest preview, personalised per recipient, sorted breached first, then by `task_sla.planned_end_time` |
| 6 | Drill down by sub-group | Tabs for Overall, P.O, P.M and Tech; every chart, tile and the queue filter together |

![Tech sub-group, created-by-us scope](docs/images/tech-created-by-us.png)

## Key product decisions

- **Sort by SLA time left, not priority.** A P3 with 20 minutes left matters more today than a P2 with 3 days left. Time left = `planned_end_time` minus now, from the active resolution `task_sla`.
- **"At risk" = less than 25% of the SLA left.** A relative rule works across P1 (4h) and P4 (10d) SLAs, where a fixed "24 hours" rule would flag every P1/P2.
- **Read-only, ServiceNow stays the system of record.** Every incident deep-links back. This keeps the integration to a read-only user and avoids sync conflicts.
- **Track both directions.** "Created by us" closes the blind spot of incidents we raised but don't own.
- **No per-person leaderboards.** Load is shown by assignee for rebalancing, never ranked, so the tool doesn't become a blame tool.
- **The digest is always sent**, even when empty, so silence never hides a failed job.

## ServiceNow data model

| Tracker concept | ServiceNow source |
| --- | --- |
| Sub-group | `incident.assignment_group` |
| Assignee / caller / opener | `assigned_to`, `caller_id`, `opened_by` (refs to `sys_user`) |
| SLA time left, breach flag | `task_sla.planned_end_time`, `has_breached`, `percentage`, `stage` |
| Team roster ("us", digest recipients) | `sys_user_grmember` |

Click any row in the prototype to see its fields as they map to ServiceNow:

![Incident detail drawer](docs/images/incident-detail.png)

## Weekly digest

![Weekly digest email preview](docs/images/weekly-digest.png)

## Architecture

![Architecture](docs/images/architecture.png)

A sync job polls the ServiceNow Table API every 10 minutes for the 3 groups and the roster. The dashboard and the Monday 08:00 digest job both read from the tracker's store. The same design could also be built natively in ServiceNow with Performance Analytics and a Flow Designer scheduled email.

## Success metrics

North star: **SLA breach rate down 30%** within 90 days. Supporting: median time to assign P1/P2 under 30 minutes, created-by-us incidents older than 14 days down 50%, 80% weekly active team members, 60% digest open rate. Details in the [PRD](docs/PRD.md#success-metrics).

## Running it

The prototype is a single static file with no build step. Open `index.html` in a browser, or deploy the repo to Vercel or GitHub Pages as is.

All people, tickets and numbers are fictional sample data generated in the page.
