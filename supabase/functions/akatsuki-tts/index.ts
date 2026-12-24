// akatsuki-tts — the hub's speech generator.  R019 · Sep 26
// Deploy:  supabase functions deploy akatsuki-tts --no-verify-jwt   (service callers checked in code: isService)
// Secrets: AZURE_TTS_KEY, AZURE_TTS_REGION (e.g. japaneast), TTS_BATCH (default 20)
// R086: every clip goes through the speech meter first (_shared/speech.ts), logged as the app that asked for it.
//   Run sql/akatsuki_speech_R086.sql BEFORE deploying this version: without the meter it makes no clips (none are lost).
// Invoked by pg_cron (R019 D) or by hand with the service-role key. Never by a page.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { runQueue } from '../_shared/speech.ts';

// Keys (2026-10-28 key migration): prefer the new secret key, fall back to the legacy service_role key.
const URL_ = Deno.env.get('SUPABASE_URL')!;
const SECRET_KEYS: string[] = (() => { try { return Object.values(JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}')).map(String); } catch { return []; } })();
const ADMIN_KEY = (() => { try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default; } catch { return null; } })() || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const sb = createClient(URL_, ADMIN_KEY, { auth: { persistSession: false } });

// Service callers only (pg_cron).  Verify JWT is off at the gateway, so the check is here: a project secret key on
// apikey/bearer, or a legacy service_role JWT the admin API accepts.  Before this, any valid JWT (even the public
// anon key) could start Azure synthesis.
async function isService(req: Request): Promise<boolean> {
  const apikey = (req.headers.get('apikey') || '').trim();
  const bearer = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if ((apikey && SECRET_KEYS.includes(apikey)) || (bearer && SECRET_KEYS.includes(bearer))) return true;
  if (!bearer || bearer.startsWith('sb_')) return false;
  try {
    const t = bearer.split('.')[1];
    const role = JSON.parse(atob(t.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(t.length / 4) * 4, '='))).role;
    if (role !== 'service_role') return false;
  } catch { return false; }
  const { error } = await createClient(URL_, bearer, { auth: { persistSession: false } }).auth.admin.listUsers({ page: 1, perPage: 1 });
  return !error;
}
const KEY = Deno.env.get('AZURE_TTS_KEY')!, REGION = Deno.env.get('AZURE_TTS_REGION')!;
const BATCH = Number(Deno.env.get('TTS_BATCH') || 20);
const BUCKET = 'akatsuki-audio';

Deno.serve(async (req) => {
  if (!(await isService(req))) return new Response(JSON.stringify({ error: 'service only' }), { status: 401 });
  const missing = ['AZURE_TTS_KEY', 'AZURE_TTS_REGION'].filter((n) => !Deno.env.get(n));
  if (missing.length) return new Response(JSON.stringify({ error: 'missing secrets: ' + missing.join(', ') }), { status: 500 });
  const { status, body } = await runQueue({
    rpc: async (name, args) => { const { data, error } = await sb.rpc(name, args); return { data, error }; },
    azure: { key: KEY, region: REGION, fetch }, batch: BATCH,
    upload: async (path, file, contentType, cacheControl) => {
      const { error } = await sb.storage.from(BUCKET).upload(path, new Blob([file as BlobPart], { type: contentType }), { contentType, upsert: true, cacheControl });
      return error ? error.message : null;
    },
  });
  console.log('[akatsuki-tts]', body);
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
});
