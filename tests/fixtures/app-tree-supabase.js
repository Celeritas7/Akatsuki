// Synthetic Supabase stand-in for the app tree browser test. No network, one fixture owner.
(function () {
  if (window.__appTreeFixture) return;
  const owner = 'fixture-owner';
  const row = o => Object.assign({ user_id: owner }, o);
  const data = {
    akatsuki_apps: [
      row({ id: 'wf', name: 'Weekly Focus', role: 'app', pattern: 'stream', session: 'jwt', created_at: '2026-01-01' }),
      row({ id: 'cal', name: 'Calendar', role: 'app', pattern: 'stream', session: 'jwt', created_at: '2026-01-02' }),
      row({ id: 'chatak', name: 'Chatak', role: 'app', pattern: 'reply', session: 'jwt', created_at: '2026-01-03' }),
      row({ id: 'tts', name: 'Speech (Azure TTS)', role: 'api', pattern: 'reply', session: 'service', created_at: '2026-01-04' })
    ],
    akatsuki_app_plan: [],
    akatsuki_wf_app_progress: [
      row({ item_id: 'app:wf1', name: 'Weekly focus', active: true, wf_priority: 'H', five_rank: 3, open_tasks: 4, done_tasks: 1, last_activity: '2026-11-06T00:00:00Z' }),
      row({ item_id: 'app:cal1', name: 'Calender_app', active: true, wf_priority: 'M', five_rank: null, open_tasks: 2, done_tasks: 0, last_activity: '2026-11-05T00:00:00Z' }),
      row({ item_id: 'app:kg', name: 'KG chart', active: true, wf_priority: 'H', five_rank: 1, open_tasks: 0, done_tasks: 0, last_activity: '2026-11-30T00:00:00Z' }),
      row({ item_id: 'app:astro', name: 'Astrocyte', active: true, wf_priority: 'H', five_rank: null, open_tasks: 2, done_tasks: 0, last_activity: '2026-10-14T00:00:00Z' })
    ]
  };
  const fx = window.__appTreeFixture = { owner, data, reads: [], writes: [], treeMissing: window.__appTreeStartMissing === true, failNextWrite: null };
  const session = { user: { id: owner, email: 'fixture@example.test' }, access_token: 'fixture-token' };
  const TREE = ['akatsuki_app_plan', 'akatsuki_wf_app_progress'];
  function query(table) {
    const filters = []; let op = 'select', payload = null, limit = null, cols = '';
    const run = () => {
      fx.reads.push(op + ':' + table);
      if (fx.treeMissing && TREE.includes(table)) return { data: null, error: { code: 'PGRST205', message: 'Could not find the table public.' + table } };
      if (window.__appTreeNoPurpose && table === 'akatsuki_app_plan' && /purpose/.test(cols)) return { data: null, error: { code: '42703', message: 'column akatsuki_app_plan.purpose does not exist' } };
      if (op !== 'select') {
        fx.writes.push({ op, table, payload: JSON.parse(JSON.stringify(payload)) });
        if (fx.failNextWrite) { const error = fx.failNextWrite; fx.failNextWrite = null; return { data: null, error }; }
        if (table !== 'akatsuki_app_plan') return { data: null, error: { code: '42501', message: 'fixture: unexpected write' } };
        const rows = data[table];
        if (op === 'upsert') {
          for (const p of payload) {
            if (p.user_id !== owner) return { data: null, error: { code: '42501' } };
            if (p.wf_item_id && rows.some(r => r.app_key !== p.app_key && r.wf_item_id === p.wf_item_id)) return { data: null, error: { code: '23505' } };
            const found = rows.find(r => r.app_key === p.app_key);
            if (found) Object.assign(found, p); else rows.push(Object.assign({ status: null, priority: null, rank: null, wf_item_id: null }, p));
          }
        }
        if (op === 'delete') data[table] = rows.filter(r => !filters.every(f => f(r)));
        return { data: null, error: null };
      }
      let rows = (data[table] || []).filter(r => filters.every(f => f(r)));
      if (limit != null) rows = rows.slice(0, limit);
      return { data: JSON.parse(JSON.stringify(rows)), error: null, count: rows.length };
    };
    const q = {
      select(c) { cols = String(c || ''); return q; }, eq(k, v) { filters.push(r => r[k] === v); return q; }, in(k, v) { filters.push(r => v.includes(r[k])); return q; },
      order() { return q; }, limit(n) { limit = n; return q; }, gte() { return q; }, gt() { return q; }, lt() { return q; }, lte() { return q; },
      neq() { return q; }, is() { return q; }, not() { return q; }, or() { return q; }, range() { return q; },
      upsert(p) { op = 'upsert'; payload = Array.isArray(p) ? p : [p]; return q; },
      delete() { op = 'delete'; return q; }, update(p) { op = 'update'; payload = p; return q; }, insert(p) { op = 'insert'; payload = p; return q; },
      async maybeSingle() { const r = run(); return { data: r.data && r.data[0] || null, error: r.error }; },
      async single() { const r = run(); return { data: r.data && r.data[0] || null, error: r.error }; },
      then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); }
    };
    return q;
  }
  const client = {
    auth: { getSession: async () => ({ data: { session }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => ({}) },
    rpc: async () => ({ data: [], error: null }),
    channel() { const c = { on() { return c; }, subscribe() { return c; }, unsubscribe() {} }; return c; },
    removeChannel() {},
    from: query
  };
  window.supabase = { createClient: () => client };
})();
