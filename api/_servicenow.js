// Reads incidents, SLAs and the team roster from a ServiceNow instance through
// the REST Table API, and turns them into the shape the dashboard draws.
//
// Runs only on the server (a Vercel function), so the ServiceNow password never
// reaches the browser. Files in api/ that start with "_" are not exposed as URLs.

const DEFAULT_GROUPS = { po: 'PRD-PO-Support', pm: 'PRD-PM-Support', tech: 'PRD-TECH-L2' };
const KEYS = ['po', 'pm', 'tech'];
const LABELS = { po: 'P.O', pm: 'P.M', tech: 'Tech' };
const HOUR = 36e5;
const DAY = 24 * HOUR;
const CLOSED_STATES = '6,7,8'; // Resolved, Closed, Canceled
const HISTORY_DAYS = 56; // 8 weeks for the opened vs resolved trend
const COMPLIANCE_DAYS = 30;

class ServiceNowError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status || 502;
  }
}

// Reads settings from environment variables (set in Vercel, never in the page).
function readConfig(env) {
  const raw = (env.SN_INSTANCE || '').trim();
  if (!raw || !env.SN_USER || !env.SN_PASSWORD) return null;
  // Accept "dev12345", "dev12345.service-now.com" or a full https:// URL.
  const host = raw.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const baseUrl = 'https://' + (host.includes('.') ? host : host + '.service-now.com');
  const groups = {
    po: env.SN_GROUP_PO || DEFAULT_GROUPS.po,
    pm: env.SN_GROUP_PM || DEFAULT_GROUPS.pm,
    tech: env.SN_GROUP_TECH || DEFAULT_GROUPS.tech,
  };
  return { baseUrl, user: env.SN_USER, password: env.SN_PASSWORD, groups };
}

// One GET on the Table API, following pages until every row is read.
async function tableGet(cfg, table, params, fetchImpl) {
  const auth = 'Basic ' + Buffer.from(cfg.user + ':' + cfg.password).toString('base64');
  const limit = 1000;
  const rows = [];
  for (let offset = 0; offset < 20 * limit; offset += limit) {
    const qs = new URLSearchParams({
      ...params,
      sysparm_exclude_reference_link: 'true',
      sysparm_limit: String(limit),
      sysparm_offset: String(offset),
    });
    let res;
    try {
      res = await fetchImpl(`${cfg.baseUrl}/api/now/table/${table}?${qs}`, {
        headers: { Authorization: auth, Accept: 'application/json' },
      });
    } catch (e) {
      throw new ServiceNowError('unreachable', `Could not reach ${cfg.baseUrl}: ${e.message}`);
    }
    if (res.status === 401) throw new ServiceNowError('auth', 'ServiceNow rejected the user name or password (401).');
    if (res.status === 403) throw new ServiceNowError('forbidden', `The integration user may not read ${table} (403).`);
    const type = res.headers.get('content-type') || '';
    // A sleeping developer instance answers with an HTML "hibernating" page, not JSON.
    if (!type.includes('json')) {
      throw new ServiceNowError('asleep', 'The ServiceNow instance did not return data. Developer instances go to sleep when unused: log in to wake it up.');
    }
    const body = await res.json();
    if (!res.ok) {
      const msg = (body && body.error && body.error.message) || `HTTP ${res.status}`;
      throw new ServiceNowError('api', `ServiceNow error on ${table}: ${msg}`);
    }
    rows.push(...body.result);
    if (body.result.length < limit) break;
  }
  return rows;
}

// With sysparm_display_value=all every field is { value, display_value }.
const val = (f) => (f && typeof f === 'object' ? f.value : f) || '';
const disp = (f) => (f && typeof f === 'object' ? f.display_value : f) || '';
// Table API "value" dates are UTC, written "2026-12-10 09:00:00".
const parseUtc = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z') : null);
// A glide_duration value is a date counted from 1970-01-01, e.g. "1970-01-05 00:00:00" = 4 days.
const durationHours = (s) => (s ? parseUtc(s).getTime() / HOUR : null);
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function loadSnapshot(cfg, fetchImpl = fetch, now = new Date()) {
  const get = (table, params) => tableGet(cfg, table, params, fetchImpl);

  // 1. The three assignment groups, found by name.
  const names = KEYS.map((k) => cfg.groups[k]);
  const groupRows = await get('sys_user_group', {
    sysparm_query: `nameIN${names.join(',')}`,
    sysparm_fields: 'sys_id,name',
  });
  const keyByGroupId = {};
  const groups = {};
  for (const k of KEYS) {
    const g = groupRows.find((r) => r.name === cfg.groups[k]);
    if (!g) throw new ServiceNowError('setup', `Assignment group "${cfg.groups[k]}" was not found. Run the seed script, or set SN_GROUP_${k.toUpperCase()}.`);
    keyByGroupId[g.sys_id] = k;
    groups[k] = { key: k, label: LABELS[k], name: g.name, sysId: g.sys_id, members: [] };
  }
  const groupIds = Object.keys(keyByGroupId);

  // 2. The roster: who is "us". Drives "created by us" and the digest recipients.
  const memberRows = await get('sys_user_grmember', {
    sysparm_query: `groupIN${groupIds.join(',')}^user.active=true`,
    sysparm_fields: 'group,user,user.name,user.email',
  });
  const groupOfUser = {};
  for (const m of memberRows) {
    const k = keyByGroupId[m.group];
    if (!k || !m.user) continue;
    if (!groupOfUser[m.user]) groupOfUser[m.user] = k;
    groups[k].members.push({ sysId: m.user, name: m['user.name'], email: m['user.email'] || '' });
  }
  for (const k of KEYS) groups[k].members.sort((a, b) => a.name.localeCompare(b.name));
  const userIds = Object.keys(groupOfUser);
  const warnings = [];
  if (!userIds.length) warnings.push('No group members were returned, so "Created by us" will be empty. Check that the integration user can read sys_user_grmember.');

  const team = (field) => (userIds.length ? `^${field}IN${userIds.join(',')}` : '^sys_idISEMPTY');
  const scopeQuery = (prefix) =>
    [`${prefix}^assignment_groupIN${groupIds.join(',')}`,
     `${prefix}${team('caller_id')}`,
     `${prefix}${team('opened_by')}`].join('^NQ');

  // 3. Open incidents assigned to our groups OR raised by someone on the roster.
  const open = await get('incident', {
    sysparm_query: scopeQuery(`active=true^stateNOT IN${CLOSED_STATES}`) + '^ORDERBYnumber',
    sysparm_fields: 'sys_id,number,short_description,priority,state,assignment_group,assigned_to,caller_id,opened_by,opened_at',
    sysparm_display_value: 'all',
  });

  // 4. Every incident opened or resolved in the last 8 weeks, for the trend chart.
  // gs.daysAgoStart() is a ServiceNow date helper, so the instance does the date maths.
  const historyQuery = [
    scopeQuery(`opened_at>=javascript:gs.daysAgoStart(${HISTORY_DAYS})`),
    scopeQuery(`resolved_at>=javascript:gs.daysAgoStart(${HISTORY_DAYS})`),
  ].join('^NQ');
  const history = await get('incident', {
    sysparm_query: historyQuery,
    sysparm_fields: 'sys_id,assignment_group,caller_id,opened_by,opened_at,resolved_at',
  });

  // 5. Resolution SLAs (task_sla) for all of those incidents, in batches to keep URLs short.
  const taskIds = [...new Set([...open.map((i) => val(i.sys_id)), ...history.map((i) => i.sys_id)])];
  const slas = [];
  for (const ids of chunk(taskIds, 80)) {
    slas.push(...(await get('task_sla', {
      sysparm_query: `taskIN${ids.join(',')}^sla.target=resolution^stage!=cancelled`,
      sysparm_fields: 'task,sla,stage,has_breached,planned_end_time,percentage,start_time,end_time,sla.duration',
      sysparm_display_value: 'all',
    })));
  }
  const slasByTask = {};
  for (const s of slas) (slasByTask[val(s.task)] = slasByTask[val(s.task)] || []).push(s);

  const creatorGroup = (callerId, openerId) => groupOfUser[callerId] || groupOfUser[openerId] || null;

  // Turn one task_sla row into hours left, total hours and percentage used.
  const slaFigures = (s) => {
    const end = parseUtc(val(s.planned_end_time));
    const start = parseUtc(val(s.start_time));
    let dur = durationHours(val(s['sla.duration']));
    if (!dur && end && start) dur = (end - start) / HOUR;
    const paused = val(s.stage) === 'paused';
    const storedPct = parseFloat(val(s.percentage)) || 0;
    // A running clock is measured against planned_end_time. A paused clock keeps
    // the time it had left when it paused, which percentage records.
    const left = paused || !end ? dur * (1 - storedPct / 100) : (end - now) / HOUR;
    return {
      name: disp(s.sla),
      dur,
      left,
      paused,
      end,
      pct: Math.round(paused ? storedPct : (1 - left / dur) * 100),
    };
  };

  const incidents = open.map((i) => {
    const id = val(i.sys_id);
    const active = (slasByTask[id] || []).filter((s) => ['in_progress', 'paused'].includes(val(s.stage))).map(slaFigures).filter((s) => s.dur > 0);
    // If several resolution SLAs apply, the one closest to breaching is the one that matters.
    const sla = active.sort((a, b) => a.left - b.left)[0] || null;
    const opened = parseUtc(val(i.opened_at));
    const p = Math.min(4, parseInt(val(i.priority), 10) || 4);
    const groupId = val(i.assignment_group);
    return {
      sysId: id,
      num: val(i.number),
      desc: disp(i.short_description),
      p,
      state: disp(i.state),
      grp: keyByGroupId[groupId] || null,
      ag: disp(i.assignment_group) || '(no group)',
      to: disp(i.assigned_to),
      caller: disp(i.caller_id),
      by: disp(i.opened_by),
      cg: creatorGroup(val(i.caller_id), val(i.opened_by)),
      sla: sla ? sla.name : null,
      dur: sla ? sla.dur : null,
      left: sla ? sla.left : null,
      paused: sla ? sla.paused : false,
      end: sla && sla.end ? sla.end.toISOString() : null,
      pct: sla ? sla.pct : null,
      opened: opened ? opened.toISOString() : null,
      ageH: opened ? (now - opened) / HOUR : 0,
    };
  });

  const historyRows = history.map((i) => ({
    grp: keyByGroupId[i.assignment_group] || null,
    cg: creatorGroup(i.caller_id, i.opened_by),
    opened: i.opened_at ? parseUtc(i.opened_at).toISOString() : null,
    resolved: i.resolved_at ? parseUtc(i.resolved_at).toISOString() : null,
  }));

  // SLA met %, last 30 days: completed resolution SLAs that did not breach.
  const historyById = Object.fromEntries(history.map((i, n) => [i.sys_id, historyRows[n]]));
  const cutoff = now.getTime() - COMPLIANCE_DAYS * DAY;
  const compliance = slas
    .filter((s) => val(s.stage) === 'completed' && historyById[val(s.task)])
    .filter((s) => (parseUtc(val(s.end_time)) || 0) >= cutoff)
    .map((s) => ({ grp: historyById[val(s.task)].grp, cg: historyById[val(s.task)].cg, met: val(s.has_breached) !== 'true' }));

  return {
    source: 'servicenow',
    instanceUrl: cfg.baseUrl,
    fetchedAt: now.toISOString(),
    groups,
    incidents,
    history: historyRows,
    compliance,
    warnings,
  };
}

module.exports = { readConfig, loadSnapshot, ServiceNowError, DEFAULT_GROUPS };
