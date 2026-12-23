/* R077 · Shop prompts — the hub Settings block.
   "Shopped here? Add it to Cost" is a phone notification the hub sends once per stay of the minimum
   length (default 5 minutes), outside quiet hours, at places whose class is not excluded.
   This module only reads and saves the owner's settings row (akatsuki_shop_prompt_settings) through
   rpc akatsuki_shop_prompt_settings_set.  It loads on its own, so a missing table never breaks Settings. */
(function () {
  const TABLE = 'akatsuki_shop_prompt_settings', RPC = 'akatsuki_shop_prompt_settings_set';
  const CLASSES = [['home', 'Home'], ['office', 'Office'], ['transit', 'Transit'], ['cafe', 'Café'], ['out', 'Out']];
  const DEFAULTS = Object.freeze({ enabled: true, minutes: 5, quietOn: false, quietStart: '22:00', quietEnd: '07:00',
    excluded: ['home', 'office', 'transit'], timezone: 'Asia/Tokyo' });
  const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

  function classify(error) {
    const message = String(error && error.message || '');
    const code = String(error && error.code || '');
    if (code === '42P01' || code === 'PGRST205' || code === 'PGRST202' || code === '42883' ||
        /akatsuki_shop_prompt/i.test(message) && /not find|does not exist|could not find/i.test(message))
      return { status: 'unavailable', message: 'Shop prompts are not set up in the database yet. Run sql/akatsuki_shop_prompt_R077.sql once in the Supabase SQL Editor.' };
    if (code === '42501' || code === 'PGRST301') return { status: 'error', message: 'Sign in again to change shop prompts.' };
    if (code === 'AK_INPUT') return { status: 'error', message };
    if (code === 'AK_SCOPE') return { status: 'error', message: 'The saved settings did not match this account, so they were not shown.' };
    if (code === '22023' && message) return { status: 'error', message: 'Not saved: ' + message + '.' };
    return { status: 'error', message: 'Shop prompt settings could not be loaded. Check your connection and try again.' };
  }

  const hhmm = t => typeof t === 'string' ? t.slice(0, 5) : '';
  // A settings row → the form.  No row yet = the defaults the database would use.
  function fromRow(row) {
    if (!row) return { ...DEFAULTS, excluded: [...DEFAULTS.excluded] };
    const quietOn = !!row.quiet_start && !!row.quiet_end;
    return {
      enabled: row.enabled !== false,
      minutes: Number.isInteger(row.min_stay_s) ? Math.round(row.min_stay_s / 60) : DEFAULTS.minutes,
      quietOn,
      quietStart: quietOn ? hhmm(row.quiet_start) : DEFAULTS.quietStart,
      quietEnd: quietOn ? hhmm(row.quiet_end) : DEFAULTS.quietEnd,
      excluded: Array.isArray(row.excluded_classes) ? [...row.excluded_classes].sort() : [...DEFAULTS.excluded],
      timezone: typeof row.timezone === 'string' && row.timezone ? row.timezone : DEFAULTS.timezone
    };
  }

  // The form → the RPC's arguments.  Throws a plain-language Error the Settings sheet shows as is.
  function toArgs(draft, known) {
    const d = draft || {};
    const fail = m => { throw Object.assign(new Error(m), { code: 'AK_INPUT' }); };
    const minutes = Number(d.minutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) fail('Minimum stay must be 1–120 minutes.');
    if (d.quietOn && (!HHMM.test(d.quietStart || '') || !HHMM.test(d.quietEnd || ''))) fail('Quiet hours need a start and an end time.');
    if (d.quietOn && d.quietStart === d.quietEnd) fail('Quiet hours need different start and end times.');
    const allowed = new Set((known && known.length ? known : CLASSES.map(c => c[0])));
    const excluded = [...new Set(Array.isArray(d.excluded) ? d.excluded : [])].filter(c => allowed.has(c)).sort();
    return {
      p_enabled: !!d.enabled, p_min_minutes: minutes,
      p_quiet_start: d.quietOn ? d.quietStart : null, p_quiet_end: d.quietOn ? d.quietEnd : null,
      p_excluded_classes: excluded, p_timezone: d.timezone || DEFAULTS.timezone
    };
  }

  async function load(sb, owner) {
    if (!sb || !owner) throw Object.assign(new Error('Sign in first'), { code: '42501' });
    const r = await sb.from(TABLE).select('user_id,enabled,min_stay_s,quiet_start,quiet_end,timezone,excluded_classes').eq('user_id', owner).limit(2);
    if (r.error) throw r.error;
    if (!Array.isArray(r.data) || r.data.length > 1 || r.data.some(row => row.user_id !== owner)) throw Object.assign(new Error('scope'), { code: 'AK_SCOPE' });
    return fromRow(r.data[0] || null);
  }

  async function save(sb, owner, draft, known) {
    if (!sb || !owner) throw Object.assign(new Error('Sign in first'), { code: '42501' });
    const { data, error } = await sb.rpc(RPC, toArgs(draft, known));
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || row.user_id !== owner) throw Object.assign(new Error('scope'), { code: 'AK_SCOPE' });
    return fromRow(row);
  }

  // One line for the Settings sheet, e.g. "On · after 5 min · quiet 22:00–07:00 · not at Home, Office, Transit".
  function summary(d) {
    if (!d) return '';
    if (!d.enabled) return 'Off';
    const label = Object.fromEntries(CLASSES);
    const parts = ['On', 'after ' + d.minutes + ' min'];
    if (d.quietOn) parts.push('quiet ' + d.quietStart + '–' + d.quietEnd);
    if (d.excluded.length) parts.push('not at ' + d.excluded.map(c => label[c] || c).join(', '));
    return parts.join(' · ');
  }

  const api = { classify, fromRow, toArgs, load, save, summary, CLASSES, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.AkatsukiShopPrompt = api;
})();
