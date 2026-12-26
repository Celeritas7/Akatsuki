/* R075 · App tree on the Hub tab.
   Akatsuki is the root and every app hangs off it. An app with a Hub card has signed its contract;
   an app known only from Weekly Focus is shown with "Contract pending".
   Status, priority and build order are what the owner sets (akatsuki_app_plan).
   Weekly Focus progress is read through the read-only view akatsuki_wf_app_progress; nothing is
   written to Weekly Focus. The tree loads on its own, so a missing table never breaks the Hub. */
(function () {
  const PLAN = 'akatsuki_app_plan', PROGRESS = 'akatsuki_wf_app_progress';
  const WF_URL = 'https://celeritas7.github.io/Weekly_focus/';
  const STATUS = [
    ['ongoing', 'Ongoing'], ['paused', 'Paused'], ['idea', 'Idea'], ['done', 'Done']
  ];
  const STATUS_LABEL = Object.fromEntries(STATUS);
  const PRIORITY = [['high', 'High'], ['medium', 'Medium'], ['low', 'Low']];
  const PRIORITY_LABEL = Object.fromEntries(PRIORITY);
  const WF_PRIORITY = { H: 'high', M: 'medium', L: 'low' };
  const WEIGHT = { high: 3, medium: 2, low: 1 };
  const LIMIT = 500;

  function classify(error) {
    const message = String(error && error.message || '');
    const code = String(error && error.code || '');
    if (code === '42P01' || code === 'PGRST205' || /akatsuki_app_plan|akatsuki_wf_app_progress/i.test(message) && /not find|does not exist/i.test(message))
      return { status: 'unavailable', message: 'The app tree is not set up in the database yet. Run sql/akatsuki_app_plan_R075.sql once in the Supabase SQL Editor. The rest of the Hub works as before.' };
    if (code === '42501' || code === 'PGRST301')
      return { status: 'error', message: 'The app tree could not be read for this account. Sign in again and refresh.' };
    if (code === 'AK_SCOPE') return { status: 'error', message: 'The app tree answer did not match this account, so it was not shown.' };
    return { status: 'error', message: 'The app tree could not be loaded. Check your connection and try again.' };
  }

  async function load(sb, owner) {
    if (!sb || !owner) throw Object.assign(new Error('Sign in first'), { code: '42501' });
    const COLS = 'user_id,app_key,name,status,priority,rank,wf_item_id,updated_at';
    const plans = cols => sb.from(PLAN).select(cols).eq('user_id', owner).limit(LIMIT);
    let purposeReady = true;
    const readPlans = async () => {
      const r = await plans(COLS + ',purpose,links_note');
      if (!r.error || !['42703', 'PGRST204'].includes(r.error.code)) return r;
      purposeReady = false; return plans(COLS); // R088 not run yet: the rest of the tree still works
    };
    const [plan, wf] = await Promise.all([
      readPlans(),
      sb.from(PROGRESS).select('user_id,item_id,name,app_group,list_order,active,wf_priority,five_rank,open_tasks,done_tasks,last_activity').eq('user_id', owner).limit(LIMIT)
    ]);
    for (const r of [plan, wf]) {
      if (r.error) throw r.error;
      if (!Array.isArray(r.data) || r.data.some(row => row.user_id !== owner)) throw Object.assign(new Error('scope'), { code: 'AK_SCOPE' });
    }
    return { plans: plan.data, wf: wf.data, purposeReady };
  }

  // Only these columns ever leave the page, and only for this owner.
  function planRows(owner, rows, field) {
    if (!['status', 'priority', 'rank', 'wf_item_id', 'add', 'purpose'].includes(field)) throw new Error('Unknown field');
    return rows.map(r => {
      const app_key = String(r.app_key || ''), name = String(r.name || '').trim().slice(0, 80);
      if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(app_key) || !name) throw new Error('Bad app key');
      const row = { user_id: owner, app_key, name };
      if (field === 'status') row.status = STATUS_LABEL[r.status] ? r.status : null;
      if (field === 'priority') row.priority = PRIORITY_LABEL[r.priority] ? r.priority : null;
      if (field === 'rank') row.rank = Number.isInteger(r.rank) && r.rank >= 1 && r.rank <= 999 ? r.rank : null;
      if (field === 'wf_item_id' || field === 'add') row.wf_item_id = r.wf_item_id == null ? null : String(r.wf_item_id).slice(0, 80);
      if (field === 'purpose') { row.purpose = words(r.purpose); row.links_note = words(r.links_note); }
      return row;
    });
  }
  const words = v => String(v || '').trim().slice(0, 1000) || null;

  // Plain text of every purpose, to hand to a chat that has to choose the app for a task.
  function purposeText(apps) {
    return apps.filter(a => a.purpose || a.linksNote).map(a => [a.name + (a.purpose ? ': ' + a.purpose : ''),
      a.linksNote ? '  Links: ' + a.linksNote : ''].filter(Boolean).join('\n')).join('\n');
  }

  async function save(sb, owner, rows, field) {
    const payload = planRows(owner, rows, field);
    if (!payload.length) return;
    const { error } = await sb.from(PLAN).upsert(payload, { onConflict: 'user_id,app_key' });
    if (error) throw error;
  }

  async function remove(sb, owner, appKey) {
    const { error } = await sb.from(PLAN).delete().eq('user_id', owner).eq('app_key', appKey);
    if (error) throw error;
  }

  // "Chatak app" ≈ "Chatak", "Cost_management" ≈ "Cost Management", "Calender_app" ≈ "Calendar".
  function normalizeName(name) {
    return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '').replace(/app$/, '');
  }
  function close(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
  }

  function wfKey(itemId) {
    const slug = String(itemId || '').toLowerCase().replace(/^app:/, '').replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    return ('wf-' + (slug || 'item')).slice(0, 40);
  }

  function days(value, now) {
    const t = value ? Date.parse(value) : NaN;
    return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 864e5)) : null;
  }
  function ago(value, now) {
    const n = days(value, now);
    if (n == null) return 'no task activity';
    if (n === 0) return 'active today';
    if (n === 1) return 'active yesterday';
    if (n < 14) return 'active ' + n + ' days ago';
    if (n < 60) return 'active ' + Math.round(n / 7) + ' weeks ago';
    return 'active ' + Math.round(n / 30) + ' months ago';
  }

  // hubApps: Hub cards [{id,name,role}]; plans: akatsuki_app_plan rows; wf: progress rows.
  function build({ hubApps = [], plans = [], wf = [], now = Date.now() } = {}) {
    const cards = hubApps.filter(a => a && a.id && (a.role || 'app') !== 'api');
    const services = hubApps.filter(a => a && a.role === 'api').map(a => a.name);
    const planBy = new Map(plans.map(p => [p.app_key, p]));
    const wfBy = new Map(wf.map(w => [w.item_id, w]));
    const claimed = new Set(plans.map(p => p.wf_item_id).filter(Boolean));
    const cardKeys = new Set(cards.map(c => c.id));

    const pairOf = (key, name) => {
      const p = planBy.get(key);
      if (p && p.wf_item_id != null) {
        if (p.wf_item_id === '') return { item: null, how: 'none' };
        return { item: wfBy.get(p.wf_item_id) || null, how: 'stored', missing: !wfBy.has(p.wf_item_id) };
      }
      const n = normalizeName(name);
      const hits = wf.filter(w => !claimed.has(w.item_id) && close(normalizeName(w.name), n));
      return hits.length === 1 ? { item: hits[0], how: 'auto' } : { item: null, how: 'unpaired' };
    };

    const apps = [];
    for (const c of cards) apps.push({ key: c.id, name: c.name, contract: true, ...pairOf(c.id, c.name) });
    // Contract pending: apps you added from Weekly Focus, plus anything in the Five with no card.
    for (const p of plans) {
      if (cardKeys.has(p.app_key)) continue;
      // A Five app saved before it was paired keeps its Weekly Focus item through its key.
      const item = p.wf_item_id ? wfBy.get(p.wf_item_id) || null
        : p.wf_item_id == null ? wf.find(w => wfKey(w.item_id) === p.app_key && !claimed.has(w.item_id)) || null : null;
      apps.push({ key: p.app_key, name: p.name, contract: false, item, how: p.wf_item_id ? 'stored' : item ? 'auto' : 'none', stored: true });
    }
    const pairedIds = new Set(apps.map(a => a.item && a.item.item_id).filter(Boolean));
    for (const w of wf) {
      if (w.five_rank && !pairedIds.has(w.item_id)) {
        const key = wfKey(w.item_id);
        if (apps.some(a => a.key === key)) continue;
        apps.push({ key, name: w.name, contract: false, item: w, how: 'auto', fromFive: true });
        pairedIds.add(w.item_id);
      }
    }

    const out = apps.map(a => {
      const p = planBy.get(a.key) || {};
      const w = a.item;
      const hubPriority = PRIORITY_LABEL[p.priority] ? p.priority : null;
      const wfPriority = w && WF_PRIORITY[w.wf_priority] || null;
      const priority = hubPriority || wfPriority;
      return {
        key: a.key, name: a.name, contract: a.contract, stored: !!a.stored || !!planBy.get(a.key),
        purpose: p.purpose || '', linksNote: p.links_note || '',
        removable: !a.contract && !!planBy.get(a.key) && !p.purpose && !p.links_note && !(a.item && a.item.five_rank),
        status: STATUS_LABEL[p.status] ? p.status : null,
        priority, priorityFrom: hubPriority ? 'hub' : wfPriority ? 'wf' : null,
        rank: Number.isInteger(p.rank) ? p.rank : null,
        five: w && w.five_rank || null,
        wfItemId: w ? w.item_id : null, wfName: w ? w.name : null, pairing: a.how, pairMissing: !!a.missing,
        open: w ? Number(w.open_tasks) || 0 : 0, done: w ? Number(w.done_tasks) || 0 : 0,
        last: w ? w.last_activity || null : null, lastLabel: w ? ago(w.last_activity, now) : 'not paired with Weekly Focus',
        daysIdle: w ? days(w.last_activity, now) : null
      };
    });

    const byName = (a, b) => a.name.localeCompare(b.name);
    const groups = [...STATUS.map(([s, label]) => ({ status: s, label })), { status: null, label: 'Status not set' }]
      .map(g => ({ ...g, apps: out.filter(a => a.status === g.status).sort((a, b) => (a.contract === b.contract ? 0 : a.contract ? -1 : 1) || byName(a, b)) }))
      .filter(g => g.apps.length);

    const order = out.filter(a => a.status !== 'done').sort((a, b) =>
      (a.rank ?? 1e4) - (b.rank ?? 1e4) || (a.five ?? 99) - (b.five ?? 99) ||
      (WEIGHT[b.priority] || 0) - (WEIGHT[a.priority] || 0) || (a.daysIdle ?? 1e5) - (b.daysIdle ?? 1e5) || byName(a, b));

    const taken = new Set(out.map(a => a.wfItemId).filter(Boolean));
    const addable = wf.filter(w => w.active && !taken.has(w.item_id))
      .sort((a, b) => (Date.parse(b.last_activity || 0) || 0) - (Date.parse(a.last_activity || 0) || 0) || String(a.name).localeCompare(String(b.name)));

    return {
      apps: out, groups, order, addable, services,
      wfItems: wf.slice().sort((a, b) => String(a.name).localeCompare(String(b.name))),
      counts: {
        total: out.length, ongoing: out.filter(a => a.status === 'ongoing').length,
        pending: out.filter(a => !a.contract).length, unset: out.filter(a => !a.status).length,
        purposed: out.filter(a => a.purpose).length
      }
    };
  }

  // New build order after moving one app; returns rows whose rank changed.
  function reorder(order, key, delta) {
    const keys = order.map(a => a.key), i = keys.indexOf(key), j = i + delta;
    if (i < 0 || j < 0 || j >= keys.length) return [];
    [keys[i], keys[j]] = [keys[j], keys[i]];
    const by = new Map(order.map(a => [a.key, a]));
    return keys.map((k, n) => ({ app: by.get(k), rank: n + 1 })).filter(x => x.app.rank !== x.rank)
      .map(x => ({ app_key: x.app.key, name: x.app.name, rank: x.rank }));
  }

  const api = { classify, load, save, purposeText, remove, planRows, build, reorder, normalizeName, close, wfKey, ago,
    STATUS, STATUS_LABEL, PRIORITY, PRIORITY_LABEL, WF_URL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.AkatsukiAppTree = api;
})();
