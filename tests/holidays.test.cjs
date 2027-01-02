const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const modules=Promise.all([import('../js/akatsuki-holiday-data.mjs'),import('../supabase/functions/_shared/holidays.mjs')]);
const year=new Date().getUTCFullYear();
const csv=(y=year)=>`国民の祝日・休日月日,国民の祝日・休日名称\r\n${y}/1/1,元日\r\n${y}/3/22,休日\r\n`;
const request=(body={country:'JP',year},token='owner')=>new Request('https://example.test',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body)});
async function fixture(overrides={}) {
 const [D,H]=await modules,calls={read:0,fetch:0,save:0};
 const deps={userId:async t=>t==='owner'?'owner':null,read:async()=>{calls.read++;return {data:null,error:null}},fetch:async()=>{calls.fetch++;return new Response(csv())},save:async s=>{calls.save++;calls.snapshot=s;return {error:null}},...overrides};return {D,H,calls,deps};
}
test('official CSV preserves original dates, Japanese names, statutory holidays and deduplicates',async()=>{
 const [D]=await modules;const rows=D.normalize(csv()+`${year}/1/1,元日\n${year-1}/1/1,元日`,year);
 assert.equal(rows.length,2);assert.equal(rows[0].name,"New Year's Day");assert.equal(rows[1].local_name,'休日');assert.equal(rows[1].date,`${year}-03-22`);
 assert.equal(D.normalize(csv().replace(`${year}/1/1,元日`,`"${year}/1/1","元日"`),year).length,2);
 assert.equal(D.decodeCsv(new TextEncoder().encode(csv())),csv());
 for(const bad of ['', '<html>error</html>', csv().replace('/1/1,','/2/30,'),csv().replace(',元日',','),csv().replace(',元日',',a,b')])assert.throws(()=>D.normalize(bad,year));
 assert.throws(()=>D.normalize(csv(year-1),year),e=>e.code==='NOT_PUBLISHED');
 for(const y of [year+3,'2027',2019])assert.throws(()=>D.sourceUrl(y));
});
test('only authenticated valid requests reach storage or provider',async()=>{
 const {H,deps,calls}=await fixture();assert.equal((await H.handleHolidays(request(undefined,'bad'),deps)).status,401);
 for(const body of [{country:'US',year},{country:'JP',year:'2027'},null])assert.equal((await H.handleHolidays(request(body),deps)).status,400);
 assert.deepEqual(calls,{read:0,fetch:0,save:0});assert.equal((await H.handleHolidays(new Request('https://example.test',{method:'OPTIONS'}),deps)).status,204);
});
test('successful refresh writes validated shared snapshot',async()=>{
 const {H,D,deps,calls}=await fixture();const res=await H.handleHolidays(request(),deps);assert.equal(res.status,200);const body=await res.json();assert.equal(body.refreshed,true);D.validateSnapshot(body.snapshot,year);assert.equal(calls.fetch,1);assert.equal(calls.save,1);
});
test('fresh shared data reuses official result for seven days',async()=>{
 const {H,D,deps,calls}=await fixture();const snapshot={country_code:'JP',year,source:D.SOURCE,source_url:D.sourceUrl(year),fetched_at:new Date().toISOString(),holidays:D.normalize(csv(),year)};
 deps.read=async()=>({data:snapshot});const res=await H.handleHolidays(request(),deps);assert.equal((await res.json()).refreshed,false);assert.equal(calls.fetch,0);assert.equal(calls.save,0);assert.equal(D.isStale(snapshot,Date.parse(snapshot.fetched_at)+D.TTL),true);
});
test('invalid provider response, timeout and missing storage do not replace existing data',async()=>{
 for(const fetcher of [async()=>new Response('bad CSV'),async()=>new Response('',{status:503}),async()=>{throw Error('timeout')}]){
  const {H,deps,calls}=await fixture({fetch:fetcher});assert.equal((await H.handleHolidays(request(),deps)).status,502);assert.equal(calls.save,0);
 }
 const {H,deps,calls}=await fixture({read:async()=>({error:{code:'42P01'}})});assert.equal((await H.handleHolidays(request(),deps)).status,503);assert.equal(calls.fetch,0);
});
test('unpublished future year is explicit and does not overwrite a saved set',async()=>{
 const {H,deps,calls}=await fixture({fetch:async()=>new Response(csv(year-1))});const res=await H.handleHolidays(request(),deps);assert.equal((await res.json()).unavailable,true);assert.equal(calls.save,0);
});
test('database failure is not reported as saved success',async()=>{
 const {H,deps}=await fixture({save:async()=>({error:{message:'unavailable'}})});assert.equal((await H.handleHolidays(request(),deps)).status,503);
});
test('untrusted cache, wrong years and future timestamps rejected',async()=>{
 const [D]=await modules;const s={country_code:'JP',year,source:D.SOURCE,source_url:D.sourceUrl(year),fetched_at:new Date().toISOString(),holidays:D.normalize(csv(),year)};assert.equal(D.validateSnapshot(s,year),s);
 for(const patch of [{source_url:'javascript:alert(1)'},{year:year-1},{holidays:[]},{fetched_at:new Date(Date.now()+86400000).toISOString()}])assert.throws(()=>D.validateSnapshot({...s,...patch},year));
});
test('migration grants public-data read, service-only writes; navigation/offline shell wired',()=>{
 const sql=fs.readFileSync('sql/akatsuki_holidays_R092.sql','utf8');assert.match(sql,/enable row level security/);assert.match(sql,/revoke all .* from public, anon, authenticated/);assert.match(sql,/grant select on .* to authenticated/);assert.doesNotMatch(sql,/grant (?:insert|update|all).*to authenticated/);
 assert.match(fs.readFileSync('index.html','utf8'),/href="holidays.html"/);assert.match(fs.readFileSync('sw.js','utf8'),/\.\/holidays.html/);
});
test('service worker serves only the public holiday page offline and retains hub recovery',async()=>{
 const vm=require('node:vm'),handlers={};const cached=new Response('<h1>Holidays</h1>');
 const sandbox={URL,Response,Request,AbortController,setTimeout,clearTimeout,console,importScripts(){},fetch:async()=>{throw Error('offline')},caches:{open:async()=>({match:async()=>cached})},self:{location:{origin:'https://app.test'},registration:{scope:'https://app.test/Akatsuki/'},addEventListener:(n,f)=>handlers[n]=f}};
 vm.runInNewContext(fs.readFileSync('sw.js','utf8'),sandbox);
 let result;handlers.fetch({request:{method:'GET',mode:'navigate',url:'https://app.test/Akatsuki/holidays.html'},respondWith:p=>result=p});assert.equal(await (await result).text(),'<h1>Holidays</h1>');
 handlers.fetch({request:{method:'GET',mode:'navigate',url:'https://app.test/Akatsuki/'},respondWith:p=>result=p});assert.match(await (await result).text(),/Connection unavailable/);
 result=null;handlers.fetch({request:{method:'GET',mode:'navigate',url:'https://app.test/Akatsuki/holidays.html?code=private'},respondWith:p=>result=p});assert.equal(result,null,'OAuth query never uses offline holiday shell');
});
