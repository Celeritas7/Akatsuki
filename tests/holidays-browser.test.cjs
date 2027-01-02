const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const year=new Date().getFullYear(),root=path.join(__dirname,'..'),origin='https://akatsuki.test';
const snapshot=y=>({country_code:'JP',year:y,source:'Japan Cabinet Office',source_url:'https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv',fetched_at:new Date().toISOString(),holidays:[{date:`${y}-01-01`,name:'New Year <img src=x onerror=alert(1)>',local_name:'元日',kind:'national',country_code:'JP'}]});
const fake=`
window.fx={calls:[],error:null,delay:0};
window.makeSnapshot=${snapshot.toString()};
window.supabase={createClient(){return {
  auth:{
    getSession:async()=>({data:{session:window.signedOut?null:{user:{id:'owner'}}}}),
    onAuthStateChange(fn){window.authChange=fn}
  },
  from(){let y;const q={
    select(){return q}, eq(k,v){if(k==='year')y=v;return q},
    async maybeSingle(){const delay=fx.delay;await new Promise(r=>setTimeout(r,delay));return fx.error?{error:fx.error}:{data:window.snapshots?.[y]||null}}
  };return q},
  functions:{async invoke(n,a){
    fx.calls.push([n,a]);
    if(window.refreshFails)return {error:{message:'failed'}};
    if(window.unpublished)return {data:{unavailable:true}};
    return {data:{snapshot:window.makeSnapshot(a.body.year),refreshed:true}};
  }}
}}};`;
new (require('node:vm').Script)(fake); // Fail fast if the synthetic backend is malformed.
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 async function open(width=390,init='') {
  const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));await page.addInitScript(init||'void 0');
  await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname==='cdn.jsdelivr.net')return route.fulfill({contentType:'text/javascript',body:fake});if(u.origin!==origin)return route.abort();const f=path.join(root,u.pathname);return fs.existsSync(f)?route.fulfill({path:f,contentType:f.endsWith('.mjs')?'text/javascript':undefined}):route.fulfill({status:404,body:''});});
  await page.goto(origin+'/holidays.html');page.setDefaultTimeout(8000);assert.deepEqual(errors,[],'startup script errors');return {page,context,errors};
 }
 try {
  for(const width of [320,390,1200]) {
   const {page,context,errors}=await open(width);
   await page.getByText('Shared holidays ready · saved for offline use.',{exact:true}).waitFor();
   assert.equal(await page.locator('.holiday').count(),1);assert.equal(await page.locator('#list img').count(),0,'provider HTML displayed as text');
   assert.equal(await page.locator('#list').getByText('元日').count(),1);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   await page.getByLabel('Year').selectOption(String(year+1));await page.getByText('Shared holidays ready · saved for offline use.',{exact:true}).waitFor();
   assert.match(await page.locator('#summary').textContent(),new RegExp(String(year+1)));
   // A refresh failure keeps the last valid list rather than inventing an empty calendar.
   await page.evaluate(()=>window.refreshFails=true);await page.getByRole('button',{name:'Refresh holidays'}).click();
   await page.getByText(/Could not refresh shared holidays/).waitFor();assert.equal(await page.locator('.holiday').count(),1);
   // Simulate offline event with real localStorage retained.
   await page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});window.dispatchEvent(new Event('offline'));});
   await page.getByText('Offline · showing saved holidays.',{exact:true}).waitFor();
   assert.deepEqual(errors,[]);await context.close();
  }
  {const {page,context}=await open(390,'window.signedOut=true');await page.getByText(/Sign in on Akatsuki to load/).waitFor();assert.equal(await page.evaluate(()=>fx.calls.length),0);assert.equal(await page.locator('#refresh').isDisabled(),true);await context.close();}
  {const {page,context}=await open();await page.getByText('Shared holidays ready · saved for offline use.',{exact:true}).waitFor();
   await page.evaluate(()=>{fx.delay=150;fx.calls=[];});await page.getByLabel('Year').selectOption(String(year+1));await page.getByLabel('Year').selectOption(String(year+2));
   await page.getByText('Shared holidays ready · saved for offline use.',{exact:true}).waitFor();assert.match(await page.locator('#summary').textContent(),new RegExp(String(year+2)));assert.equal(await page.evaluate(()=>fx.calls.length),1,'superseded selection must not refresh wrong year');
   await page.evaluate(()=>authChange('SIGNED_OUT',null));await page.getByText(/Sign in on Akatsuki/).waitFor();assert.equal(await page.locator('#refresh').isDisabled(),true);await context.close();}
  {const {page,context}=await open();await page.getByText('Shared holidays ready · saved for offline use.',{exact:true}).waitFor();await page.evaluate(()=>fx.error={code:'PGRST205'});await page.getByRole('button',{name:'Refresh holidays'}).click();await page.getByText(/Shared holiday storage is awaiting setup/).waitFor();assert.equal(await page.locator('.holiday').count(),1);await context.close();}
  {const {page,context}=await open(390,'window.unpublished=true');await page.getByText(/The official source has not published/).waitFor();assert.equal(await page.locator('.holiday').count(),0);await context.close();}
  console.log('PASS holidays browser: 320/390/1200 layouts, source rendering, year selection, failed refresh, offline copy, sign-out, missing storage, request races');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
