// R089 · Story page at 320/390/1200 px, synthetic backend with the same add-only rules, no network.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const fake=`window.fx={rows:[],calls:[],stale:false};window.supabase={createClient:()=>{
const prev=a=>{const c=fx.rows.at(-1);return {next_version:(c?c.version:0)+1,current_body:c?c.body:null,added:a,result:c?c.body+'\\n\\n── Added ──\\n\\n'+a:a}};
return {auth:{getSession:async()=>({data:{session:window.signedOut?null:{user:{id:'owner'}}}}),onAuthStateChange(){}},
from(){const q={select(){return q},eq(){return q},order(){return q},limit:async()=>window.missing?{data:null,error:{code:'PGRST205'}}:{data:JSON.parse(JSON.stringify(fx.rows)),error:null}};return q},
rpc:async(n,a)=>{fx.calls.push([n,a]);const p=prev(a.p_added);if(n==='akatsuki_story_preview')return {data:[p]};
if(fx.stale){fx.stale=false;return {error:{code:'40001',message:'The story changed since your preview. Nothing was saved. Preview it again'}}}
if(a.p_version!==p.next_version||a.p_approved_result!==p.result)return {error:{code:'40001',message:'mismatch'}};
fx.rows.push({user_id:'owner',app_key:a.p_app,version:p.next_version,added:a.p_added,body:p.result,created_at:'2027-01-0'+p.next_version+'T03:00:00Z'});return {data:p.next_version}}}}};`;
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  const root=path.join(__dirname,'..'),origin='https://akatsuki.test';
  const open=async(width,{init='',query='?app=astrocyte&name=Astrocyte'}={})=>{
    const page=await browser.newPage({viewport:{width,height:844}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8000);
    if(init)await page.addInitScript(init);
    await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.hostname==='cdn.jsdelivr.net')return r.fulfill({contentType:'application/javascript',body:fake});
      if(u.origin!==origin)return r.abort();const f=path.join(root,u.pathname);return fs.existsSync(f)?r.fulfill({path:f}):r.fulfill({status:404,body:''});});
    await page.goto(origin+'/story.html'+query);return {page,errors};
  };
  const shot=async(page,n)=>{if(process.env.SHOTS)await page.screenshot({path:path.join(process.env.SHOTS,n+'.png'),fullPage:true});};
  const fits=async(page,l)=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,l+' overflow');
  const v1='  First line, <b>not html</b>.\n\nSecond "line".';
  try{
    for(const w of [320,390,1200]){
      const {page,errors}=await open(w);
      await page.getByRole('heading',{name:'Astrocyte story'}).waitFor();
      await page.getByLabel('The story',{exact:true}).fill(v1);
      await page.getByRole('button',{name:'Preview',exact:true}).click();
      await page.getByRole('region',{name:'1 · Current text'}).getByText('Nothing yet. This will be version 1.').waitFor();
      assert.equal(await page.evaluate(()=>fx.rows.length),0,'a preview saves nothing');
      await page.getByRole('button',{name:'Go back and edit'}).click();
      assert.equal(await page.getByLabel('The story',{exact:true}).inputValue(),v1);
      await page.getByRole('button',{name:'Preview',exact:true}).click();
      await page.getByRole('button',{name:'Approve and save version 1'}).click();
      await page.getByText('Version 1 is saved for good.').waitFor();
      assert.equal(await page.evaluate(()=>fx.rows[0].body),v1,'kept exactly');
      const [dl]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download story'}).click()]);
      const text=fs.readFileSync(await dl.path(),'utf8');assert(text.includes(v1)&&/VERSION 1/.test(text));
      // Someone else added in between: refused, text kept.
      await page.getByLabel('What to add',{exact:true}).fill('New thought');
      await page.getByRole('button',{name:'Preview',exact:true}).click();await page.evaluate(()=>{fx.stale=true;});
      await page.getByRole('button',{name:'Approve and save version 2'}).click();
      await page.getByText('The story changed since your preview. Nothing was saved. Preview it again.').waitFor();
      assert.equal(await page.getByLabel('What to add',{exact:true}).inputValue(),'New thought');
      await page.getByRole('button',{name:'Preview',exact:true}).click();
      await page.getByRole('button',{name:'Approve and save version 2'}).waitFor();await fits(page,'preview '+w);await shot(page,'story-preview-'+w);
      await page.getByRole('button',{name:'Approve and save version 2'}).click();await page.getByText('Version 2 is saved for good.').waitFor();
      await page.getByRole('region',{name:/^Current version · version 2/}).waitFor();await fits(page,'story '+w);await shot(page,'story-'+w);
      await page.getByRole('button',{name:/^Version 1 ·/}).click();
      assert.equal(await page.getByRole('region',{name:/^Older version · version 1/}).locator('.story').innerText(),v1,'old version opens');
      assert.equal(await page.getByRole('button',{name:/delete|edit version/i}).count(),0);
      assert((await page.locator('button,a.btn').evaluateAll(n=>n.map(e=>e.getBoundingClientRect().height))).every(h=>h>=44));
      assert.deepEqual(errors,[]);await page.close({runBeforeUnload:false});
    }
    { const {page}=await open(390,{init:'window.signedOut=true'});await page.getByText('Sign in on the hub first, then come back here.').waitFor();assert.equal(await page.locator('textarea').count(),0);await page.close(); }
    { const {page}=await open(390,{init:'window.missing=true'});await page.getByText(/akatsuki_app_story_R089\.sql/).waitFor();await page.close(); }
    { const {page}=await open(390,{query:'?app=<img>'});await page.getByText(/Open a story from an app/).waitFor();await page.close(); }
    console.log('PASS App story: exact text, preview before save, add-only versions, stale preview refused, older versions, download, signed out, 320/390/1200');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
