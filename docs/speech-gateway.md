# Speech gateway (R086)

Apps ask Akatsuki for speech. Akatsuki holds the Azure key, calls Azure, counts what was used and refuses before a limit is passed.

| Piece | Where |
|---|---|
| Tables, limits, meter, rules | `sql/akatsuki_speech_R086.sql` (run by hand) |
| Gateway | `supabase/functions/akatsuki-speech` + `_shared/speech.ts` |
| Hub's own clip queue, same meter | `supabase/functions/akatsuki-tts` |
| Browser module for apps, and the Hub block | `js/akatsuki-speech.js` |

## Limits

Per UTC calendar month. Text to speech and speech to text are separate: one being used up does not stop the other.

| | Text to speech | Speech to text |
|---|---|---|
| Azure free amount (shown only) | 500,000 characters | 5 h |
| All apps together | 450,000 | 4 h 30 min |
| Each app | 150,000 | 2 h |
| Owner | 450,000 | 4 h 30 min |
| Any other person | 50,000 | 30 min |

A request needs room in all three (together, app, person). Change one in the SQL Editor; seconds for `stt`:

```sql
update akatsuki_speech_limits set cap = 200000, updated_at = now() where scope = 'app' and key = '*' and meter = 'tts';
-- one app or one person gets its own row:
insert into akatsuki_speech_limits (user_id, scope, key, meter, cap)
select user_id, 'app', 'commonplace', 'tts', 250000 from akatsuki_apps where id = 'tts';
```

**What counts.** Text: every character sent inside the voice tag, including the speed tag; Chinese characters, kanji and hanja count twice. Audio: seconds measured from the WAV itself, rounded up. This is meant to be at or above Azure's own count. It only sees requests that go through Akatsuki. Azure may start its own month on another day.

**Azure failures.** A clear refusal (4xx, busy) is given back. A timeout, a lost connection or a 5xx stays counted, because Azure may have used it. The gateway never retries on its own.

## Calling it

`POST https://<akatsuki project>.supabase.co/functions/v1/akatsuki-speech`, JSON.

| `op` | Fields | Reply |
|---|---|---|
| `tts` | `app`, `text`, `voice`; optional `rate` (`-15%`), `format` | audio bytes; meter in header `x-akatsuki-speech` |
| `stt` | `app`, `lang`, `audio` (base64 WAV, PCM 16 kHz 16-bit mono, 31 s at most); optional `reference_text` for a pronunciation score | `{ ok, result, speech }`, `result` is Azure's reply |
| `status` | `app` | `{ ok, speech: { tts, stt } }`, uses no credit |

Voices: standard neural only (`ja-JP-NanamiNeural`). HD voices are refused because they are billed differently. One text request may be 6,000 counted characters.

Who may call:

- **A page signed in to Akatsuki** sends the login as `Authorization: Bearer …`. The person must be in `akatsuki_speech_people`. The app name comes from the page, so the app limit is a guide there; the person and shared limits are the firm ones.
- **A server or PC script** sends `x-akatsuki-token`. The token fixes the app. A token made with a realm (`'kg'`) must also send `person` (the app's own user id), counted as `kg:<id>`. Never put a token in a page: requests from browsers are refused.

KG Chart and Catalyst use another Supabase project, so their logins mean nothing here. They call through their own server function with a token.

In a page:

```js
const speech = AkatsukiSpeech.create({ url, apikey, app: 'commonplace', getToken: async () => session.access_token,
  onState: (meter, state) => { /* ok · low · blocked */ } });
const r = await speech.tts({ text, voice: 'ja-JP-NanamiNeural' });
if (r.ok) play(r.audio);
else useDeviceVoice(r.message);      // r.blocked, r.blocked_by, r.resets_at
```

## How an app knows credits are low or over

- Every reply carries `state`: `ok`, `low` (80% of any of the three limits) or `blocked`, with `remaining`, `resets_at`, and used/cap for `total`, `app` and `person`.
- `status` gives the same before spending anything.
- When there is no room: HTTP 429, `error: "blocked"`, `code: "AK210"`, `blocked_by` (`total`, `app`, `person`), `meter`, `resets_at` and a sentence to show. Azure is not called.
- The owner gets one Akatsuki broadcast at 80% and one at 100% of the shared limit, per meter and month.

Other `error` values: `not_signed_in`, `not_approved`, `unknown_app`, `bad_token`, `wrong_app`, `person_required`, `person_not_allowed`, `token_in_browser`, `bad_input`, `not_set_up`, `meter_unavailable`, `busy` (try again shortly), `azure_refused`, `azure_key`, `azure_unavailable`.

## Setting it up, in this order

1. SQL Editor: run `sql/akatsuki_speech_R086.sql`.
2. Secrets `AZURE_TTS_KEY` and `AZURE_TTS_REGION` already exist for `akatsuki-tts`. Nothing new to add.
3. `supabase functions deploy akatsuki-speech --no-verify-jwt`
4. `supabase functions deploy akatsuki-tts --no-verify-jwt`
5. For a server or script: `select akatsuki_speech_token_create('kg-chart', 'kg-pronounce', 'kg');` and save the result as a secret there. It is shown once.

If step 4 happens before step 1, clips wait and lose no attempts.

## Taking it back out

Deploy the previous `akatsuki-tts` first, delete the `akatsuki-speech` function, then (this deletes the usage log):

```sql
drop view if exists akatsuki_speech_this_month;
drop table if exists akatsuki_speech_usage, akatsuki_speech_notices, akatsuki_speech_tokens, akatsuki_speech_limits, akatsuki_speech_people, akatsuki_speech_apps cascade;
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'akatsuki\_speech\_%' or p.proname = 'akatsuki_audio_wait')
  loop execute 'drop function ' || f.sig || ' cascade'; end loop; end $$;
delete from akatsuki_sources where id = 'azure_stt';
delete from akatsuki_vocab where ns = 'kind' and id in ('speech.tts', 'speech.stt', 'speech.status');
```
