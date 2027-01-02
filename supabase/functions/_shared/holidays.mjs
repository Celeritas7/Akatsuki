import {SOURCE, TTL, validYear, sourceUrl, normalize, decodeCsv, validateSnapshot} from '../../../js/akatsuki-holiday-data.mjs';
const headers = {'Content-Type':'application/json', 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods':'POST, OPTIONS', 'Cache-Control':'no-store'};
const reply = (status, body) => new Response(JSON.stringify(body), {status, headers});
// Dependencies are injected so tests never contact the hosted database/provider.
export async function handleHolidays(req, deps) {
  if (req.method === 'OPTIONS') return new Response(null, {status:204, headers});
  if (req.method !== 'POST') return reply(405, {error:'Use POST'});
  try {
    const token = (req.headers.get('authorization') || '').match(/^Bearer (\S+)$/i)?.[1];
    if (!token || !await deps.userId(token)) return reply(401, {error:'Sign in to refresh holidays'});
    let input;
    try { input = await req.json(); } catch { return reply(400, {error:'Invalid request'}); }
    if (!input || input.country !== 'JP' || !validYear(input.year)) return reply(400, {error:'Choose Japan and a supported year'});
    const year = input.year, existing = await deps.read(year);
    if (existing.error) return reply(503, {error:'Holiday storage is not available yet'});
    if (existing.data) {
      validateSnapshot(existing.data, year);
      if (Date.now() - Date.parse(existing.data.fetched_at) < TTL) return reply(200, {snapshot:existing.data, refreshed:false});
    }
    const response = await deps.fetch(sourceUrl(year), {signal:AbortSignal.timeout(12000), redirect:'error', headers:{Accept:'text/csv'}});
    if (!response.ok) return reply(502, {error:'The holiday provider is unavailable. Saved data is unchanged.'});
    const snapshot = {country_code:'JP', year, source:SOURCE, source_url:sourceUrl(year), fetched_at:new Date().toISOString(), holidays:normalize(decodeCsv(await response.arrayBuffer()), year)};
    const saved = await deps.save(snapshot);
    if (saved.error) return reply(503, {error:'Could not save holidays. Previous data is unchanged.'});
    return reply(200, {snapshot, refreshed:true});
  } catch (e) { if (e?.code === 'NOT_PUBLISHED') return reply(200, {unavailable:true, message:e.message}); return reply(502, {error:'Holiday refresh failed. Saved data is unchanged.'}); }
}
