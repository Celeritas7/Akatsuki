// R086 · speech gateway with a fake Azure and a fake meter.  The real meter is tested in tests/speech.sql.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
const core = import(pathToFileURL(path.join(root, 'supabase/functions/_shared/speech.ts')).href);
const client = require('../js/akatsuki-speech.js');

const KEY = 'azure-secret-key';
const meter = (o = {}) => ({ state: 'ok', unit: 'characters', remaining: 900, tightest: 'app', resets_at: '2027-01-01T00:00:00Z', total: { used: 0, cap: 1 }, app: { used: 0, cap: 1 }, person: { used: 0, cap: 1 }, ...o });
function wav(seconds, { rate = 16000, channels = 1, extra = 0 } = {}) {
  const b = Buffer.alloc(44 + seconds * 32000 + extra);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(b.length - 44, 40);
  return b.toString('base64');
}
function setup(o = {}) {
  const log = [];      // one ordered list: rpc names and 'azure'
  const calls = {}, azure = [];
  const replies = {
    akatsuki_speech_caller: a => ({ data: a.p_token ? (a.p_token === 'aks_good' ? { ok: true, owner: 'o', app: 'kg-chart', person: 'kg:' + a.p_person, via: 'token:t' } : { ok: false, reason: 'bad_token' })
      : a.p_uid === 'owner' ? { ok: true, owner: 'o', app: a.p_app, person: 'owner', via: 'user' } : { ok: false, reason: 'not_approved' }, error: null }),
    akatsuki_speech_status: () => ({ data: { tts: meter(), stt: meter({ unit: 'seconds' }) }, error: null }),
    akatsuki_speech_take: () => ({ data: { ok: true, id: 'r1' }, error: null }),
    akatsuki_speech_settle: () => ({ data: meter(), error: null }), ...o.replies
  };
  const deps = {
    rpc: async (name, args) => { log.push(name); (calls[name] ||= []).push(args); return replies[name](args); },
    userId: async jwt => ({ 'jwt-owner': 'owner', 'jwt-other': 'other' })[jwt] || null,
    azure: o.noKey ? null : { key: KEY, region: 'japaneast', fetch: async (url, init) => { log.push('azure'); azure.push({ url, ...init }); return o.azure ? o.azure() : new Response(url.includes('.tts.') ? 'MP3' : '{"RecognitionStatus":"Success"}'); } }
  };
  const send = async (body, headers = { authorization: 'Bearer jwt-owner' }) => {
    const { handleSpeech } = await core;
    const res = await handleSpeech(new Request('https://x.test', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }), deps);
    const type = res.headers.get('content-type'), text = await res.text();
    assert(!text.includes(KEY) && ![...res.headers].flat().join().includes(KEY), 'the Azure key never leaves the function');
    return { status: res.status, headers: res.headers, type, text, json: type === 'application/json' ? JSON.parse(text) : null };
  };
  return { deps, send, log, calls, azure };
}
const TTS = { op: 'tts', app: 'commonplace', text: '勉強 <b>', voice: 'ja-JP-NanamiNeural', rate: '-15%' };
const STT = { op: 'stt', app: 'commonplace', lang: 'ja-JP', audio: wav(3), reference_text: '勉強' };

test('text to speech: reserved first, then Azure, then settled; the reply carries the meter', async () => {
  const s = setup(), r = await s.send(TTS);
  assert.equal(r.status, 200); assert.equal(r.text, 'MP3'); assert.equal(r.type, 'audio/mpeg');
  assert.deepEqual(s.log, ['akatsuki_speech_caller', 'akatsuki_speech_take', 'azure', 'akatsuki_speech_settle']);
  const inner = "<prosody rate='-15%'>勉強 &lt;b&gt;</prosody>";
  assert(s.azure[0].body.includes(`<voice name='ja-JP-NanamiNeural'>${inner}</voice>`));
  assert.deepEqual(s.calls.akatsuki_speech_take[0], { p_owner: 'o', p_app: 'commonplace', p_person: 'owner', p_meter: 'tts', p_units: inner.length + 2, p_via: 'user' });
  assert.deepEqual(s.calls.akatsuki_speech_settle[0], { p_id: 'r1', p_counted: true, p_note: 'azure 200' });
  assert.equal(JSON.parse(r.headers.get('x-akatsuki-speech')).tts.remaining, 900);
  assert.match(r.headers.get('access-control-expose-headers'), /x-akatsuki-speech/);
});

test('speech to text: seconds come from the audio itself, on the other meter', async () => {
  const s = setup(), r = await s.send({ ...STT, seconds: 0, units: 0, audio: wav(2, { extra: 2 }) });
  assert.equal(r.status, 200); assert.deepEqual(r.json.result, { RecognitionStatus: 'Success' }); assert.equal(r.json.speech.stt.state, 'ok');
  assert.equal(s.calls.akatsuki_speech_take[0].p_meter, 'stt'); assert.equal(s.calls.akatsuki_speech_take[0].p_units, 3, 'rounded up');
  assert.equal(JSON.parse(Buffer.from(s.azure[0].headers['Pronunciation-Assessment'], 'base64')).ReferenceText, '勉強');
});

test('counting: Chinese characters, kanji and hanja twice; kana, hangul and emoji once', async () => {
  const { ssml } = await core, n = text => ssml({ text, voice: 'ja-JP-NanamiNeural' }).units;
  assert.deepEqual(['abc', 'かな', '漢字', '한국', '學校', '𠮷', '😀', 'a b'].map(n), [3, 2, 4, 2, 4, 2, 1, 3]);
});

test('blocked: Azure is not called and the app is told which limit, how much is left and when it resets', async () => {
  for (const [by, words] of [['total', 'The shared speech limit'], ['app', "This app's speech limit"], ['person', 'Your speech limit']]) {
    const s = setup({ replies: { akatsuki_speech_take: () => ({ data: { ok: false, reason: 'blocked', blocked_by: by, status: meter({ state: 'blocked', remaining: 0 }) }, error: null }) } });
    const r = await s.send(TTS);
    assert.equal(r.status, 429); assert.equal(s.azure.length, 0);
    assert.equal(r.json.error, 'blocked'); assert.equal(r.json.code, 'AK210'); assert.equal(r.json.blocked_by, by); assert.equal(r.json.resets_at, '2027-01-01T00:00:00Z');
    assert.equal(r.json.message, `${words} for text to speech is used up. It resets on 2027-01-01 (UTC).`); assert.equal(r.json.speech.tts.state, 'blocked');
  }
});

test('fails closed: no answer from the meter, or no meter yet, means no call to Azure', async () => {
  const none = { code: 'PGRST202', message: 'Could not find the function' };
  for (const [name, reply, error] of [
    ['akatsuki_speech_caller', { data: null, error: none }, 'not_set_up'], ['akatsuki_speech_take', { data: null, error: none }, 'not_set_up'],
    ['akatsuki_speech_take', { data: null, error: { code: '57014', message: 'timeout' } }, 'meter_unavailable'], ['akatsuki_speech_take', { data: null, error: null }, 'meter_unavailable'],
    ['akatsuki_speech_take', { data: { ok: false, reason: 'not_set_up' }, error: null }, 'not_set_up'], ['akatsuki_speech_take', null, 'meter_unavailable']]) {
    const s = setup({ replies: { [name]: () => { if (!reply) throw new Error('network'); return reply; } } });
    const r = await s.send(TTS);
    assert.equal(r.status, 503); assert.equal(r.json.error, error); assert.equal(s.azure.length, 0);
  }
  const s = setup({ noKey: true }), r = await s.send(TTS);
  assert.equal(r.json.error, 'not_set_up'); assert(!s.log.includes('akatsuki_speech_take'), 'nothing reserved without a key');
});

test('Azure failures: a clear refusal is given back, anything unclear stays counted', async () => {
  const timeout = () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); }, lost = () => { throw new TypeError('reset'); };
  for (const [azure, status, error, counted, note] of [
    [() => new Response('', { status: 429 }), 503, 'busy', false, 'azure 429'], [() => new Response('bad', { status: 400 }), 502, 'azure_refused', false, 'azure 400'],
    [() => new Response('', { status: 401 }), 502, 'azure_key', false, 'azure 401'], [() => new Response('', { status: 500 }), 504, 'azure_unavailable', true, 'azure 500'],
    [timeout, 504, 'azure_unavailable', true, 'timeout'], [lost, 504, 'azure_unavailable', true, 'connection lost']]) {
    const s = setup({ azure }), r = await s.send(TTS);
    assert.equal(r.status, status, note); assert.equal(r.json.error, error); assert.equal(s.azure.length, 1, 'never retried on its own');
    assert.deepEqual(s.calls.akatsuki_speech_settle[0], { p_id: 'r1', p_counted: counted, p_note: note });
  }
  const s = setup({ replies: { akatsuki_speech_settle: () => ({ data: null, error: { message: 'down' } }) } });
  assert.equal((await s.send(TTS)).status, 200, 'the audio is still delivered; the reservation stays counted');
});

test('who may call: approved logins and server tokens only', async () => {
  const s = setup();
  for (const [h, status, error] of [[{}, 401, 'not_signed_in'], [{ authorization: 'Bearer public-anon-key' }, 401, 'not_signed_in'], [{ authorization: 'Bearer jwt-other' }, 403, 'not_approved'],
    [{ 'x-akatsuki-token': 'aks_bad' }, 401, 'bad_token'], [{ 'x-akatsuki-token': 'aks_good', origin: 'https://celeritas7.github.io' }, 403, 'token_in_browser']]) {
    const r = await s.send(TTS, h); assert.equal(r.status, status); assert.equal(r.json.error, error);
  }
  assert.equal(s.azure.length, 0);
  const r = await s.send({ ...TTS, app: undefined, person: 'u7' }, { 'x-akatsuki-token': 'aks_good', authorization: 'Bearer jwt-owner' });
  assert.equal(r.status, 200); assert.equal(s.calls.akatsuki_speech_take[0].p_app, 'kg-chart'); assert.equal(s.calls.akatsuki_speech_take[0].p_person, 'kg:u7');
  const { handleSpeech } = await core, pre = await handleSpeech(new Request('https://x.test', { method: 'OPTIONS' }), s.deps);
  assert.equal(pre.status, 204); assert.doesNotMatch(pre.headers.get('access-control-allow-headers'), /token/);
});

test('bad requests are refused before anything is reserved', async () => {
  const s = setup(), bad = [
    'not json', '[]', { op: 'x', app: 'a' }, { ...TTS, text: ' ' }, { ...TTS, text: 5 }, { ...TTS, text: 'あ'.repeat(6000) }, { ...TTS, voice: "x'/><voice name='y" },
    { ...TTS, voice: 'en-US-Ava:DragonHDLatestNeural' }, { ...TTS, rate: "1%'" }, { ...TTS, format: 'constructor' }, { ...TTS, format: 'raw-48khz-16bit-mono-pcm' },
    { ...STT, lang: 'ja&x=1' }, { ...STT, reference_text: 'a'.repeat(301) }, { ...STT, reference_text: {} }, { ...STT, audio: '***' }, { ...STT, audio: '' }, { ...STT, audio: 'AAAA' },
    { ...STT, audio: wav(1, { rate: 48000 }) }, { ...STT, audio: wav(1, { channels: 2 }) }, { ...STT, audio: wav(33) }];
  for (const b of bad) { const r = await s.send(b); assert([400, 413].includes(r.status), JSON.stringify(b).slice(0, 80)); assert.equal(r.json.error, 'bad_input'); }
  assert.equal((await s.send('x'.repeat(1_500_001))).status, 413);
  assert(!s.log.includes('akatsuki_speech_take') && !s.azure.length);
});

test('status is free: no reservation, no Azure', async () => {
  const s = setup(), r = await s.send({ op: 'status', app: 'commonplace' });
  assert.deepEqual(Object.keys(r.json.speech), ['tts', 'stt']); assert.deepEqual(s.log, ['akatsuki_speech_caller', 'akatsuki_speech_status']);
});

// ── the clip queue ──
function queue(o = {}) {
  const log = [], uploads = [];
  const rows = ['a', 'b', 'c'].map(key => ({ lang: 'korean', key, text: '가', voice: 'ko-KR-SunHiNeural', rate: '-15%', format: 'audio-24khz-48kbitrate-mono-mp3', path: `korean/${key}.mp3` }));
  const replies = { akatsuki_speech_queue_open: () => true, akatsuki_audio_claim: () => rows, akatsuki_speech_take_clip: () => ({ ok: true, id: 'r' }), akatsuki_audio_index: () => ({ a: 1 }), akatsuki_audio_settle: () => 1, ...o.replies };
  let n = 0;
  const deps = { batch: 20, upload: async (p, body, type) => { uploads.push([p, type]); return null; },
    rpc: async (name, a) => { log.push([name, a]); const v = replies[name]?.(a); return v?.error ? { data: null, error: v.error } : { data: v ?? null, error: null }; },
    azure: { key: KEY, region: 'r', fetch: async (u, i) => { log.push(['azure', i]); return o.azure ? o.azure(n++) : new Response('MP3'); } } };
  const names = x => log.filter(l => l[0] === x);
  return { run: async () => (await core).runQueue(deps), names, uploads };
}
test('clip queue: every clip is reserved, made, uploaded and settled', async () => {
  const q = queue(), r = await q.run();
  assert.deepEqual(r.body, { claimed: 3, ok: 3, failed: 0, waited: 0, throttled: false, settled: 1 });
  assert.equal(q.names('akatsuki_speech_take_clip').length, 3); assert.equal(q.names('akatsuki_speech_settle').length, 3);
  assert.match(q.names('azure')[0][1].body, /^<speak version='1.0' xml:lang='ko-KR'><voice name='ko-KR-SunHiNeural'><prosody rate='-15%'>가<\/prosody><\/voice><\/speak>$/, 'same request as before');
  assert.deepEqual(q.uploads.map(u => u[0]), ['korean/a.mp3', 'korean/b.mp3', 'korean/c.mp3', 'korean/_index.json']);
});
test('clip queue: a missing meter or a used-up month claims nothing, so no clip loses an attempt', async () => {
  const missing = queue({ replies: { akatsuki_speech_queue_open: () => ({ error: { message: 'Could not find the function' } }) } }), r = await missing.run();
  assert.equal(r.status, 503); assert.match(r.body.error, /akatsuki_speech_R086\.sql/); assert.equal(missing.names('akatsuki_audio_claim').length, 0);
  const full = queue({ replies: { akatsuki_speech_queue_open: () => false } }); assert.equal((await full.run()).body.waiting, true);
  assert.equal(full.names('akatsuki_audio_claim').length + full.names('azure').length, 0);
});
test('clip queue: a refused clip waits and is not marked failed; a throttle stops the run as before', async () => {
  const q = queue({ replies: { akatsuki_speech_take_clip: a => a.p_key === 'b' ? { ok: false, reason: 'blocked', blocked_by: 'app' } : { ok: true, id: 'r' } } }), r = await q.run();
  assert.equal(r.body.ok, 2); assert.equal(r.body.waited, 1); assert.equal(q.names('azure').length, 2);
  assert.deepEqual(q.names('akatsuki_audio_wait').map(x => x[1]), [{ p_lang: 'korean', p_key: 'b', p_reason: 'waiting: monthly app speech limit' }]);
  assert(q.names('akatsuki_audio_done').every(x => x[1].p_ok));
  const t = queue({ azure: () => new Response('', { status: 429 }) }); assert.equal((await t.run()).body.throttled, true);
  assert.equal(t.names('azure').length, 1); assert.equal(t.names('akatsuki_speech_settle')[0][1].p_counted, false);
});

// ── the browser module ──
test('app client: blocked, low and offline come back as answers, never as exceptions', async () => {
  const states = [], replies = [
    () => new Response('MP3', { headers: { 'x-akatsuki-speech': JSON.stringify({ tts: meter({ state: 'low' }) }) } }),
    () => new Response(JSON.stringify({ ok: false, error: 'blocked', blocked_by: 'app', message: 'm', speech: { tts: meter({ state: 'blocked' }) } }), { status: 429 }),
    () => { throw new TypeError('offline'); }];
  const sent = [], c = client.create({ url: 'https://a.test/', apikey: 'pub', app: 'commonplace', getToken: async () => 'jwt', onState: (m, s) => states.push(m + ':' + s), fetch: async (u, i) => { sent.push([u, i]); return replies.shift()(); } });
  const a = await c.tts({ text: 'x', voice: 'v' }), b = await c.tts({ text: 'x', voice: 'v' }), d = await c.tts({ text: 'x', voice: 'v' });
  assert.equal(await a.audio.text(), 'MP3'); assert.equal(b.blocked, true); assert.equal(b.blocked_by, 'app'); assert.equal(d.error, 'offline'); assert.equal(d.blocked, false);
  assert.deepEqual(states, ['tts:low', 'tts:blocked']);
  assert.equal(sent[0][0], 'https://a.test/functions/v1/akatsuki-speech'); assert.equal(JSON.parse(sent[0][1].body).app, 'commonplace');
  assert.equal((await client.create({ url: 'x', app: 'a', getToken: () => null }).status()).error, 'not_signed_in');
});
test('Hub figures: used, left, per app, and a plain message before the SQL is run', () => {
  const v = client.view([['total', '*', 'All apps', true, 'tts', 360000, 450000, 500000], ['total', '*', 'All apps', true, 'stt', 5400, 16200, 18000], ['app', 'kg-chart', 'KG Chart', true, 'tts', 150000, 150000],
    ['app', 'kg-chart', 'KG Chart', true, 'stt', 45, 7200], ['app', 'z', 'Z', false, 'tts', 0, 1], ['app', 'z', 'Z', false, 'stt', 0, 1]]
    .map(([scope, app, name, enabled, meter, used, cap, free = null]) => ({ scope, app, name, enabled, meter, used, cap, free, resets_at: '2027-01-01T00:00:00+00:00' })));
  assert.equal(v.reset, 'Resets 1 January (UTC)');
  assert.deepEqual(v.meters.map(m => [m.left, m.used, m.stateText]), [['90,000 characters left', '360,000 used of 450,000', '▲ Low'], ['3 h left', '1 h 30 min used of 4 h 30 min', '● OK']]);
  assert.deepEqual(v.meters[0].apps.map(a => a.text), ['150,000 of 150,000 · limit reached']); assert.equal(v.meters[1].apps[0].text, '45 s of 2 h');
  assert.match(client.classify({ code: 'PGRST205' }).message, /sql\/akatsuki_speech_R086\.sql/);
});

test('no Azure key in anything a browser loads, and nothing here is applied by the pull request', () => {
  const pages = ['index.html', 'sw.js', ...fs.readdirSync(path.join(root, 'js')).filter(f => f.endsWith('.js')).map(f => 'js/' + f)];
  for (const f of pages) assert.doesNotMatch(read(f), /Ocp-Apim|AZURE_TTS_KEY|speech\.microsoft\.com|aks_[0-9a-f]{8}/i, f);
  assert(!fs.readdirSync(path.join(root, 'supabase/migrations')).some(f => /speech/.test(f)));
  assert.match(read('sw.js'), /'\.\/js\/akatsuki-speech\.js'/); assert.match(read('index.html'), /<script src="js\/akatsuki-speech\.js"><\/script>/);
  // Azure is only reachable through the metered module.
  for (const d of fs.readdirSync(path.join(root, 'supabase/functions'))) for (const f of fs.readdirSync(path.join(root, 'supabase/functions', d)))
    if (d + '/' + f !== '_shared/speech.ts') assert.doesNotMatch(read(`supabase/functions/${d}/${f}`), /speech\.microsoft\.com/, d);
});
