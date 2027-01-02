const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const origin='https://akatsuki.test',root=path.join(__dirname,'..'),year=new Date().getFullYear();
const fake=`
window.fx={rows:{},owner:'owner',calls:[],fail:false,lost:false};
window.supabase={createClient(){return {
 auth:{getSession:async()=>({data:{session:{user:{id:fx.owner}}}}),onAuthStateChange(fn){window.authChange=fn}},
 from(table){
  let filters={},operation='read',payload;
  const q={select(){return q},eq(k,v){filters[k]=v;return q},insert(v){operation='insert';payload=v;return q},update(v){operation='update';payload=v;return q},single(){return q.maybeSingle()},
  async maybeSingle(){
   const y=filters.year??payload?.year;
   if(table==='akatsuki_holiday_sets')return {data:{country_code:'JP',year:y,source:'Japan Cabinet Office',source_url:'https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv',fetched_at:new Date().toISOString(),holidays:[{date:y+'-01-11',name:'National date',local_name:'祝日',kind:'national',country_code:'JP'}]}};
   const who=filters.owner_id??payload?.owner_id,key=who+'-'+y,existing=fx.rows[key]||null;
   if(fx.missing)return {error:{code:'PGRST205'}};
   if(who!==fx.owner)return {error:{code:'42501'}};
   if(operation==='read')return {data:existing};
   fx.calls.push({operation,filters,payload});
   if(fx.fail)return {error:{code:'network'}};
   if(operation==='insert'&&existing||operation==='update'&&existing?.revision!==filters.revision)return {data:null,error:null};
   const row={owner_id:who,year:y,...payload};fx.rows[key]=row;
   if(fx.lost){fx.lost=false;return {error:{code:'network'}};}return {data:row};
  }};return q;
 }
}}};`;
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 async function open(width=390){
  const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.hostname==='cdn.jsdelivr.net')return r.fulfill({contentType:'text/javascript',body:fake});if(u.origin!==origin)return r.abort();const f=path.join(root,u.pathname);return fs.existsSync(f)?r.fulfill({path:f,contentType:f.endsWith('.mjs')?'text/javascript':undefined}):r.fulfill({status:404,body:''});});
  await page.goto(origin+'/company-calendar.html');await page.getByText('Company calendar ready.',{exact:true}).waitFor();
  return {page,context,errors};
 }
 async function shift(page){
  await page.locator('#entry-date').fill(year+'-01-11');await page.locator('#entry-end').fill(year+'-01-04');await page.locator('#entry-label').fill('Company transfer');
  await page.getByRole('button',{name:'Add to draft'}).click();await page.getByText(/Unsaved changes/).waitFor();
 }
 try{
  for(const width of [320,390,1200]){
   const {page,context,errors}=await open(width);
   await shift(page);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   const list=page.locator('#effective-list');
   assert.match(await list.locator('li').filter({has:page.locator('time[datetime="'+year+'-01-11"]')}).textContent(),/Working day.*National: National date/);
   assert.match(await list.locator('li').filter({has:page.locator('time[datetime="'+year+'-01-04"]')}).textContent(),/Day off.*Company transfer/);
   await page.getByRole('button',{name:'Save company calendar'}).click();
   await page.getByText(/Company calendar saved/).waitFor();
   assert.equal(await page.evaluate(()=>fx.calls.length),1);
   await page.getByRole('button',{name:'Reload'}).click();await page.getByText('Company calendar ready.',{exact:true}).waitFor();
   assert.equal(await page.locator('#company-entries li').count(),1);
   await page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});dispatchEvent(new Event('offline'));});
   await page.getByText(/Offline · showing/).waitFor();assert.equal(await page.locator('#company-save').isDisabled(),true);
   await page.evaluate(()=>{fx.owner='other';authChange('SIGNED_IN',{user:{id:'other'}});});
   await page.getByText(/Offline · connect/).waitFor();assert.equal(await page.locator('#private-company').isVisible(),false);
   assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.includes('company-calendar.v1.owner.'))),false);
   assert.deepEqual(errors,[]);await context.close();
  }
  {
   const {page,context,errors}=await open();await shift(page);
   await page.evaluate(()=>fx.lost=true);await page.getByRole('button',{name:'Save company calendar'}).click();await page.getByText(/Save not confirmed/).waitFor();
   assert.equal(await page.locator('#company-save').isDisabled(),true);
   await page.getByRole('button',{name:'Reload'}).click();await page.getByText('Company calendar ready.',{exact:true}).waitFor();
   assert.equal(await page.locator('#company-save').isDisabled(),true);assert.equal(await page.evaluate(()=>fx.calls.length),1);
   await page.locator('#company-csv').setInputFiles({name:'company.csv',mimeType:'text/csv',buffer:Buffer.from('date,status,label\n'+year+'-05-01,holiday,Closure')});await page.getByRole('button',{name:'Preview CSV'}).click();
   await page.getByText(/Unsaved changes/).waitFor();assert.equal(await page.locator('#company-entries li').count(),2);
   await page.evaluate(y=>{fx.rows['owner-'+y].revision=2;fx.rows['owner-'+y].entries=[];},year);
   await page.getByRole('button',{name:'Save company calendar'}).click();await page.getByText(/Save not confirmed/).waitFor();
   await page.getByRole('button',{name:'Reload'}).click();await page.getByText(/changed elsewhere/).waitFor();assert.equal(await page.locator('#company-entries li').count(),2);
   await page.getByRole('button',{name:'Discard draft'}).click();await page.getByText('Company calendar ready.',{exact:true}).waitFor();assert.equal(await page.locator('#company-entries li').count(),0);
   await page.evaluate(()=>authChange('SIGNED_OUT',null));await page.getByText(/Sign in on Akatsuki/).waitFor();assert.equal(await page.locator('#private-company').isVisible(),false);assert.deepEqual(errors,[]);await context.close();
  }
  console.log('PASS company calendar browser: transfer, private cache, CSV, uncertain save, revision conflict, sign-out, three viewport widths');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
