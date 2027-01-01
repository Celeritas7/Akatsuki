/* R089 · App story (story.html?app=<key>): permanent, versioned memory of why an app exists.
   Versions are only added. The database builds each new version and refuses anything that differs from the preview. */
(function () {
  const TABLE = 'akatsuki_app_story';
  function classify(e) {
    const code = String(e && e.code || ''), message = String(e && e.message || '');
    if (['42P01', 'PGRST205', 'PGRST202', '42883'].includes(code)) return 'Stories are not set up in the database yet. Run sql/akatsuki_app_story_R089.sql once in the Supabase SQL Editor.';
    if (['40001', '22023'].includes(code) && message) return message + '.';
    if (['42501', 'PGRST301', 'PGRST303'].includes(code)) return 'Nothing was saved. Sign in again on the hub, then reload this page.';
    return 'That did not work. Check your connection and try again.';
  }
  const when = v => new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  async function load(sb, owner, app) {
    const { data, error } = await sb.from(TABLE).select('user_id,app_key,version,added,body,created_at').eq('user_id', owner).eq('app_key', app).order('version', { ascending: false }).limit(1000);
    if (error) throw error;
    if (!Array.isArray(data) || data.some(r => r.user_id !== owner || r.app_key !== app)) throw new Error('scope');
    return data.slice().sort((a, b) => b.version - a.version);
  }
  // One file with every version: the current one in full, then each version as it was saved.
  function fileText(name, rows) {
    const line = '='.repeat(60), all = rows.slice().sort((a, b) => a.version - b.version), cur = all[all.length - 1];
    return [name + ' story', 'Current version: ' + cur.version + ', saved ' + cur.created_at, '', line, 'CURRENT VERSION', line, '', cur.body, '',
      ...all.flatMap(r => [line, 'VERSION ' + r.version + ' · saved ' + r.created_at + ' · what was added', line, '', r.added, ''])].join('\n');
  }

  function mount(root, sb, app, doc = document) {
    const el = (tag, attrs = {}, ...kids) => {
      const n = doc.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (v === true) n.setAttribute(k, ''); else if (v !== false && v != null) n.setAttribute(k, v);
      n.append(...kids.filter(x => x != null)); return n;
    };
    const S = { owner: null, name: app, rows: null, show: 0, text: '', preview: null, busy: false, savedNow: false };
    const status = el('p', { role: 'status', 'aria-live': 'polite', class: 'note' }), view = el('div', { class: 'stack' });
    root.append(status, view);
    const say = t => { status.textContent = t; };
    const btn = (label, onclick, cls = '', more = {}) => el('button', { type: 'button', class: 'btn ' + cls, onclick, ...more }, label);
    const words = (label, text, cls = '') => el('section', { class: 'card ' + cls, 'aria-label': label }, el('h2', {}, label), el('div', { class: 'story' }, text));

    function download() {
      const url = URL.createObjectURL(new Blob([fileText(S.name, S.rows)], { type: 'text/plain;charset=utf-8' }));
      const a = el('a', { href: url, download: app + '-story-v' + S.rows[0].version + '.txt' });
      doc.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
      S.savedNow = false; draw(); say('Downloaded. Keep the file in Google Drive or on your computer.');
    }
    async function run(work) {
      if (S.busy) return; S.busy = true; draw(); const owner = S.owner;
      try { await work(() => owner === S.owner); } catch (e) { if (owner === S.owner) say(classify(e)); return; } finally { S.busy = false; if (owner === S.owner) draw(); }
    }
    const preview = () => run(async current => {
      if (!S.text.trim()) { say('Write something first.'); return; }
      say('Preparing the preview…');
      const { data, error } = await sb.rpc('akatsuki_story_preview', { p_app: app, p_added: S.text });
      if (error) throw error; if (!current()) return;
      S.preview = Array.isArray(data) ? data[0] : data; say('Nothing is saved yet. Read it, then approve.');
    });
    const save = () => run(async current => {
      const p = S.preview; say('Saving…');
      const { error } = await sb.rpc('akatsuki_story_add', { p_app: app, p_added: p.added, p_version: p.next_version, p_approved_result: p.result });
      if (error) { if (error.code === '40001' && current()) { S.preview = null; S.rows = await load(sb, S.owner, app); } throw error; }
      if (!current()) return;
      S.preview = null; S.text = ''; S.show = 0; S.savedNow = true; say('Version ' + p.next_version + ' is saved for good.');
      const rows = await load(sb, S.owner, app); if (current()) S.rows = rows;
    });

    function draw() {
      view.replaceChildren(); if (!S.rows) return;
      if (S.preview) {
        const p = S.preview;
        view.append(el('h2', {}, 'Preview of version ' + p.next_version),
          words('1 · Current text', p.current_body == null ? 'Nothing yet. This will be version 1.' : p.current_body),
          words('2 · What is new', p.added, 'new'), words('3 · The result', p.result),
          el('div', { class: 'row' }, btn('Approve and save version ' + p.next_version, save, 'primary', { disabled: S.busy }), btn('Go back and edit', () => { S.preview = null; say(''); draw(); }, '', { disabled: S.busy })));
        return;
      }
      const cur = S.rows[0];
      if (cur) {
        const r = S.rows.find(x => x.version === S.show) || cur, latest = r === cur;
        if (S.savedNow) view.append(el('section', { class: 'card new', 'aria-label': 'Keep a copy' }, el('p', {}, 'Keep a copy outside Supabase. Your plan has no automatic backup of its own.'), btn('Download story', download, 'primary')));
        view.append(words((latest ? 'Current version · ' : 'Older version · ') + 'version ' + r.version + ' · ' + when(r.created_at), r.body));
        if (!latest) view.append(el('div', {}, btn('Back to the current version', () => { S.show = 0; draw(); })));
        view.append(el('section', { class: 'card', 'aria-label': 'All versions' }, el('h2', {}, 'All versions'), el('p', { class: 'note' }, 'Versions are permanent. None of them can be edited or deleted.'),
          ...S.rows.map(x => btn('Version ' + x.version + ' · ' + when(x.created_at) + (x === cur ? ' · current' : ''), () => { S.show = x.version; draw(); root.scrollIntoView(); }, 'line', { 'aria-pressed': String(x === r) })),
          S.savedNow ? null : btn('Download story', download)));
      }
      const box = el('textarea', { class: 'field', rows: 8, maxlength: 20000, 'aria-label': cur ? 'What to add' : 'The story', oninput: e => { S.text = e.target.value; }, disabled: S.busy }); box.value = S.text;
      view.append(el('section', { class: 'card', 'aria-label': 'Add to the story' }, el('h2', {}, cur ? 'Add to the story' : 'Write version 1'),
        el('p', { class: 'note' }, cur ? 'Your old words stay as they are. What you write here goes below them, with today’s date.' : 'It is kept exactly as you write it. You see a preview before anything is saved.'),
        box, btn('Preview', preview, 'primary', { disabled: S.busy })));
    }

    async function setOwner(owner) {
      if (owner === S.owner && S.rows) return;
      Object.assign(S, { owner, rows: null, preview: null, text: '', show: 0, busy: false, savedNow: false }); draw();
      if (!owner) { say('Sign in on the hub first, then come back here.'); return; }
      say('Loading the story…');
      try { const rows = await load(sb, owner, app); if (owner !== S.owner) return; S.rows = rows; say(''); draw(); }
      catch (e) { if (owner !== S.owner) return; say(classify(e)); view.append(btn('Try again', () => setOwner(owner))); }
    }
    return { setOwner, setName: n => { S.name = n; }, unsaved: () => !!S.text.trim() };
  }

  async function start() {
    const root = document.getElementById('app'), title = document.getElementById('title'), c = window.AKATSUKI_CONFIG;
    const q = new URLSearchParams(location.search), app = q.get('app') || '', name = (q.get('name') || app).slice(0, 80);
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(app)) { root.append('Open a story from an app on the Hub’s app tree.'); return; }
    title.textContent = name + ' story'; document.title = name + ' story · Akatsuki';
    if (!window.supabase || !c) { root.append('This page needs an internet connection. Reconnect and reload.'); return; }
    const sb = window.supabase.createClient(c.SUPABASE_URL, c.SUPABASE_ANON_KEY), page = mount(root, sb, app); page.setName(name);
    addEventListener('beforeunload', e => { if (page.unsaved()) e.preventDefault(); });
    sb.auth.onAuthStateChange((event, session) => { if (event !== 'INITIAL_SESSION') setTimeout(() => page.setOwner(session ? session.user.id : null), 0); });
    const { data } = await sb.auth.getSession(); page.setOwner(data && data.session ? data.session.user.id : null);
  }
  const api = { classify, load, fileText, mount, start };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.AkatsukiStory = api;
})();
