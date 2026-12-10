// Run with: node --test
// Checks the ServiceNow mapping against a fake instance, so no real instance is needed.

const test = require('node:test');
const assert = require('node:assert');
const { readConfig, loadSnapshot } = require('../api/_servicenow');

const NOW = new Date('2026-12-10T09:00:00Z');
const at = (hoursFromNow) => new Date(NOW.getTime() + hoursFromNow * 36e5).toISOString().slice(0, 19).replace('T', ' ');
const f = (value, display_value = value) => ({ value, display_value });

const TABLES = {
  sys_user_group: [
    { sys_id: 'g-po', name: 'PRD-PO-Support' },
    { sys_id: 'g-pm', name: 'PRD-PM-Support' },
    { sys_id: 'g-tech', name: 'PRD-TECH-L2' },
  ],
  sys_user_grmember: [
    { group: 'g-tech', user: 'u-dev', 'user.name': 'Dev Patel', 'user.email': 'dev.patel@example.com' },
    { group: 'g-po', user: 'u-omar', 'user.name': 'Omar Haddad', 'user.email': '' },
  ],
  incident_open: [
    { // Tech incident, breached 2 hours ago
      sys_id: f('i1'), number: f('INC0010001'), short_description: f('Payment API 502 errors spike'),
      priority: f('1', '1 - Critical'), state: f('2', 'In Progress'),
      assignment_group: f('g-tech', 'PRD-TECH-L2'), assigned_to: f('u-dev', 'Dev Patel'),
      caller_id: f('u-x', 'Maria Santos'), opened_by: f('u-x', 'Maria Santos'), opened_at: f(at(-6)),
    },
    { // Raised by Omar against another team, SLA paused
      sys_id: f('i2'), number: f('INC0010002'), short_description: f('VPN drops'),
      priority: f('3', '3 - Moderate'), state: f('3', 'On Hold'),
      assignment_group: f('g-net', 'Network Ops'), assigned_to: f('', ''),
      caller_id: f('u-omar', 'Omar Haddad'), opened_by: f('u-omar', 'Omar Haddad'), opened_at: f(at(-50)),
    },
    { // No SLA attached
      sys_id: f('i3'), number: f('INC0010003'), short_description: f('Catalogue shows retired SKUs'),
      priority: f('5', '5 - Planning'), state: f('1', 'New'),
      assignment_group: f('g-po', 'PRD-PO-Support'), assigned_to: f('', ''),
      caller_id: f('u-y', 'Grace Kim'), opened_by: f('u-y', 'Grace Kim'), opened_at: f(at(-1)),
    },
  ],
  incident_history: [
    { sys_id: 'i1', assignment_group: 'g-tech', caller_id: 'u-x', opened_by: 'u-x', opened_at: at(-6), resolved_at: '' },
    { sys_id: 'h1', assignment_group: 'g-tech', caller_id: 'u-x', opened_by: 'u-x', opened_at: at(-100), resolved_at: at(-90) },
    { sys_id: 'h2', assignment_group: 'g-pm', caller_id: 'u-x', opened_by: 'u-x', opened_at: at(-300), resolved_at: at(-200) },
  ],
  task_sla: [
    { task: f('i1'), sla: f('s1', 'P1 resolution (4h)'), stage: f('in_progress'), has_breached: f('true'), planned_end_time: f(at(-2)), percentage: f('140'), start_time: f(at(-6)), end_time: f(''), 'sla.duration': f('1970-01-01 04:00:00') },
    // A second, slower SLA on i1 must be ignored in favour of the closer one.
    { task: f('i1'), sla: f('s9', 'Demo P1 resolution (8h)'), stage: f('in_progress'), has_breached: f('false'), planned_end_time: f(at(2)), percentage: f('75'), start_time: f(at(-6)), end_time: f(''), 'sla.duration': f('1970-01-01 08:00:00') },
    { task: f('i2'), sla: f('s3', 'P3 resolution (5d)'), stage: f('paused'), has_breached: f('false'), planned_end_time: f(at(70)), percentage: f('40'), start_time: f(at(-50)), end_time: f(''), 'sla.duration': f('1970-01-06 00:00:00') },
    { task: f('h1'), sla: f('s1', 'P1 resolution (4h)'), stage: f('completed'), has_breached: f('false'), planned_end_time: f(at(-96)), percentage: f('60'), start_time: f(at(-100)), end_time: f(at(-90)), 'sla.duration': f('1970-01-01 04:00:00') },
    { task: f('h2'), sla: f('s2', 'P2 resolution (1d)'), stage: f('completed'), has_breached: f('true'), planned_end_time: f(at(-276)), percentage: f('400'), start_time: f(at(-300)), end_time: f(at(-200)), 'sla.duration': f('1970-01-02 00:00:00') },
  ],
};

const calls = [];
async function fakeFetch(url, opts) {
  const u = new URL(url);
  const table = u.pathname.split('/').pop();
  const q = u.searchParams.get('sysparm_query');
  calls.push({ table, q, auth: opts.headers.Authorization });
  let rows = TABLES[table];
  if (table === 'incident') rows = q.startsWith('active=true') ? TABLES.incident_open : TABLES.incident_history;
  return { ok: true, status: 200, headers: new Map([['content-type', 'application/json']]), json: async () => ({ result: rows }) };
}

test('readConfig accepts a short instance name and needs all three settings', () => {
  assert.strictEqual(readConfig({}), null);
  const c = readConfig({ SN_INSTANCE: 'dev12345', SN_USER: 'u', SN_PASSWORD: 'p' });
  assert.strictEqual(c.baseUrl, 'https://dev12345.service-now.com');
  assert.strictEqual(readConfig({ SN_INSTANCE: 'https://acme.service-now.com/', SN_USER: 'u', SN_PASSWORD: 'p' }).baseUrl, 'https://acme.service-now.com');
});

test('loadSnapshot maps ServiceNow rows to tracker incidents', async () => {
  const cfg = readConfig({ SN_INSTANCE: 'dev1', SN_USER: 'tracker.integration', SN_PASSWORD: 'secret' });
  const s = await loadSnapshot(cfg, fakeFetch, NOW);

  assert.ok(calls.every((c) => c.auth === 'Basic ' + Buffer.from('tracker.integration:secret').toString('base64')));
  assert.deepStrictEqual(s.groups.tech.members.map((m) => m.name), ['Dev Patel']);

  const [i1, i2, i3] = s.incidents;
  assert.strictEqual(i1.grp, 'tech');
  assert.strictEqual(i1.sla, 'P1 resolution (4h)', 'picks the SLA closest to breach');
  assert.strictEqual(i1.dur, 4);
  assert.ok(Math.abs(i1.left - -2) < 1e-9, 'breached 2h ago');
  assert.strictEqual(i1.pct, 150);

  assert.strictEqual(i2.grp, null, 'owned by another team');
  assert.strictEqual(i2.cg, 'po', 'raised by a P.O member');
  assert.strictEqual(i2.paused, true);
  assert.strictEqual(i2.dur, 120);
  assert.ok(Math.abs(i2.left - 72) < 1e-9, 'paused: 60% of 5 days left');

  assert.strictEqual(i3.p, 4, 'Planning (5) is shown as P4');
  assert.strictEqual(i3.left, null);
  assert.strictEqual(i3.to, '');

  assert.strictEqual(s.history.length, 3);
  assert.deepStrictEqual(s.compliance.map((c) => c.met), [true, false]);
});

test('a sleeping instance gives a clear error', async () => {
  const cfg = readConfig({ SN_INSTANCE: 'dev1', SN_USER: 'u', SN_PASSWORD: 'p' });
  const html = async () => ({ ok: true, status: 200, headers: new Map([['content-type', 'text/html']]), json: async () => ({}) });
  await assert.rejects(loadSnapshot(cfg, html, NOW), { code: 'asleep' });
});

test('a wrong password gives a clear error', async () => {
  const cfg = readConfig({ SN_INSTANCE: 'dev1', SN_USER: 'u', SN_PASSWORD: 'p' });
  const denied = async () => ({ ok: false, status: 401, headers: new Map([['content-type', 'application/json']]), json: async () => ({}) });
  await assert.rejects(loadSnapshot(cfg, denied, NOW), { code: 'auth' });
});
