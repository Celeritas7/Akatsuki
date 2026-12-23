// akatsuki-speech — the speech gateway: apps ask here, never Azure.  R086
// Deploy:  supabase functions deploy akatsuki-speech --no-verify-jwt   (the login or app token is checked in _shared/speech.ts)
// Before:  run sql/akatsuki_speech_R086.sql.  Without it every call is refused and Azure is not contacted.
// Secrets: AZURE_TTS_KEY, AZURE_TTS_REGION — the same two akatsuki-tts already uses.
// How apps call it: docs/speech-gateway.md
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleSpeech } from '../_shared/speech.ts';

const env = (n: string) => Deno.env.get(n) || '';
const named = (n: string) => { try { return JSON.parse(env(n) || '{}').default || ''; } catch { return ''; } };
const admin = createClient(env('SUPABASE_URL'), named('SUPABASE_SECRET_KEYS') || env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const key = env('AZURE_TTS_KEY'), region = env('AZURE_TTS_REGION');

Deno.serve((req) => handleSpeech(req, {
  rpc: async (name, args) => { const { data, error } = await admin.rpc(name, args); return { data, error }; },
  userId: async (jwt) => { const { data, error } = await admin.auth.getUser(jwt); return error ? null : data.user?.id ?? null; },
  azure: key && region ? { key, region, fetch } : null,
  log: (...a) => console.log('[akatsuki-speech]', ...a),
}));
