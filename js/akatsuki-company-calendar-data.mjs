// The company layer is private per owner and year. National snapshots are never modified.
export const COMPANY_TABLE = 'akatsuki_company_calendars';
export const COMPANY_FIELDS = 'owner_id,year,revision,entries';
const kinds = new Set(['holiday','working','transfer','shutdown']);
export function validDate(value,year) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !value.startsWith(year+'-')) return false;
  const d = new Date(value+'T12:00:00Z');
  return Number.isFinite(+d) && d.toISOString().slice(0,10) === value;
}
const nextDate = d => new Date(Date.parse(d+'T12:00:00Z')+86400000).toISOString().slice(0,10);
export function entryDates(entry) {
  if (entry.kind === 'transfer') return [[entry.date,'working'],[entry.end,'holiday']];
  if (entry.kind === 'shutdown') {
    const days=[];
    for (let d=entry.date; d<=entry.end; d=nextDate(d)) days.push([d,'holiday']);
    return days;
  }
  return [[entry.date,entry.kind]];
}
export function validateEntries(entries,year) {
  if (!Number.isInteger(year) || year<2020 || year>2200 || !Array.isArray(entries) || entries.length>366) throw Error('Invalid company calendar.');
  const seen=new Set();
  for (const e of entries) {
    const range=e && ['transfer','shutdown'].includes(e.kind);
    if (!e || !kinds.has(e.kind) || !validDate(e.date,year) || typeof e.label!=='string' || !e.label.trim() || e.label.length>160 ||
        Object.keys(e).some(k=>!['kind','date','label',...(range?['end']:[])].includes(k)) ||
        (range && (!validDate(e.end,year) || (e.kind==='transfer' ? e.date===e.end : e.date>e.end)))) throw Error('Invalid entry. Dates must be in the selected year.');
    for (const [d] of entryDates(e)) {
      if (seen.has(d)) throw Error('Conflicting company entries for '+d+'. Remove the existing entry first.');
      seen.add(d);
    }
  }
  return entries;
}
export function normalizedEntries(entries,year) {
  return validateEntries(entries,year).map(e=>({kind:e.kind,date:e.date,label:e.label.trim(),...(['transfer','shutdown'].includes(e.kind)?{end:e.end}:{})})).sort((a,b)=>a.date.localeCompare(b.date));
}
export function sameEntries(a,b,year) {
  return JSON.stringify(normalizedEntries(a,year))===JSON.stringify(normalizedEntries(b,year));
}
export function validateCompanySnapshot(row,owner,year) {
  if (!row || row.owner_id!==owner || row.year!==year || !Number.isInteger(row.revision) || row.revision<1 || row.revision>2147483647) throw Error('Invalid company calendar snapshot.');
  return {...row,entries:normalizedEntries(row.entries,year)};
}
// A complete national snapshot is optional; missing national data is not assumed to be a working day.
export function effectiveDay(date,year,national,entries) {
  if (!validDate(date,year)) throw Error('Invalid date.');
  const publicDays=national?.filter(n=>n.date===date) ?? [];
  const nationalKnown=Array.isArray(national);
  const weekend=[0,6].includes(new Date(date+'T12:00:00Z').getUTCDay());
  for (const e of validateEntries(entries,year)) {
    const match=entryDates(e).find(([d])=>d===date);
    if (match) return {date,national:publicDays,nationalKnown,weekend,company:e, status:match[1]==='working'?'working':'holiday',basis:'company'};
  }
  return {date,national:publicDays,nationalKnown,weekend,company:null,status:publicDays.length||weekend?'holiday':nationalKnown?'working':'unknown',basis:publicDays.length?'national':weekend?'weekend':nationalKnown?'weekday':'unknown'};
}
export function relevantDays(year,national,entries) {
  const dates=new Set((national||[]).map(e=>e.date));
  for (const e of validateEntries(entries,year)) for(const [d] of entryDates(e)) dates.add(d);
  return [...dates].sort().map(d=>effectiveDay(d,year,national,entries));
}
// Strict UTF-8 RFC4180-style CSV, including escaped double quotes and CRLF.
// CSV import is an additive preview, never an implicit overwrite or save.
export function parseCompanyCsv(text,year) {
  if (typeof text!=='string'||text.length>200000||text.includes('\uFFFD')) throw Error('Use a UTF-8 CSV (maximum 200 KB).');
  text=text.replace(/^\uFEFF/,'');
  const rows=[];let row=[],field='',quoted=false,closed=false;
  for(let i=0;i<text.length;i++){
    let c=text[i];
    if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;continue;}
    if(c==='"' && !field && !closed){quoted=true;continue;}
    if(c===','||c==='\n'||c==='\r'){
      row.push(field);field='';closed=false;
      if(c!==','){if(c==='\r'&&text[i+1]==='\n')i++;if(row.some(v=>v.trim()))rows.push(row);row=[];}
    }else{if(closed||c==='"')throw Error('Malformed CSV quotes.');field+=c;}
  }
  if(quoted)throw Error('Unclosed CSV quote.');
  row.push(field);if(row.some(v=>v.trim()))rows.push(row);
  if(rows.shift()?.map(x=>x.trim().toLowerCase()).join(',')!=='date,status,label')throw Error('CSV header must be date,status,label.');
  if(!rows.length)throw Error('CSV has no company entries.');
  return normalizedEntries(rows.map(r=>{
    if(r.length!==3||!['holiday','working'].includes(r[1].trim().toLowerCase()))throw Error('CSV status must be holiday or working.');
    return {date:r[0].trim(),kind:r[1].trim().toLowerCase(),label:r[2].trim()};
  }),year);
}
