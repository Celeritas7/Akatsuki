import {validateSnapshot, isStale} from './akatsuki-holiday-data.mjs';
const $ = id => document.getElementById(id);
const currentYear = new Date().getFullYear();
for (let y = currentYear - 1; y <= currentYear + 2; y++) {
  const option = document.createElement('option'); option.value = y; option.textContent = y; option.selected = y === currentYear; $('year').append(option);
}
let client, signedIn = false, ticket = 0;
const cacheKey = y => `akatsuki.public-holidays.v1.JP.${y}`;
function cached(year) { try { return validateSnapshot(JSON.parse(localStorage.getItem(cacheKey(year))), year); } catch { return null; } }
function store(s) { try { localStorage.setItem(cacheKey(s.year), JSON.stringify(s)); return true; } catch { return false; } }
function draw(s, year, local = false) {
  $('list').replaceChildren(); $('empty').hidden = !!s;
  $('summary').textContent = `Japan · ${year}${s ? ` · ${s.holidays.length} national holidays` : ''}`;
  $('updated').textContent = s ? `${local ? 'Saved on this device' : 'Shared data'} · Updated ${new Date(s.fetched_at).toLocaleString()}${isStale(s) ? ' · Refresh due' : ''}` : '';
  $('source').replaceChildren();
  if (!s) return;
  const link = document.createElement('a'); link.href = s.source_url; link.textContent = s.source; link.target = '_blank'; link.rel = 'noopener noreferrer'; $('source').append('Source: ',link);
  for (const row of s.holidays) {
    const li = document.createElement('li'); li.className = 'holiday';
    const date = document.createElement('time'); date.dateTime = row.date;
    date.textContent = new Date(row.date+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',weekday:'short'});
    const name = document.createElement('strong'); name.textContent = row.name;
    const text = document.createElement('div'); text.append(name);
    if (row.local_name && row.local_name !== row.name) { const localName = document.createElement('small'); localName.lang = 'ja'; localName.textContent = row.local_name; text.append(localName); }
    li.append(date,text); $('list').append(li);
  }
}
function message(text) { $('status').textContent = text; }
async function load(refresh = false) {
  const id = ++ticket, year = Number($('year').value), local = cached(year);
  draw(local,year,true); $('refresh').disabled = true;
  if (!navigator.onLine) { message(local ? 'Offline · showing saved holidays.' : 'Offline · connect to download this year’s holidays.'); return; }
  if (!client || !signedIn) { message('Sign in on Akatsuki to load shared holidays. Any public holidays saved here remain available.'); return; }
  message('Checking shared holidays…');
  try {
    const {data, error} = await client.from('akatsuki_holiday_sets').select('*').eq('country_code','JP').eq('year',year).maybeSingle();
    if (id !== ticket) return;
    if (error) throw error;
    let snapshot = data ? validateSnapshot(data,year) : null;
    if (snapshot) { draw(snapshot,year); store(snapshot); }
    if (refresh || isStale(snapshot)) {
      message('Refreshing shared holidays…');
      const result = await client.functions.invoke('akatsuki-holidays',{body:{country:'JP',year}});
      if (id !== ticket) return;
      if (result.error || result.data?.error) throw result.error || new Error(result.data.error);
      if (result.data?.unavailable) { message('The official source has not published holidays for this year yet. Any saved data is unchanged.'); return; }
      snapshot = validateSnapshot(result.data?.snapshot,year);
    }
    if (snapshot) {
      const persisted = store(snapshot); draw(snapshot,year);
      message(persisted ? 'Shared holidays ready · saved for offline use.' : 'Shared holidays ready. This browser could not save an offline copy.');
    }
  } catch (e) {
    if (id !== ticket) return;
    const missing = ['42P01','PGRST205','PGRST202'].includes(e?.code);
    message(missing ? 'Shared holiday storage is awaiting setup. Any saved holidays are still shown.' : 'Could not refresh shared holidays. Any saved holidays are still shown; try again when connected.');
  } finally { if (id === ticket) $('refresh').disabled = !signedIn; }
}
$('year').addEventListener('change',()=>load()); $('refresh').addEventListener('click',()=>load(true));
window.addEventListener('online',()=>load()); window.addEventListener('offline',()=>load());
// The cache contains public provider data only, never identity, company leave or tokens.
draw(cached(currentYear),currentYear,true);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(()=>{});
try {
  const cfg = window.AKATSUKI_CONFIG;
  if (window.supabase && cfg) {
    client = window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
    const {data} = await Promise.race([client.auth.getSession(), new Promise((_,reject)=>setTimeout(()=>reject(new Error('timeout')),8000))]); signedIn = !!data?.session?.user;
    client.auth.onAuthStateChange((_event,session)=>{ signedIn = !!session?.user; ++ticket; setTimeout(()=>load(),0); });
  }
} catch (_) { signedIn = false; }
await load();
