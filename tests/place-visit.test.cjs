const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const fixture=require('./place-visit-fixture.cjs');
const html=fs.readFileSync('index.html','utf8'),script=html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
const code=fs.readFileSync('js/akatsuki-place-visit.js','utf8'),plain=x=>JSON.parse(JSON.stringify(x));
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function sandbox(){
  const data=new Map(),window={},storage={get length(){return data.size},key:i=>[...data.keys()][i]??null,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)};
  const timers=new Map();let i=0,j=0;
  const context=vm.createContext({window,localStorage:storage,crypto:{randomUUID:()=>('00000000-0000-4000-8000-'+String(++i).padStart(12,'0'))},
    navigator:{onLine:true},console,clearInterval(){},clearTimeout(k){timers.delete(k)},setTimeout(fn){timers.set(++j,fn);return j},
    DCLogic:class{setState(p,cb){this.state={...this.state,...(typeof p==='function'?p(this.state):p)};if(cb)cb()}}});
  vm.runInContext(code,context);
  return {window,storage,data,context};
}
function env(){
  const f=fixture(),s=sandbox();let current=true;
  let i=0;
  const api=()=>s.window.AkatsukiPlaceVisit.open({owner:f.owner,current:()=>current,client:()=>({rpc:f.rpc}),storage:s.storage,
    makeUuid:()=>('10000000-0000-4000-8000-'+String(++i).padStart(12,'0'))});
  let client=api();
  return {...s,f,get api(){return client},reload(){client=api()},switchOff(){current=false},switchOn(){current=true}};
}
test('N7B precise visit wire identity; reviewed create keeps all affected records, no writes until confirmation',async()=>{
  const e=env(),{f,api}=e,displayed=f.display();
  assert.equal(e.window.AkatsukiPlaceVisit.sameTime('2026-11-30T10:23:45.123456+09:00',f.since),true);
  assert.equal(e.window.AkatsukiPlaceVisit.sameTime(f.since,f.since.replace('123456','123457')),false);
  const review=await api.review(displayed,'new-cafe',{label:'New Cafe',class:'cafe'});
  assert.equal(f.writes.length,0);assert.deepEqual(f.reads[0],{p_target:{device:displayed.device,since:f.since,place_id:'new-cafe'}});
  assert.equal(review.snapshot.affected.length,2);assert.equal(review.options[0].op,'create');
  const result=await api.submit(review,'create');assert.equal(result.status,'saved');assert.equal(result.labelled.length,2);
  assert.equal(f.writes[0].p_expected_revision,review.snapshot.revision);assert.equal(f.writes[0].p_target.since,f.since);
  assert.deepEqual(f.writes[0].p_change,{op:'create',label:'New Cafe',class:'cafe'});assert.equal(f.far.place_id,null);assert.equal(api.list().length,0);
});
test('N7B explicit far move and retired restore/pin; saved place metadata is retained',async()=>{
  const {f,api}=env(),before=plain(f.places[0]);
  const r=await api.review(f.display(),'saved');assert.deepEqual(plain(r.options.map(o=>o.op)),['move']);
  await assert.rejects(api.submit(r,'assign'),/Review/);assert.equal(f.writes.length,0);
  const moved=await api.submit(r,'move');assert.equal(moved.current.place.lat,f.source.lat);assert.equal(moved.current.place.lng,f.source.lng);
  for(const k of ['id','label','class','aliases','ord','added_by','created_at','radius_m'])assert.deepEqual(plain(moved.current.place[k]),before[k]);
  const retired=await api.review(f.display(),'retired');assert.deepEqual(plain(retired.options.map(o=>o.op)),['restore_pin']);
  const restored=await api.submit(retired,'restore_pin');assert.equal(restored.current.place.retired_at,null);assert.equal(restored.current.place.radius_m,100);
  await assert.rejects(api.review(f.display(),'saved',{label:'Saved Cafe',class:'cafe'}),/already exists/);
});
test('N7B stale revision, rejection and original review are retained; retry never refreshes expected revision',async()=>{
  const e=env(),{f,api}=e;
  const review=await api.review(f.display(),'saved');f.advance();
  const result=await api.submit(review,'move');assert.equal(result.status,'conflict');assert.equal(f.writes[0].p_expected_revision,review.snapshot.revision);
  const entry=api.list()[0];assert.equal(entry.state,'conflict');assert.equal(f.reads.length,1);
  await assert.rejects(api.retry(entry.id),/No uncertain/);await assert.rejects(api.review(f.display(),'saved'),/Resolve/);
  e.reload();e.api.acknowledge(entry.id);
  const next=await e.api.review(f.display(),'saved');f.mode('reject');
  const rejected=await e.api.submit(next,'move');assert.equal(rejected.status,'rejected');
  assert.equal(e.api.list()[0].response.rejection_code,'name_collision');assert.notEqual(f.writes[1].p_expected_revision,f.writes[0].p_expected_revision);assert.notEqual(f.writes[1].p_request_id,f.writes[0].p_request_id);
});
test('N7B lost response across reload and closed visit retries original exact request and receipt',async()=>{
  const e=env(),{f,api}=e,review=await api.review(f.display(),'saved');f.mode('lost');
  await assert.rejects(api.submit(review,'move'),/not confirmed/);
  const entry=plain(api.list()[0]);assert.equal(entry.state,'pending');assert.deepEqual(entry.params,f.writes[0]);
  assert.throws(()=>api.acknowledge(entry.id),/must be kept/);e.reload();
  assert.deepEqual(plain(e.api.list()[0]),entry);f.close();
  const result=await e.api.retry(entry.id);assert.equal(result.replayed,true);assert.equal(result.current.availability,'closed');
  assert.deepEqual(f.writes[1],f.writes[0]);assert.equal(f.reads.length,1);assert.equal(e.api.list().length,0);
});
test('N7B malformed/foreign snapshots and receipts, generic denial, quota and tampered review fail closed',async()=>{
  const e=env(),{f,api}=e;
  f.readHook((p,s)=>({...s(p.p_target),owner:'account-b'}));await assert.rejects(api.review(f.display(),'saved'),/Unconfirmed/);
  f.readHook((p,s)=>{const v=s(p.p_target);v.affected.find(x=>x.device===v.visit.device).since=v.visit.since.replace('123456','123457');return v;});
  await assert.rejects(api.review(f.display(),'saved'),/reviewed visit|affected|Conflicting/i);f.readHook(null);
  const r=await api.review(f.display(),'saved');r.snapshot.revision='f'.repeat(32);await assert.rejects(api.submit(r,'move'),/Review/);
  const next=await api.review(f.display(),'saved');const original=e.storage.setItem;e.storage.setItem=()=>{throw Error('quota')};
  await assert.rejects(api.submit(next,'move'),/quota/);assert.equal(f.writes.length,0);e.storage.setItem=original;
  f.writeHook((p,apply)=>{const result=apply(p);result.labelled[0].seq=999;return {data:result,error:null};});
  await assert.rejects(api.submit(next,'move'),/receipt mismatch/);assert.equal(api.list()[0].state,'pending');
});
test('N7B account-scoped journals and delayed write acknowledgement cannot cross accounts',async()=>{
  const e=env(),{f,api}=e,r=await api.review(f.display(),'saved'),d=deferred();
  f.writeHook((p,apply)=>{const result=apply(p);return d.promise.then(()=>({data:result,error:null}));});
  const sent=api.submit(r,'move');const raw=[...e.data.values()][0];
  e.switchOff();const other=e.window.AkatsukiPlaceVisit.open({owner:'account-b',current:()=>true,client:()=>({rpc(){throw Error('wrong owner')}}),storage:e.storage});
  assert.equal(other.list().length,0);d.resolve();await assert.rejects(sent,/account changed/);assert.equal([...e.data.values()][0],raw);
});
function component(){
  const e=sandbox(),f=fixture(),Component=new vm.Script(script+'\nComponent').runInContext(e.context),c=new Component();
  c._accountOwner=f.owner;c._accountEpoch=1;c.state={...c.state,session:{user:{id:f.owner},access_token:'token-a'},view:'hub',whereNow:[f.display()],places:f.places.map(p=>({id:p.id,user_id:p.user_id,label:p.label,class:p.class,retired_at:p.retired_at})),nameLabel:'',nameClass:'cafe',nameReview:null,namePending:[]};
  c.sb={};const tokens=[];c.registrationClient=token=>{tokens.push(token);return {rpc:f.rpc}};c.loadVisits=()=>{};
  return {...e,c,f,tokens};
}
test('N7B actual Component handlers discard delayed review for another visit and never write on selection',async()=>{
  const {c,f,tokens}=component(),ticket=c.accountTicket(),shown=c.state.whereNow[0],selected=c.state.places[0],d=deferred();
  f.readHook((p,s)=>d.promise.then(()=>s(p.p_target)));
  const pending=c.placeHere('saved',false,ticket,shown,selected);assert.equal(f.reads.length,1);
  c.state.whereNow=[{...shown,device:'other-device'}];d.resolve();await pending;
  assert.equal(c.state.nameReview,null);assert.equal(f.writes.length,0);assert.match(c.state.nameMsg,/changed during review/);
  assert.deepEqual(tokens,['token-a']);
});
test('N7B actual confirmation guard blocks stale visit and account; exact review requires explicit action',async()=>{
  const {c,f,tokens}=component(),t=c.accountTicket(),shown=c.state.whereNow[0],p=c.state.places[0];
  await c.placeHere('saved',false,t,shown,p);const review=c.state.nameReview;assert(review);assert.equal(f.writes.length,0);
  c.state.whereNow=[{...shown,last_seen_at:'2026-11-30T01:26:00+00:00'}];
  await c.confirmNameReview(t,review,'move');assert.equal(f.writes.length,0);assert.match(c.state.nameMsg,/changed/);
  c.cancelNameReview(t,review);c.state.whereNow=[shown];
  await c.placeHere('saved',false,t,shown,p);
  await c.confirmNameReview(t,c.state.nameReview,'move');assert.equal(f.writes.length,1);assert.match(c.state.nameMsg,/Confirmed/);
  assert.deepEqual(tokens,['token-a','token-a','token-a']);
  c._accountEpoch++;await c.placeHere('saved',false,t,shown,p);assert.equal(f.writes.length,1);
});
test('N7B offline shell and actual UI expose review and recovery, not the old blind writer',()=>{
  assert(html.includes('aria-label="Review place and visits"'));assert(html.includes('aria-label="Retained place requests"'));
  assert(!script.includes("rpc('akatsuki_place_here'"));assert(fs.readFileSync('sw.js','utf8').includes('akatsuki-place-visit.js'));
  assert(html.includes('js/akatsuki-place-visit.js'));
});
