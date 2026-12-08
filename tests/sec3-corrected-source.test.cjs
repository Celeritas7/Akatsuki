// SEC3: corrected source wrappers together on one isolated shared reminder backend.
// No real SDK/Auth/HTTP in this combined test: the independent SEC1 suites
// cover actual SDK transport. This fixture exercises the exact callback
// and guarded fetch contract, native identity and shared cross-origin state.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {stripTypeScriptTypes}=require('node:module');
const source=require('./fixtures/sec3-corrected-source.json');
const backend=require('./source-app-integration-fixture.cjs');
const Tasks=require('../js/akatsuki-tasks.js');
const scripts=['js/akatsuki-broadcast-panel.js','js/akatsuki-broadcast.js'].map(p=>fs.readFileSync(p,'utf8'));
const A='sec3-owner-a',B='sec3-owner-b',board='board/a',key='study:MEDICINE/Neurology',sid='same-leaf';
const address={board_id:board,item_key:key,sub_id:sid};
const identity=JSON.stringify([board,key,sid]);
const product={id:'same-id',name:'Fixture soap'},nativeId='same-id',mirrorId='mirror-fixture-id';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let i=0;i<400;i++){const v=fn();if(v)return v;await sleep(10);}assert.fail('Timeout: '+label);}
const panel=w=>w.document.querySelector('[data-akatsuki-broadcast-panel]')?.shadowRoot;
const alarm=w=>w.document.querySelector('[data-akatsuki-broadcast]')?.shadowRoot;
const button=(r,label)=>[...(r?.querySelectorAll('button')||[])].find(b=>b.textContent===label);
const card=(w,title)=>[...(alarm(w)?.querySelectorAll('.task')||[])].find(x=>x.querySelector('h2')?.textContent===title);
const session=(id,rev=1)=>id?{user:{id,email:id+'@example.test'},access_token:id+':'+rev}:null;
const currentOwner=t=>t.split(':')[0];
const nativeRows=owner=>({
  recurring:{id:nativeId,user_id:owner,name:'Fresh subscription '+owner,frequency:'monthly'},
  mirror:{id:mirrorId,user_id:owner,title:'Mirror chapter '+owner,kind:'task',tags:['wf']},
  link:{user_id:owner,a_app:'wf',b_app:'rm',a_addr:address,b_addr:{id:mirrorId},orphaned_at:null}
});
const natives={[A]:nativeRows(A),[B]:nativeRows(B)};
const ownTitle=owner=>'Private reminder '+owner;
function strip(s){return stripTypeScriptTypes(s.replace(/^import .*$/gm,'').replace(/^export /gm,''));}
test('SEC3 fresh exact source pins; full helper/module Git blob integrity, no historical wrappers',()=>{
  const expected={
    'Celeritas7/Chatak':'79a15804fd0985d3f65c1a401026d5ff1e9366db',
    'Celeritas7/Cost_management':'85954cfcbe479ba3d7cc1019f1482aaed2466ce6',
    'Celeritas7/Weekly_focus':'5591f056e2a600dbdeb347611fda08d7361f6336',
    'Celeritas7/Roadmap_advanced':'9888e33f0ec517c9d8ae82769465837141f096b6'
  };
  for(const e of Object.values(source)){
    assert.equal(e.head,expected[e.repo]);assert.match(e.gitBlobSha,/^[0-9a-f]{40}$/);assert(e.startLine>0);assert(e.source.length>100);
  }
  for(const name of ['cost','roadmap']){
    const e=source[name],bytes=Buffer.from(e.source);
    assert.equal(crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),e.gitBlobSha);
  }
  assert.match(source.chatakLifecycle.source,/this\.clearReminderScope\(\)/);
  assert.match(source.wfAuth.source,/if\(authClient!==sb\)return/);
  assert.match(source.roadmap.source,/\.eq\('user_id',a\.owner\)/);
});

test('SEC3 corrected four-app transitions and shared owner state: mirror identity, stale controls, offline retry and foreign denial',{timeout:90000},async()=>{
  const {Window}=await import('happy-dom'),f=backend();
  const contexts=[],holds=[],clients=[],transportCalls=[];
  const nativeBefore=JSON.stringify(natives),fixtureBefore=JSON.stringify(f.native);
  const isOnline={chatak:true,cost:true,wf:true,rm:true};
  const waiters=new Map();
  const hold=(app,owner,name)=>{
    const k=app+'|'+owner+'|'+name;
    assert(!waiters.has(k));const h={seen:deferred(),release:deferred(),claimed:false};
    holds.push(h);waiters.set(k,h);return h;
  };
  async function dispatch(app,input,init={}){
    const {owner,name,args,filters,single,table}=input;
    assert([A,B].includes(owner),'synthetic authenticated owner only');
    const k=app+'|'+owner+'|'+(table||name);
    transportCalls.push({app,owner,name,table,args,cache:init.cache});
    if(app!=='chatak')assert.equal(init.cache,'no-store','actual guarded live fetch');
    let result;
    if(name)result=await f.client(owner,app).rpc(name,args);
    else{
      const n=natives[owner];
      let rows=table==='cost_management_recurring'?[n.recurring]:table==='roadmap_tasks'?[n.mirror]:table==='akatsuki_links'?[n.link]:
        ['akatsuki_task_events','akatsuki_reminder_settings','akatsuki_push_subscriptions','akatsuki_broadcast_rules'].includes(table)?[]:f.rowsFor(owner,table);
      rows=structuredClone(rows).filter(r=>filters.every(([op,col,v])=>{
        const val=col==='b_addr->>id'?r.b_addr?.id:r[col];
        return op==='eq'?String(val)===String(v):op==='in'?v.includes(val):op==='is'?val===v:op==='not'?val!==v:true;
      }));
      if(single&&rows.length>1)throw Error('Unexpected nonunique synthetic read');
      result={data:single?(rows[0]||null):rows,error:null};
    }
    const h=waiters.get(k);
    if(h){waiters.delete(k);h.claimed=true;h.seen.resolve(result);await h.release.promise;}
    return result;
  }
  function windowFor(app){
    const w=new Window({url:'https://'+app+'.sec3.test/'});
    contexts.push(w);
    w.Date=class extends Date{constructor(...args){super(...(args.length?args:[f.now]));}static now(){return f.now;}};
    Object.defineProperty(w.navigator,'onLine',{configurable:true,get:()=>isOnline[app]});
    Object.defineProperty(w.navigator,'serviceWorker',{configurable:true,get:()=>({controller:null})});
    w.fetch=(input,init)=>dispatch(app,input,init);
    for(const script of scripts)w.eval(script);
    return w;
  }
  function createTransport(app,opts){
    assert.equal(opts.auth.persistSession,false);assert.equal(opts.auth.autoRefreshToken,false);
    assert.equal(opts.global.headers['x-akatsuki-app'],app);
    clients.push({app,opts});
    const invoke=async(input)=>{
      try{
        const token=await opts.accessToken();
        assert(token&&[A,B].includes(currentOwner(token)),'no public-key or mutable-account fallback');
        const request={...input,owner:currentOwner(token)};
        return opts.global.fetch?await opts.global.fetch(request,{}):await dispatch(app,request,{});
      }catch(e){return {data:null,error:{message:String(e.message||e)}};}
    };
    return {rpc:(name,args={})=>invoke({name,args}),from(table){
      const filters=[];const q={select(){return q;},eq(k,v){filters.push(['eq',k,v]);return q;},
        in(k,v){filters.push(['in',k,v]);return q;},is(k,v){filters.push(['is',k,v]);return q;},
        not(k,op,v){filters.push(['not',k,v]);return q;},order(){return q;},limit(){return q;},
        maybeSingle:()=>invoke({table,filters,single:true}),then:(resolve,reject)=>invoke({table,filters,single:false}).then(resolve,reject)};
      return q;
    }};
  }
  const cw=windowFor('chatak'),ew=windowFor('cost'),ww=windowFor('wf'),rw=windowFor('rm');
  let cOwner=A,cRev=1,chatakListeners=new Set(),reloads=0,chatak=null;
  const createChatak=async()=>{
    const native={auth:{onAuthStateChange(cb){chatakListeners.add(cb);return {data:{subscription:{unsubscribe(){chatakListeners.delete(cb);}}}};}}};
    const factory=cw.eval('(function(createClient,CHATAK_CONFIG,isConfigured){'+source.chatakFactory.source.replace(/^export /gm,'')+'\nreturn createReminderClient;})')((_u,_k,o)=>createTransport('chatak',o),{url:'https://fixture.invalid',anonKey:'fixture'},()=>true);
    cw.CHATAK_CONFIG={url:'https://fixture.invalid',anonKey:'fixture'};
    cw.fixtureImport=async()=>({db:native,createReminderClient:factory,session:async()=>session(cOwner,cRev),getRole:async()=>({role:'editor'}),
      getStores:async()=>[],getWatchlist:async()=>[product],getHistory:async()=>[],signOut:async()=>{emitChatak(null);return {error:null};}});
    const code=source.chatakLifecycle.source.replace("import('./js/chatak-api.js?v=sec1-reminders')","window.fixtureImport()");
    assert.notEqual(code,source.chatakLifecycle.source);
    const C=cw.eval('(class Component {state={};setState(p){Object.assign(this.state,p);}loadMatrix(){}loadCompare(){}loadNotifier(){}pushRefresh(){}adapt(p){return {dd:{id:p.id,name:p.name}};}\n'+code+'\n'+source.chatakLogout.source+'\n})');
    chatak=new C();chatak.reloadAfterAccountChange=()=>{reloads++;};
    await chatak.loadLive();assert.equal(chatak.state.live.status,'ready');return chatak;
  };
  function emitChatak(id,rev=1,event=id?'SIGNED_IN':'SIGNED_OUT'){cOwner=id;cRev=rev;for(const cb of [...chatakListeners])cb(event,session(id,rev));}
  ew.eval(source.cost.source);
  const cost=ew.CostReminderSession.create({url:'https://fixture.invalid',key:'fixture',createClient:(_u,_k,o)=>createTransport('cost',o)});
  let costScope,costEditor;
  function acceptCost(id,rev=1){const next=cost.accept(session(id,rev));if(next!==costScope){costScope=next;costEditor=next?.createEditor();}}
  let wfCb=null;
  ww.supabase={createClient(_u,_k,o){return o.accessToken?createTransport('wf',o):{auth:{onAuthStateChange(cb){wfCb=cb;return {data:{subscription:{unsubscribe(){wfCb=null;}}}};}}};}};
  const wfCode=source.wfEditor.source+'\n'+source.wfAuth.source+'\n'+source.wfReset.source;
  const wf=ww.eval('(function(){var cloud={url:"https://fixture.invalid",key:"fixture",board:'+JSON.stringify(board)+'},sb=null,session=null,authSub=null,boardScope=0,ENTER=false,synced0=false;'+
    'var flushing=false,boardWriteFlight=null,offlineOpened=false,localLoaded=false,weekSelection=null,weekDraftSelections=new Map(),weekOwnedDrafts=new Map(),weekRecent=new Map(),weekSaving=false,weekLegacyBlocked=false;'+
    'var state={apps:[],study:[],office:[]},itemIndex={},treeOpen=new Map(),TASK_LOCKS={},entries={},targetOrder=[],meta={},detailOpen={},outbox={},invTs="",invPulled=false,firstPull=true,boardU=0,lastCloudSig="",boardPulled=false,boardDirty=false,REC_SIG={},recMigrating=false,TRASH={},HELD={},CONF={},STALE=false,SEEN={};'+
    'function cloudConfigured(){return true}function syncReady(){return !!(sb&&session?.user?.id)}function activeSubs(rows){return rows.filter(x=>!x.del&&!x.lat)}function subs(k){return entries[k]||[]}function toast(m){window.lastToast=m}function fgReset(){}function akReset(){}function rebuildIndex(){}function renderAll(){}function renderAuthUI(){}function updateCloudStatus(){}function $(){return null}function initialSync(){synced0=true;return Promise.resolve()}function akStart(){}function flushOutbox(){}function storedUid(){return null}function offlineLocalOpen(){}function lifecyclePreview(){return false}function closeBoardMenu(){}function updateBoardUI(){}function refreshGroupLists(){}function offlineKnown(){return false}'+
    wfCode+'\nreturn {ensureClient,dropClient,openSubReminder,stopReminderAccount,put:(k,rows)=>{entries[k]=rows;},get rows(){return entries;},get account(){return reminderAccount}};})()');
  function emitWf(id,rev=1,event=id?'SIGNED_IN':'SIGNED_OUT'){assert(wfCb);wfCb(event,session(id,rev));if(id&&event!=='TOKEN_REFRESHED')wf.put(key,[{id:sid,t:'Chapter '+id,done:false}]);}
  let rmCb=null,rmSession=null,rmStop;
  const rmAuth={onAuthStateChange(cb){rmCb=cb;return {data:{subscription:{unsubscribe(){rmCb=null;}}}};},getSession:async()=>({data:{session:rmSession},error:null})};
  rw.__fixture={rmAuth,createClient:(_u,_k,o)=>createTransport('rm',o)};
  const rm=rw.eval('(function(){const supabase={auth:window.__fixture.rmAuth},createClient=window.__fixture.createClient,url="https://fixture.invalid",anonKey="fixture";'+
    strip(source.roadmapFactory.source)+'\n'+strip(source.roadmap.source)+'\nreturn {startTaskBroadcasts,openTaskReminder,reminderOrigin};})()');
  function emitRm(id,rev=1,event=id?'SIGNED_IN':'SIGNED_OUT'){rmSession=session(id,rev);assert(rmCb);rmCb(event,rmSession);}
  const refresh=w=>w.dispatchEvent(new w.Event('focus'));
  const saves=()=>f.calls.filter(c=>c.name==='akatsuki_app_task_save');
  const editor=async(w,label)=>until(()=>button(panel(w),label),w.location.hostname+' '+label);
  async function save(w,label){const b=await editor(w,label);b.click();await until(()=>!panel(w)?.querySelector('.sheet'),'save closes '+w.location.hostname);}
  try{
    const seed=owner=>Tasks(f.client(owner,'seed'),'chatak').schedule({sourceTaskId:'product:private',title:ownTitle(owner),type:'check',category:'shopping',dueAt:new Date(f.now-1000).toISOString(),requestId:'seed-'+owner});
    const aId=await seed(A),bId=await seed(B);
    await createChatak();acceptCost(A);wf.ensureClient();emitWf(A);rmStop=rm.startTaskBroadcasts();emitRm(A);
    for(const w of contexts)await until(()=>card(w,ownTitle(A)),'A alarm '+w.location.hostname);
    const oldDones=contexts.map(w=>button(card(w,ownTitle(A)),'Done'));
    await chatak.openProductReminder(chatak.reminderTicket(),product);await costEditor.open(natives[A].recurring);await wf.openSubReminder(key,sid);
    const oldPanels=[panel(cw),panel(ew),panel(ww)];
    await Promise.all([editor(cw,'Add task'),editor(ew,'Add task'),editor(ww,'Add task')]);
    emitChatak(A,2,'TOKEN_REFRESHED');acceptCost(A,2);emitWf(A,2,'TOKEN_REFRESHED');emitRm(A,2,'TOKEN_REFRESHED');
    [cw,ew,ww].forEach((w,i)=>assert.equal(panel(w),oldPanels[i],'same-owner refresh keeps editor'));
    await save(cw,'Add task');await save(ew,'Add task');await save(ww,'Add task');
    assert(saves().some(c=>c.owner===A&&c.args.p_source_app==='chatak'&&c.args.p_source_task_id==='product:same-id'));
    assert(saves().some(c=>c.owner===A&&c.args.p_source_app==='cost'&&c.args.p_source_task_id==='recurring:same-id'));
    const wfTask=await Tasks(f.client(A,'check'),'wf').get(identity);
    assert(wfTask?.occurrence_id);
    await rm.openTaskReminder(natives[A].mirror);const oldRm=await editor(rw,'Save changes');
    assert.equal(rm.reminderOrigin(natives[A].mirror,address).id,identity);
    assert.equal(f.tasks.filter(t=>t.user_id===A&&t.source_app==='wf'&&t.source_task_id===identity).length,1);
    // Retain the exact rendered controls; hold all four old feed responses.
    await chatak.openProductReminder(chatak.reminderTicket(),product);await costEditor.open(natives[A].recurring);await wf.openSubReminder(key,sid);
    const oldSaves=[await editor(cw,'Save changes'),await editor(ew,'Save changes'),await editor(ww,'Save changes'),oldRm];
    const oldClients=clients.slice();
    const oldFeeds=['chatak','cost','wf','rm'].map(app=>hold(app,A,'akatsuki_broadcast_feed'));
    contexts.forEach(refresh);await until(()=>oldFeeds.every(h=>h.claimed),'all four A feed responses captured');
    const ack=hold('rm',A,'akatsuki_app_task_save');
    oldRm.click();await until(()=>ack.claimed,'old mirror write acknowledgement held');
    assert.equal(saves().at(-1).args.p_expected_id,wfTask.occurrence_id);
    assert.equal(saves().at(-1).owner,A);
    const oldChatak=chatak,oldTicket=chatak.reminderTicket();
    emitChatak(B);acceptCost(B);emitWf(B);emitRm(B);
    for(const w of contexts)assert.equal(panel(w),undefined,'old editor retired '+w.location.hostname);
    await until(()=>reloads===1,'Chatak reload requested');assert(!oldChatak.reminderCurrent(oldTicket));
    oldChatak.stopReminderLifecycle();await createChatak(); // native reload simulated
    for(const h of oldFeeds)h.release.resolve();ack.release.resolve();
    for(const w of contexts)await until(()=>card(w,ownTitle(B)),'B alarm '+w.location.hostname);
    await sleep(35);
    for(const w of contexts){assert(!card(w,ownTitle(A)));assert.equal(panel(w),undefined);}
    const beforeStale=transportCalls.length,staleWrites=saves().length;
    oldSaves.concat(oldDones).forEach(b=>b.click());
    for(const c of oldClients)await assert.rejects(c.opts.accessToken(),/changed/);
    await sleep(40);
    assert.equal(saves().length,staleWrites,'detached Save controls cannot dispatch');
    assert.equal(f.events.filter(e=>e.name==='akatsuki_broadcast_done').length,0);
    assert(!transportCalls.slice(beforeStale).some(c=>c.name==='akatsuki_app_task_save'||c.name==='akatsuki_broadcast_done'));
    assert.equal(await Tasks(f.client(B,'check'),'wf').get(identity),null);
    // Direct foreign action is denied by the independent synthetic backend.
    assert((await f.client(B,'forged').rpc('akatsuki_broadcast_done',{p_id:aId,p_app:'cost'})).error);
    // Current B action in Cost propagates to the other applications; A untouched.
    button(card(ew,ownTitle(B)),'Done').click();
    await until(()=>f.occurrences.find(o=>o.id===bId).state==='done','B completed in Cost');
    contexts.forEach(refresh);for(const w of contexts)await until(()=>!card(w,ownTitle(B)),'cross-app B completion '+w.location.hostname);
    assert.equal(f.occurrences.find(o=>o.id===aId).state,'scheduled');
    // A B-owned recurring template is a new identity, not A's saved reminder.
    await costEditor.open(natives[B].recurring);const offline=await editor(ew,'Add task');
    const prior=saves().length;isOnline.cost=false;offline.click();
    await until(()=>panel(ew)?.textContent.includes('Offline — reconnect before saving. Your reminder draft is retained.'),'offline no-store guard');
    assert.equal(saves().length,prior);isOnline.cost=true;await sleep(30);assert.equal(saves().length,prior);
    await save(ew,'Add task');assert.equal(saves().at(-1).owner,B);
    assert.notEqual((await Tasks(f.client(A,'check'),'cost').get('recurring:same-id')).occurrence_id,(await Tasks(f.client(B,'check'),'cost').get('recurring:same-id')).occurrence_id);
    // A→B→A creates fresh scopes. Retained controls never regain authority.
    const bChatak=chatak,bClients=clients.filter(c=>!oldClients.includes(c));
    emitChatak(A,3);acceptCost(A,3);emitWf(A,3);emitRm(A,3);
    await until(()=>reloads===2,'second replacement reload');bChatak.stopReminderLifecycle();await createChatak();
    for(const w of contexts)await until(()=>card(w,ownTitle(A)),'fresh A alarm '+w.location.hostname);
    for(const c of bClients)await assert.rejects(c.opts.accessToken(),/changed/);
    const oldCount=saves().length;oldSaves.forEach(b=>b.click());await sleep(35);assert.equal(saves().length,oldCount);
    await wf.openSubReminder(key,sid);await editor(ww,'Save changes');assert.equal(wf.rows[key][0].done,false);
    const endDone=contexts.map(w=>button(card(w,ownTitle(A)),'Done'));
    await chatak.signOutLive();acceptCost(null);emitWf(null);emitRm(null);
    for(const w of contexts){assert.equal(panel(w),undefined);assert.equal(alarm(w),undefined);}
    endDone.forEach(b=>b.click());await sleep(30);
    assert.equal(f.occurrences.find(o=>o.id===aId).state,'scheduled');
    assert.equal(JSON.stringify(natives),nativeBefore);assert.equal(JSON.stringify(f.native),fixtureBefore);
    console.log('PASS SEC3 corrected four-app shared fixture: same-owner refresh; A→B→A; delayed feed/save acknowledgement; detached controls; owner-qualified mirror; offline manual retry; cross-app completion; native rows unchanged; logout');
  }finally{
    for(const h of holds)h.release.resolve();
    chatak?.stopReminderLifecycle();cost.dispose();wf.dropClient();rmStop?.();
    for(const w of contexts)await w.happyDOM.abort();
  }
});
