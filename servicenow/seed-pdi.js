/*
 * Incident tracker: seed a ServiceNow Personal Developer Instance (PDI)
 * ---------------------------------------------------------------------
 * Run this inside your PDI: All > System Definition > Scripts - Background,
 * paste the whole file, leave "in scope" as global, and click Run script.
 *
 * It creates, or reuses if they already exist:
 *   - 3 assignment groups for the product team (PRD-PO-Support, PRD-PM-Support,
 *     PRD-TECH-L2), plus 9 "other team" groups (Network Ops, IAM, ...)
 *   - the team roster (12 people), callers and service desk agents as sys_user
 *   - 4 resolution SLA definitions (P1 4h, P2 1d, P3 5d, P4 10d) that start
 *     retroactively from opened_at, so backdated incidents get realistic clocks
 *   - about 70 open incidents (some breached, some at risk, some on hold)
 *   - about 150 resolved incidents over the last 8 weeks, with completed SLAs,
 *     for the trend chart and the "SLA met, last 30 days" tile
 *   - a read-only integration user, tracker.integration, for the dashboard
 *
 * Every incident it creates is tagged with correlation_id = incident-tracker-seed.
 * Running it again deletes those tagged incidents first and creates fresh ones,
 * so the clocks are current again. Nothing else in the instance is deleted.
 *
 * This is meant for a personal developer instance only, never a real company instance.
 */
(function seedIncidentTracker() {
  var RESET = true;                    // delete incidents from an earlier run first
  var MARK = 'incident-tracker-seed';  // tag stored in incident.correlation_id
  var INTEGRATION_USER = 'tracker.integration';

  var HOUR = 3600000;
  var seed = 20261210;                 // same numbers on every run
  function r() { seed = seed * 16807 % 2147483647; return seed / 2147483647; }
  function pick(a) { return a[Math.floor(r() * a.length)]; }
  function log(msg) { gs.info('[tracker seed] ' + msg); }

  // ---------- Reference data (same people and titles as the sample data in index.html) ----------
  var GROUPS = {
    po: { name: 'PRD-PO-Support', members: ['Omar Haddad', 'Aisha Verma', 'Tom Becker'] },
    pm: { name: 'PRD-PM-Support', members: ['Priya Nair', 'Jonas Weber', 'Mei Lin'] },
    tech: { name: 'PRD-TECH-L2', members: ['Lena Fischer', 'Dev Patel', 'Carlos Ruiz', 'Sana Iqbal', 'Ravi Menon', 'Hannah Cole'] }
  };
  var KEYS = ['po', 'pm', 'tech'];
  var OTHER_GROUPS = {
    'Network Ops': ['Rahul Gupta'], 'IAM': ['Sarah Neumann'], 'Service Desk': ['Kevin Doyle', 'Ana Lopez'],
    'Database Ops': ['Ivan Petrov'], 'Cloud Platform': ['Olivia Brown'], 'Security Ops': ['Rahul Gupta'],
    'SAP Basis': ['Ivan Petrov'], 'Data Platform': ['Olivia Brown'], 'Facilities IT': ['Sarah Neumann']
  };
  var CALLERS = ['Maria Santos', 'James Okafor', 'Elif Yilmaz', 'Noah Schmidt', 'Grace Kim', 'Arjun Rao', 'Chloe Martin', 'Ben Adeyemi', 'Sofia Rossi', 'Liam Murphy', 'Yuki Tanaka', 'Fatima Zahra'];
  var AGENTS = ['Kevin Doyle', 'Ana Lopez'];
  var DESC = {
    po: ['Checkout promo code rejected for EU customers', 'Access request stuck: supplier portal role', 'Order history missing for migrated accounts', 'Wrong VAT shown on invoice PDF', 'Loyalty points not credited after return', 'Catalogue shows retired SKUs', 'Customer cannot update delivery address', 'Bulk upload template rejects valid CSV', 'Refund status hidden from support agents', 'Search fails for accented customer names', 'Duplicate emails on order dispatch', 'Subscription renewal date off by one day', 'Gift card balance not displayed', 'Store locator lists closed stores'],
    pm: ['Release 4.12 feature flag left on in prod', 'Analytics dashboard missing yesterday', 'Roadmap tool SSO login loop', 'Customer survey link returns 404', 'A/B test traffic split uneven', 'In-app banner shown to wrong segment', 'Pricing page shows old plan names', 'Feedback widget not loading on Safari', 'Monthly KPI export failing'],
    tech: ['Payment API 502 errors spike', 'Order service latency above 2s', 'Nightly inventory sync job failed', 'Kafka consumer lag on order-events', 'Android 15 app crash on login', 'Search index not refreshing', 'Memory leak in pricing service pod', 'TLS certificate expiring on api-gw-02', 'Cron job duplicates shipment records', 'Image CDN serving stale assets', 'Password reset emails delayed', 'DB connection pool exhausted on checkout', 'Feature toggle service timeout', 'Webhook retries flooding partner endpoint', 'Session timeout too short after deploy', 'Invoice PDF fails for large orders', 'Rate limiter blocks internal batch jobs', 'Logs missing from staging cluster', 'iOS push notifications not delivered', 'GraphQL returns null for variants', 'Cart totals rounding error', 'Health check flapping on auth-svc', 'Reporting DB replica disk at 90%', 'Address autocomplete quota exceeded', 'Deploy pipeline stuck at approval', 'Unexpected 401 for service accounts', 'Batch email job sends twice', 'Redis eviction causing cart loss', 'Delivery slot picker timezone bug', 'Broken links in order confirmation', 'Feature flag SDK version mismatch']
  };
  var RAISED_ELSEWHERE = [['Network Ops', 'VPN drops for product team in Pune office'], ['IAM', 'Jira admin role not provisioned for new PO'], ['Service Desk', 'Laptop replacement for new engineer'], ['Database Ops', 'Read replica request for analytics'], ['Cloud Platform', 'Staging cluster autoscaling not working'], ['Security Ops', 'Suspicious email reported by PM team'], ['SAP Basis', 'Invoice posting to SAP failing'], ['Data Platform', 'Snowflake warehouse suspended unexpectedly'], ['Network Ops', 'Firewall rule for partner webhook IPs'], ['IAM', 'MFA reset for contractor account'], ['Cloud Platform', 'GPU node quota increase'], ['Facilities IT', 'Meeting room display not working'], ['Data Platform', 'Airflow DAG for orders backfill failing'], ['Security Ops', 'Pen test finding: open storage bucket'], ['Service Desk', 'Outlook calendar sync issue'], ['Database Ops', 'Slow queries on orders DB after patch']];
  var SLA_HOURS = { 1: 4, 2: 24, 3: 120, 4: 240 };
  var SLA_LABEL = { 1: '4h', 2: '1d', 3: '5d', 4: '10d' };
  // Priority is calculated from impact and urgency. These pairs give P1..P4.
  var IMPACT_URGENCY = { 1: [1, 1], 2: [1, 2], 3: [2, 2], 4: [3, 2] };
  var PRIORITY_WEIGHTS = { po: [0.03, 0.2, 0.52, 0.25], pm: [0.02, 0.18, 0.5, 0.3], tech: [0.08, 0.3, 0.45, 0.17] };
  function pickPriority(k) { var x = r(), c = 0; for (var i = 0; i < 4; i++) { c += PRIORITY_WEIGHTS[k][i]; if (x < c) return i + 1; } return 4; }

  // ---------- Helpers ----------
  function findOrCreate(table, keys, values) {
    var gr = new GlideRecord(table);
    for (var k in keys) gr.addQuery(k, keys[k]);
    gr.query();
    if (gr.next()) return gr.getUniqueValue();
    gr.initialize();
    for (var k2 in keys) gr.setValue(k2, keys[k2]);
    for (var k3 in (values || {})) gr.setValue(k3, values[k3]);
    return gr.insert();
  }
  function userName(name) { return name.toLowerCase().replace(/[^a-z ]/g, '').replace(/ +/g, '.'); }
  var USERS = {};
  function user(name) {
    if (!USERS[name]) {
      var parts = name.split(' ');
      USERS[name] = findOrCreate('sys_user', { user_name: userName(name) },
        { first_name: parts[0], last_name: parts.slice(1).join(' '), email: userName(name) + '@example.com' });
    }
    return USERS[name];
  }
  var GROUP_IDS = {};
  function group(name) {
    if (!GROUP_IDS[name]) GROUP_IDS[name] = findOrCreate('sys_user_group', { name: name }, { description: 'Created by the incident tracker seed script' });
    return GROUP_IDS[name];
  }
  function member(userId, groupId) { findOrCreate('sys_user_grmember', { user: userId, group: groupId }); }
  function hoursAgo(h) { var t = new GlideDateTime(); t.subtract(Math.round(h * HOUR)); return t; }

  // ---------- 1. Clean up an earlier run ----------
  if (RESET) {
    var old = new GlideRecord('incident');
    old.addQuery('correlation_id', MARK);
    old.query();
    var oldIds = [];
    while (old.next()) oldIds.push(old.getUniqueValue());
    if (oldIds.length) {
      var oldSla = new GlideRecord('task_sla');
      oldSla.addQuery('task', 'IN', oldIds.join(','));
      oldSla.deleteMultiple();
      var oldInc = new GlideRecord('incident');
      oldInc.addQuery('correlation_id', MARK);
      oldInc.setWorkflow(false);
      oldInc.deleteMultiple();
      log('Deleted ' + oldIds.length + ' incidents from an earlier run.');
    }
  }

  // ---------- 2. Groups, people and the roster ----------
  KEYS.forEach(function (k) {
    var gid = group(GROUPS[k].name);
    GROUPS[k].members.forEach(function (n) { member(user(n), gid); });
  });
  for (var og in OTHER_GROUPS) {
    var ogid = group(og);
    OTHER_GROUPS[og].forEach(function (n) { member(user(n), ogid); });
  }
  CALLERS.forEach(user);
  var groupOf = {}, ROSTER = [];
  KEYS.forEach(function (k) { GROUPS[k].members.forEach(function (n) { groupOf[n] = k; ROSTER.push(n); }); });
  log('Groups and ' + Object.keys(USERS).length + ' users ready.');

  // ---------- 3. Resolution SLA definitions ----------
  var SLA_DEF = {};
  var retroOk = true;
  [1, 2, 3, 4].forEach(function (p) {
    var name = 'Tracker P' + p + ' resolution (' + SLA_LABEL[p] + ')';
    var d = new GlideRecord('contract_sla');
    d.addQuery('name', name);
    d.query();
    var exists = d.next();
    if (!exists) { d.initialize(); d.setValue('name', name); }
    d.setValue('collection', 'incident');
    d.setValue('type', 'SLA');
    d.setValue('target', 'resolution');
    d.duration.setDateNumericValue(SLA_HOURS[p] * HOUR);
    d.setValue('schedule', '');                       // no schedule = 24x7 clock
    d.setValue('start_condition', 'priority=' + p + '^stateNOT IN6,7,8');
    d.setValue('stop_condition', 'stateIN6,7');       // Resolved or Closed
    d.setValue('pause_condition', 'state=3');         // On Hold
    d.setValue('cancel_condition', 'state=8');        // Canceled
    // Retroactive start: the clock starts at opened_at, not at the moment the SLA attaches.
    if (d.isValidField('retroactive') && d.isValidField('set_start_to')) {
      d.setValue('retroactive', true);
      d.setValue('set_start_to', 'opened_at');
    } else {
      retroOk = false;
    }
    d.setValue('active', true);
    SLA_DEF[p] = exists ? (d.update(), d.getUniqueValue()) : d.insert();
  });
  if (!retroOk) log('WARNING: retroactive start fields were not found on contract_sla. Open each "Tracker P# resolution" SLA definition and tick Retroactive start, Set start to = Opened, then run this script again.');
  log('SLA definitions ready.');

  // ---------- 4. Open incidents ----------
  function insertOpen(o) {
    var gr = new GlideRecord('incident');
    gr.initialize();
    gr.setValue('short_description', o.desc);
    gr.setValue('impact', IMPACT_URGENCY[o.p][0]);
    gr.setValue('urgency', IMPACT_URGENCY[o.p][1]);
    gr.setValue('caller_id', user(o.caller));
    gr.setValue('opened_by', user(o.by));
    gr.setValue('assignment_group', group(o.ag));
    if (o.to) gr.setValue('assigned_to', user(o.to));
    gr.setValue('state', o.state);
    if (o.state === 3) gr.setValue('hold_reason', 1); // Awaiting Caller
    gr.setValue('opened_at', hoursAgo(o.ageH).getValue());
    gr.setValue('contact_type', 'self-service');
    gr.setValue('correlation_id', MARK);
    return gr.insert(); // business rules run, so priority is calculated and the SLA attaches
  }
  var openIds = [];
  KEYS.forEach(function (k) {
    DESC[k].forEach(function (d) {
      var p = pickPriority(k), st = r();
      var state = st < 0.14 ? 1 : st < 0.8 ? 2 : 3;   // New, In Progress, On Hold
      var unassigned = state === 1 ? r() < 0.6 : r() < 0.04;
      var byUs = r() < 0.22;
      var opener = byUs ? pick(ROSTER) : pick(AGENTS);
      // Share of the SLA already used: above 1 means breached. On Hold ones stay inside it.
      var frac = state === 3 ? 0.25 + r() * 0.6 : r() < 0.14 ? 1 + r() * 0.4 : r() * 0.97;
      openIds.push(insertOpen({ desc: d, p: p, state: state, ag: GROUPS[k].name,
        to: unassigned ? '' : pick(GROUPS[k].members), caller: byUs ? opener : pick(CALLERS), by: opener,
        ageH: Math.max(0.2, SLA_HOURS[p] * frac) }));
    });
  });
  // Raised by us, owned by other teams
  RAISED_ELSEWHERE.forEach(function (e) {
    var opener = pick(ROSTER), st = r();
    var p = r() < 0.15 ? 2 : r() < 0.6 ? 3 : 4;
    var state = st < 0.2 ? 1 : st < 0.65 ? 2 : 3;
    var frac = state === 3 ? 0.2 + r() * 0.6 : r() * 1.3;
    openIds.push(insertOpen({ desc: e[1], p: p, state: state, ag: e[0], to: r() < 0.7 ? pick(OTHER_GROUPS[e[0]]) : '',
      caller: opener, by: opener, ageH: Math.max(0.5, SLA_HOURS[p] * frac) }));
  });
  log('Created ' + openIds.length + ' open incidents.');

  // ---------- 5. Resolved incidents over the last 8 weeks (trend + SLA met %) ----------
  // Inserted already resolved, with business rules off so the backdated times are kept,
  // and given a completed task_sla each, as the SLA engine would have done at the time.
  var RESOLVED_PER_WEEK = { po: 4, pm: 3, tech: 9 };
  var resolvedCount = 0;
  function insertResolved(o) {
    var gr = new GlideRecord('incident');
    gr.initialize();
    gr.setWorkflow(false);
    gr.setValue('short_description', o.desc);
    gr.setValue('impact', IMPACT_URGENCY[o.p][0]);
    gr.setValue('urgency', IMPACT_URGENCY[o.p][1]);
    gr.setValue('priority', o.p);
    gr.setValue('caller_id', user(o.caller));
    gr.setValue('opened_by', user(o.by));
    gr.setValue('assignment_group', group(o.ag));
    gr.setValue('assigned_to', user(o.to));
    gr.setValue('state', 6);
    gr.setValue('incident_state', 6);
    gr.setValue('opened_at', hoursAgo(o.openedH).getValue());
    gr.setValue('resolved_at', hoursAgo(o.resolvedH).getValue());
    gr.setValue('resolved_by', user(o.to));
    gr.setValue('close_code', 'Solution provided');
    gr.setValue('close_notes', 'Resolved (sample data).');
    gr.setValue('contact_type', 'self-service');
    gr.setValue('correlation_id', MARK);
    var id = gr.insert();

    var elapsed = o.openedH - o.resolvedH, dur = SLA_HOURS[o.p];
    var s = new GlideRecord('task_sla');
    s.initialize();
    s.setWorkflow(false);
    s.setValue('task', id);
    s.setValue('sla', SLA_DEF[o.p]);
    s.setValue('stage', 'completed');
    s.setValue('active', false);
    s.setValue('start_time', hoursAgo(o.openedH).getValue());
    s.setValue('end_time', hoursAgo(o.resolvedH).getValue());
    s.setValue('planned_end_time', hoursAgo(o.openedH - dur).getValue());
    s.setValue('has_breached', elapsed > dur);
    s.setValue('percentage', Math.round(elapsed / dur * 100));
    s.setValue('business_percentage', Math.round(elapsed / dur * 100));
    s.insert();
    resolvedCount++;
  }
  for (var w = 0; w < 8; w++) {
    KEYS.forEach(function (k) {
      var n = Math.round(RESOLVED_PER_WEEK[k] * (0.75 + r() * 0.5));
      for (var i = 0; i < n; i++) {
        var p = pickPriority(k);
        var resolvedH = (w * 7 + r() * 7) * 24;
        var openedH = resolvedH + SLA_HOURS[p] * (r() < 0.14 ? 1.05 + r() * 0.6 : 0.15 + r() * 0.8);
        var byUs = r() < 0.2, opener = byUs ? pick(ROSTER) : pick(AGENTS);
        insertResolved({ desc: pick(DESC[k]), p: p, ag: GROUPS[k].name, to: pick(GROUPS[k].members),
          caller: byUs ? opener : pick(CALLERS), by: opener, openedH: openedH, resolvedH: resolvedH });
      }
    });
    // A few raised by us and resolved by other teams
    for (var j = 0; j < 2; j++) {
      var e = pick(RAISED_ELSEWHERE), pe = r() < 0.5 ? 3 : 4, op = pick(ROSTER);
      var rh = (w * 7 + r() * 7) * 24;
      insertResolved({ desc: e[1], p: pe, ag: e[0], to: OTHER_GROUPS[e[0]][0], caller: op, by: op,
        openedH: rh + SLA_HOURS[pe] * (0.2 + r() * 1.1), resolvedH: rh });
    }
  }
  log('Created ' + resolvedCount + ' resolved incidents with completed SLAs.');

  // ---------- 6. Read-only integration user for the dashboard ----------
  var iu = new GlideRecord('sys_user');
  if (!iu.get('user_name', INTEGRATION_USER)) {
    iu.initialize();
    iu.setValue('user_name', INTEGRATION_USER);
    iu.setValue('first_name', 'Incident tracker');
    iu.setValue('last_name', 'Integration');
    iu.insert();
  }
  iu.setValue('web_service_access_only', true); // API only, cannot log in to the UI
  iu.setValue('password_needs_reset', false);
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  var pw = '';
  for (var c = 0; c < 20; c++) pw += chars.charAt(Math.floor(Math.random() * chars.length));
  pw += '#7a';                                  // one symbol, digit and lowercase for password rules
  iu.user_password.setDisplayValue(pw);
  iu.update();
  ['itil', 'snc_read_only'].forEach(function (roleName) {
    var role = new GlideRecord('sys_user_role');
    if (role.get('name', roleName)) findOrCreate('sys_user_has_role', { user: iu.getUniqueValue(), role: role.getUniqueValue() });
    else log('WARNING: role ' + roleName + ' not found.');
  });

  // ---------- 7. Check the SLA clocks attached as expected ----------
  var clocks = new GlideAggregate('task_sla');
  clocks.addQuery('task', 'IN', openIds.join(','));
  clocks.addQuery('sla', 'IN', [SLA_DEF[1], SLA_DEF[2], SLA_DEF[3], SLA_DEF[4]].join(','));
  clocks.addQuery('stage', 'IN', 'in_progress,paused');
  clocks.addAggregate('COUNT');
  clocks.query();
  var clockCount = clocks.next() ? parseInt(clocks.getAggregate('COUNT'), 10) : 0;
  var breached = new GlideAggregate('task_sla');
  breached.addQuery('task', 'IN', openIds.join(','));
  breached.addQuery('sla', 'IN', [SLA_DEF[1], SLA_DEF[2], SLA_DEF[3], SLA_DEF[4]].join(','));
  breached.addQuery('planned_end_time', '<', new GlideDateTime());
  breached.addQuery('stage', 'in_progress');
  breached.addAggregate('COUNT');
  breached.query();
  var breachedCount = breached.next() ? parseInt(breached.getAggregate('COUNT'), 10) : 0;
  log('Running SLA clocks on open incidents: ' + clockCount + ' (expect about 70), already past their deadline: ' + breachedCount + ' (expect roughly 5 to 15).');
  if (!clockCount) log('WARNING: no SLA clocks attached. Check the 4 "Tracker P# resolution" SLA definitions are active.');
  else if (!breachedCount) log('WARNING: no clock is past its deadline, so retroactive start may be off. See the troubleshooting section of docs/SERVICENOW_SETUP.md.');

  log('DONE. Copy these into Vercel environment variables:');
  log('SN_INSTANCE = ' + gs.getProperty('instance_name'));
  log('SN_USER = ' + INTEGRATION_USER);
  log('SN_PASSWORD = ' + pw);
})();
