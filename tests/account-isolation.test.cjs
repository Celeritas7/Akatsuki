const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8'),script=html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
const session=id=>({user:{id,email:id+'@example.test'}});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const settle=()=>new Promise(r=>setImmediate(r));
function component() {
  const timers=new Map();let next=0;
  const window={};
  const ctx={window,localStorage:{getItem:()=> '0',setItem(){}},navigator:{onLine:true},console,
    setTimeout(fn){timers.set(++next,fn);return next},clearTimeout(id){timers.delete(id)},clearInterval(){},
    DCLogic:class{setState(p,cb){this.state={...this.state,...(typeof p==='function'?p(this.state):p)};if(cb)cb()}}};
  const Component=new vm.Script(script+'\nComponent').runInNewContext(ctx);
  const c=new Component();c._dailySeed={form:{...c.state.form},posts:c.state.posts,rules:c.state.rules,challengers:c.state.challengers,allies:c.state.allies,revoked:c.state.revoked};
  return {c,timers,window};
}
function mockReads() {
  const pending=[],writes=[],calls=[];
  return {pending,writes,calls,from(table){
    const d=deferred(),q={then(a,b){return d.promise.then(a,b)},maybeSingle(){return d.promise},upsert(row){writes.push(row);return d.promise}};
    for(const method of ['select','eq','order','not','is','limit'])q[method]=(...args)=>{calls.push([table,method,...args]);return q;};
    pending.push({table,...d});return q;
  },rpc(name,args){writes.push({name,args});return Promise.resolve({data:[],error:null})}};
}
test('account epoch clears legacy state, drafts, reminders and location; same-owner refresh preserves them',()=>{
  const {c,timers}=component();c.sb={};c.acceptSession(session('a'));
  const a=c.accountTicket();let stopCount=0,flush;
  c.broadcastH={stop(){stopCount++}};c.locH={stop(opts){flush=opts.flush;}};
  c.bcPanel={unmount(){stopCount++}};
  c.state={...c.state,apps:[{name:'A private card'}],live:{},liveOwner:'a',health:[{}],visits:[{}],whereNow:[{}],places:[{}],reg:{name:'A draft'},nameLabel:'A place',posts:[{text:'A note'}]};
  c._myNow={device:'a'};
  c.acceptSession({...session('a'),access_token:'refreshed'});
  assert.equal(c.accountCurrent(a),true);assert.equal(stopCount,0);assert.equal(c.state.reg.name,'A draft');
  c.acceptSession(session('b'));
  assert.equal(c.accountCurrent(a),false);assert.equal(c.accountCurrent(c.accountTicket()),true);
  assert.equal(stopCount,2);assert.equal(flush,false);assert.equal(c._myNow,null);assert.equal(c.state.apps,null);
  assert.equal(c.state.health,null);assert.equal(c.state.visits,null);assert.equal(c.state.whereNow.length,0);
  assert.equal(c.state.places.length,0);assert.equal(c.state.reg.name,'');assert.equal(c.state.nameLabel,'');
  assert(!c.state.posts.some(p=>p.text==='A note'));assert.equal(c.broadcastH,null);assert.equal(c.bcPanel,null);
  c.acceptSession(null);assert.equal(c.accountTicket(),null);assert.equal(timers.size,0);
});
test('late Hub, health and visit responses cannot replace a new account, even after A→B→A',async()=>{
  const {c}=component();const sb=mockReads();c.sb=sb;c.acceptSession(session('a'));
  const old=c.accountTicket();
  const hub=c.loadLive(),health=c.loadHealth(),visits=c.loadVisits();
  assert.equal(sb.pending.length,9);assert(sb.calls.some(x=>x[0]==='akatsuki_apps'&&x[1]==='eq'&&x[3]==='a'));
  c.acceptSession(session('b'));c.acceptSession(session('a'));
  assert.equal(c.accountCurrent(old),false);
  for(const p of sb.pending)p.resolve({data:p.table==='akatsuki_vocab'?{schema:{values:['private']}}:[{user_id:'a',name:'old'}],error:null});
  await Promise.all([hub,health,visits]);assert.equal(c.state.live,null);assert.equal(c.state.health,null);
  assert.equal(c.state.visits,null);assert.equal(c.state.places.length,0);
});
test('new Hub reads reject foreign rows and do not substitute demo data; old actions do not dispatch',async()=>{
  const {c}=component();const sb=mockReads();c.sb=sb;c.acceptSession(session('a'));
  const old=c.accountTicket();c.acceptSession(session('b'));
  await c.resolveFinding(1,old);await c.placeHere('old-place',false,old);
  assert.equal(await c.saveCard({id:'old',name:'old'},old),false);assert.equal(sb.writes.length,0);
  const p=c.loadLive();for(const q of sb.pending)q.resolve({data:q.table==='akatsuki_apps'?[{user_id:'a'}]:[],error:null});
  await p;assert.equal(c.state.live,null);assert.equal(c.state.liveOwner,null);assert.match(c.state.liveError,/unavailable/);
});
test('card writes include captured owner and late save acknowledgement cannot reload another account',async()=>{
  const {c}=component();const sb=mockReads();c.sb=sb;c.acceptSession(session('a'));const ticket=c.accountTicket();
  const write=c.saveCard({id:'card',name:'Card'},ticket);
  assert.equal(sb.writes[0].user_id,'a');
  c.acceptSession(session('b'));sb.pending[0].resolve({error:null});assert.equal(await write,false);
  assert.equal(sb.pending.length,1);assert.equal(c.state.live,null);
});
function locationFixture(settings,register) {
  const calls=[],watchers=[],cleared=[],intervals=[],events=new Map(),window={addEventListener:(k,f)=>events.set(k,f),removeEventListener:k=>events.delete(k)};
  const ctx={window,document:{visibilityState:'visible',addEventListener:(k,f)=>events.set(k,f),removeEventListener:k=>events.delete(k)},
    navigator:{geolocation:{watchPosition(fn,err){watchers.push({fn,err});return watchers.length;},clearWatch(id){cleared.push(id);}}},
    localStorage:{getItem:()=> 'fixture-device',setItem(){}},console:{log(){}},
    setInterval(fn){intervals.push(fn);return intervals.length;},clearInterval(){}};
  vm.runInNewContext(fs.readFileSync('js/akatsuki-location.js','utf8'),ctx);
  const sb={from(){return {select(){return this},maybeSingle(){return settings.promise}}},rpc(name,args){calls.push({name,args});return name==='akatsuki_device_register'?register.promise:Promise.resolve({data:null,error:null});}};
  return {api:window.AkatsukiLocation,sb,calls,watchers,cleared,intervals,events};
}
test('location stop before settings response prevents registration and watcher startup',async()=>{
  const settings=deferred(),register=deferred(),f=locationFixture(settings,register);
  const h=f.api.start(f.sb,'akatsuki');h.stop({flush:false});
  settings.resolve({data:{enabled:true}});await settle();assert.equal(f.calls.length,0);assert.equal(f.watchers.length,0);
});
test('location owner change during device registration prevents late watcher startup',async()=>{
  const settings=deferred(),register=deferred(),f=locationFixture(settings,register);let active=true;
  const h=f.api.start(f.sb,'akatsuki',{isCurrent:()=>active});
  settings.resolve({data:{enabled:true}});await settle();assert.equal(f.calls[0].name,'akatsuki_device_register');
  active=false;h.stop({flush:false});register.resolve({data:null,error:null});await settle();assert.equal(f.watchers.length,0);assert.equal(f.events.size,0);
});
test('normal location startup works; account stop does not flush coverage or send further fixes',async()=>{
  const settings=deferred(),register=deferred(),f=locationFixture(settings,register);let active=true;
  const h=f.api.start(f.sb,'akatsuki',{isCurrent:()=>active});settings.resolve({data:{enabled:true}});register.resolve({data:null,error:null});await settle();
  assert.equal(f.watchers.length,1);f.watchers[0].fn({coords:{latitude:35,longitude:139,accuracy:10},timestamp:Date.now()});
  await f.intervals[0]();assert(f.calls.some(c=>c.name==='akatsuki_coverage_mark'));const n=f.calls.length;
  active=false;h.stop({flush:false});assert.equal(f.cleared.length,1);f.watchers[0].fn({coords:{latitude:36,longitude:140,accuracy:10},timestamp:Date.now()});
  await f.intervals[0]();assert.equal(f.calls.length,n);assert.equal(h.state().fixAcc,null);
});
test('alarm stop invalidates delayed feed, stale buttons and action acknowledgements; restart works',async()=>{
  const {Window}=await import('happy-dom');const window=new Window({url:'https://fixture.test'}),doc=window.document;
  try {
    window.eval(fs.readFileSync('js/akatsuki-broadcast.js','utf8'));
    const pending=[],calls=[],changes=[];let active=true;
    const sb={rpc(name,args){calls.push({name,args});if(name==='akatsuki_broadcast_feed'||name==='akatsuki_broadcast_done'){const d=deferred();pending.push({name,...d});return d.promise;}return Promise.resolve({error:null});}};
    const due=new Date(Date.now()-1000).toISOString(),row=(user_id,title)=>({id:user_id,user_id,title,due_at:due,show_at:due,category:'general',state:'scheduled'});
    const h=window.AkatsukiBroadcast(sb,'akatsuki',{owner:'a',isCurrent:()=>active,onChanged:()=>changes.push('confirmed')});
    const host=()=>doc.querySelector('[data-akatsuki-broadcast]');
    const done=()=>[...host().shadowRoot.querySelectorAll('button')].find(x=>x.textContent==='Done');
    h.start(3600000);h.stop();pending[0].resolve({data:[row('a','Old pending')]});await settle();assert(!host());assert.equal(h.due().length,0);
    h.start(3600000);pending[1].resolve({data:[row('a','Current alarm'),row('b','Foreign alarm')]});await settle();
    assert(host().shadowRoot.textContent.includes('Current alarm'));assert(!host().shadowRoot.textContent.includes('Foreign alarm'));
    const same=done();const refresh=h.refresh();pending[2].resolve({data:[row('a','Current alarm')]});await refresh;
    // A fresh equal feed may leave the original rendered controls in place.
    same.click();assert.equal(pending[3].name,'akatsuki_broadcast_done');
    const oldButton=same;h.stop();assert(!host());h.start(3600000);pending[4].resolve({data:[row('a','New alarm')]});await settle();
    pending[3].resolve({error:null});await settle();assert(host().shadowRoot.textContent.includes('New alarm'));assert.equal(changes.length,0);
    const n=calls.length;oldButton.click();assert.equal(calls.length,n);
    done().click();assert.equal(pending[5].name,'akatsuki_broadcast_done');
    active=false;pending[5].resolve({error:null});await settle();assert.equal(changes.length,0);
    h.stop();assert(!host());
  }finally{await window.happyDOM.abort();}
});
test('confirmed alarm actions notify once after removal; failed writes and throwing observers cannot become duplicate saves',async()=>{
  const {Window}=await import('happy-dom');const window=new Window({url:'https://fixture.test'}),doc=window.document;
  let h;
  try {
    const warnings=[];window.console.warn=(...args)=>warnings.push(args);
    window.eval(fs.readFileSync('js/akatsuki-broadcast.js','utf8'));
    const due=new Date(Date.now()-1000).toISOString();
    let rows=['Done reminder','Snooze reminder'].map((title,i)=>({id:String(i),user_id:'a',title,due_at:due,show_at:due,category:'general',state:'scheduled'}));
    let fail=false,gate=null,throwObserver=true;const calls=[],changes=[];
    const host=()=>doc.querySelector('[data-akatsuki-broadcast]');
    const task=title=>[...host().shadowRoot.querySelectorAll('section.task')].find(n=>n.querySelector('h2').textContent===title);
    const button=(target,label)=>[...target.querySelectorAll('button')].find(n=>n.textContent===label);
    const writes=()=>calls.filter(c=>['akatsuki_broadcast_done','akatsuki_broadcast_snooze_default'].includes(c.name));
    const sb={async rpc(name,args){
      calls.push({name,args});
      if(name==='akatsuki_broadcast_feed')return {data:rows.slice(),error:null};
      if(name==='akatsuki_broadcast_shown')return {error:null};
      assert(['akatsuki_broadcast_done','akatsuki_broadcast_snooze_default'].includes(name));
      if(fail)return {error:{message:'Fixture write failed'}};
      if(gate)await gate.promise;
      rows=rows.filter(r=>r.id!==args.p_id);
      return {error:null};
    }};
    h=window.AkatsukiBroadcast(sb,'akatsuki',{owner:'a',onChanged:()=>{
      changes.push({due:h.due().map(r=>r.title),display:host()?.shadowRoot.textContent||'',lastCall:calls.at(-1).name});
      if(throwObserver)throw Error('Fixture observer failed');
    }});
    h.start(3600000);await settle();assert.equal(changes.length,0);
    const doneTask=task('Done reminder'),done=button(doneTask,'Done'),error=doneTask.querySelector('[role=status]');
    fail=true;done.click();await settle();
    assert.equal(changes.length,0);assert.equal(writes().length,1);assert.match(error.textContent,/Fixture write failed/);assert.equal(done.disabled,false);
    fail=false;gate=deferred();done.click();done.click();await settle();
    assert.equal(writes().length,2);assert.equal(changes.length,0);assert.equal(done.disabled,true);
    gate.resolve();await settle();gate=null;
    assert.equal(changes.length,1);assert.deepEqual(changes[0].due,['Snooze reminder']);
    assert(!changes[0].display.includes('Done reminder'));assert.equal(changes[0].lastCall,'akatsuki_broadcast_feed');
    assert.equal(error.textContent,'');assert.equal(done.disabled,true);assert.equal(done.isConnected,false);
    assert(!host().shadowRoot.textContent.includes('Could not save'));assert.equal(warnings.length,1);
    const afterDone=writes().length;done.click();await settle();assert.equal(writes().length,afterDone);assert.equal(changes.length,1);
    throwObserver=false;const snooze=button(task('Snooze reminder'),'Snooze');snooze.click();await settle();
    assert.equal(changes.length,2);assert.equal(changes[1].due.length,0);assert.equal(changes[1].display,'');assert(!host());
    assert.equal(writes().at(-1).args.p_expected_show_at,due);
    const afterSnooze=writes().length;snooze.click();await settle();assert.equal(writes().length,afterSnooze);assert.equal(changes.length,2);
  }finally{h?.stop();await window.happyDOM.abort();}
});
