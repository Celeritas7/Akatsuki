/* R087 · Habit checklist (habits.html): every app's habits on one sheet to print and tick by hand.
   Reads view akatsuki_habit_checklist; changes go through its functions. Ticks are not stored. */
(function () {
  const VIEW = 'akatsuki_habit_checklist';
  const APPS = { astrocyte: 'Astrocyte', wf: 'Weekly Focus', screentoll: 'ScreenToll', food: 'Food Department', sukkiri: 'Sukkiri', hub: 'Akatsuki' };
  const SLOTS = [['morning', 'Morning'], ['day', 'During the day'], ['evening', 'Evening'], ['any', 'Any time']];
  const CADENCE = [['daily', 'Every day'], ['weekly', 'Once a week'], ['note', 'Reminder, no box']];
  const appName = id => APPS[id] || id;

  function classify(e) {
    const code = String(e && e.code || ''), message = String(e && e.message || '');
    if (['42P01', 'PGRST205', 'PGRST202', '42883'].includes(code)) return 'The habit list is not set up in the database yet. Run sql/akatsuki_habits_R087.sql once in the Supabase SQL Editor.';
    if (['42501', 'PGRST301', 'PGRST303'].includes(code)) return 'Sign in again on the hub, then reload this page.';
    if (['22023', 'P0002'].includes(code) && message) return message + '.';
    return 'That did not work. Check your connection and try again.';
  }
  const parseLines = text => String(text || '').split(/\r?\n/).map(l => l.replace(/^\s*(?:[-*•□☐]|\[[ x]?\]|\d+[.)])\s+/i, '').trim()).filter(Boolean);
  const byOrder = (a, b) => (a.sort - b.sort) || String(a.created_at).localeCompare(String(b.created_at)) || a.title.localeCompare(b.title);
  function groups(rows) {
    const daily = rows.filter(r => r.cadence === 'daily');
    return [
      ...SLOTS.map(([key, label]) => ({ key, label, rows: daily.filter(r => r.slot === key).sort(byOrder) })),
      { key: 'weekly', label: 'Once this week', rows: rows.filter(r => r.cadence === 'weekly').sort(byOrder) },
      { key: 'note', label: 'Keep in mind', rows: rows.filter(r => r.cadence === 'note').sort(byOrder) }
    ].filter(g => g.rows.length);
  }
  const at = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const keyOf = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  function week(key) { // Monday to Sunday
    const d = at(key), mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7, 12);
    return Array.from({ length: 7 }, (_, i) => new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i, 12));
  }
  async function load(sb, owner) {
    const { data, error } = await sb.from(VIEW).select('user_id,app,source_id,title,cadence,slot,added_by,breaking,sort,created_at').eq('user_id', owner).limit(500);
    if (error) throw error;
    if (!Array.isArray(data) || data.some(r => r.user_id !== owner)) throw new Error('scope');
    return data;
  }

  function mount(root, sb, doc = document) {
    const el = (tag, attrs = {}, ...kids) => {
      const n = doc.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (v === true) n.setAttribute(k, ''); else if (v !== false && v != null) n.setAttribute(k, v);
      n.append(...kids.filter(x => x != null)); return n;
    };
    const S = { owner: null, rows: null, mode: 'day', date: keyOf(new Date()), status: '', busy: false, open: '' };
    const status = el('p', { role: 'status', 'aria-live': 'polite', class: 'note' });
    const top = el('div', { class: 'screen' }), sheet = el('section', { class: 'sheet', 'aria-label': 'Sheet to print' }), below = el('div', { class: 'screen' });
    root.append(top, sheet, below);
    const say = t => { S.status = t; status.textContent = t; };
    const pick = (label, value, options, onchange) => el('label', {}, el('span', { class: 'note' }, label),
      el('select', { class: 'field', onchange: e => onchange && onchange(e.target.value) }, ...options.map(([v, t]) => el('option', { value: v, selected: v === value }, t))));

    // ── what gets printed ──
    function drawSheet() {
      sheet.replaceChildren(); sheet.hidden = !S.rows || !S.rows.length;
      if (sheet.hidden) return;
      const isWeek = S.mode === 'week', days = week(S.date), fmt = (d, o) => d.toLocaleDateString('en-GB', o);
      sheet.className = 'sheet ' + S.mode;
      sheet.append(el('header', {}, el('h2', {}, isWeek ? 'Habits this week' : 'Habits today'),
        el('span', {}, isWeek ? fmt(days[0], { day: 'numeric', month: 'short' }) + ' – ' + fmt(days[6], { day: 'numeric', month: 'short', year: 'numeric' })
          : fmt(at(S.date), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))));
      const table = el('table', {});
      if (isWeek) table.append(el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Habit'),
        ...days.map(d => el('th', { scope: 'col', class: 'tick' }, fmt(d, { weekday: 'short' }).slice(0, 2), el('small', {}, String(d.getDate())))))));
      for (const g of groups(S.rows)) {
        const body = el('tbody', {}, el('tr', { class: 'head' }, el('th', { scope: 'rowgroup', colspan: isWeek ? 8 : 2 }, g.label)));
        for (const r of g.rows) {
          const box = () => el('td', { class: 'tick' }, el('i', { class: 'box', role: 'img', 'aria-label': 'Box to tick' }));
          const text = el('td', { class: 'habit' }, el('span', {}, r.title), el('small', {}, appName(r.app) + (r.breaking ? ' · to break' : '')));
          if (g.key === 'note') { text.setAttribute('colspan', isWeek ? 8 : 2); body.append(el('tr', { class: 'keep' }, text)); }
          else if (!isWeek) body.append(el('tr', {}, box(), text));
          else if (g.key === 'weekly') body.append(el('tr', {}, text, el('td', { class: 'tick once', colspan: 7 }, el('i', { class: 'box', role: 'img', 'aria-label': 'One box for the week' }), el('small', {}, 'any day'))));
          else body.append(el('tr', {}, text, ...days.map(box)));
        }
        table.append(body);
      }
      sheet.append(table);
    }

    async function change(work, done) {
      if (S.busy) return; S.busy = true; say('Saving…'); const owner = S.owner;
      try {
        const { data, error } = await work(); if (error) throw error;
        if (owner !== S.owner) return;
        S.rows = await load(sb, owner); if (owner !== S.owner) return;
        S.busy = false; S.open = ''; draw(); say(done(data));
        return true;
      } catch (e) { if (owner === S.owner) say(classify(e)); } finally { S.busy = false; }
    }

    function editor(r) {
      const mine = r.added_by === 'you', d = { title: r.title, cadence: r.cadence, slot: r.slot };
      const save = hidden => change(() => sb.rpc('akatsuki_habit_edit', { p_app: r.app, p_source_id: r.source_id, p_title: d.title.trim(), p_cadence: d.cadence, p_slot: d.slot, p_hidden: hidden }),
        () => hidden ? 'Removed “' + r.title + '”.' : 'Saved.');
      return el('form', { class: 'edit', onsubmit: e => { e.preventDefault(); if (d.title.trim()) save(false); else say('Write the habit first.'); } },
        mine ? el('label', { class: 'wide' }, el('span', { class: 'note' }, 'Habit'), el('input', { class: 'field', maxlength: 200, value: r.title, oninput: e => { d.title = e.target.value; } }))
          : el('p', { class: 'note wide' }, 'This one comes from ' + appName(r.app) + '. Change its name there.'),
        mine ? pick('How often', r.cadence, CADENCE, v => { d.cadence = v; }) : null,
        pick('When', r.slot, SLOTS, v => { d.slot = v; }),
        el('div', { class: 'row wide' }, el('button', { class: 'btn primary' }, 'Save'), el('button', { type: 'button', class: 'btn', onclick: () => save(true) }, 'Remove from list')));
    }

    function draw() {
      top.replaceChildren(); below.replaceChildren();
      if (S.rows && S.rows.length) {
        const n = c => S.rows.filter(r => r.cadence === c).length;
        const tab = (mode, label) => el('button', { type: 'button', class: 'btn', 'aria-pressed': String(S.mode === mode), onclick: () => { S.mode = mode; draw(); } }, label);
        top.append(el('div', { class: 'row' }, el('div', { class: 'row', role: 'group', 'aria-label': 'Sheet' }, tab('day', 'One day'), tab('week', 'Whole week')),
          el('input', { type: 'date', class: 'field date', 'aria-label': 'Date', value: S.date, onchange: e => { if (e.target.value) { S.date = e.target.value; drawSheet(); } } }),
          el('button', { type: 'button', class: 'btn primary', onclick: () => window.print() }, '🖨 Print')),
        el('p', { class: 'note' }, S.rows.length + ' in the list: ' + n('daily') + ' every day, ' + n('weekly') + ' once a week, ' + n('note') + ' reminders. Tick them on paper; nothing is recorded here.'));
      }
      top.append(status); status.textContent = S.status; drawSheet();
      if (!S.rows) return;

      let app = 'astrocyte', cadence = 'daily', slot = 'any';
      const text = el('textarea', { class: 'field', rows: 3, 'aria-label': 'New habits, one per line', placeholder: 'One habit per line' });
      below.append(el('form', { class: 'card', 'aria-label': 'Add habits', onsubmit: async e => {
        e.preventDefault(); const lines = parseLines(text.value); if (!lines.length) return say('Write at least one habit first.');
        await change(() => sb.rpc('akatsuki_habits_add', { p_app: app, p_titles: lines, p_cadence: cadence, p_slot: slot }),
          k => (k ? 'Added ' + k + '.' : 'Nothing added.') + (k < lines.length ? ' ' + (lines.length - k) + ' already in the list.' : ''));
      } }, el('h2', {}, 'Add habits'), text, el('div', { class: 'three' },
        pick('App', app, Object.entries(APPS), v => { app = v; }), pick('How often', cadence, CADENCE, v => { cadence = v; }), pick('When', slot, SLOTS, v => { slot = v; })),
      el('button', { class: 'btn primary' }, 'Add to the list')));

      if (!S.rows.length) return;
      const list = el('section', { class: 'card', 'aria-label': 'Change the list' }, el('h2', {}, 'Change the list'));
      for (const g of groups(S.rows)) {
        list.append(el('h3', {}, g.label));
        for (const r of g.rows) {
          const key = r.app + '\n' + r.source_id, open = S.open === key;
          list.append(el('button', { type: 'button', class: 'line', 'aria-expanded': String(open), onclick: () => { S.open = open ? '' : key; draw(); } }, el('span', {}, r.title), el('small', {}, appName(r.app))));
          if (open) list.append(editor(r));
        }
      }
      below.append(list);
    }

    async function setOwner(owner) {
      if (owner === S.owner && S.rows) return;
      S.owner = owner; S.rows = null; S.open = ''; S.busy = false;
      if (!owner) { say(''); draw(); top.append(el('p', {}, 'Sign in on the hub first, then come back here.'), el('a', { class: 'btn primary', href: './' }, 'Open Akatsuki')); return; }
      say('Loading your habits…'); draw();
      try {
        const rows = await load(sb, owner); if (owner !== S.owner) return;
        S.rows = rows; say(rows.length ? '' : 'No habits yet. Add the first one below.'); draw();
      } catch (e) {
        if (owner !== S.owner) return; say(classify(e)); draw();
        top.append(el('button', { type: 'button', class: 'btn', onclick: () => setOwner(owner) }, 'Try again'));
      }
    }
    return { setOwner };
  }

  async function start() {
    const root = document.getElementById('app'), c = window.AKATSUKI_CONFIG;
    if (!window.supabase || !c) { root.append('This page needs an internet connection. Reconnect and reload.'); return; }
    const sb = window.supabase.createClient(c.SUPABASE_URL, c.SUPABASE_ANON_KEY), page = mount(root, sb);
    sb.auth.onAuthStateChange((event, session) => { if (event !== 'INITIAL_SESSION') setTimeout(() => page.setOwner(session ? session.user.id : null), 0); });
    const { data } = await sb.auth.getSession();
    page.setOwner(data && data.session ? data.session.user.id : null);
  }
  const api = { classify, parseLines, groups, week, keyOf, load, mount, start, APPS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.AkatsukiHabits = api;
})();
