// T4: separate Chromium contexts; actual hub and pinned source handler.
// All data, Auth callbacks and requests are isolated fixtures. No hosted calls.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const backend=require('./source-app-integration-fixture.cjs');
const source=require('./fixtures/t1-source-entrypoints.json').chatak;
const Tasks=require('../js/akatsuki-tasks.js');
const MOBILE='https://chatak-fixture.test',DESKTOP='https://akatsuki-fixture.test';
const A='fixture-owner-a',B='fixture-owner-b',NOW=Date.parse('2026-11-30T02:00:00Z');
const rpcSave='akatsuki_app_task_save',rpcFeed='akatsuki_broadcast_feed',rpcDone='akatsuki_broadcast_done';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(predicate,label){
  for(let i=0;i<400;i++){const result=predicate();if(result)return result;await pause(20);}
  assert.fail('Timed out: '+label);
}
function installFixtureClient(initialOwner){
  // support.js may replay helmet scripts; preserve the original client/listeners.
  if(window.__fixtureSupabaseInstalled)return;
  window.__fixtureSupabaseInstalled=true;
  let owner=initialOwner;const authListeners=new Set();
  let serial=0;
  window.fixtureAttempts=[];window.fixtureResponses=[];
  const session=()=>owner?{user:{id:owner,email:owner+'@example.test'},access_token:owner+'-token-'+serial}:null;
  window.fixtureSwitch=(id,event)=>{owner=id;++serial;for(const listener of [...authListeners])listener(event||(id?'SIGNED_IN':'SIGNED_OUT'),session());return authListeners.size;};
  const offline=()=>({data:null,error:{message:'Fixture offline — reconnect and retry.'},count:null});
  const shared={
    auth:{getSession:async()=>({data:{session:session()},error:null}),onAuthStateChange:fn=>{authListeners.add(fn);return {data:{subscription:{unsubscribe(){authListeners.delete(fn);}}}};},signOut:async()=>{window.fixtureSwitch(null);return {};}},
    async rpc(name,args={}){
      const captured=owner;
      window.fixtureAttempts.push({owner:captured,name,args,online:navigator.onLine});
      if(!navigator.onLine)return offline();
      const result=await window.fixtureRpc(captured,name,args);
      window.fixtureResponses.push({owner:captured,name,tag:result.fixtureTag||null});
      return result;
    },
    from(table){
      const captured=owner,filters=[];let options={},limit=null;
      const add=(op,k,v)=>{filters.push({op,k,v});return q;};
      async function result(single=false){
        if(!navigator.onLine)return offline();
        const r=await window.fixtureRead(captured,table,filters,{...options,limit,single});
        window.fixtureResponses.push({owner:captured,table,tag:r.fixtureTag||null});
        return r;
      }
      const q={select(_fields,opts){options=opts||{};return q;},
        eq:(k,v)=>add('eq',k,v),in:(k,v)=>add('in',k,v),neq:(k,v)=>add('neq',k,v),
        is:(k,v)=>add('is',k,v),not:(k,op,v)=>add('not',k,v),
        gte:(k,v)=>add('gte',k,v),lt:(k,v)=>add('lt',k,v),lte:(k,v)=>add('lte',k,v),
        order(){return q;},limit(n){limit=n;return q;},
        maybeSingle:()=>result(true),then:(resolve,reject)=>result().then(resolve,reject)};
      return q;
    }
  };
  window.fixtureClient=shared;
  window.fixtureSession=session;
  window.supabase={createClient:()=>shared};
}
const compare=(r,{op,k,v})=>{
  const value=r[k];
  switch(op){
    case 'eq':return value===v;
    case 'in':return v.includes(value);
    case 'neq':return value!==v;
    case 'is':return value===v;
    case 'not':return value!==v;
    case 'gte':return value>=v;
    case 'lte':return value<=v;
    case 'lt':return value<v;
    default:throw Error('Unexpected fixture filter '+op);
  }
};
test('T4 Chromium mobile source and desktop hub: offline retry, shared snooze/Done and actual account epoch', {timeout:90000},async()=>{
  const fixture=backend(NOW),nativeBefore=JSON.stringify(fixture.native),calls=[],errors=[];
  const emptyTables=new Set(['akatsuki_apps','akatsuki_routes','akatsuki_sources','akatsuki_credentials','akatsuki_violations','akatsuki_visits_recent','akatsuki_where_now','akatsuki_vocab','akatsuki_broadcast_rules','akatsuki_task_events','akatsuki_reminder_settings','akatsuki_push_subscriptions']);
  let hold=null;
  async function delayed(device,owner,key,result){
    if(hold&&!hold.claimed&&hold.device===device&&hold.owner===owner&&hold.key===key){
      const h=hold;h.claimed=true;h.seen.resolve();await h.release.promise;
      return {...result,fixtureTag:h.tag};
    }
    return result;
  }
  const arm=(device,owner,key,tag)=>{
    assert(!hold||hold.claimed);hold={device,owner,key,tag,claimed:false,seen:deferred(),release:deferred()};return hold;
  };
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  const root=process.cwd();
  const umd=(pkg,file)=>fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')),'umd',file),'utf8');
  const mobileContext=await browser.newContext({viewport:{width:320,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2,timezoneId:'Asia/Tokyo',serviceWorkers:'block'});
  const desktopContext=await browser.newContext({viewport:{width:1200,height:850},timezoneId:'Asia/Tokyo',serviceWorkers:'block'});
  const mobile=await mobileContext.newPage(),desktop=await desktopContext.newPage();
  const panel=p=>p.locator('[data-akatsuki-broadcast-panel]');
  const sheet=p=>panel(p).locator('.sheet');
  const alarm=p=>p.locator('[data-akatsuki-broadcast]');
  const summary=desktop.getByRole('region',{name:'Reminder overview',exact:true});
  const refresh=()=>desktop.evaluate(()=>window.dispatchEvent(new Event('focus')));
  const setClock=async()=>{await Promise.all([desktop.clock.setFixedTime(fixture.now),mobile.clock.setFixedTime(fixture.now)]);};
  const saves=()=>fixture.calls.filter(c=>c.name===rpcSave);
  const writes=()=>fixture.calls.filter(c=>c.name&&![rpcFeed,'akatsuki_broadcast_shown'].includes(c.name));
  const openMobile=async()=>{await mobile.getByRole('button',{name:'Open product reminder',exact:true}).click();};
  const fit=async p=>{
    assert(await sheet(p).locator('.box').evaluate(e=>e.scrollWidth<=e.clientWidth+2),'Reminder editor fits viewport');
    assert(await p.locator('body').evaluate(e=>e.scrollWidth<=window.innerWidth+2),'Document fits viewport');
  };
  try{
    for(const [device,p,origin] of [['mobile',mobile,MOBILE],['desktop',desktop,DESKTOP]]){
      p.setDefaultTimeout(12000);p.on('pageerror',e=>errors.push(device+': '+e.message));
      await p.exposeFunction('fixtureRead',async(owner,table,filters,options)=>{
        calls.push({device,owner,table,filters,options});
        let rows=[];
        if(owner===A||owner===B)rows=emptyTables.has(table)?[]:fixture.rowsFor(owner,table);
        rows=structuredClone(rows).filter(row=>filters.every(f=>compare(row,f)));
        const count=options.count==='exact'?rows.length:null;
        if(options.limit!==null)rows=rows.slice(0,options.limit);
        if(options.single&&rows.length>1)throw Error('Non-unique fixture read '+table);
        return delayed(device,owner,table,{data:options.head?null:options.single?(rows[0]||null):rows,count,error:null});
      });
      await p.exposeFunction('fixtureRpc',async(owner,name,args)=>{
        calls.push({device,owner,name,args});
        if(!owner)return {data:null,error:{message:'Sign in first.'}};
        const result=await fixture.client(owner,device).rpc(name,args);
        return delayed(device,owner,name,result);
      });
      await p.addInitScript({content:device==='desktop'?umd('react','react.production.min.js')+'\n'+umd('react-dom','react-dom.production.min.js')+'\nlocalStorage.setItem("akatsuki_loc_on","0");':''});
      await p.route('**/*',async route=>{
        const u=new URL(route.request().url());
        if(device==='desktop'&&u.hostname==='cdn.jsdelivr.net'&&u.pathname.includes('supabase-js'))
          return route.fulfill({contentType:'application/javascript; charset=utf-8',body:'('+installFixtureClient.toString()+')('+JSON.stringify(A)+');'});
        if(u.origin!==origin)return route.abort();
        if(u.pathname==='/fixture-client.js')return route.fulfill({contentType:'application/javascript; charset=utf-8',body:'('+installFixtureClient.toString()+')('+JSON.stringify(A)+');'});
        if(u.pathname==='/js/config.js')return route.fulfill({contentType:'application/javascript; charset=utf-8',body:"window.AKATSUKI_CONFIG={SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'};window.AKATSUKI_BUILD='fixture';"});
        if(device==='mobile'&&u.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><script src="/fixture-client.js"></script><script src="/js/akatsuki-broadcast-panel.js"></script></head><body><button id="open">Open product reminder</button><script>window.fixtureComponent={_session:window.fixtureSession(),_api:{db:window.fixtureClient},state:{},setState(p){Object.assign(this.state,p);}};const bind=(function(p,L,S){return ({'+source.source+'});});document.getElementById("open").onclick=()=>bind.call(window.fixtureComponent,{id:"t4-product",name:"Cross-device soap"},{status:"ready"},window.fixtureComponent.state).remindProduct();</script></body></html>'});
        const file=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':decodeURIComponent(u.pathname)));
        if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:'Not found'});
        return route.fulfill({path:file});
      });
    }
    await setClock();
    await desktop.goto(DESKTOP+'/');await mobile.goto(MOBILE+'/');
    await desktop.getByRole('heading',{name:'Today',exact:true}).waitFor();
    await summary.getByRole('heading',{name:'Upcoming · 0',exact:true}).waitFor();
    await openMobile();
    const add=sheet(mobile).getByRole('button',{name:'Add task',exact:true});
    await add.waitFor();assert.equal(await sheet(mobile).getByLabel('Title',{exact:true}).inputValue(),'Check price: Cross-device soap');
    await fit(mobile);
    // An actual browser offline event, rejected by the shared panel before
    // transport dispatch. The user's form stays open and no queue replays.
    await mobileContext.setOffline(true);await mobile.waitForFunction(()=>!navigator.onLine);
    await add.click();
    try{
      await sheet(mobile).getByText('Offline — reconnect before saving. Your reminder draft is retained.',{exact:true}).waitFor({timeout:5000});
    }catch(error){
      const observed=await mobile.evaluate(()=>{
        const box=document.querySelector('[data-akatsuki-broadcast-panel]')?.shadowRoot?.querySelector('.box');
        return {online:navigator.onLine,now:new Date().toISOString(),clock:Date.now(),message:box?.querySelector('.save-bar .msg')?.textContent,inputs:[...(box?.querySelectorAll('input,select')||[])].map(e=>[e.type,e.value]),text:box?.innerText,attempts:window.fixtureAttempts,componentError:window.fixtureComponent.state.reminderError};
      });
      throw Error('Offline save observation: '+JSON.stringify({observed,errors}),{cause:error});
    }
    assert.equal(saves().length,0);assert.equal(await add.isEnabled(),true);
    assert.equal(await sheet(mobile).getByLabel('Title',{exact:true}).inputValue(),'Check price: Cross-device soap');
    assert.equal(await mobile.evaluate(()=>window.fixtureAttempts.filter(a=>a.name==='akatsuki_app_task_save').length),0,'offline preflight must not bind an uncertain save');
    await mobileContext.setOffline(false);await mobile.waitForFunction(()=>navigator.onLine);
    assert.equal(saves().length,0);
    fixture.loseAck();await add.click();
    await sheet(mobile).getByText(/^Fixture acknowledgement lost\.?.*Save not confirmed\./).waitFor();
    assert.equal(saves().length,1);assert.equal(fixture.occurrences.length,1);
    const submittedKey=saves()[0].args.p_request_id;
    await add.click();await sheet(mobile).waitFor({state:'hidden'});
    assert.equal(saves().length,2);assert(saves().every(c=>c.args.p_request_id===submittedKey));
    assert.equal(fixture.occurrences.length,1);
    const original=fixture.occurrences[0],id=original.id;
    assert.equal(saves()[0].args.p_source_task_id,'product:t4-product');
    await summary.getByRole('button',{name:'Refresh',exact:true}).click();
    await summary.getByText('Check price: Cross-device soap',{exact:true}).waitFor();
    await summary.getByRole('heading',{name:'Upcoming · 1',exact:true}).waitFor();
    // Independent contexts share no localStorage or BroadcastChannel; desktop
    // learns the change by refreshing the owner-scoped shared state.
    assert.equal(await mobile.evaluate(()=>{localStorage.setItem('t4-device','mobile');return localStorage.getItem('t4-device');}),'mobile');
    assert.equal(await desktop.evaluate(()=>localStorage.getItem('t4-device')),null);
    fixture.advance(2*3600000);await setClock();await refresh();
    await alarm(desktop).getByRole('heading',{name:'Check price: Cross-device soap',exact:true}).waitFor();
    assert.equal(await desktop.evaluate(()=>document.body.style.overflow),'hidden');
    await alarm(desktop).getByRole('button',{name:'Snooze',exact:true}).click();
    await alarm(desktop).waitFor({state:'detached'});
    assert.equal(original.state,'scheduled');assert.equal(original.snoozes,1);
    assert(fixture.events.some(e=>e.name==='akatsuki_broadcast_snooze_default'&&e.id===id&&e.app==='akatsuki'));
    await refresh();await summary.getByRole('heading',{name:'Snoozed · 1',exact:true}).waitFor();
    await mobile.setViewportSize({width:390,height:844});await openMobile();
    await sheet(mobile).getByRole('button',{name:'Save changes',exact:true}).waitFor();
    await sheet(mobile).getByText(/From chatak · snoozed/).waitFor();
    assert.equal(await sheet(mobile).getByRole('button',{name:'Add task',exact:true}).count(),0);
    await fit(mobile);await sheet(mobile).getByRole('button',{name:'Close',exact:true}).click();
    fixture.advance(3600001);await setClock();await refresh();
    await alarm(desktop).getByRole('heading',{name:'Check price: Cross-device soap',exact:true}).waitFor();
    await alarm(desktop).getByRole('button',{name:'Done',exact:true}).click();
    await alarm(desktop).waitFor({state:'detached'});await refresh();
    await summary.getByRole('heading',{name:'Completed today · 1',exact:true}).waitFor();
    assert.equal(original.state,'done');assert.equal(original.done_by,'akatsuki');
    await openMobile();await sheet(mobile).getByText(/Last result: done/).waitFor();
    await sheet(mobile).getByRole('button',{name:'Close',exact:true}).click();
    assert.equal(saves().length,2);assert.equal(JSON.stringify(fixture.native),nativeBefore);
    // Akatsuki's real Today and panel account lifecycle (not a source wrapper).
    await summary.getByRole('button',{name:'＋ New reminder (General)',exact:true}).click();
    await sheet(desktop).getByRole('button',{name:'Save reminder',exact:true}).waitFor();
    await sheet(desktop).getByLabel('Title',{exact:true}).fill('Private unsaved A draft');
    assert.equal(await desktop.evaluate(()=>window.fixtureSwitch('fixture-owner-a','TOKEN_REFRESHED')),1,'one active Hub Auth callback');
    assert.equal(await sheet(desktop).getByLabel('Title',{exact:true}).inputValue(),'Private unsaved A draft');
    await sheet(desktop).getByRole('button',{name:'Save reminder',exact:true}).evaluate(el=>{window.fixtureOldSave=el;});
    const seed=async(owner,title,key)=>Tasks(fixture.client(owner,'seed'),'chatak').schedule({sourceTaskId:key,title,type:'check',category:'shopping',
      dueAt:new Date(fixture.now-1000).toISOString(),requestId:'seed-'+owner+'-'+key});
    const aId=await seed(A,'Owner A private reminder','product:a-private');
    const bId=await seed(B,'Owner B private reminder','product:b-private');
    const beforeSwitch=writes().length;
    // Hold the old feed response after its owner-A snapshot has been captured.
    const oldFeed=arm('desktop',A,rpcFeed,'old-a-feed');
    await refresh();await until(()=>oldFeed.claimed,'old owner feed held');
    assert.equal(await desktop.evaluate(()=>window.fixtureSwitch('fixture-owner-b')),1,'deliver new owner Auth callback');
    try{
      await alarm(desktop).getByRole('heading',{name:'Owner B private reminder',exact:true}).waitFor({timeout:5000});
    }catch(error){
      const observed=await desktop.evaluate(()=>({session:window.fixtureSession(),now:new Date().toISOString(),attempts:window.fixtureAttempts,responses:window.fixtureResponses,body:document.body.innerText,panel:document.querySelector('[data-akatsuki-broadcast-panel]')?.shadowRoot?.textContent,alarm:document.querySelector('[data-akatsuki-broadcast]')?.shadowRoot?.textContent}));
      throw Error('Account-switch observation: '+JSON.stringify({observed,errors,calls:calls.slice(-35),occurrences:fixture.occurrences,now:fixture.now}),{cause:error});
    }
    assert.equal(await sheet(desktop).count(),0);
    assert.equal(await desktop.evaluate(()=>{const n=window.fixtureAttempts.length;window.fixtureOldSave.click();return window.fixtureAttempts.length-n;}),0,'old Save must not dispatch any RPC');
    assert.equal(writes().length,beforeSwitch,'detached previous-account Save is inert');
    oldFeed.release.resolve();
    await desktop.waitForFunction(()=>window.fixtureResponses.some(r=>r.tag==='old-a-feed'));
    assert.equal(await alarm(desktop).getByRole('heading',{name:'Owner A private reminder',exact:true}).count(),0);
    await alarm(desktop).getByRole('heading',{name:'Owner B private reminder',exact:true}).waitFor();
    assert.equal(await summary.getByText('Owner A private reminder',{exact:true}).count(),0);
    // A committed acknowledgement from the old account cannot clear the next
    // account's alarm. Server completion happened before the switch.
    const oldAck=arm('desktop',B,rpcDone,'old-b-done');
    await alarm(desktop).getByRole('button',{name:'Done',exact:true}).click();
    await until(()=>oldAck.claimed,'old owner acknowledgement held');
    assert.equal(fixture.occurrences.find(o=>o.id===bId).state,'done');
    assert.equal(await desktop.evaluate(()=>window.fixtureSwitch('fixture-owner-a')),1,'deliver return-to-owner Auth callback');
    await alarm(desktop).getByRole('heading',{name:'Owner A private reminder',exact:true}).waitFor();
    oldAck.release.resolve();
    await desktop.waitForFunction(()=>window.fixtureResponses.some(r=>r.tag==='old-b-done'));
    await alarm(desktop).getByRole('heading',{name:'Owner A private reminder',exact:true}).waitFor();
    assert.equal(fixture.occurrences.find(o=>o.id===aId).state,'scheduled');
    // Sign out with an active alarm; detached action is inert and body unlocked.
    await alarm(desktop).getByRole('button',{name:'Done',exact:true}).evaluate(el=>{window.fixtureOldDone=el;});
    assert.equal(await desktop.evaluate(()=>window.fixtureSwitch(null)),1,'deliver sign-out Auth callback');
    await alarm(desktop).waitFor({state:'detached'});await panel(desktop).waitFor({state:'detached'});
    await desktop.getByRole('button',{name:'Continue with Google',exact:true}).waitFor();
    await summary.waitFor({state:'detached'});
    assert.notEqual(await desktop.evaluate(()=>document.body.style.overflow),'hidden');
    const signedOutWrites=writes().length;
    assert.equal(await desktop.evaluate(()=>{const n=window.fixtureAttempts.length;window.fixtureOldDone.click();return window.fixtureAttempts.length-n;}),0,'old Done must not dispatch any RPC');
    assert.equal(writes().length,signedOutWrites);
    assert.equal(await desktop.getByText('Owner A private reminder',{exact:true}).count(),0);
    assert.equal(await desktop.getByText('Owner B private reminder',{exact:true}).count(),0);
    assert.equal((await Tasks(fixture.client(A,'check'),'chatak').get('product:t4-product')).last_result,'done');
    assert.equal(await Tasks(fixture.client(B,'check'),'chatak').get('product:t4-product'),null);
    assert.deepEqual(errors,[]);
    console.log('PASS T4 Chromium: 320/390px mobile and 1200px desktop; independent origins; offline save retention, exact lost-ack retry, snooze/Done readback, Today counters, same-owner refresh, stale account feed and acknowledgement, detached actions and sign-out cleanup');
  }finally{
    hold?.release.resolve();
    await browser.close();
  }
});
