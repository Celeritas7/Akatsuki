// R087 · Habit checklist: real page at 320/390/1200 px and on A4, synthetic backend, no network.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const H=require('../js/akatsuki-habits.js');
assert.deepEqual(H.parseLines('- Drink water\n\n 2. Walk\n[ ] Read 10 pages\n5 minutes of stretching'),['Drink water','Walk','Read 10 pages','5 minutes of stretching']);
assert.deepEqual(H.week('2027-01-01').map(H.keyOf),['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02','2027-01-03']);
assert.equal(H.week('2026-12-27').map(H.keyOf)[0],'2026-12-21','Sunday belongs to the week that started on Monday');
assert.match(H.classify({code:'PGRST205'}),/akatsuki_habits_R087\.sql/);
// The page is tested with the same 25 lines the SQL file loads.
const sql=fs.readFileSync(path.join(__dirname,'../sql/akatsuki_habits_R087.sql'),'utf8');
const rows=[...sql.matchAll(/^\s+\(\s*(\d+),'(\w+)',\s*'(\w+)',\s*'(\w+)',\s*'((?:[^']|'')+)'\)/gm)].map(m=>({user_id:'owner',app:m[2],source_id:'s'+m[1],title:m[5].replace(/''/g,"'"),cadence:m[3],slot:m[4],added_by:'you',breaking:false,sort:m[1]*10,created_at:'2026-12-26'}));
assert.equal(rows.length,25);
const fake=data=>`window.fx={rows:${JSON.stringify(data)},calls:[],error:null};
window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:window.signedOut?null:{user:{id:'owner'}}}}),onAuthStateChange(){}},
from(){const q={select(){return q},eq(){return q},limit:async()=>fx.error?{data:null,error:fx.error}:{data:JSON.parse(JSON.stringify(fx.rows)),error:null}};return q},
rpc:async(n,a)=>{fx.calls.push([n,a]);if(n==='akatsuki_habits_add'){a.p_titles.forEach((t,i)=>fx.rows.push({user_id:'owner',app:a.p_app,source_id:'n'+fx.rows.length,title:t,cadence:a.p_cadence,slot:a.p_slot,added_by:'you',breaking:false,sort:1000,created_at:'2026-12-27'}));return {data:a.p_titles.length}}
const r=fx.rows.find(r=>r.source_id===a.p_source_id);if(a.p_hidden)fx.rows.splice(fx.rows.indexOf(r),1);else Object.assign(r,{title:a.p_title,cadence:a.p_cadence,slot:a.p_slot});return {data:null}}})};`;
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  const root=path.join(__dirname,'..'),origin='https://akatsuki.test';
  const open=async(width,data=rows,init='')=>{
    const page=await browser.newPage({viewport:{width,height:844}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8000);
    if(init)await page.addInitScript(init);
    await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.hostname==='cdn.jsdelivr.net')return r.fulfill({contentType:'application/javascript',body:fake(data)});
      if(u.origin!==origin)return r.abort();const f=path.join(root,u.pathname);return fs.existsSync(f)?r.fulfill({path:f}):r.fulfill({status:404,body:''});});
    await page.goto(origin+'/habits.html');return {page,errors};
  };
  const fits=(page,l)=>page.evaluate(()=>[...document.querySelectorAll('main *')].filter(e=>{const b=e.getBoundingClientRect();return b.width&&(b.right>innerWidth+1||b.left<-1)}).map(e=>e.tagName+'.'+e.className)).then(x=>assert.deepEqual(x,[],l+' overflow'));
  const pages=async(page,out)=>{const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true});if(process.env.SHOTS)fs.writeFileSync(path.join(process.env.SHOTS,out),pdf);return (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g)||[]).length;};
  try{
    for(const w of [320,390,1200]){
      const {page,errors}=await open(w);const sheet=page.getByRole('region',{name:'Sheet to print'});
      await sheet.getByText('Make your bed').waitFor();
      assert.equal(await sheet.locator('.box').count(),21,'18 daily + 3 weekly boxes');assert.equal(await sheet.locator('.keep').count(),4);
      await fits(page,'day '+w);if(process.env.SHOTS)await page.screenshot({path:path.join(process.env.SHOTS,'day-'+w+'.png'),fullPage:true});
      if(w===1200)assert.equal(await pages(page,'day.pdf'),1,'25 habits fit one A4 page');
      await page.getByRole('button',{name:'Whole week'}).click();assert.equal(await sheet.locator('.box').count(),18*7+3);
      await fits(page,'week '+w);if(process.env.SHOTS)await page.screenshot({path:path.join(process.env.SHOTS,'week-'+w+'.png'),fullPage:true});
      if(w===1200)assert.equal(await pages(page,'week.pdf'),1);
      const small=await page.locator('.screen button,.screen select,.screen input,.top a').evaluateAll(n=>n.filter(e=>e.getBoundingClientRect().height<44).length);assert.equal(small,0,'44px targets');
      // Add several, then edit and remove.
      await page.getByLabel('New habits, one per line').fill('- New one\n- New two');await page.getByRole('button',{name:'Add to the list'}).click();
      await page.getByText('Added 2.',{exact:true}).waitFor();await sheet.getByText('New two').waitFor();
      assert.deepEqual(await page.evaluate(()=>fx.calls[0]),['akatsuki_habits_add',{p_app:'astrocyte',p_titles:['New one','New two'],p_cadence:'daily',p_slot:'any'}]);
      const list=page.getByRole('region',{name:'Change the list'});
      await list.getByRole('button',{name:/^New one/}).click();await fits(page,'editor '+w);
      await list.getByLabel('When').selectOption('evening');await list.getByRole('button',{name:'Save'}).click();await page.getByText('Saved.',{exact:true}).waitFor();
      assert.equal((await page.evaluate(()=>fx.calls[1][1])).p_slot,'evening');
      await list.getByRole('button',{name:/^New two/}).click();await list.getByRole('button',{name:'Remove from list'}).click();await page.getByText('Removed “New two”.').waitFor();
      assert.equal(await sheet.getByText('New two').count(),0);assert.deepEqual(errors,[]);await page.close();
    }
    { // A longer list runs onto a second page.
      const {page}=await open(1200,[...rows,...Array.from({length:30},(_,i)=>({...rows[0],source_id:'x'+i,title:'Extra habit '+i,slot:'any'}))]);
      await page.getByText('Extra habit 29').first().waitFor();assert.equal(await pages(page,'long.pdf'),2);await page.close();
    }
    { const {page}=await open(390,rows,'window.signedOut=true');await page.getByText('Sign in on the hub first, then come back here.').waitFor();assert.equal(await page.getByText('Make your bed').count(),0);await page.close(); }
    { const {page}=await open(390,[]);await page.getByText('No habits yet. Add the first one below.').waitFor();
      await page.evaluate(()=>{fx.error={code:'PGRST205'}});await page.close(); }
    console.log('PASS habit checklist: day and week sheets, one A4 page, add/edit/remove, long list, signed out, empty, 320/390/1200');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
