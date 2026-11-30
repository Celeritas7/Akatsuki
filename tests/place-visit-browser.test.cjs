const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright'),fixture=require('./place-visit-fixture.cjs');
test('N7B actual mobile Hub: reviewed controls, conflict, lost reply/reload, account isolation and exact recovery',async()=>{
  const f=fixture(),foreign=fixture('account-b');foreign.setActive(false);
  const root=process.cwd(),origin='https://akatsuki.test';
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});page.setDefaultTimeout(12000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const umd=(pkg,file)=>fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')),'umd',file),'utf8');
    await page.addInitScript({content:umd('react','react.production.min.js')+'\n'+umd('react-dom','react-dom.production.min.js')+'\nlocalStorage.setItem("akatsuki_loc_on","0");'});
    const getFixture=owner=>owner===f.owner?f:owner===foreign.owner?foreign:null;
    await page.exposeFunction('fixtureRows',(owner,table)=>{
      const x=getFixture(owner);if(!x)return [];
      if(table==='akatsuki_places')return x.places;
      if(table==='akatsuki_where_now')return x.display()?[x.display()]:[];
      if(table==='akatsuki_visits_recent')return x.visits.map(v=>({...v,place_label:x.places.find(p=>p.id===v.place_id)?.label||null}));
      if(table==='akatsuki_vocab')return [{user_id:owner,ns:'enum',id:'place_class',schema:x.classes}];
      return [];
    });
    const calls=[];
    await page.exposeFunction('fixtureRpc',async(owner,token,name,args)=>{
      const x=getFixture(owner);if(!x||token!==owner+'-token')throw Error('Unpinned location request');
      calls.push({owner,name});
      return x.rpc(name,args);
    });
    const fake=(function(){
      if(window.__fixtureSupabaseInstalled)return;
      window.__fixtureSupabaseInstalled=true;
      let owner='account-a',authListener=null;
      const session=()=>owner?{user:{id:owner,email:owner+'@example.test'},access_token:owner+'-token'}:null;
      window.fixtureSwitch=id=>{owner=id;authListener?.(id?'SIGNED_IN':'SIGNED_OUT',session());};
      const shared={
        auth:{getSession:async()=>({data:{session:session()}}),onAuthStateChange:fn=>{authListener=fn;return {data:{subscription:{unsubscribe(){}}}};},signOut:async()=>{window.fixtureSwitch(null);return {};}},
        rpc:async(name)=>{if(name.startsWith('ga_place_visit')||name==='akatsuki_place_here')throw Error('Location write used shared client');return {data:[],error:null};},
        from(table){
          const requestedOwner=owner,filters=[];let count=false;
          async function result(){const rows=(await window.fixtureRows(requestedOwner,table)).filter(r=>filters.every(p=>p(r)));return {data:rows,error:null,count:count?rows.length:null};}
          const q={select(_fields,opts){count=opts?.count==='exact';return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},in(k,v){filters.push(r=>v.includes(r[k]));return q;},
            order(){return q;},limit(){return q;},gte(){return q;},lte(){return q;},lt(){return q;},neq(){return q;},not(){return q;},is(){return q;},
            async maybeSingle(){const r=await result();return {...r,data:r.data[0]||null};},then(resolve,reject){return result().then(resolve,reject);}};
          return q;
        }
      };
      window.supabase={createClient(_url,_key,options){
        if(!options?.accessToken)return shared;
        return {...shared,rpc:async(name,args)=>{
          const token=await options.accessToken(),signed=token.replace(/-token$/,'');
          return window.fixtureRpc(signed,token,name,args);
        }};
      }};
    }).toString();
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.hostname==='cdn.jsdelivr.net'&&u.pathname.includes('supabase-js'))return route.fulfill({contentType:'application/javascript',body:'('+fake+')();'});
      if(u.origin!==origin)return route.abort();
      if(u.pathname==='/js/config.js')return route.fulfill({contentType:'application/javascript',body:"window.AKATSUKI_CONFIG={SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'};window.AKATSUKI_BUILD='fixture';"});
      const file=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':decodeURIComponent(u.pathname)));
      if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:'Not found'});
      return route.fulfill({path:file});
    });
    const chooseHub=async()=>{await page.getByRole('navigation',{name:'Sections',exact:true}).getByRole('button',{name:'Hub',exact:true}).click();};
    const region=page.getByRole('region',{name:'Review place and visits',exact:true}),recovery=page.getByRole('region',{name:'Retained place requests',exact:true});
    const saved=page.getByRole('button',{name:/^Saved Cafe/}),retired=page.getByRole('button',{name:/^Retired Cafe/});
    const fit=async()=>assert(await page.locator('body').evaluate(e=>e.scrollWidth<=window.innerWidth+2),'Hub fits the mobile viewport');
    const open=async()=>{await page.goto(origin+'/');await page.getByRole('heading',{name:'Today',exact:true}).waitFor();await chooseHub();};
    await open();await saved.waitFor();await retired.waitFor();
    await saved.click();await region.waitFor();
    assert.equal(f.writes.length,0);assert.match(await region.innerText(),/36\.2, 140\.3/);assert.match(await region.innerText(),/35\.1, 139\.2/);
    assert.match(await region.innerText(),/2 affected visits/);assert.match(await region.innerText(),/near-visit/);
    await page.setViewportSize({width:320,height:844});await fit();
    await region.getByRole('button',{name:'Cancel review',exact:true}).click();await region.waitFor({state:'hidden'});assert.equal(f.writes.length,0);
    await saved.click();await region.waitFor();f.advance();
    await region.getByRole('button',{name:'Confirm move place here',exact:true}).click();
    await recovery.getByText('Revision conflict — review required',{exact:true}).waitFor();assert.equal(f.writes.length,1);
    await recovery.getByRole('button',{name:'Acknowledge and review again',exact:true}).click();await recovery.waitFor({state:'hidden'});
    await saved.click();await region.waitFor();f.mode('lost');
    await region.getByRole('button',{name:'Confirm move place here',exact:true}).click();
    await recovery.getByText('Awaiting exact confirmation',{exact:true}).waitFor();assert.equal(f.writes.length,2);
    const exact=JSON.parse(JSON.stringify(f.writes[1]));
    const readCount=f.reads.length;
    await page.evaluate(()=>window.fixtureSwitch('account-b'));
    await recovery.waitFor({state:'hidden'});
    assert.equal(await page.getByText('Awaiting exact confirmation',{exact:true}).count(),0);assert.equal(foreign.writes.length,0);
    await page.evaluate(()=>window.fixtureSwitch('account-a'));
    await recovery.getByText('Awaiting exact confirmation',{exact:true}).waitFor();
    assert.equal(f.writes.length,2);
    f.close();await open();
    await recovery.getByText('Awaiting exact confirmation',{exact:true}).waitFor();
    assert.equal(f.writes.length,2);assert.equal(f.reads.length,readCount);
    await recovery.getByRole('button',{name:'Retry exact request',exact:true}).click();await recovery.waitFor({state:'hidden'});
    assert.deepEqual(f.writes[2],exact);assert.equal(f.reads.length,readCount);assert.equal(f.source.place_id,'saved');assert.equal(f.far.place_id,null);
    // Reopen a synthetic visit to exercise retired-place and create controls.
    f.source.until=null;f.setActive(true);f.advance();await open();
    await page.getByRole('button',{name:'Wrong place? Change this spot',exact:true}).click();
    await retired.click();await region.waitFor();assert.match(await region.innerText(),/retired/);
    await region.getByRole('button',{name:'Confirm restore and pin here',exact:true}).click();await region.waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Wrong place? Change this spot',exact:true}).waitFor();
    assert.equal(f.writes[3].p_change.op,'restore_pin');assert.equal(f.places.find(p=>p.id==='retired').retired_at,null);
    await page.getByRole('button',{name:'Wrong place? Change this spot',exact:true}).click();
    await page.getByPlaceholder('New place, e.g. Home').fill('New Fixture Cafe');
    await page.getByRole('button',{name:'Review new place',exact:true}).click();await region.waitFor();
    assert.equal(f.writes.length,4);await region.getByRole('button',{name:'Confirm create and label visits',exact:true}).click();await region.waitFor({state:'hidden'});
    assert.equal(f.writes[4].p_change.op,'create');assert.equal(f.writes[4].p_change.label,'New Fixture Cafe');
    assert.deepEqual(Object.keys(f.writes[4].p_change).sort(),['class','label','op']);
    assert(calls.every(c=>c.owner===f.owner));await fit();assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
