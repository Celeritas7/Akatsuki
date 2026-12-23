// R077 · Shop prompts: settings module, notification tap target, push message, SQL file shape.
// The database behaviour itself (fires at 5 not 4, excluded classes, 2-hour guard, two devices,
// quiet hours, failure never blocks a visit write) is covered by tests/shop-prompt.sql.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const P = require('../js/akatsuki-shop-prompt.js');

test('settings row maps to the form and back to the RPC arguments', () => {
  const d = P.fromRow({ user_id: 'u', enabled: true, min_stay_s: 420, quiet_start: '22:00:00', quiet_end: '07:00:00', timezone: 'Asia/Tokyo', excluded_classes: ['transit', 'home'] });
  assert.deepEqual(d, { enabled: true, minutes: 7, quietOn: true, quietStart: '22:00', quietEnd: '07:00', excluded: ['home', 'transit'], timezone: 'Asia/Tokyo' });
  assert.deepEqual(P.toArgs(d), { p_enabled: true, p_min_minutes: 7, p_quiet_start: '22:00', p_quiet_end: '07:00', p_excluded_classes: ['home', 'transit'], p_timezone: 'Asia/Tokyo' });
  const none = P.fromRow(null);
  assert.equal(none.enabled, true); assert.equal(none.minutes, 5); assert.equal(none.quietOn, false);
  assert.deepEqual(none.excluded, ['home', 'office', 'transit']);
  assert.equal(P.toArgs({ ...none, quietOn: false }).p_quiet_start, null);
  assert.equal(P.summary(d), 'On · after 7 min · quiet 22:00–07:00 · not at Home, Transit');
  assert.equal(P.summary({ ...d, enabled: false }), 'Off');
});

test('form validation gives plain messages and drops unknown classes', () => {
  const base = P.fromRow(null);
  for (const [draft, msg] of [[{ ...base, minutes: 0 }, /1–120/], [{ ...base, minutes: 121 }, /1–120/], [{ ...base, minutes: 2.5 }, /1–120/],
    [{ ...base, quietOn: true, quietStart: '', quietEnd: '07:00' }, /start and an end/], [{ ...base, quietOn: true, quietStart: '07:00', quietEnd: '07:00' }, /different/]]) {
    assert.throws(() => P.toArgs(draft), e => e.code === 'AK_INPUT' && msg.test(e.message) && P.classify(e).message === e.message);
  }
  assert.deepEqual(P.toArgs({ ...base, excluded: ['out', 'shop', 'home', 'out'] }, ['home', 'office', 'transit', 'cafe', 'out']).p_excluded_classes, ['home', 'out']);
});

test('errors are classified; a missing table names the SQL file to run', () => {
  assert.match(P.classify({ code: '42P01' }).message, /sql\/akatsuki_shop_prompt_R077\.sql/);
  assert.equal(P.classify({ code: 'PGRST205', message: 'Could not find the table public.akatsuki_shop_prompt_settings' }).status, 'unavailable');
  assert.equal(P.classify({ code: 'PGRST202', message: 'Could not find the function public.akatsuki_shop_prompt_settings_set' }).status, 'unavailable');
  assert.match(P.classify({ code: '42501' }).message, /Sign in again/);
  assert.match(P.classify({ code: '22023', message: 'quiet hours need both a start and an end' }).message, /^Not saved: quiet hours/);
  assert.match(P.classify({ code: '08006' }).message, /connection/);
});

test('load and save stay inside the signed-in owner', async () => {
  const calls = [];
  const sb = rows => ({
    from(t) { const q = { select() { calls.push(['select', t]); return q; }, eq(k, v) { calls.push(['eq', k, v]); return q; }, limit() { return Promise.resolve({ data: rows, error: null }); } }; return q; },
    rpc(name, args) { calls.push(['rpc', name, args]); return Promise.resolve({ data: { user_id: 'owner', enabled: false, min_stay_s: 600, quiet_start: null, quiet_end: null, timezone: 'Asia/Tokyo', excluded_classes: ['home'] }, error: null }); }
  });
  assert.equal((await P.load(sb([]), 'owner')).minutes, 5);
  assert.deepEqual(calls.slice(0, 2), [['select', 'akatsuki_shop_prompt_settings'], ['eq', 'user_id', 'owner']]);
  await assert.rejects(P.load(sb([{ user_id: 'someone-else', enabled: true }]), 'owner'), e => e.code === 'AK_SCOPE');
  await assert.rejects(P.load(null, 'owner'), e => e.code === '42501');
  const saved = await P.save(sb([]), 'owner', { ...P.fromRow(null), enabled: false, minutes: 10 });
  assert.deepEqual(saved, { enabled: false, minutes: 10, quietOn: false, quietStart: '22:00', quietEnd: '07:00', excluded: ['home'], timezone: 'Asia/Tokyo' });
  assert.deepEqual(calls.at(-1), ['rpc', 'akatsuki_shop_prompt_settings_set', { p_enabled: false, p_min_minutes: 10, p_quiet_start: null, p_quiet_end: null, p_excluded_classes: ['home', 'office', 'transit'], p_timezone: 'Asia/Tokyo' }]);
  await assert.rejects(P.save(sb([]), 'not-owner', P.fromRow(null)), e => e.code === 'AK_SCOPE');
});

// The notification tap: run sw.js's handler with a fake worker scope.
function serviceWorker() {
  const listeners = {}, opened = [], focused = [];
  const scope = 'https://celeritas7.github.io/Akatsuki/';
  const ctx = {
    URL, Promise, console,
    caches: { open: async () => ({ addAll: async () => {} }), keys: async () => [], match: async () => null },
    fetch: async () => ({}),
    self: null
  };
  ctx.self = {
    registration: { scope, showNotification: async () => {} }, location: new URL(scope + 'sw.js'),
    addEventListener: (t, f) => { listeners[t] = f; },
    skipWaiting() {}, importScripts() {},
    clients: {
      claim: async () => {},
      matchAll: async () => ctx.windows || [],
      openWindow: async url => { opened.push(url); }
    }
  };
  ctx.importScripts = () => {};
  ctx.windows = [];
  vm.createContext(ctx);
  vm.runInContext(read('sw.js'), ctx);
  const click = async url => {
    let wait = Promise.resolve();
    listeners.notificationclick({ notification: { data: url === undefined ? undefined : { url }, close() {} }, waitUntil: p => { wait = p; } });
    await wait;
  };
  return { ctx, click, opened, focused, scope };
}

test('a tap on a Cost link opens Cost; a normal broadcast keeps the hub behaviour', async () => {
  const sw = serviceWorker();
  const link = 'https://celeritas7.github.io/Cost_management/?ak=shop_prompt&device=ot%3Apixel&since=2026-12-23T05%3A12%3A00.000000Z';
  // Even with the hub already open, an outside link opens that link (not the hub).
  sw.ctx.windows = [{ url: sw.scope + '#hub', focus: async () => { sw.focused.push('hub'); } }];
  await sw.click(link);
  assert.deepEqual(sw.opened, [link]); assert.deepEqual(sw.focused, []);
  // Normal broadcast with the hub open: focus it, open nothing (today's behaviour).
  await sw.click(sw.scope + '#broadcast');
  assert.deepEqual(sw.opened, [link]); assert.deepEqual(sw.focused, ['hub']);
  // Normal broadcast with no hub window: open the hub url.
  sw.ctx.windows = [];
  await sw.click(sw.scope + '#broadcast');
  assert.equal(sw.opened.at(-1), sw.scope + '#broadcast');
  // Missing url or a non-https outside url falls back to the hub.
  await sw.click(undefined);
  assert.equal(sw.opened.at(-1), sw.scope + '#broadcast');
  await sw.click('javascript:alert(1)');
  assert.equal(sw.opened.at(-1), sw.scope + '#broadcast');
});

test('the settings module is cached with the shell and the build marker moved', () => {
  const sw = read('sw.js'), html = read('index.html'), config = read('js/config.js');
  assert.match(sw, /'\.\/js\/akatsuki-shop-prompt\.js'/);
  assert.match(html, /<script src="js\/akatsuki-shop-prompt\.js"><\/script>/);
  assert.doesNotMatch(config, /AKATSUKI_BUILD = 'R085-R3A-TREE1'/);
  assert.match(html, /aria-label="Shop prompts"/);
});

test('push: shop prompts use the stored Cost link; other broadcasts are sent exactly as before', () => {
  const src = read('supabase/functions/akatsuki-broadcast-push/index.ts');
  assert.match(src, /const SHOP_TITLE = 'Shopped here\? Add it to Cost';/);
  assert.match(src, /body: b\.body \|\| "You've been here 5 minutes", url: p\.link_url/);
  assert.match(src, /\.select\('id,category,link_url,expires_at'\)\.in\('id', ids\)\.eq\('category', SHOP_PROMPT\)/);
  // The normal broadcast message is untouched.
  assert.match(src, /\{ title: '🌑 ' \+ b\.title, body: b\.body \|\| 'Due now\. Open any app to answer\.', url: HUB_URL, tag: 'ak-bc-' \+ b\.id, broadcast_id: b\.id \}, validity\.valid_until\)/);
  assert.match(src, /const HUB_URL = 'https:\/\/celeritas7\.github\.io\/Akatsuki\/#broadcast';/);
});

test('panel archive and activity leave shop prompts out', () => {
  const src = read('js/akatsuki-broadcast-panel.js');
  assert.equal((src.match(/\.neq\('category',SHOP_PROMPT\)/g) || []).length, 2, 'both Archive queries filter in the database (they are capped at 100)');
  assert.match(src, /const sched=rows\.filter\(row=>row\.category!==SHOP_PROMPT\)/);
  assert.match(src, /sched = \(list \|\| \[\]\)\.filter\(row => row\.category !== SHOP_PROMPT\)/);
  assert.match(src, /e\.details\?\.category !== SHOP_PROMPT/);
});

test('R077 SQL: one marked Cost address constant, allow-listed link, no coordinates in what others read', () => {
  const sql = read('sql/akatsuki_shop_prompt_R077.sql');
  assert.match(sql, /COST ADDRESS/);
  assert.equal((sql.match(/https:\/\/celeritas7\.github\.io\/Cost_management\//g) || []).length, 1, 'the Cost address appears once, in the constant');
  assert.match(sql, /akatsuki_broadcasts_link_url_allowed/);
  assert.match(sql, /'cost\.shop_prompt'/);
  assert.match(sql, /cron\.schedule\('akatsuki-shop-prompt', *'\* \* \* \* \*'/);
  assert.doesNotMatch(sql, /alter table public\.akatsuki_stop_settings/i, 'dwell_s is not touched');
  assert.doesNotMatch(sql, /create (or replace )?view public\.akatsuki_(where_now|visits_recent)/i, 'the visit views are not changed');
  assert.doesNotMatch(sql, /\b(lat|lng)\b[^\n]*(link|url|meta|schema)/i);
  // No personal data or secrets in the public repo.
  assert.doesNotMatch(sql, /@gmail\.com|sk_live|service_role'/i);
});
