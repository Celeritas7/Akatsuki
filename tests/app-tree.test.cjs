// R075 · App tree: model, pairing, writes allowlist, isolation from the Hub load and SQL shape.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const T = require('../js/akatsuki-app-tree.js');

const owner = 'owner-1';
const NOW = Date.parse('2026-12-13T12:00:00Z');
const hubApps = [
  { id: 'wf', name: 'Weekly Focus', role: 'app' }, { id: 'cal', name: 'Calendar', role: 'app' },
  { id: 'chatak', name: 'Chatak', role: 'app' }, { id: 'cost', name: 'Cost Management', role: 'app' },
  { id: 'travel', name: 'Travel Plan', role: 'app' }, { id: 'tts', name: 'Speech (Azure TTS)', role: 'api' }
];
const wf = [
  { user_id: owner, item_id: 'app:mr0vhqy33qn43', name: 'Weekly focus', active: true, wf_priority: 'H', five_rank: 3, open_tasks: 4, done_tasks: 1, last_activity: '2026-11-06T00:00:00Z' },
  { user_id: owner, item_id: 'app:cal1', name: 'Calender_app', active: true, wf_priority: 'H', five_rank: null, open_tasks: 2, done_tasks: 0, last_activity: '2026-11-05T00:00:00Z' },
  { user_id: owner, item_id: 'app:chat', name: 'Chatak app', active: true, wf_priority: 'H', five_rank: 4, open_tasks: 1, done_tasks: 0, last_activity: '2026-09-21T00:00:00Z' },
  { user_id: owner, item_id: 'app:cost', name: 'Cost_management', active: true, wf_priority: 'M', five_rank: null, open_tasks: 3, done_tasks: 0, last_activity: '2026-11-06T00:00:00Z' },
  { user_id: owner, item_id: 'app:mrr8bzglj1kr2', name: 'KG chart', active: true, wf_priority: 'H', five_rank: 1, open_tasks: 0, done_tasks: 0, last_activity: '2026-11-30T00:00:00Z' },
  { user_id: owner, item_id: 'app:astro', name: 'Astrocyte', active: true, wf_priority: 'H', five_rank: null, open_tasks: 2, done_tasks: 0, last_activity: '2026-10-14T00:00:00Z' },
  { user_id: owner, item_id: 'app:old', name: 'Old idea', active: false, wf_priority: null, five_rank: null, open_tasks: 0, done_tasks: 0, last_activity: null }
];

test('names pair across Akatsuki and Weekly Focus spellings', () => {
  const pair = (a, b) => T.close(T.normalizeName(a), T.normalizeName(b));
  assert(pair('Weekly Focus', 'Weekly focus'));
  assert(pair('Cost Management', 'Cost_management'));
  assert(pair('Calendar', 'Calender_app'));
  assert(pair('Chatak', 'Chatak app'));
  assert(pair('Health Log', 'HealthLog'));
  assert(pair('Japanese Study', 'Japanese study app'));
  assert(!pair('Travel Plan', 'Tapal'));
  assert(!pair('Setu', 'Sift'));
  assert.equal(T.wfKey('app:mrr8bzglj1kr2'), 'wf-mrr8bzglj1kr2');
  assert.equal(T.wfKey('app:Roadmap'), 'wf-roadmap');
});

test('tree: hub cards are signed, Weekly Focus-only apps are contract pending, services stay out', () => {
  const m = T.build({ hubApps, plans: [], wf, now: NOW });
  const by = Object.fromEntries(m.apps.map(a => [a.key, a]));
  assert.deepEqual(m.services, ['Speech (Azure TTS)']);
  assert(!by.tts);
  assert.equal(by.wf.contract, true); assert.equal(by.wf.wfItemId, 'app:mr0vhqy33qn43'); assert.equal(by.wf.pairing, 'auto');
  assert.equal(by.cal.wfItemId, 'app:cal1');
  assert.equal(by.travel.wfItemId, null); assert.equal(by.travel.pairing, 'unpaired');
  // KG chart is in the Five with no card: shown, contract pending, not removable.
  const kg = by['wf-mrr8bzglj1kr2'];
  assert.equal(kg.contract, false); assert.equal(kg.five, 1); assert.equal(kg.removable, false);
  // Astrocyte is not in the Five and was never added: offered to add, not in the tree.
  assert(!m.apps.some(a => a.name === 'Astrocyte'));
  assert.deepEqual(m.addable.map(w => w.name), ['Astrocyte']);
  assert.deepEqual(m.counts, { total: 6, ongoing: 0, pending: 1, unset: 6, purposed: 0 });
  assert.equal(by.cost.priority, 'medium'); assert.equal(by.cost.priorityFrom, 'wf');
  assert.equal(by.wf.lastLabel, 'active 5 weeks ago');
});

test('your status, priority and pairing win over Weekly Focus', () => {
  const plans = [
    { user_id: owner, app_key: 'wf', name: 'Weekly Focus', status: 'ongoing', priority: 'low', rank: 2, wf_item_id: null },
    { user_id: owner, app_key: 'cal', name: 'Calendar', status: 'paused', priority: null, rank: 1, wf_item_id: '' },
    { user_id: owner, app_key: 'travel', name: 'Travel Plan', status: 'done', priority: null, rank: null, wf_item_id: 'app:astro' },
    { user_id: owner, app_key: 'wf-mrr8bzglj1kr2', name: 'KG chart', status: 'ongoing', priority: null, rank: null, wf_item_id: null }
  ];
  const m = T.build({ hubApps, plans, wf, now: NOW });
  const by = Object.fromEntries(m.apps.map(a => [a.key, a]));
  assert.equal(by.wf.priority, 'low'); assert.equal(by.wf.priorityFrom, 'hub');
  assert.equal(by.cal.wfItemId, null); assert.equal(by.cal.pairing, 'none');
  assert.equal(by.travel.wfItemId, 'app:astro'); assert.equal(by.travel.pairing, 'stored');
  // A Five app saved before pairing keeps its Weekly Focus tasks.
  assert.equal(by['wf-mrr8bzglj1kr2'].wfItemId, 'app:mrr8bzglj1kr2');
  assert.equal(m.apps.filter(a => a.name === 'KG chart').length, 1);
  assert.deepEqual(m.groups.map(g => g.label), ['Ongoing', 'Paused', 'Done', 'Status not set']);
  assert.equal(m.counts.ongoing, 2);
  // Build order: your ranks first, Done left out, then the Five.
  assert.deepEqual(m.order.map(a => a.key).slice(0, 3), ['cal', 'wf', 'wf-mrr8bzglj1kr2']);
  assert(!m.order.some(a => a.key === 'travel'));
});

test('added apps are contract pending and can be removed; reorder renumbers', () => {
  const plans = [{ user_id: owner, app_key: 'wf-astro', name: 'Astrocyte', status: 'idea', wf_item_id: 'app:astro' }];
  const m = T.build({ hubApps, plans, wf, now: NOW });
  const astro = m.apps.find(a => a.key === 'wf-astro');
  assert.equal(astro.contract, false); assert.equal(astro.removable, true); assert.equal(astro.open, 2);
  assert.equal(m.addable.length, 0);
  const moved = T.reorder(m.order, m.order[2].key, -1);
  assert.deepEqual(moved.map(r => r.rank), m.order.map((_, i) => i + 1));
  assert.equal(moved[1].app_key, m.order[2].key);
  assert.deepEqual(T.reorder(m.order, m.order[0].key, -1), []);
});

test('writes send only plan columns for this owner', () => {
  const rows = T.planRows(owner, [{ app_key: 'wf', name: 'Weekly Focus', status: 'ongoing', user_id: 'someone-else', priority: 'high', rank: 3 }], 'status');
  assert.deepEqual(rows, [{ user_id: owner, app_key: 'wf', name: 'Weekly Focus', status: 'ongoing' }]);
  assert.deepEqual(T.planRows(owner, [{ app_key: 'wf', name: 'W', status: 'nonsense' }], 'status')[0].status, null);
  assert.throws(() => T.planRows(owner, [{ app_key: 'Bad Key', name: 'x' }], 'status'));
  assert.throws(() => T.planRows(owner, [{ app_key: 'wf', name: 'x' }], 'user_id'));
  assert.deepEqual(T.planRows(owner, [{ app_key: 'wf-astro', name: 'Astrocyte', wf_item_id: 'app:astro' }], 'add')[0],
    { user_id: owner, app_key: 'wf-astro', name: 'Astrocyte', wf_item_id: 'app:astro' });
});

test('load reads only its own two sources and refuses other owners', async () => {
  const reads = [];
  const sb = rows => ({ from(t) { reads.push(t); const q = { select: () => q, eq: () => q, limit: async () => rows[t] }; return q; } });
  const ok = await T.load(sb({ akatsuki_app_plan: { data: [] }, akatsuki_wf_app_progress: { data: wf } }), owner);
  assert.deepEqual(reads, ['akatsuki_app_plan', 'akatsuki_wf_app_progress']);
  assert.equal(ok.wf.length, wf.length);
  await assert.rejects(T.load(sb({ akatsuki_app_plan: { data: [{ user_id: 'x' }] }, akatsuki_wf_app_progress: { data: [] } }), owner), e => e.code === 'AK_SCOPE');
  await assert.rejects(T.load(sb({ akatsuki_app_plan: { data: null, error: { code: 'PGRST205' } }, akatsuki_wf_app_progress: { data: [] } }), owner),
    e => T.classify(e).status === 'unavailable');
  assert.equal(T.classify({ code: '42P01' }).status, 'unavailable');
  assert.match(T.classify({ code: '42P01' }).message, /R075/);
  assert.equal(T.classify({ code: '08006' }).status, 'error');
});

test('the Hub load never waits on the tree, and the tree is wired into the page', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const live = html.slice(html.indexOf('  async loadLive() {'), html.indexOf('  _todayRequest = 0;'));
  const all = live.slice(live.indexOf('Promise.all(['), live.indexOf(']);'));
  assert(!/akatsuki_app_plan|akatsuki_wf_app_progress|loadTree/.test(all), 'tree must stay out of the Hub Promise.all');
  assert(/this\.loadTree\(\);/.test(live));
  assert(html.includes('<script src="js/akatsuki-app-tree.js"></script>'));
  const hub = html.slice(html.indexOf('<sc-if value="{{ isHub }}"'));
  assert(hub.indexOf('id="app-tree"') > hub.indexOf('label="open health findings"'));
  assert(hub.indexOf('id="app-tree"') < hub.indexOf('📍 Location'));
  assert(fs.readFileSync('sw.js', 'utf8').includes('./js/akatsuki-app-tree.js'));
  assert.doesNotMatch(fs.readFileSync('js/config.js', 'utf8'), /R085-R3A-RR4'/);
});

test('R075 is owner-only, read-only toward Weekly Focus and has no anon access', () => {
  const sql = fs.readFileSync('sql/akatsuki_app_plan_R075.sql', 'utf8');
  const code = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
  assert.match(code, /enable row level security/);
  assert.match(code, /with \(security_invoker = on\)/);
  assert.match(code, /revoke all on public\.akatsuki_app_plan from public, anon/);
  assert.match(code, /revoke all on public\.akatsuki_wf_app_progress from public, anon/);
  assert.doesNotMatch(code, /grant [^;]* to anon/i);
  assert.doesNotMatch(code, /(insert into|update|delete from|alter table|drop [a-z]+ [^;]*)\s+(public\.)?weekly_focus/i);
  for (const p of ['select', 'insert', 'update', 'delete']) assert.match(code, new RegExp(`for ${p} to authenticated`));
});

test('R088 purposes: trimmed, capped, blank clears, never mixed into other saves', () => {
  const r = T.planRows(owner, [{ app_key: 'cal', name: 'Calendar', purpose: '  Dates ', links_note: ' ' , status: 'done' }], 'purpose')[0];
  assert.deepEqual(r, { user_id: owner, app_key: 'cal', name: 'Calendar', purpose: 'Dates', links_note: null });
  assert.equal(T.planRows(owner, [{ app_key: 'cal', name: 'C', purpose: 'x'.repeat(2000) }], 'purpose')[0].purpose.length, 1000);
  assert(!('purpose' in T.planRows(owner, [{ app_key: 'cal', name: 'C', purpose: 'x' }], 'status')[0]));
  const m = T.build({ hubApps, wf, plans: [{ app_key: 'cal', name: 'Calendar', purpose: 'Dates', links_note: 'Reads tasks' }], now: NOW });
  assert.equal(m.counts.purposed, 1);
  assert.equal(T.purposeText(m.apps), 'Calendar: Dates\n  Links: Reads tasks');
});
