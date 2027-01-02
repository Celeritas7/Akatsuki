const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const mod=import('../js/akatsuki-company-calendar-data.mjs');
const y=2027,shift={kind:'transfer',date:'2027-01-11',end:'2027-01-04',label:'Company transfer'};
const nat=[{date:'2027-01-11',name:'Coming of Age Day'}];
test('transfer overrides both dates atomically and preserves official holiday',async()=>{
 const d=await mod;const before=JSON.stringify(nat);
 const original=d.effectiveDay('2027-01-11',y,nat,[shift]),replacement=d.effectiveDay('2027-01-04',y,nat,[shift]);
 assert.equal(original.status,'working');assert.equal(original.national[0].name,'Coming of Age Day');assert.equal(replacement.status,'holiday');assert.equal(replacement.national.length,0);assert.equal(JSON.stringify(nat),before);
 assert.equal(d.effectiveDay('2027-01-11',y,nat,[]).status,'holiday');assert.equal(d.effectiveDay('2027-01-04',y,nat,[]).status,'working');
});
test('shutdown, working weekend, and unknown national baseline',async()=>{
 const d=await mod,entries=[{kind:'shutdown',date:'2027-05-01',end:'2027-05-05',label:'Closure'},{kind:'working',date:'2027-01-02',label:'Saturday work'}];
 assert.equal(d.relevantDays(y,nat,entries).length,7);assert.equal(d.effectiveDay('2027-05-04',y,null,entries).status,'holiday');assert.equal(d.effectiveDay('2027-01-02',y,nat,entries).status,'working');assert.equal(d.effectiveDay('2027-01-04',y,null,[]).status,'unknown');assert.equal(d.effectiveDay('2027-01-03',y,null,[]).status,'holiday');
});
test('reject collisions, bad dates, cross-year transfers, reversed ranges and extra fields',async()=>{
 const d=await mod;
 for(const e of [{...shift,end:'2027-01-11'},{...shift,end:'2026-12-31'},{...shift,date:'2027-02-29'},{...shift,label:' '},{...shift,owner:'other'},{kind:'shutdown',date:'2027-05-05',end:'2027-05-01',label:'Closure'}])assert.throws(()=>d.validateEntries([e],y));
 assert.throws(()=>d.normalizedEntries([shift,{kind:'holiday',date:shift.end,label:'duplicate'}],y),/Conflicting/);
 assert.throws(()=>d.validateEntries([shift,{kind:'shutdown',date:'2027-01-01',end:'2027-01-05',label:'closure'}],y),/Conflicting/);
});
test('CSV handles Excel UTF8 BOM, CRLF, quoted commas and escapes; rejects malformed or conflicting input',async()=>{
 const d=await mod,entries=d.parseCompanyCsv('\uFEFFdate,status,label\r\n2027-01-04,holiday,"Company, new year"\r\n2027-01-11,working,"Work ""day"""\r\n',y);
 assert.equal(entries[0].label,'Company, new year');assert.equal(entries[1].label,'Work "day"');assert.equal(d.effectiveDay('2027-01-11',y,nat,entries).status,'working');
 for(const csv of ['date,status,label\n2027-01-01,maybe,x','date,status,label\n2027-01-01,holiday,"x','date,status,label\n2027-01-01,holiday,x\n2027-01-01,working,y','date,status,label\n'])assert.throws(()=>d.parseCompanyCsv(csv,y));
});
test('snapshots are owner/year/revision bound',async()=>{
 const d=await mod,row={owner_id:'owner',year:y,revision:1,entries:[shift]};assert.deepEqual(d.validateCompanySnapshot(row,'owner',y),row);
 assert.throws(()=>d.validateCompanySnapshot(row,'different',y));assert.throws(()=>d.validateCompanySnapshot(row,'owner',y+1));assert.throws(()=>d.validateCompanySnapshot({...row,revision:0},'owner',y));assert.equal(d.sameEntries([shift],[{label:shift.label,end:shift.end,date:shift.date,kind:shift.kind}],y),true);
});
test('offline shell and RLS boundaries are explicit',()=>{
 const sql=fs.readFileSync('sql/akatsuki_company_calendar_R093.sql','utf8');assert.match(sql,/enable row level security/);assert.match(sql,/revoke all on public.akatsuki_company_calendars from public,anon,authenticated/);assert.match(sql,/for update to authenticated using \(\(select auth.uid\(\)\)=owner_id\) with check/);assert.doesNotMatch(sql,/security definer/i);assert.doesNotMatch(sql,/(alter|update|delete from|drop)\s+public.akatsuki_holiday_sets/i);
 assert.match(fs.readFileSync('holidays.html','utf8'),/href="company-calendar.html"/);assert.match(fs.readFileSync('sw.js','utf8'),/company-calendar-data.mjs/);
});
