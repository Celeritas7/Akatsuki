// T1: exact pinned source handler excerpts + actual shared scripts, no network.
// This backend is deliberately a synthetic contract fixture, not PostgreSQL or
// proof of the source apps' authentication lifecycle on a real device.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const source=require('./fixtures/t1-source-entrypoints.json');
const Tasks=require('../js/akatsuki-tasks.js');
const scripts=['js/akatsuki-broadcast-panel.js','js/akatsuki-broadcast.js'].map(p=>fs.readFileSync(p,'utf8'));

const backend=require('./source-app-integration-fixture.cjs');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(predicate,label){
  for(let i=0;i<150;i++){const result=predicate();if(result)return result;await sleep(20);}
  assert.fail('Timed out: '+label);
}
const panelRoot=w=>w.document.querySelector('[data-akatsuki-broadcast-panel]')?.shadowRoot;
const overlayRoot=w=>w.document.querySelector('[data-akatsuki-broadcast]')?.shadowRoot;
const button=(root,label)=>[...(root?.querySelectorAll('button')||[])].find(b=>b.textContent===label);
const taskCard=(w,title)=>[...(overlayRoot(w)?.querySelectorAll('.task')||[])].find(t=>t.querySelector('h2')?.textContent===title);
const field=(root,label)=>[...(root?.querySelectorAll('label')||[])].find(l=>l.firstChild?.textContent===label)?.querySelector('input,select,textarea');
const saves=fixture=>fixture.calls.filter(c=>c.name==='akatsuki_app_task_save');

test('T1 exact Chatak and Cost entry points through shared editor, cross-app snooze/done and owner-scoped status',async()=>{
  const {Window}=await import('happy-dom');
  const fixture=backend(),nativeBefore=JSON.stringify(fixture.native),windows=[],feeds=[];
  function makeWindow(url){
    const w=new Window({url});windows.push(w);
    // Test-only clock: both origins observe the same synthetic server time.
    w.Date=class extends Date{constructor(...args){super(...(args.length?args:[fixture.now]));}static now(){return fixture.now;}};
    for(const script of scripts)w.eval(script);
    return w;
  }
  const chatak=makeWindow('https://chatak.test/'),cost=makeWindow('https://cost.test/');
  const owner='fixture-owner-a',chatakClient=fixture.client(owner,'chatak-device'),costClient=fixture.client(owner,'cost-device');
  const component={_session:{user:{id:owner}},_api:{db:chatakClient},state:{},setState(p){Object.assign(this.state,p);}};
  const bindChatak=chatak.eval('(function(p,L,S){return ({'+source.chatak.source+'});})');
  const bindCost=cost.eval('(function(supabase,taskPanel,setToast){'+source.cost.source+';return openTaskReminder;})');
  const product={id:'same-native-id',name:'Fixture soap'},recurring={id:'same-native-id',name:'Fixture subscription',frequency:'monthly'};
  const cRef={current:null},toasts=[],openCost=bindCost(costClient,cRef,m=>toasts.push(m));
  const productView=status=>bindChatak.call(component,product,{status},component.state);
  const reopenProduct=()=>productView('ready').remindProduct();
  try{
    assert.equal(productView('sample').canRemindProduct,false);
    component._session=null;assert.equal(productView('ready').canRemindProduct,false);
    component._session={user:{id:owner}};assert.equal(productView('ready').canRemindProduct,true);
    await reopenProduct();
    const cp=panelRoot(chatak);
    const createProduct=await until(()=>button(cp,'Add task'),'Chatak add form');
    assert.equal(saves(fixture).length,0,'opening does not write');
    assert(cp.textContent.includes('From chatak · Not scheduled'));
    assert.equal(field(cp,'Title').value,'Check price: Fixture soap');
    assert.equal(field(cp,'Repeat').value,'0');
    assert(!button(cp,'← Back to folder'));
    fixture.loseAck();createProduct.click();
    await until(()=>cp.textContent.includes('Fixture acknowledgement lost'),'lost acknowledgement');
    assert.equal(fixture.tasks.length,1);assert.equal(fixture.occurrences.length,1);
    const request=saves(fixture)[0].args.p_request_id;
    button(cp,'Add task').click();
    await until(()=>!cp.querySelector('.sheet'),'same-form retry closes');
    assert.equal(saves(fixture)[1].args.p_request_id,request);
    assert.equal(fixture.tasks.length,1);assert.equal(fixture.occurrences.length,1);
    assert.equal(saves(fixture)[0].args.p_source_task_id,'product:same-native-id');
    assert.equal(saves(fixture)[0].args.p_source_app,'chatak');
    assert.equal(saves(fixture)[0].args.p_source_url,'https://chatak.test/#home');
    assert.equal(saves(fixture)[0].args.p_category,'shopping');
    await openCost(recurring);
    const ep=panelRoot(cost);
    const createExpense=await until(()=>button(ep,'Add task'),'Cost add form');
    assert.equal(saves(fixture).length,2,'Cost opening does not write');
    assert.equal(field(ep,'Title').value,'Review expense: Fixture subscription');
    assert.equal(field(ep,'Repeat').value,'0','monthly expense does not imply recurring reminder');
    assert(field(ep,'Message').value.includes('does not create an expense entry'));
    createExpense.click();await until(()=>!ep.querySelector('.sheet'),'Cost save closes');
    const expenseSave=saves(fixture).at(-1).args;
    assert.equal(expenseSave.p_source_app,'cost');assert.equal(expenseSave.p_source_task_id,'recurring:same-native-id');
    assert.equal(expenseSave.p_category,'expenses');assert.equal(expenseSave.p_source_url,'https://cost.test/');
    assert.equal(expenseSave.p_repeat_days,0);assert.equal(expenseSave.p_expected_id,null);
    assert.equal(fixture.tasks.length,2);assert.equal(fixture.occurrences.length,2);
    const productRow=fixture.occurrences.find(o=>o.category==='shopping'),expenseRow=fixture.occurrences.find(o=>o.category==='expenses');
    assert.notEqual(productRow.task_id,expenseRow.task_id);
    const productTasks=Tasks(chatakClient,'chatak'),expenseTasks=Tasks(costClient,'cost');
    assert.equal((await productTasks.get('product:same-native-id')).occurrence_id,productRow.id);
    assert.equal((await expenseTasks.get('recurring:same-native-id')).occurrence_id,expenseRow.id);
    assert.equal(await productTasks.get('recurring:same-native-id'),null);
    const foreign=Tasks(fixture.client('fixture-owner-b','other-account'),'chatak');
    assert.equal(await foreign.get('product:same-native-id'),null);
    fixture.advance(2*3600000);
    const costFeed=cost.AkatsukiBroadcast(costClient,'cost');feeds.push(costFeed);costFeed.start(3600000);
    const productCard=await until(()=>taskCard(cost,'Check price: Fixture soap'),'Chatak reminder shown in Cost');
    assert(taskCard(cost,'Review expense: Fixture subscription'));
    button(productCard,'Snooze').click();
    await until(()=>!taskCard(cost,'Check price: Fixture soap'),'snoozed in Cost');
    assert(fixture.events.some(e=>e.name==='akatsuki_broadcast_snooze_default'&&e.app==='cost'&&e.id===productRow.id));
    assert.equal((await productTasks.get('product:same-native-id')).status,'snoozed');
    costFeed.stop();
    await reopenProduct();await until(()=>button(cp,'Save changes'),'Chatak reopens existing snoozed occurrence');
    assert(cp.textContent.includes('From chatak · snoozed'));assert(!button(cp,'Add task'));assert.equal(saves(fixture).length,3);
    component._taskPanel.close();
    const chatakFeed=chatak.AkatsukiBroadcast(chatakClient,'chatak');feeds.push(chatakFeed);chatakFeed.start(3600000);
    const expenseCard=await until(()=>taskCard(chatak,'Review expense: Fixture subscription'),'Cost reminder shown in Chatak');
    button(expenseCard,'Done').click();await until(()=>!taskCard(chatak,'Review expense: Fixture subscription'),'Cost reminder completed in Chatak');
    assert.equal((await expenseTasks.get('recurring:same-native-id')).last_result,'done');
    assert.equal(expenseRow.done_by,'chatak');chatakFeed.stop();
    await openCost(recurring);await until(()=>button(ep,'Add task'),'Cost terminal status');
    assert(ep.textContent.includes('Last result: done'));cRef.current.close();
    fixture.advance(3600001);costFeed.start(3600000);
    const dueAgain=await until(()=>taskCard(cost,'Check price: Fixture soap'),'same snoozed occurrence returns');
    button(dueAgain,'Done').click();await until(()=>!taskCard(cost,'Check price: Fixture soap'),'Chatak reminder completed in Cost');
    costFeed.stop();
    assert.equal((await productTasks.get('product:same-native-id')).last_result,'done');
    assert.equal(productRow.done_by,'cost');assert.equal(fixture.occurrences.length,2);
    await reopenProduct();await until(()=>button(cp,'Add task'),'Chatak terminal status');
    assert(cp.textContent.includes('Last result: done'));component._taskPanel.close();
    fixture.failStatus(true);await openCost(recurring);await until(()=>ep.textContent.includes('Fixture read failed'),'failed status read');
    assert(!button(ep,'Add task'));assert(!button(ep,'Save changes'));fixture.failStatus(false);
    assert.equal(saves(fixture).length,3);assert.equal(JSON.stringify(fixture.native),nativeBefore);
    assert.equal(toasts.length,0);assert.equal(component.state.reminderError,'');
    assert(fixture.calls.filter(c=>c.name==='akatsuki_app_task_save').every(c=>c.args.p_repeat_days===0));
    console.log('PASS T1: pinned Chatak/Cost handlers; same native ID separated; read-only open; retry identity; cross-origin snooze/Done; status readback; owner-filtered fixture; no native purchase/expense writes');
  }finally{
    for(const feed of feeds)feed.stop();
    component._taskPanel?.unmount();cRef.current?.unmount();
    for(const w of windows)await w.happyDOM.abort();
  }
});


// T3 extends T1's strict, fixed-owner backend fixture. The actual source
// app modules are pinned; only their native task/store and auth dependencies
// are synthetic. No extra runtime or native-app service is introduced.
test('T3 Weekly Focus and Roadmap mirror share one exact reminder; native tasks and boards stay distinct',async()=>{
  const {Window}=await import('happy-dom');
  const {stripTypeScriptTypes}=require('node:module');
  const crypto=require('node:crypto');
  const pinned=require('./fixtures/t3-source-entrypoints.json');
  const raw=pinned.roadmap.source,bytes=Buffer.from(raw);
  assert.equal(crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),pinned.roadmap.gitBlobSha);
  assert.match(pinned.roadmapAddress.source,/export const MIRROR_TAG = 'wf'/);
  assert.match(pinned.roadmapAddress.source,/hubAddrOf = \(rmId: string\): WfAddr \| null => addrByRm.get\(rmId\) \?\? null/);
  // The exact provider module's imports are injected from the isolated fixture.
  // Strip types with Node 22, not a new build dependency or handwritten port.
  const rmCode=stripTypeScriptTypes(raw.replace(/^import .*$/gm,'').replace(/^export /gm,''));
  const fixture=backend(),windows=[],feeds=[];
  const makeWindow=url=>{
    const w=new Window({url});windows.push(w);
    w.Date=class extends Date{constructor(...args){super(...(args.length?args:[fixture.now]));}static now(){return fixture.now;}};
    for(const script of scripts)w.eval(script);
    return w;
  };
  const wf=makeWindow('https://wf-fixture.test/'),rm=makeWindow('https://roadmap-fixture.test/');
  const owner='fixture-owner-a',wc=fixture.client(owner,'wf-device'),rc=fixture.client(owner,'rm-device');
  const address={board_id:'board/a|b',item_key:'study:MEDICINE/Neurology',sub_id:'same-leaf'};
  const wfRows=[{id:address.sub_id,t:'Review chapter',done:false},{id:'deleted',t:'Deleted',del:true}];
  const mirror={id:'mirror-uuid',title:'Review chapter',tags:['wf'],done:false};
  const native={id:'native-uuid',title:'Review chapter',tags:[],done:false};
  const nativeBefore=JSON.stringify({wfRows,mirror,native});
  const errors=[],cloud={board:address.board_id};
  let wfSession={user:{id:owner}},rmSession={user:{id:owner}},onAuth;
  const addresses=new Map([[mirror.id,address]]);
  rc.auth={getSession:async()=>({data:{session:rmSession},error:null}),onAuthStateChange:fn=>{onAuth=fn;return {data:{subscription:{unsubscribe(){}}}}}};
  const bindWf=wf.eval('(function(sb,session,cloud,activeSubs,subs,toast){'+pinned.weeklyFocus.source+'\nreturn {openSubReminder,setSession:s=>{session=s},close:()=>taskReminderPanel?.close(),dispose:()=>taskReminderPanel?.unmount()};})');
  const wfApi=bindWf(wc,wfSession,cloud,rows=>rows.filter(x=>!x.del),()=>wfRows,m=>errors.push(m));
  const bindRm=rm.eval('(function(supabase,hubAddrOf,MIRROR_TAG){'+rmCode+'\nreturn {reminderOrigin,openTaskReminder,startTaskBroadcasts};})');
  const rmApi=bindRm(rc,id=>addresses.get(id)||null,'wf');
  const key=JSON.stringify([address.board_id,address.item_key,address.sub_id]);
  const wfTasks=Tasks(wc,'wf'),rmTasks=Tasks(rc,'rm');
  try{
    // Both native wrappers reject unavailable source identities before opening.
    wfApi.setSession(null);await wfApi.openSubReminder(address.item_key,address.sub_id);
    assert.match(errors.pop(),/Sign in/);
    wfApi.setSession(wfSession);await wfApi.openSubReminder(address.item_key,'deleted');
    assert.match(errors.pop(),/no longer available/);
    rmSession=null;await assert.rejects(rmApi.openTaskReminder(mirror),/Sign in/);
    rmSession={user:{id:owner}};
    addresses.delete(mirror.id);await assert.rejects(rmApi.openTaskReminder(mirror),/link is not ready/);
    addresses.set(mirror.id,address);
    for(const tag of ['orphaned','wf-orphan','parked'])await assert.rejects(rmApi.openTaskReminder({...mirror,tags:['wf',tag]}),/unavailable/);
    assert.equal(saves(fixture).length,0);
    assert.equal(rmApi.reminderOrigin(mirror,address).id,key);
    assert.equal(rmApi.reminderOrigin(mirror,address).app,'wf');
    assert.equal(rmApi.reminderOrigin(native,null).id,'task:'+native.id);
    // Two devices open the same unscheduled source task before either saves.
    await wfApi.openSubReminder(address.item_key,address.sub_id);
    const wp=panelRoot(wf),first=await until(()=>button(wp,'Add task'),'WF create form');
    await rmApi.openTaskReminder(mirror);
    const rp=panelRoot(rm),stale=await until(()=>button(rp,'Add task'),'Roadmap mirror create form');
    assert.equal(saves(fixture).length,0);assert(wp.textContent.includes('From wf · Not scheduled'));assert(rp.textContent.includes('From wf · Not scheduled'));
    assert(field(wp,'Message').value.includes('separate from the checklist checkbox'));
    assert(field(rp,'Message').value.includes('separate from the task checkbox'));
    first.click();await until(()=>!wp.querySelector('.sheet'),'WF creates occurrence');
    assert.equal(fixture.tasks.length,1);assert.equal(fixture.occurrences.length,1);
    const firstSave=saves(fixture)[0].args;
    assert.equal(firstSave.p_source_app,'wf');assert.equal(firstSave.p_source_task_id,key);
    assert.equal(firstSave.p_source_url,'https://celeritas7.github.io/Weekly_focus/');
    assert.equal(firstSave.p_expected_id,null);
    const original=await wfTasks.get(key),occurrence=original.occurrence_id;
    stale.click();await until(()=>rp.textContent.includes('This task changed in another app'),'stale mirror create denied');
    const staleSave=saves(fixture).at(-1).args;assert.equal(staleSave.p_source_app,'wf');assert.equal(staleSave.p_source_task_id,key);assert.equal(staleSave.p_expected_id,null);
    assert.equal(fixture.tasks.length,1);assert.equal(fixture.occurrences.length,1);
    // Refresh and edit the same occurrence through the mirror.
    await rmApi.openTaskReminder(mirror);await until(()=>button(rp,'Save changes'),'mirror opens exact existing occurrence');
    assert(!button(rp,'Add task'));assert(rp.textContent.includes('From wf · scheduled'));
    button(rp,'Save changes').click();await until(()=>!rp.querySelector('.sheet'),'mirror saves existing occurrence');
    assert.equal(saves(fixture).at(-1).args.p_expected_id,occurrence);
    assert.equal(saves(fixture).at(-1).args.p_source_task_id,key);
    assert.equal(fixture.tasks.length,1);assert.equal(fixture.occurrences.length,1);
    assert.equal((await wfTasks.get(key)).occurrence_id,occurrence);
    // Native Roadmap tasks are not mirrored even when the title is identical.
    await rmApi.openTaskReminder(native);
    const nativePanel=await until(()=>[...rm.document.querySelectorAll('[data-akatsuki-broadcast-panel]')].map(h=>h.shadowRoot).find(root=>button(root,'Add task')),'native Roadmap editor');
    assert(nativePanel.textContent.includes('From rm · Not scheduled'));
    button(nativePanel,'Add task').click();await until(()=>!nativePanel.querySelector('.sheet'),'native Roadmap save');
    const nativeSave=saves(fixture).at(-1).args;
    assert.equal(nativeSave.p_source_app,'rm');assert.equal(nativeSave.p_source_task_id,'task:'+native.id);
    assert.notEqual((await rmTasks.get('task:'+native.id)).occurrence_id,occurrence);
    // Same leaf ID on another board must not resolve the old reminder.
    cloud.board='board/b';await wfApi.openSubReminder(address.item_key,address.sub_id);
    await until(()=>button(wp,'Add task'),'other board create');
    const otherKey=JSON.stringify([cloud.board,address.item_key,address.sub_id]);
    button(wp,'Add task').click();await until(()=>!wp.querySelector('.sheet'),'other board save');
    assert.equal(saves(fixture).at(-1).args.p_source_task_id,otherKey);
    assert.notEqual((await wfTasks.get(otherKey)).occurrence_id,occurrence);
    cloud.board=address.board_id;
    assert.equal(fixture.tasks.length,3);assert.equal(fixture.occurrences.length,3);
    const foreign=Tasks(fixture.client('fixture-owner-b','other-account'),'wf');
    assert.equal(await foreign.get(key),null);
    // All three reminders now due; act only on the exact mirrored occurrence.
    fixture.advance(2*3600000);
    const feed=rm.AkatsukiBroadcast(rc,'rm');feeds.push(feed);feed.start(3600000);
    // Equal titles are deliberate; select the first matching task's control,
    // then confirm the actual RPC is for the original occurrence only.
    const originalCard=await until(()=>taskCard(rm,'Review chapter'),'shared reminder due in Roadmap');
    button(originalCard,'Done').click();
    await until(()=>fixture.events.some(e=>e.name==='akatsuki_broadcast_done'),'Roadmap Done acknowledgement');
    assert.equal(fixture.events.find(e=>e.name==='akatsuki_broadcast_done').id,occurrence);
    assert.equal(fixture.events.find(e=>e.name==='akatsuki_broadcast_done').app,'rm');
    feed.stop();
    assert.equal((await wfTasks.get(key)).last_result,'done');
    assert.equal((await rmTasks.get('task:'+native.id)).last_result,null);
    assert.equal((await wfTasks.get(otherKey)).last_result,null);
    await wfApi.openSubReminder(address.item_key,address.sub_id);await until(()=>button(wp,'Add task'),'completed source status');
    assert(wp.textContent.includes('Last result: done'));wfApi.close();
    assert.equal(JSON.stringify({wfRows,mirror,native}),nativeBefore);
    assert.equal(saves(fixture).length,5);
    // Roadmap's explicit logout listener destroys both previously created panels.
    await rmApi.openTaskReminder(native);
    await until(()=>button(nativePanel,'Save changes'),'native panel reopened');
    assert.equal(typeof onAuth,'function');rmSession=null;onAuth('SIGNED_OUT');
    assert.equal(rm.document.querySelectorAll('[data-akatsuki-broadcast-panel]').length,0);
    assert.equal(saves(fixture).length,5);
    console.log('PASS T3: actual WF/Roadmap entrypoints; exact mirror identity, stale create rejection, same occurrence edit, native/board isolation, cross-app Done, unchanged native checkboxes and explicit Roadmap logout teardown');
  }finally{
    for(const feed of feeds)feed.stop();
    wfApi.dispose();if(onAuth)onAuth('SIGNED_OUT');
    for(const w of windows)await w.happyDOM.abort();
  }
});
