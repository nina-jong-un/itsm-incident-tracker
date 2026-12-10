# PRD: ITSM incident tracker for a multi-group product team

**TL;DR:** Build a lightweight incident tracker on top of ServiceNow that gives a product team (PO, PM and Tech sub-groups) one view of every incident assigned to them or raised by them, ranked by how close each one is to breaching its SLA, plus a weekly digest email so nothing breaches silently.

Clickable prototype with sample data: [itsm-incident-tracker.vercel.app](https://itsm-incident-tracker.vercel.app/).

## Overview

### Problem

The team receives a high volume of ServiceNow incidents across three assignment groups, each with a different SLA clock. Today each sub-group watches its own ServiceNow list view, so:

- Nobody sees the combined picture for the broader team, and leadership cannot tell which sub-group is overloaded.
- Incidents the team *raised* against other teams (for example, a platform outage the PO logged) are not tracked at all once they leave the team's queue.
- SLA breaches are discovered after the fact, because ServiceNow's default lists sort by created date or priority, not by time left on the SLA.
- Assignee and caller context is buried a click deep, so follow-ups go to the wrong person.

### Goals

1. One tracker that shows overall team incidents and drills into each sub-group (PO, PM, Tech).
2. Track both directions: incidents **assigned to** our groups and incidents **created by** our members.
3. Rank open work by SLA time remaining, so the next breach is always at the top.
4. Visualise volume, priority mix, SLA health and ageing in charts.
5. Send a weekly digest email to every team member listing unresolved incidents ordered by SLA time left.

### Non-goals

- Replacing ServiceNow as the system of record. The tracker is read-only; work still happens in ServiceNow.
- Changing SLA definitions or assignment rules in ServiceNow.

## Personas

The team has three sub-groups, each mapped to its own ServiceNow assignment group, under one parent group.

| Persona | Sub-group (assignment group) | What they need from the tracker | Usage |
| --- | --- | --- | --- |
| Priya, Product Manager (tracker owner) | PM (`PRD-PM-Support`) | Whole-team health at a glance, which sub-group is at risk, trends to raise in leadership reviews | Daily, plus weekly review |
| Omar, Product Owner | PO (`PRD-PO-Support`) | Backlog of functional and access incidents, and status of incidents the PO raised against other teams | 2 to 3 times a week |
| Lena, Tech Lead | Tech (`PRD-TECH-L2`) | Which tickets breach next, who holds them, and how to rebalance load across engineers | Several times a day |
| Dev, Engineer (team member) | Tech | "What is mine and what is about to breach" without opening ServiceNow filters | Daily, and via the weekly email |
| Head of Product (stakeholder) | Parent group (`PRD-ALL`) | Overall SLA compliance and volume trend; no ticket-level detail | Weekly email, monthly review |

## User journeys

### Journey 1: PM checks overall team health (Monday morning)

1. Priya opens the tracker; it lands on the **Overall** view for the parent group, scope set to "Assigned to us".
2. KPI tiles show open incidents, incidents breaching within 24 hours, already breached, and SLA compliance for the last 30 days.
3. The "Open by sub-group" chart shows Tech carrying most of the load, with 3 incidents breaching today.
4. She clicks the **Tech** tab; every chart and the table filter to `PRD-TECH-L2`.
5. She sorts the table by SLA time left, sees two P2 incidents held by one engineer, and messages Lena to rebalance.

### Journey 2: Tech lead triages the breach queue (daily)

1. Lena opens the **Tech** view; the table is already sorted by SLA time remaining, breached rows first.
2. Each row shows number, short description, priority, state, assignee, caller and a coloured SLA countdown.
3. She spots an unassigned P1 with 3 hours left, clicks the number, and lands on the incident in ServiceNow to assign it.

### Journey 3: PO follows up on incidents the team raised

1. Omar switches the scope toggle to **Created by us**.
2. The view now lists incidents whose caller or opener is a team member, regardless of which group owns them (for example, a Network team incident he raised).
3. He filters to his own name, sees one stuck in "On hold" for 9 days, and pings the assignee named in the row.

### Journey 4: Engineer gets the weekly digest

1. Every Monday at 08:00 local time, Dev receives the digest email.
2. The email opens with a summary line (open, breached, due this week), then a table of unresolved incidents ordered by SLA time left.
3. His own incidents are highlighted; he clicks one to open it in ServiceNow.

## Functional requirements

P0 is required for the first release; P1 follows in the next iteration.

| ID | Feature | Requirement | Acceptance criteria | Priority |
| --- | --- | --- | --- | --- |
| FR-1 | Track group incidents | Ingest every incident whose `assignment_group` is one of the team's configured groups (PO, PM, Tech) | All active incidents for the 3 groups appear within 15 minutes of creation or update; counts match a ServiceNow list filter | P0 |
| FR-1.1 | Track group incidents | Groups are configured in an admin list, not hard-coded | Adding a 4th group requires no code change | P1 |
| FR-2 | Charts | Show KPI tiles: open, breaching in 24h, breached, 30-day SLA compliance % | Tiles recompute when scope or sub-group changes | P0 |
| FR-2.1 | Charts | Charts: open by sub-group and priority, SLA health (on track, at risk, breached), opened vs resolved per week (8 weeks), ageing buckets | Each chart filters with the active view; hovering shows exact values | P0 |
| FR-3 | Assigned vs created | Scope toggle: **Assigned to us** (by `assignment_group`) or **Created by us** (by `caller_id` or `opened_by` in the team roster) | Toggling switches every chart, tile and the table; an incident can appear in both scopes | P0 |
| FR-4 | Assignee and caller | Table shows `assigned_to` and `caller_id` names for every row; unassigned is shown explicitly | No blank assignee cell; "Unassigned" flagged in red for P1/P2 | P0 |
| FR-4.1 | Assignee and caller | Filter the table by assignee or caller | Picking a person filters in under 1 second | P1 |
| FR-5 | Weekly digest | Email every team member weekly with unresolved incidents ordered by SLA time left (ascending; breached first) | Sent Mondays 08:00 team local time; recipients = active roster; content matches tracker state at send time | P0 |
| FR-5.1 | Weekly digest | Per-recipient personalisation: own incidents highlighted | A recipient's own rows are visually marked | P1 |
| FR-6 | Sub-group drill-down | Tabs for Overall, PO, PM and Tech; Overall is the union of the 3 groups without duplicates | Clicking a tab filters all widgets; counts across sub-groups sum to Overall | P0 |
| FR-7 | Deep link | Each incident number links to the record in ServiceNow | Link opens `incident.do?sys_id=…` in a new tab | P0 |

### SLA time remaining: definition

- Source: the active `task_sla` record for the incident's resolution SLA (stage `in_progress` or `paused`).
- **Time left** = `planned_end_time` minus now. Negative values mean breached and show as "Breached 5h ago".
- If an incident has no active SLA, it sorts after all SLA-bearing incidents and shows "No SLA".
- Paused SLAs (e.g. state "On hold, awaiting caller") show the frozen time left with a pause marker.
- RAG status: **Breached** (< 0), **At risk** (less than 25% of the SLA duration left), **On track** (otherwise).

## Data model

The tracker reads three ServiceNow tables and keeps a small config of its own. All reads go through the ServiceNow Table API (`/api/now/table/<table>`).

### `incident` (one row per ticket)

| Tracker field | ServiceNow field | Notes |
| --- | --- | --- |
| Number | `number` | e.g. INC0012345; links via `sys_id` |
| Title | `short_description` | |
| Priority | `priority` | 1 Critical to 5 Planning; derived from `impact` × `urgency` |
| State | `state` | 1 New, 2 In Progress, 3 On Hold, 6 Resolved, 7 Closed |
| Assignment group | `assignment_group` | Drives sub-group and "Assigned to us" scope |
| Assignee | `assigned_to` | Reference to `sys_user`; display value used |
| Caller | `caller_id` | Person affected; drives "Created by us" scope |
| Opened by | `opened_by` | Person who logged it; also drives "Created by us" |
| Opened / resolved | `opened_at`, `resolved_at` | For ageing and weekly trend |
| Category | `category` | Optional chart dimension |
| Active | `active` | `true` = unresolved |

### `task_sla` (one row per SLA attached to a ticket)

| Tracker field | ServiceNow field | Notes |
| --- | --- | --- |
| Incident | `task` | Reference to the incident |
| SLA name | `sla` | e.g. "P2 resolution 1d" (prototype assumes P1 4h, P2 1d, P3 5d, P4 10d) |
| Stage | `stage` | in_progress, paused, completed, cancelled |
| Breach time | `planned_end_time` | Source of "SLA time left" |
| Breached | `has_breached` | Boolean |
| % elapsed | `percentage` / `business_percentage` | Drives the At risk threshold |

### `sys_user_grmember` (team roster)

- Members of the 3 assignment groups define who "us" is for the Created-by-us scope and who receives the digest.

### Tracker config (owned by the tracker)

- Parent team name, list of sub-groups with their `assignment_group` sys_ids, digest send day and time, time zone, and the At risk threshold.

## Weekly digest email

One email per team member, every Monday at 08:00 team local time, listing all unresolved incidents for the parent group ordered by SLA time left.

| Element | Spec |
| --- | --- |
| Trigger | Scheduled job, Mondays 08:00; manual "send now" for the tracker owner |
| Recipients | Active members of the 3 assignment groups (from `sys_user_grmember`), plus an optional stakeholder list |
| Subject | `[Incident digest] 42 open · 3 breached · 7 breach this week · week of 14 Dec` |
| Summary block | Open, breached, breaching in 7 days, resolved last week, 30-day SLA compliance; split by PO / PM / Tech |
| Main table | Unresolved incidents in scope "Assigned to us", sorted by SLA time left ascending (breached first, most overdue on top), then priority |
| Columns | Number (link), short description, priority, sub-group, assignee, caller, SLA time left (coloured) |
| Second table | "Raised by us, owned elsewhere": top 10 Created-by-us incidents by age |
| Personalisation | Recipient's own incidents bolded and listed first in a "Yours" callout (P1) |
| Empty state | "No open incidents. Nice week." Still sent, so silence never means a failed job |
| Footer | Link to the tracker, link to manage digest preferences |

Sorting rule in one line: `ORDER BY breached DESC, time_left ASC, priority ASC`, where incidents without an active SLA come last.

## Architecture

![Architecture: ServiceNow tables feed a sync job, a tracker store, the dashboard and the weekly digest job](images/architecture.png)

A sync job reads the three ServiceNow tables on a schedule; the dashboard and the digest both read from the tracker's own store, so neither puts load on ServiceNow. The same design works natively inside ServiceNow (Performance Analytics plus a Flow Designer scheduled email) if the team prefers not to run an external app; see open questions.

## Success metrics

The north star is fewer SLA breaches; the rest show whether people actually use the tracker. Baselines come from the 8 weeks before launch.

| Metric | Type | Target (90 days after launch) |
| --- | --- | --- |
| SLA breach rate (breached / resolved) | Outcome, north star | Down 30% vs baseline |
| Median time to assign P1/P2 incidents | Outcome | Under 30 minutes |
| Created-by-us incidents older than 14 days | Outcome | Down 50% |
| Weekly active users of the tracker | Adoption | 80% of team members |
| Digest open rate | Adoption | 60% or higher |
| Clicks from tracker or digest to ServiceNow | Engagement | Rising week on week for the first 6 weeks |
| Data freshness (lag behind ServiceNow) | Guardrail | Under 15 minutes, 99% of the time |

## Scope, risks and open questions

### Out of scope for v1

- Editing, assigning or resolving incidents from the tracker (deep link to ServiceNow instead).
- Requests, problems and changes (`sc_req_item`, `problem`, `change_request`); incidents only.
- Real-time push alerts (Slack or Teams); the weekly digest is the only notification in v1.
- Per-person SLA performance rankings, to avoid the tracker becoming a blame tool.

### Risks

| Risk | Mitigation |
| --- | --- |
| ServiceNow API rate limits or a read-only integration user is not approved | Poll every 10 minutes with `sysparm_query` on `sys_updated_on`; request a dedicated integration user early |
| Business-hours SLAs make "time left" confusing | Show both wall-clock and business time left in the tooltip |
| Digest becomes noise and is ignored | Keep it short, personalised, and track open rate as a metric |
| "Created by us" double-counts with "Assigned to us" | Deduplicate on `sys_id` in Overall; label rows that are in both scopes |

### Open questions

- [ ] Build option: a native ServiceNow Performance Analytics dashboard plus a Flow Designer scheduled email, or an external web app on the Table API?
- [ ] Which SLA counts as "the" SLA when an incident has both response and resolution SLAs? Draft assumes resolution.
- [ ] Should "Created by us" use `caller_id`, `opened_by`, or both? Draft assumes both.
- [ ] Does the Head of Product want the digest, or a separate monthly summary?
- [ ] Digest time zone when team members sit in different regions.

### Rollout

1. Week 1 to 2: integration user, read-only API access, data pipeline for the 3 groups.
2. Week 3 to 4: dashboard (FR-1 to FR-4, FR-6, FR-7) piloted with the Tech sub-group.
3. Week 5: weekly digest (FR-5) to the whole team; collect feedback.
4. Week 6 onward: P1 items, then baseline vs 90-day metric review.
