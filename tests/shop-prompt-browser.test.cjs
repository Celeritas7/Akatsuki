// R077 · Shop prompts block in the real Settings sheet: phone (390, 320) and desktop (1200), synthetic backend, no network.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  const root=process.cwd(),origin='https://akatsuki.test';
  // The app tree stand-in, plus the shop prompt settings row and its RPC.
  const fake=fs.readFileSync(path.join(root,'tests/fixtures/app-tree-supabase.js'),'utf8')+`
;(function(){
  if(window.__shopFixture)return;
  const fx=window.__appTreeFixture, make=window.supabase.createClient;
  const shop=window.__shopFixture={row:window.__shopStartMissing?null:{user_id:fx.owner,enabled:true,min_stay_s:300,quiet_start:null,quiet_end:null,timezone:'Asia/Tokyo',excluded_classes:['home','office','transit']},
    missing:window.__shopStartMissing===true,calls:[],failNext:null};
  window.supabase.createClient=(...a)=>{
    const c=make(...a),from=c.from,rpc=c.rpc;
    c.from=t=>{
      if(t!=='akatsuki_shop_prompt_settings')return from(t);
      const q={select(){return q},eq(){return q},limit(){return q},
        then(res,rej){shop.calls.push('read');return Promise.resolve(shop.missing?{data:null,error:{code:'PGRST205',message:'Could not find the table public.akatsuki_shop_prompt_settings'}}:{data:shop.row?[JSON.parse(JSON.stringify(shop.row))]:[],error:null}).then(res,rej)}};
      return q;
    };
    c.rpc=async(name,args)=>{
      if(name!=='akatsuki_shop_prompt_settings_set')return rpc(name,args);
      shop.calls.push({rpc:name,args});
      if(shop.failNext){const error=shop.failNext;shop.failNext=null;return {data:null,error};}
      shop.row={user_id:fx.owner,enabled:args.p_enabled,min_stay_s:args.p_min_minutes*60,quiet_start:args.p_quiet_start&&args.p_quiet_start+':00',
        quiet_end:args.p_quiet_end&&args.p_quiet_end+':00',timezone:args.p_timezone,excluded_classes:args.p_excluded_classes};
      return {data:JSON.parse(JSON.stringify(shop.row)),error:null};
    };
    return c;
  };
})();`;
  const umd=(pkg,file)=>fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')),'umd',file),'utf8');
  async function open(viewport,{missing=false}={}){
    const page=await browser.newPage({viewport,serviceWorkers:'block'});
    page.setDefaultTimeout(12000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript({content:umd('react','react.production.min.js')+'\n'+umd('react-dom','react-dom.production.min.js')+
      '\nlocalStorage.setItem("akatsuki_loc_on","0");'+(missing?'window.__shopStartMissing=true;':'')});
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.hostname==='cdn.jsdelivr.net'&&url.pathname.includes('supabase-js'))return route.fulfill({contentType:'application/javascript',body:fake});
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/js/config.js')return route.fulfill({contentType:'application/javascript',body:"window.AKATSUKI_CONFIG={SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'};window.AKATSUKI_BUILD='fixture';"});
      const file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));
      if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:'Not found'});
      return route.fulfill({path:file});
    });
    await page.goto(origin+'/');
    await page.getByRole('heading',{name:'Today',exact:true}).waitFor();
    await page.getByRole('button',{name:/^(⚙️ )?Settings$/}).filter({visible:true}).first().click();
    const sheet=page.getByRole('dialog',{name:'Settings'});
    return {page,errors,sheet,block:sheet.getByRole('region',{name:'Shop prompts',exact:true})};
  }
  const fits=async(page,label)=>assert(await page.evaluate(()=>{const s=document.querySelector('[aria-label="Shop prompts"]'),r=s.getBoundingClientRect();
    return r.right<=window.innerWidth+2&&r.left>=-2&&[...s.querySelectorAll('*')].every(e=>{const b=e.getBoundingClientRect();return !b.width||b.right<=r.right+2;});}),label+' must fit the viewport');
  const lastCall=page=>page.evaluate(()=>window.__shopFixture.calls.filter(c=>c.rpc).at(-1));
  try {
    {
      const {page,errors,block}=await open({width:390,height:844});
      await block.getByRole('button',{name:'On',exact:true}).waitFor();
      assert.equal(await block.getByRole('button',{name:'On',exact:true}).getAttribute('aria-pressed'),'true');
      assert.equal(await block.getByLabel('Minimum stay in minutes').inputValue(),'5');
      const classes=block.getByRole('group',{name:'Never prompt at these places'});
      for(const [name,pressed] of [['Home','true'],['Office','true'],['Transit','true'],['Café','false'],['Out','false']])
        assert.equal(await classes.getByRole('button',{name,exact:true}).getAttribute('aria-pressed'),pressed,name);
      const save=block.getByRole('button',{name:'Save shop prompts',exact:true});
      assert.equal(await save.isDisabled(),true,'nothing to save until something changes');
      // Change minutes, add quiet hours, stop excluding Office: one RPC with exactly those values.
      await block.getByLabel('Minimum stay in minutes').fill('8');
      await block.getByRole('button',{name:'Quiet hours',exact:true}).click();
      await block.getByLabel('Quiet hours start').fill('23:00');
      await block.getByLabel('Quiet hours end').fill('06:30');
      await classes.getByRole('button',{name:'Office',exact:true}).click();
      await save.click();
      await block.getByText('Saved. On · after 8 min · quiet 23:00–06:30 · not at Home, Transit.',{exact:true}).waitFor();
      assert.deepEqual(await lastCall(page),{rpc:'akatsuki_shop_prompt_settings_set',args:{p_enabled:true,p_min_minutes:8,p_quiet_start:'23:00',p_quiet_end:'06:30',p_excluded_classes:['home','transit'],p_timezone:'Asia/Tokyo'}});
      // Turn off.
      await block.getByRole('button',{name:'Off',exact:true}).click();
      await save.click();
      await block.getByText(/^Saved\. Off\.$/).waitFor();
      assert.equal((await lastCall(page)).args.p_enabled,false);
      // A bad value is refused in the page, with a plain message, and nothing is sent.
      const before=(await page.evaluate(()=>window.__shopFixture.calls.length));
      await block.getByLabel('Minimum stay in minutes').fill('0');
      await save.click();
      await block.getByText('Minimum stay must be 1–120 minutes.',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.__shopFixture.calls.length),before);
      // A failed save says so and keeps the form.
      await block.getByLabel('Minimum stay in minutes').fill('6');
      await page.evaluate(()=>{window.__shopFixture.failNext={code:'08006',message:'offline'};});
      await save.click();
      await block.getByText(/Check your connection/).waitFor();
      assert.equal(await block.getByLabel('Minimum stay in minutes').inputValue(),'6');
      const sizes=await block.locator('button,input').evaluateAll(n=>n.filter(e=>e.offsetParent).map(e=>e.getBoundingClientRect().height));
      assert(sizes.every(h=>h>=44),'shop prompt controls must be at least 44px tall');
      await fits(page,'Shop prompts 390');
      await page.setViewportSize({width:320,height:700});
      await fits(page,'Shop prompts 320');
      assert.deepEqual(errors,[]);
      console.log('PASS Shop prompts phone: defaults, change minutes/quiet hours/places, turn off, bad value refused, failed save, 320/390 fit');
      await page.close();
    }
    {
      const {page,errors,block}=await open({width:1200,height:900});
      await block.getByRole('button',{name:'On',exact:true}).waitFor();
      await fits(page,'Shop prompts 1200');
      assert.deepEqual(errors,[]);
      console.log('PASS Shop prompts desktop: block shows in the Settings sheet, 1200 fit');
      await page.close();
    }
    {
      const {page,errors,sheet,block}=await open({width:390,height:844},{missing:true});
      await block.getByText(/Run sql\/akatsuki_shop_prompt_R077\.sql once/).waitFor();
      await sheet.getByText('Atmosphere',{exact:true}).waitFor();
      assert.equal(await block.getByRole('button',{name:'Save shop prompts'}).count(),0);
      await page.evaluate(()=>{const f=window.__shopFixture;f.missing=false;f.row={user_id:'fixture-owner',enabled:true,min_stay_s:300,quiet_start:null,quiet_end:null,timezone:'Asia/Tokyo',excluded_classes:['home','office','transit']};});
      await block.getByRole('button',{name:'Try again',exact:true}).click();
      await block.getByRole('button',{name:'Save shop prompts',exact:true}).waitFor();
      assert.deepEqual(errors,[]);
      console.log('PASS Shop prompts missing table: rest of Settings works, setup message, recovers on Try again');
      await page.close();
    }
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
