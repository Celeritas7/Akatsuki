/* R086 · Speech gateway, browser side.
   1. For apps signed in to Akatsuki:  AkatsukiSpeech.create({ url, apikey, app, getToken, onState })
        .tts({ text, voice, rate?, format? })          → { ok, audio: Blob, speech } or { ok: false, … }
        .stt({ lang, audio: base64 WAV, reference_text? }) → { ok, result, speech } or { ok: false, … }
        .status()                                      → { ok, speech: { tts, stt } }   (uses no credit)
      Nothing throws.  On ok:false, `blocked` is true when a monthly limit is reached (`blocked_by`, `resets_at`,
      `message`): use the device voice.  onState(meter, state) fires when a meter turns ok / low / blocked.
   2. For the Hub page: load(), view(), classify().
   No Azure key and no app token ever belongs in this file.  Contract: docs/speech-gateway.md */
(function () {
  const METERS = [['tts', 'Text to speech'], ['stt', 'Speech to text']];

  function create({ url, apikey, app, getToken, onState, fetch: f = globalThis.fetch.bind(globalThis) }) {
    const seen = {};
    const note = speech => { for (const [m, s] of Object.entries(speech || {})) if (s && s.state && seen[m] !== s.state) { seen[m] = s.state; if (onState) onState(m, s.state, s); } };
    async function call(body) {
      let res;
      try {
        const token = await getToken();
        if (!token) return { ok: false, blocked: false, error: 'not_signed_in', message: 'Sign in to Akatsuki first.' };
        res = await f(url.replace(/\/$/, '') + '/functions/v1/akatsuki-speech', {
          method: 'POST', headers: { 'Content-Type': 'application/json', apikey, Authorization: 'Bearer ' + token, 'x-akatsuki-app': app },
          body: JSON.stringify({ ...body, app })
        });
        if (res.ok && body.op === 'tts') {
          let speech = null; try { speech = JSON.parse(res.headers.get('x-akatsuki-speech')); } catch (_) { /* shown as unknown */ }
          const out = { ok: true, audio: await res.blob(), speech }; note(speech); return out;
        }
        const r = await res.json(); note(r.speech);
        return r.ok ? r : { ...r, ok: false, blocked: r.error === 'blocked' };
      } catch (_) { return { ok: false, blocked: false, error: 'offline', message: 'Akatsuki could not be reached.' }; }
    }
    return { tts: o => call({ ...o, op: 'tts' }), stt: o => call({ ...o, op: 'stt' }), status: () => call({ op: 'status' }) };
  }

  // ── Hub ──
  function classify(error) {
    const code = String(error && error.code || ''), message = String(error && error.message || '');
    if (['42P01', 'PGRST205', 'PGRST202', '42883'].includes(code) || code === 'AK_SETUP' || (/akatsuki_speech/i.test(message) && /not find|does not exist/i.test(message)))
      return { status: 'unavailable', message: 'Speech counting is not set up yet. Run sql/akatsuki_speech_R086.sql once in the Supabase SQL Editor.' };
    if (code === '42501' || code === 'PGRST301') return { status: 'error', message: 'Sign in again to see speech use.' };
    return { status: 'error', message: 'Speech use could not be loaded. Check your connection and try again.' };
  }

  async function load(sb, owner) {
    if (!sb || !owner) throw Object.assign(new Error('Sign in first'), { code: '42501' });
    const { data, error } = await sb.from('akatsuki_speech_this_month').select('user_id,scope,app,name,enabled,meter,used,cap,free,resets_at').eq('user_id', owner);
    if (error) throw error;
    if (!Array.isArray(data) || data.some(r => r.user_id !== owner)) throw Object.assign(new Error('scope'), { code: 'AK_SCOPE' });
    if (!data.some(r => r.scope === 'total')) throw Object.assign(new Error('setup'), { code: 'AK_SETUP' });
    return data;
  }

  const chars = n => Math.round(n).toLocaleString('en-US');
  function time(s) {
    s = Math.round(s);
    if (s > 0 && s < 60) return s + ' s';
    const m = Math.floor(s / 60);
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : '');
  }
  const amount = (meter, n) => meter === 'tts' ? chars(n) : time(n);
  const pct = (used, cap) => cap > 0 ? Math.min(100, used / cap * 100) : 100;
  const stateOf = (used, cap) => used >= cap ? 'blocked' : used >= cap * 0.8 ? 'low' : 'ok';
  const SHOW = { ok: ['● OK', '#22c55e'], low: ['▲ Low', '#f59e0b'], blocked: ['■ Limit reached', '#ef4444'] };

  // The view's rows → the rows the Hub draws.
  function view(rows) {
    if (!rows || !rows.length) return { meters: [], reset: '' };
    const day = new Date(rows[0].resets_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
    return {
      reset: 'Resets ' + day + ' (UTC)',
      meters: METERS.map(([m, name]) => [m, name, rows.find(r => r.scope === 'total' && r.meter === m)]).filter(x => x[2]).map(([m, name, total]) => {
        const { used, cap, free } = total, state = stateOf(used, cap), unit = m === 'tts' ? ' characters' : '';
        return {
          key: m, name, state, stateText: SHOW[state][0], color: SHOW[state][1],
          left: amount(m, Math.max(0, cap - used)) + unit + ' left', used: amount(m, used) + ' used of ' + amount(m, cap),
          note: free ? 'Azure free amount: ' + amount(m, free) + ' a month. Requests stop at ' + amount(m, cap) + '.' : '',
          width: pct(used, cap).toFixed(1) + '%', aria: name + ': ' + Math.round(pct(used, cap)) + '% used',
          apps: rows.filter(a => a.scope === 'app' && a.meter === m && (a.enabled || a.used > 0)).sort((a, b) => b.used - a.used || a.name.localeCompare(b.name)).map(a => {
            const s = stateOf(a.used, a.cap);
            return { key: a.app, name: a.name, width: pct(a.used, a.cap).toFixed(1) + '%', color: SHOW[s][1],
              text: amount(m, a.used) + ' of ' + amount(m, a.cap) + (!a.enabled ? ' · off' : s === 'ok' ? '' : ' · ' + (s === 'low' ? 'low' : 'limit reached')) };
          })
        };
      })
    };
  }

  const api = { create, classify, load, view, time };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.AkatsukiSpeech = api;
})();
