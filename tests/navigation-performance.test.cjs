// Navigation performance regressions use the real app logic and reminder reader.
// Every request, timer, identity and location handle below is an isolated fixture.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
const script=html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
const todayScript=fs.readFileSync('js/akatsuki-today.js','utf8');
const OWNER='navigation-owner-a',OTHER='navigation-owner-b';
const session=id=>({user:{id,email:id+'@example.test'},access_token:id+'-fixture-token'});
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function clock(start=new Date(2026,11,7,12).getTime()) {
  let now=start,serial=0;const timers=new Map();
  class ClockDate extends Date {constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
  const add=(fn,ms=0,repeat=false)=>{const id=++serial;timers.set(id,{fn,at:now+ms,ms,repeat});return id;};
  return {Date:ClockDate,get now(){return now;},
    setTimeout:(fn,ms)=>add(fn,ms),clearTimeout:id=>timers.delete(id),
    setInterval:(fn,ms)=>add(fn,ms,true),clearInterval:id=>timers.delete(id),
    advance(ms){const end=now+ms;let runs=0;for(;;){
      const next=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
      if(!next)break;if(++runs>1000)throw Error('Fixture timer loop');
      const [id,t]=next;now=t.at;if(t.repeat)t.at+=t.ms;else timers.delete(id);t.fn();
    }now=end;}
  };
}
function events() {
  const listeners=new Map();
  return {addEventListener(name,fn){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);},
    removeEventListener(name,fn){listeners.get(name)?.delete(fn);},
    dispatch(name){for(const fn of [...(listeners.get(name)||[])])fn();}};
}
function client() {
  const reads=[],writes=[];
  return {reads,writes,auth:{getSession:async()=>({data:{session:session(OWNER)}})},
    rpc(name,args){writes.push({name,args});throw Error('Navigation must not dispatch a write RPC');},
    from(table){
      let resolve;const promise=new Promise(r=>{resolve=r;});
      const read={table,filters:[],options:{},signal:null,started:false,aborted:false,resolve};
      reads.push(read);
      const q={select(fields,options){read.fields=fields;read.options=options||{};return q;},
        abortSignal(signal){read.signal=signal;read.aborted=signal.aborted;signal.addEventListener('abort',()=>{read.aborted=true;},{once:true});return q;},
        // Deliberately keep transport pending after abort. The UI's deadline
        // and stale-response guards must work even if a transport never settles.
        then(a,b){read.started=true;return promise.then(a,b);}};
      for(const method of ['eq','in','order','limit','gte','lt'])q[method]=(...args)=>{read.filters.push([method,...args]);return q;};
      return q;
    }
  };
}
function fixture(start) {
  const timer=clock(start),window={...events(),innerWidth:1200,AKATSUKI_CONFIG:{SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'}},
    document={...events(),visibilityState:'visible',hidden:false},navigator={onLine:true},sb=client(),updates=[];
  let forced=0;
  const ctx={window,document,navigator,Date:timer.Date,AbortController,TextEncoder,console,
    React:{createElement:()=>null},localStorage:{getItem:()=> '0',setItem(){}},
    setTimeout:timer.setTimeout,clearTimeout:timer.clearTimeout,setInterval:timer.setInterval,clearInterval:timer.clearInterval,
    DCLogic:class{constructor(){this.props={moon:'hidden',atmosphere:'off'};}setState(p,cb){const patch=typeof p==='function'?p(this.state):p;updates.push(patch);this.state={...this.state,...patch};cb?.();}forceUpdate(){forced++;}}};
  vm.runInNewContext(todayScript,ctx);
  const Component=vm.runInNewContext(script+'\nComponent',ctx),app=new Component();
  app.sb=sb;app.state.session=session(OWNER);app._accountOwner=OWNER;app._todayOwner=OWNER;app._contractsOwner=OWNER;
  app.initLive=()=>{};app.loadLive=()=>{};app.nameRecovery=()=>{};
  const row=(id='one',owner=OWNER)=>({id,user_id:owner,display_title:'Reminder '+id,source_app:'wf',status:'scheduled',next_show_at:new timer.Date(timer.now+3600000).toISOString()});
  function finish(offset=0,rows=[row()],completed=1) {
    for(const read of sb.reads.slice(offset,offset+2))read.resolve(read.table==='akatsuki_task_status'
      ?{data:rows,count:rows.length,error:null}:{data:null,count:completed,error:null});
  }
  return {app,sb,window,document,navigator,timer,updates,row,finish,get forced(){return forced;}};
}

test('rapid section switching shares one reminder read pair and navigation remains synchronous',async()=>{
  const f=fixture();
  for(let i=0;i<20;i++)f.app.selectView(i%2?'today':'reminders');
  const refreshes=[f.app.loadToday(),f.app.loadToday(),f.app.loadToday()];
  await settle();assert.equal(f.sb.reads.length,2,'twenty selections and overlapping refreshes must not fan out');
  for(const read of f.sb.reads)assert(read.filters.some(([op,k,v])=>op==='eq'&&k==='user_id'&&v===OWNER));
  assert.equal(f.sb.reads.filter(r=>r.table==='akatsuki_task_status').length,1);
  assert.equal(f.sb.reads.filter(r=>r.table==='akatsuki_broadcasts').length,1);
  f.app.selectView('board');assert.equal(f.app.state.view,'board');
  f.app.selectView('reminders');assert.equal(f.app.state.view,'reminders');
  f.finish();await Promise.all(refreshes);await settle();
  assert.equal(f.app.state.todayStatus,'ready');assert.equal(f.app.state.today.owner,OWNER);
  assert.equal(f.app.state.today.groups.find(g=>g.key==='scheduled').items[0].source,'wf');
  assert.equal(f.sb.writes.length,0);
});

test('navigation revalidates recent summaries for changes in source apps; explicit refresh shares that read',async()=>{
  const f=fixture(),initial=f.app.loadToday();await settle();f.finish();await initial;
  const snapshot=f.app.state.today;f.timer.advance(30000);
  f.app.selectView('board');f.app.selectView('reminders');await settle();
  assert.equal(f.sb.reads.length,4,'returning to reminders must revalidate even a recent summary');
  assert.equal(f.app.state.todayStatus,'loading');assert.equal(f.app.state.today,snapshot);
  const refresh=f.app.loadToday();await settle();
  assert.equal(f.sb.reads.length,4,'manual refresh shares the pending navigation read');
  assert.equal(f.app.renderVals().todayReady,true,'the verified same-owner summary remains visible during refresh');
  f.finish(2,[f.row('updated')],2);await refresh;
  assert.equal(f.app.state.today.completed,2);assert.notEqual(f.app.state.today,snapshot);assert.equal(f.sb.writes.length,0);
});

test('navigation across local midnight revalidates completed-today data with the new date bounds',async()=>{
  const f=fixture(new Date(2026,11,7,23,59,45).getTime()),initial=f.app.loadToday();await settle();f.finish();await initial;
  f.timer.advance(30000);f.app.selectView('board');f.app.selectView('reminders');await settle();
  assert.equal(f.sb.reads.length,4);
  const oldStart=f.sb.reads[1].filters.find(([op,k])=>op==='gte'&&k==='done_at')[2];
  const newStart=f.sb.reads[3].filters.find(([op,k])=>op==='gte'&&k==='done_at')[2];
  assert.notEqual(newStart,oldStart);f.finish(2,[],0);await settle();assert.equal(f.app.state.today.completed,0);
});

test('offline invalidates the in-flight read, clears cached rows and cannot be undone by a late response',async()=>{
  const f=fixture(),initial=f.app.loadToday();await settle();f.finish();await initial;
  f.app.loadToday();await settle();f.navigator.onLine=false;await f.app.loadToday();
  assert.equal(f.app.state.today,null);assert.equal(f.app.state.todayStatus,'unavailable');
  assert(f.sb.reads.slice(2).every(r=>r.signal?.aborted),'offline transition aborts both old reads');
  f.finish(2,[f.row('late-private')],99);await settle();assert.equal(f.app.state.today,null);
  f.navigator.onLine=true;const retry=f.app.loadToday();await settle();assert.equal(f.sb.reads.length,6);
  f.finish(4,[f.row('fresh')],2);await retry;assert.equal(f.app.state.today.completed,2);assert.equal(f.sb.writes.length,0);
});

test('a fifteen-second deadline releases a hung read and permits explicit retry even if transport ignores abort',async()=>{
  const f=fixture();f.app.loadToday();await settle();
  f.timer.advance(14999);await settle();assert.equal(f.app.state.todayStatus,'loading');
  f.timer.advance(1);await settle();assert.equal(f.app.state.todayStatus,'unavailable');assert.equal(f.app.state.today,null);
  assert(f.sb.reads.every(r=>r.signal?.aborted),'deadline must cancel both outstanding requests');
  const retry=f.app.loadToday();await settle();assert.equal(f.sb.reads.length,4);
  f.finish(2,[f.row('retry')],2);await retry;f.finish(0,[f.row('expired')],99);await settle();
  assert.equal(f.app.state.today.completed,2);assert.equal(f.app.state.today.groups.find(g=>g.key==='scheduled').items[0].id,'retry');
  assert.equal(f.sb.writes.length,0);
});

test('A to B to A account replacement aborts and rejects an earlier A result',async()=>{
  const f=fixture();f.app.loadToday();await settle();
  f.app.acceptSession({...session(OWNER),access_token:'refreshed-fixture-token'});f.app.loadToday();await settle();
  assert.equal(f.sb.reads.length,2);assert(f.sb.reads.every(r=>!r.signal?.aborted),'same-owner token refresh preserves the shared read');
  f.app.acceptSession(session(OTHER));f.app.acceptSession(session(OWNER));
  assert.equal(f.app.state.today,null);assert(f.sb.reads.every(r=>r.signal?.aborted));
  const fresh=f.app.loadToday();await settle();assert.equal(f.sb.reads.length,4);
  f.finish(2,[f.row('current')],2);await fresh;f.finish(0,[f.row('previous-session')],99);await settle();
  assert.equal(f.app.state.today.completed,2);assert.equal(f.app.state.today.groups.find(g=>g.key==='scheduled').items[0].id,'current');
  f.app.acceptSession(null);assert.equal(f.app.state.today,null);assert.equal(f.app.renderVals().todayReady,false);assert.equal(f.sb.writes.length,0);
});

test('closing the reminder editor retires a pre-save read before refreshing the confirmed state',async()=>{
  const f=fixture();let closed;
  f.window.AkatsukiBroadcastPanel=(_client,options)=>{closed=options.onClosed;return {mount(){return this;},unmount(){}};};
  f.app.ensureReminderPanel();f.app.loadToday();await settle();closed();await settle();
  assert.equal(f.sb.reads.length,4);assert(f.sb.reads.slice(0,2).every(r=>r.signal?.aborted));
  f.finish(2,[f.row('saved')],2);await settle();f.finish(0,[f.row('before-save')],1);await settle();
  assert.equal(f.app.state.today.completed,2);assert.equal(f.app.state.today.groups.find(g=>g.key==='scheduled').items[0].id,'saved');
  f.app.acceptSession(null);closed();await settle();assert.equal(f.sb.reads.length,4);assert.equal(f.app.state.today,null);assert.equal(f.sb.writes.length,0);
});

test('a confirmed due-overlay action retires a pre-action summary and old-account notifications are inert',async()=>{
  const f=fixture();let changed,started=0,stopped=0;
  f.window.AkatsukiBroadcast=(_client,app,options)=>{
    assert.equal(app,'akatsuki');changed=options.onChanged;
    return {start(){started++;},stop(){stopped++;}};
  };
  // Use the actual account startup to capture the callback passed to the feed.
  f.app.acceptSession(null);f.app.acceptSession(session(OWNER));f.timer.advance(0);await settle();
  assert.equal(started,1);assert.equal(typeof changed,'function');assert.equal(f.sb.reads.length,2);
  changed();await settle();assert.equal(f.sb.reads.length,4);
  assert(f.sb.reads.slice(0,2).every(r=>r.signal?.aborted),'a read begun before Done must be retired');
  f.finish(2,[],1);await settle();f.finish(0,[f.row('before-done')],0);await settle();
  assert.equal(f.app.state.today.completed,1);assert.equal(f.app.state.today.groups.find(g=>g.key==='scheduled').count,0);
  f.app.acceptSession(session(OTHER));changed();await settle();
  assert.equal(stopped,1);assert.equal(f.sb.reads.length,4);assert.equal(f.app.state.today,null);assert.equal(f.sb.writes.length,0);
});

test('failed or foreign-owner refreshes clear the prior snapshot instead of displaying stale success',async()=>{
  for(const foreign of [false,true]){
    const f=fixture(),initial=f.app.loadToday();await settle();f.finish();await initial;
    const refresh=f.app.loadToday();await settle();
    if(foreign)f.finish(2,[f.row('foreign',OTHER)],7);
    else {f.sb.reads[2].resolve({data:null,count:null,error:{message:'Fixture network failure'}});f.sb.reads[3].resolve({data:null,count:1,error:null});}
    await refresh;assert.equal(f.app.state.today,null);assert.equal(f.app.state.todayStatus,'unavailable');assert.equal(f.app.renderVals().todayReady,false);
    assert.equal(f.sb.writes.length,0);
  }
});

test('automatic reminder refresh skips hidden documents but offline events still clear visible account data',async()=>{
  const f=fixture();f.app.componentDidMount();
  const initial=f.app.loadToday();await settle();f.finish();await initial;
  f.document.visibilityState='hidden';f.document.hidden=true;
  f.window.dispatch('focus');f.window.dispatch('online');f.timer.advance(60000);await settle();
  assert.equal(f.sb.reads.length,2);
  f.navigator.onLine=false;f.window.dispatch('offline');await settle();assert.equal(f.app.state.today,null);assert.equal(f.app.state.todayStatus,'unavailable');
  f.navigator.onLine=true;f.document.visibilityState='visible';f.document.hidden=false;f.window.dispatch('focus');await settle();
  assert.equal(f.sb.reads.length,4);f.finish(2);await settle();f.app.componentWillUnmount();
  f.window.dispatch('focus');f.timer.advance(60000);await settle();assert.equal(f.sb.reads.length,4);assert.equal(f.sb.writes.length,0);
});

test('selecting the already active section performs no render or read work',async()=>{
  const f=fixture();f.app.selectView('today');await settle();assert.equal(f.updates.length,0);assert.equal(f.sb.reads.length,0);
  f.app.state.view='contracts';f.app.selectView('contracts');await settle();assert.equal(f.updates.length,0);assert.equal(f.sb.reads.length,0);
});

test('hidden Hub lists are not projected while navigating other sections',()=>{
  const f=fixture(),app=f.app;
  app.state.liveOwner=OWNER;app.state.live={apps:Array.from({length:250},(_,i)=>({...app.HUB_APPS[0],id:'app-'+i,name:'App '+i})),links:[],sources:[],creds:[]};
  app.state.health=Array.from({length:300},(_,i)=>({code:'AK404',actor:'app-'+i,path:'finding-'+i,seq:i,at:new Date().toISOString(),after_val:{note:'Fixture finding'}}));
  const judge=app.judge;let calls=0;app.judge=function(...args){calls++;return judge.apply(this,args);};
  for(const view of ['today','reminders','channel','board','standing','contracts']){
    app.state.view=view;calls=0;const values=app.renderVals();
    assert.equal(values.hubApps.length,0,view);assert.equal(values.hubHealth.length,0,view);assert(calls<5,view+' must not judge 250 hidden cards');
  }
  app.state.view='hub';calls=0;const values=app.renderVals();assert.equal(values.hubApps.length,250);assert.equal(values.hubHealth.length,300);assert(calls>=250);
  assert.equal(f.sb.reads.length,0);assert.equal(f.sb.writes.length,0);
});

test('the location presentation timer redraws only a visible Hub without stopping its recorder',async()=>{
  const f=fixture();let starts=0,stops=0;
  f.navigator.geolocation={};f.window.AkatsukiLocation={start(){starts++;return {stop(){stops++;},state(){return {};}};}};
  await f.app.locStart();assert.equal(starts,1);
  f.timer.advance(10000);assert.equal(f.forced,0);
  f.app.state.view='hub';f.document.visibilityState='hidden';f.document.hidden=true;f.timer.advance(10000);assert.equal(f.forced,0);
  f.document.visibilityState='visible';f.document.hidden=false;f.timer.advance(10000);assert.equal(f.forced,1);
  f.app.state.view='board';f.timer.advance(10000);assert.equal(f.forced,1);assert.equal(stops,0,'section changes must not stop location recording');
  f.app.locStop(false);f.timer.advance(10000);assert.equal(f.forced,1);assert.equal(stops,1);assert.equal(f.sb.writes.length,0);
});
