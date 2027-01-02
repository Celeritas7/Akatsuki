import {validateSnapshot} from './akatsuki-holiday-data.mjs';
import {COMPANY_TABLE,COMPANY_FIELDS,normalizedEntries,sameEntries,validateCompanySnapshot,relevantDays,parseCompanyCsv} from './akatsuki-company-calendar-data.mjs';
const $=id=>document.getElementById(id);
const yearControl=$('company-year'), nowYear=new Date().getFullYear();
for(let y=nowYear-1;y<=nowYear+2;y++){const o=document.createElement('option');o.value=y;o.textContent=y;o.selected=y===nowYear;yearControl.append(o);}
let client,owner=null,year=nowYear,epoch=0,ticket=0,base=null,draft=[],national=null,ready=false,saving=false,loaded=false;
const prefix='akatsuki.company-calendar.v1.';
const dirty=()=>!!base&&!sameEntries(base.entries,draft,year);
const current=(o,y,e)=>owner===o&&year===y&&epoch===e;
const key=(o,y)=>prefix+o+'.'+y;
const empty=(o,y)=>({owner_id:o,year:y,revision:0,entries:[]});
const status=t=>$('company-status').textContent=t;
const error=t=>$('entry-error').textContent=t;
function cache(o,y){
  try {const row=JSON.parse(localStorage.getItem(key(o,y)));if(row?.owner_id===o&&row.year===y&&row.revision===0&&Array.isArray(row.entries)&&row.entries.length===0)return empty(o,y);return validateCompanySnapshot(row,o,y);}catch{return null;}
}
function store(row){try{localStorage.setItem(key(row.owner_id,row.year),JSON.stringify(row));return true;}catch{return false;}}
function clearOwnerCache(o){if(!o)return;try{for(let i=localStorage.length-1;i>=0;i--){const k=localStorage.key(i);if(k?.startsWith(prefix+o+'.'))localStorage.removeItem(k);}}catch{}}
function publicCache(y){try{return validateSnapshot(JSON.parse(localStorage.getItem('akatsuki.public-holidays.v1.JP.'+y)),y);}catch{return null;}}
function setBounds(){for(const id of ['entry-date','entry-end']){$(id).min=year+'-01-01';$(id).max=year+'-12-31';$(id).value='';}}
function updateKind(){const k=$('entry-kind').value,range=k==='transfer'||k==='shutdown';$('label-date').textContent=k==='transfer'?'Original holiday':k==='shutdown'?'First closure date':'Date';$('label-end').textContent=k==='transfer'?'Replacement holiday':'Last closure date';$('end-field').hidden=!range;$('entry-end').required=range;}
function node(tag,text,klass){const el=document.createElement(tag);el.textContent=text;if(klass)el.className=klass;return el;}
function labelEntry(e){return e.kind==='transfer'?'Transfer → '+e.end:e.kind==='shutdown'?'Shutdown through '+e.end:e.kind==='working'?'Working day override':'Company holiday';}
function draw(){
  const show=!!owner&&!!base;$('private-company').hidden=!show;
  $('company-entries').replaceChildren();$('effective-list').replaceChildren();
  $('company-reload').disabled=saving||!owner||!navigator.onLine;yearControl.disabled=saving;
  if(!show)return;
  const canEdit=ready&&!saving&&navigator.onLine;
  $('entry-fields').disabled=!canEdit;
  $('company-save').disabled=!canEdit||!dirty();$('company-discard').disabled=saving||!dirty();
  $('draft-state').textContent=dirty()?'Unsaved changes — the effective schedule below is a preview.':(base.revision?'Saved company calendar · revision '+base.revision:'No saved overrides for this year.')+(loaded?'':' · local copy only');
  $('no-entries').hidden=!!draft.length;
  draft.forEach((e,i)=>{
    const li=node('li','','company-row'),date=node('time',e.date),detail=node('span',labelEntry(e)+' · '+e.label);
    date.dateTime=e.date;
    const btn=node('button','Remove','btn');btn.type='button';btn.disabled=!canEdit;btn.setAttribute('aria-label','Remove '+e.date+' '+e.label);
    btn.addEventListener('click',()=>{if(!ready||saving||!navigator.onLine)return;draft=draft.filter((_,n)=>n!==i);error('');draw();});
    li.append(date,detail,btn);$('company-entries').append(li);
  });
  $('effective-note').textContent=national?'Official Japan data and company overrides. National dates stay visible even when overridden.':'National holidays unavailable — unlisted weekdays are not confirmed. Download the official year from Holidays.';
  const rows=relevantDays(year,national?.holidays??null,draft);
  $('effective-empty').hidden=!!rows.length;
  for(const d of rows){
    const li=node('li','','company-row'),date=node('time',d.date),detail=document.createElement('div');
    date.dateTime=d.date;
    detail.append(node('span',d.status==='holiday'?'Day off':d.status==='working'?'Working day':'Unconfirmed','tag '+(d.status==='holiday'?'off':d.status==='working'?'work':'unknown')));
    if(d.national.length)detail.append(node('div','National: '+d.national.map(n=>n.name).join(' / '),'muted'));
    if(d.company){const description=d.company.kind==='transfer'?(d.date===d.company.date?'Transferred to '+d.company.end:'Replacement for '+d.company.date):labelEntry(d.company);detail.append(node('div','Company: '+d.company.label+' · '+description));}
    li.append(date,detail);$('effective-list').append(li);
  }
}
function resetView(){base=null;draft=[];national=publicCache(year);ready=false;loaded=false;error('');$('entry-label').value='';$('company-csv').value='';$('entry-kind').value='transfer';setBounds();updateKind();draw();}
async function readNational(c,y){
  let local=publicCache(y);
  try{const {data,error}=await c.from('akatsuki_holiday_sets').select('*').eq('country_code','JP').eq('year',y).maybeSingle();if(!error&&data)local=validateSnapshot(data,y);}catch{}
  return local;
}
async function load(){
  const o=owner,y=year,e=epoch,id=++ticket;ready=false;
  if(!o){status('Sign in on Akatsuki to view your private company calendar.');draw();return;}
  if(!base){base=cache(o,y);draft=base?normalizedEntries(base.entries,y):[];national=publicCache(y);}
  if(!navigator.onLine){loaded=false;status(base?'Offline · showing the last saved company calendar. Unsaved edits stay on this page.':'Offline · connect to download your company calendar.');draw();return;}
  if(saving){draw();return;}
  status('Checking your company calendar…');draw();
  try{
    const [result,nat]=await Promise.all([client.from(COMPANY_TABLE).select(COMPANY_FIELDS).eq('owner_id',o).eq('year',y).maybeSingle(),readNational(client,y)]);
    if(id!==ticket||!current(o,y,e))return;
    national=nat;
    if(result.error)throw result.error;
    const latest=result.data?validateCompanySnapshot(result.data,o,y):empty(o,y);
    loaded=true;
    store(latest);
    if(dirty()){
      if(latest.revision===base.revision+1&&sameEntries(latest.entries,draft,y)){base=latest;draft=normalizedEntries(latest.entries,y);}
      else if(latest.revision!==base.revision||!sameEntries(latest.entries,base.entries,y)){
        status('The saved company calendar changed elsewhere. Your draft is retained. Discard it and reload to use the current version.');draw();return;
      }
    }else{base=latest;draft=normalizedEntries(latest.entries,y);}
    ready=true;status('Company calendar ready.');draw();
  }catch(err){
    if(id!==ticket||!current(o,y,e))return;
    loaded=false;status(['42P01','PGRST205'].includes(err?.code)?'Company calendar storage is awaiting setup. No changes were saved.':'Could not load the company calendar. Any saved copy and draft are retained; reload when connected.');draw();
  }
}
function changeOwner(next){
  if(next===owner)return;
  clearOwnerCache(owner);owner=next;++epoch;++ticket;saving=false;resetView();
  if(!owner)status('Sign in on Akatsuki to view your private company calendar.');
  else status('Checking your company calendar…');
}
function add(entries){if(!ready||saving||!navigator.onLine)return;draft=normalizedEntries([...draft,...entries],year);error('');draw();}
$('entry-kind').addEventListener('change',updateKind);
$('entry-form').addEventListener('submit',ev=>{
  ev.preventDefault();
  const kind=$('entry-kind').value;
  try{add([{kind,date:$('entry-date').value,label:$('entry-label').value,...(['transfer','shutdown'].includes(kind)?{end:$('entry-end').value}:{})}]);}catch(e){error(e.message);}
});
$('company-import').addEventListener('click',async()=>{
  const o=owner,y=year,e=epoch;
  if(!ready||saving||!navigator.onLine)return;
  const file=$('company-csv').files[0];
  if(!file||file.size>200000){error('Choose a UTF-8 CSV of up to 200 KB.');return;}
  try{const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());if(!current(o,y,e))return;add(parseCompanyCsv(text,y));$('company-csv').value='';}catch(err){if(current(o,y,e))error(err.message);}
});
$('company-save').addEventListener('click',async()=>{
  if(!ready||!dirty()||saving||!navigator.onLine)return;
  const o=owner,y=year,e=epoch,entries=normalizedEntries(draft,y),previous=base.revision;
  saving=true;ready=false;++ticket;error('');status('Saving company calendar…');draw();
  try{
    const write=previous===0?client.from(COMPANY_TABLE).insert({owner_id:o,year:y,revision:1,entries}).select(COMPANY_FIELDS).single():
      client.from(COMPANY_TABLE).update({revision:previous+1,entries}).eq('owner_id',o).eq('year',y).eq('revision',previous).select(COMPANY_FIELDS).maybeSingle();
    const result=await write;
    if(!current(o,y,e))return;
    if(result.error||!result.data)throw Error('Save not confirmed');
    const saved=validateCompanySnapshot(result.data,o,y);
    if(saved.revision!==previous+1||!sameEntries(saved.entries,entries,y))throw Error('Save response mismatch');
    base=saved;draft=normalizedEntries(saved.entries,y);loaded=true;ready=navigator.onLine;
    status(store(saved)?'Company calendar saved · offline copy updated.':'Company calendar saved. This browser could not save an offline copy.');
  }catch(err){if(current(o,y,e)){ready=false;status('Save not confirmed. Draft retained — reload to check the saved version before trying again.');}}
  finally{if(current(o,y,e)){saving=false;draw();}}
});
$('company-discard').addEventListener('click',()=>{if(!base||saving)return;draft=normalizedEntries(base.entries,year);error('');load();});
$('company-reload').addEventListener('click',load);
yearControl.addEventListener('change',()=>{if(dirty()||saving){yearControl.value=year;status('Save or discard the current draft before changing years.');return;}year=Number(yearControl.value);++epoch;++ticket;resetView();load();});
window.addEventListener('online',load);window.addEventListener('offline',load);
setBounds();updateKind();draw();
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
try{
  const cfg=window.AKATSUKI_CONFIG;
  if(window.supabase&&cfg){
    client=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
    const {data}=await Promise.race([client.auth.getSession(),new Promise((_,reject)=>setTimeout(()=>reject(Error('Session unavailable')),8000))]);
    changeOwner(data?.session?.user?.id||null);
    client.auth.onAuthStateChange((_event,session)=>{const next=session?.user?.id||null;if(next!==owner){changeOwner(next);setTimeout(load,0);}});
  }
}catch{}
await load();
