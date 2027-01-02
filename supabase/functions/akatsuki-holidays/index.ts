// Deploy only after sql/akatsuki_holidays_R092.sql is approved/applied.
// --no-verify-jwt: this handler validates the user JWT with Supabase Auth.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleHolidays } from '../_shared/holidays.mjs';
const env = (n: string) => Deno.env.get(n) || '';
const named = (n: string) => { try { return JSON.parse(env(n) || '{}').default || ''; } catch { return ''; } };
const admin = createClient(env('SUPABASE_URL'), named('SUPABASE_SECRET_KEYS') || env('SUPABASE_SERVICE_ROLE_KEY'), {auth:{persistSession:false}});
Deno.serve(req => handleHolidays(req, {
  userId: async (jwt: string) => { const {data,error} = await admin.auth.getUser(jwt); return error ? null : data.user?.id; },
  read: async (year: number) => await admin.from('akatsuki_holiday_sets').select('*').eq('country_code','JP').eq('year',year).maybeSingle(),
  save: async (snapshot: Record<string, unknown>) => await admin.from('akatsuki_holiday_sets').upsert(snapshot, {onConflict:'country_code,year'}),
  fetch,
}));
