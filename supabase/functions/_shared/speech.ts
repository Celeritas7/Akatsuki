// Azure Speech, metered.  R086.  No imports, so node can test it (tests/speech-gateway.test.cjs).
// Used by akatsuki-speech (apps) and akatsuki-tts (the hub's clip queue).
// Rule: nothing here reaches Azure without a reservation from akatsuki_speech_take / _take_clip.

export type Azure = { key: string; region: string; fetch: typeof fetch };
type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ data: any; error: { code?: string; message?: string } | null }>;

export const TTS_MAX_UNITS = 6000;            // one request
export const STT_MAX_SECONDS = 31;            // Azure's short-audio pronunciation limit is 30 s
const WAV_MAX = 44 + 200 + STT_MAX_SECONDS * 32000;
export const BODY_MAX = 1_500_000;            // base64 of the largest WAV, plus the other fields
export const FORMATS: Record<string, string> = {
  'audio-16khz-32kbitrate-mono-mp3': 'audio/mpeg',
  'audio-24khz-48kbitrate-mono-mp3': 'audio/mpeg',
  'audio-24khz-96kbitrate-mono-mp3': 'audio/mpeg',
  'audio-48khz-96kbitrate-mono-mp3': 'audio/mpeg',
  'riff-16khz-16bit-mono-pcm': 'audio/wav',
  'riff-24khz-16bit-mono-pcm': 'audio/wav',
};
export const DEFAULT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

const esc = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]!));

// Everything sent inside <voice> is counted (markup too), and Chinese characters, kanji and hanja count twice.
// Meant to be at or above Azure's own count, never below it.
export function ssml(o: { text: string; voice: string; rate?: string | null; lang?: string }) {
  const inner = o.rate ? `<prosody rate='${o.rate}'>${esc(o.text)}</prosody>` : esc(o.text);
  const units = [...inner].length + (o.text.match(/\p{Script=Han}/gu) || []).length;
  return { units, body: `<speak version='1.0' xml:lang='${o.lang || o.voice.slice(0, 5)}'><voice name='${o.voice}'>${inner}</voice></speak>` };
}

// WAV, PCM, 16 kHz, 16-bit, mono.  Seconds come from the bytes themselves, never from the caller or the header's claim.
export function wavSeconds(b: Uint8Array): { seconds: number } | { problem: string } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
  const bad = 'audio must be a WAV file: PCM, 16 kHz, 16-bit, mono';
  if (b.byteLength < 45 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(12) !== 'fmt ' || v.getUint32(16, true) < 16) return { problem: bad };
  if (v.getUint16(20, true) !== 1 || v.getUint16(22, true) !== 1 || v.getUint32(24, true) !== 16000 || v.getUint16(34, true) !== 16) return { problem: bad };
  if (b.byteLength > WAV_MAX) return { problem: `audio is longer than ${STT_MAX_SECONDS} seconds` };
  return { seconds: Math.max(1, Math.ceil((b.byteLength - 44) / 32000)) };
}

// counted false = Azure clearly refused the request, so it used nothing.  Anything unclear stays counted.
export type AzureResult = { ok: boolean; counted: boolean; note: string; status: number; body: Uint8Array | null; detail?: string };
async function call(az: Azure, url: string, init: RequestInit, timeoutMs: number): Promise<AzureResult> {
  try {
    const res = await az.fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      return { ok: false, counted: res.status >= 500, note: `azure ${res.status}`, status: res.status, body: null, detail };
    }
    return { ok: true, counted: true, note: 'azure 200', status: 200, body: new Uint8Array(await res.arrayBuffer()) };
  } catch (e) {
    const slow = (e as Error)?.name === 'TimeoutError';
    return { ok: false, counted: true, note: slow ? 'timeout' : 'connection lost', status: 0, body: null };
  }
}
export const azureTts = (az: Azure, body: string, format: string) =>
  call(az, `https://${az.region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST', body,
    headers: { 'Ocp-Apim-Subscription-Key': az.key, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': format, 'User-Agent': 'akatsuki' },
  }, 60_000);

const b64 = (s: string) => { let out = ''; for (const c of new TextEncoder().encode(s)) out += String.fromCharCode(c); return btoa(out); };
export const azureStt = (az: Azure, wav: Uint8Array, lang: string, reference?: string) =>
  call(az, `https://${az.region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=${lang}&format=detailed`, {
    method: 'POST', body: wav as BodyInit,
    headers: {
      'Ocp-Apim-Subscription-Key': az.key, 'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000', Accept: 'application/json',
      ...(reference ? { 'Pronunciation-Assessment': b64(JSON.stringify({ ReferenceText: reference, GradingSystem: 'HundredMark', Granularity: 'Word', Dimension: 'Comprehensive', EnableMiscue: 'True' })) } : {}),
    },
  }, 45_000);

// ── the gateway: one request from an app ─────────────────────────────────────
export type GatewayDeps = {
  rpc: Rpc;                                            // service role
  userId: (jwt: string) => Promise<string | null>;     // verified by Supabase Auth, or null
  azure: Azure | null;                                 // null = the secrets are not set
  log?: (...a: unknown[]) => void;
};
const CORS = {
  'Access-Control-Allow-Origin': '*',                  // the login is the gate, not the origin (as in akatsuki-places-nearby)
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-akatsuki-app',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Expose-Headers': 'x-akatsuki-speech, retry-after',
  'Cache-Control': 'no-store',
};
const json = (status: number, body: unknown, more: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', ...more } });
const fail = (status: number, error: string, message: string, more: Record<string, unknown> = {}, headers = {}) =>
  json(status, { ok: false, error, message, ...more }, headers);

const DENY: Record<string, [number, string]> = {
  bad_token: [401, 'This app token is not valid or was revoked.'],
  not_approved: [403, 'This account is not approved to use speech.'],
  unknown_app: [403, 'This app is not on the speech list, or is switched off.'],
  wrong_app: [403, 'This token belongs to another app.'],
  person_required: [400, 'This token must name the person it is calling for.'],
  person_not_allowed: [400, 'Only a server token made for it can name a person.'],
};
const LIMIT: Record<string, string> = { total: 'The shared speech limit', app: "This app's speech limit", person: 'Your speech limit' };

export async function handleSpeech(req: Request, d: GatewayDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return fail(405, 'bad_input', 'POST only.');
  const log = d.log || (() => {});

  // Who: a signed-in Akatsuki user, or an app token from a server or script.
  const token = (req.headers.get('x-akatsuki-token') || '').trim() || null;
  if (token && req.headers.get('origin')) return fail(403, 'token_in_browser', 'App tokens are for servers and scripts, never a web page.');
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const uid = token ? null : jwt ? await d.userId(jwt).catch(() => null) : null;
  if (!token && !uid) return fail(401, 'not_signed_in', 'Sign in to Akatsuki first.');

  if (Number(req.headers.get('content-length') || 0) > BODY_MAX) return fail(413, 'bad_input', 'The request is too large.');
  const raw = await req.text();
  if (raw.length > BODY_MAX) return fail(413, 'bad_input', 'The request is too large.');
  let q: any; try { q = JSON.parse(raw); } catch { q = null; }
  if (!q || typeof q !== 'object' || Array.isArray(q)) return fail(400, 'bad_input', 'Send a JSON object.');
  const str = (k: string) => typeof q[k] === 'string' ? q[k] as string : null;

  const notSetUp = (e: any) => ['PGRST202', 'PGRST205', '42P01', '42883'].includes(e?.code);
  const meterDown = (e: any) => {
    log('meter', e?.code, e?.message);
    return notSetUp(e) ? fail(503, 'not_set_up', 'The speech meter is not set up yet. Run sql/akatsuki_speech_R086.sql in Akatsuki first.')
                       : fail(503, 'meter_unavailable', 'The speech meter did not answer, so nothing was sent to Azure. Try again.');
  };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    try { return await d.rpc(name, args); } catch (e) { return { data: null, error: { message: String((e as Error)?.message || e) } }; }
  };

  const who = await rpc('akatsuki_speech_caller', { p_uid: uid, p_token: token, p_app: str('app'), p_person: str('person') });
  if (who.error || !who.data) return meterDown(who.error);
  if (!who.data.ok) { const [s, m] = DENY[who.data.reason] || [403, 'Not allowed.']; return fail(s, who.data.reason, m); }
  const { owner, app, person, via } = who.data;

  if (q.op === 'status') {
    const s = await rpc('akatsuki_speech_status', { p_owner: owner, p_app: app, p_person: person });
    return s.error || !s.data ? meterDown(s.error) : json(200, { ok: true, app, speech: s.data });
  }

  // What: checked in full before anything is reserved.
  let meter: 'tts' | 'stt', units: number, send: (az: Azure) => Promise<AzureResult>, format = DEFAULT_FORMAT;
  if (q.op === 'tts') {
    const text = str('text')?.normalize('NFC') ?? '', voice = str('voice') || '', rate = q.rate ?? null;
    format = q.format ?? DEFAULT_FORMAT;
    if (!text.trim()) return fail(400, 'bad_input', 'text is empty.');
    // Only standard neural voices: HD and custom voices are billed differently.
    if (!/^[a-z]{2,3}-[A-Z][A-Za-z]{1,3}-(?:[A-Za-z]+-)?[A-Za-z]+Neural$/.test(voice)) return fail(400, 'bad_input', 'voice must be a standard neural voice such as ja-JP-NanamiNeural.');
    if (rate !== null && !(typeof rate === 'string' && /^[+-]?\d{1,3}%$/.test(rate))) return fail(400, 'bad_input', 'rate must look like -15%.');
    if (typeof format !== 'string' || !Object.hasOwn(FORMATS, format)) return fail(400, 'bad_input', 'format must be one of: ' + Object.keys(FORMATS).join(', '));
    const s = ssml({ text, voice, rate });
    if (s.units > TTS_MAX_UNITS) return fail(413, 'bad_input', `text is too long for one request (${s.units} of ${TTS_MAX_UNITS} billable characters).`);
    meter = 'tts'; units = s.units; send = (az) => azureTts(az, s.body, format);
  } else if (q.op === 'stt') {
    const lang = str('lang') || '', ref = q.reference_text ?? undefined;
    if (!/^[a-z]{2,3}(-[A-Z][a-z]{3})?-[A-Z]{2}$/.test(lang)) return fail(400, 'bad_input', 'lang must look like ja-JP.');
    if (ref !== undefined && (typeof ref !== 'string' || !ref.trim() || [...ref].length > 300)) return fail(400, 'bad_input', 'reference_text must be 1 to 300 characters.');
    let wav: Uint8Array;
    try { wav = Uint8Array.from(atob(str('audio') || ''), (c) => c.charCodeAt(0)); } catch { return fail(400, 'bad_input', 'audio must be base64.'); }
    const w = wavSeconds(wav);
    if ('problem' in w) return fail(400, 'bad_input', w.problem + '.');
    meter = 'stt'; units = w.seconds; send = (az) => azureStt(az, wav, lang, ref);
  } else return fail(400, 'bad_input', 'op must be tts, stt or status.');

  if (!d.azure) return fail(503, 'not_set_up', 'The Azure key is not set on Akatsuki yet.');

  const take = await rpc('akatsuki_speech_take', { p_owner: owner, p_app: app, p_person: person, p_meter: meter, p_units: units, p_via: via });
  if (take.error || !take.data) return meterDown(take.error);
  if (!take.data.ok) {
    if (take.data.reason !== 'blocked') return take.data.reason === 'not_set_up' ? meterDown({ code: '42P01' }) : fail(403, take.data.reason, DENY[take.data.reason]?.[1] || 'Not allowed.');
    const s = take.data.status, by = take.data.blocked_by, what = meter === 'tts' ? 'text to speech' : 'speech to text';
    return fail(429, 'blocked', `${LIMIT[by]} for ${what} ${s.remaining > 0 ? 'does not have room for this request' : 'is used up'}. It resets on ${s.resets_at.slice(0, 10)} (UTC).`,
      { code: 'AK210', blocked_by: by, meter, needed: units, resets_at: s.resets_at, speech: { [meter]: s } });
  }

  const r = await send(d.azure);
  const settled = await rpc('akatsuki_speech_settle', { p_id: take.data.id, p_counted: r.counted, p_note: r.note });
  if (settled.error) log('settle', settled.error.message);       // stays 'reserved', which counts: the safe side
  const speech = settled.data ? { [meter]: settled.data } : null;
  log('call', { app, via, meter, units, note: r.note });

  if (!r.ok) {
    if (r.detail) log('azure detail', r.status, r.detail);
    if (r.status === 429) return fail(503, 'busy', 'Azure is busy. Try again in a few seconds.', { counted: false, speech }, { 'Retry-After': '5' });
    if (r.status === 401 || r.status === 403) return fail(502, 'azure_key', "Azure refused Akatsuki's key or its quota is used up.", { counted: false, speech });
    if (!r.counted) return fail(502, 'azure_refused', `Azure did not accept this request (${r.status}).`, { counted: false, speech });
    return fail(504, 'azure_unavailable', 'Azure did not answer. The request was counted, because it may have been used.', { counted: true, speech });
  }
  if (meter === 'tts') return new Response(r.body as BodyInit, { status: 200, headers: { ...CORS, 'Content-Type': FORMATS[format], 'x-akatsuki-speech': JSON.stringify(speech) } });
  let result: unknown = null; try { result = JSON.parse(new TextDecoder().decode(r.body!)); } catch { /* below */ }
  return result ? json(200, { ok: true, result, speech }) : fail(502, 'azure_refused', 'Azure sent a reply Akatsuki could not read.', { counted: true, speech });
}

// ── the clip queue: one akatsuki-tts run ─────────────────────────────────────
const XML_LANG: Record<string, string> = {
  burmese: 'my-MM', hindi: 'hi-IN', telugu: 'te-IN', sinhala: 'si-LK', tamil: 'ta-IN',
  hiragana: 'ja-JP', katakana: 'ja-JP', korean: 'ko-KR', chinese: 'zh-CN',
};
export type QueueDeps = {
  rpc: Rpc; azure: Azure; batch: number;
  upload: (path: string, body: Uint8Array | string, contentType: string, cacheControl: string) => Promise<string | null>;   // error text
};
export async function runQueue(d: QueueDeps): Promise<{ status: number; body: Record<string, unknown> }> {
  // Asked first, so a missing meter or a used-up month never costs a clip one of its 3 attempts.
  const open = await d.rpc('akatsuki_speech_queue_open', {});
  if (open.error) return { status: 503, body: { error: 'speech meter not available, nothing claimed (run sql/akatsuki_speech_R086.sql): ' + open.error.message } };
  const settle = async () => (await d.rpc('akatsuki_audio_settle', {})).data;
  if (open.data === false) return { status: 200, body: { claimed: 0, ok: 0, failed: 0, waiting: true, throttled: false, settled: await settle() } };

  const { data: rows, error } = await d.rpc('akatsuki_audio_claim', { p_n: d.batch });
  if (error) return { status: 500, body: { error: error.message } };
  const langs = new Set<string>(); let ok = 0, failed = 0, waited = 0, throttled = false;
  const done = (row: any, good: boolean, more: Record<string, unknown>) => d.rpc('akatsuki_audio_done', { p_lang: row.lang, p_key: row.key, p_ok: good, ...more });

  for (const row of rows || []) {
    if (throttled) { await done(row, false, { p_error: 'throttled — retried next run' }); continue; }
    try {
      const s = ssml({ text: row.text, voice: row.voice, rate: row.rate, lang: XML_LANG[row.lang] });
      const take = await d.rpc('akatsuki_speech_take_clip', { p_lang: row.lang, p_key: row.key, p_units: s.units });
      if (take.error || !take.data?.ok) {
        const why = take.error ? 'speech meter: ' + take.error.message : take.data?.reason === 'blocked' ? `monthly ${take.data.blocked_by} speech limit` : take.data?.reason || 'no answer';
        await d.rpc('akatsuki_audio_wait', { p_lang: row.lang, p_key: row.key, p_reason: 'waiting: ' + why });
        waited++; continue;
      }
      const r = await azureTts(d.azure, s.body, row.format);
      await d.rpc('akatsuki_speech_settle', { p_id: take.data.id, p_counted: r.counted, p_note: r.note });
      if (r.status === 429) { throttled = true; throw new Error('azure 429 — throttled'); }
      if (!r.ok) throw new Error(`${r.note} ${r.detail || ''}`.trim());
      const upErr = await d.upload(row.path, r.body!, 'audio/mpeg', '31536000');
      if (upErr) throw new Error('upload ' + upErr);
      await done(row, true, { p_bytes: r.body!.byteLength });
      langs.add(row.lang); ok++;
    } catch (e) {
      await done(row, false, { p_error: String((e as Error).message) });
      failed++;
    }
  }
  for (const lang of langs) {   // the learner's one read — short cache, the index moves
    const { data: idx } = await d.rpc('akatsuki_audio_index', { p_lang: lang });
    await d.upload(`${lang}/_index.json`, JSON.stringify(idx || {}), 'application/json', '60');
  }
  return { status: 200, body: { claimed: rows?.length || 0, ok, failed, waited, throttled, settled: await settle() } };
}
