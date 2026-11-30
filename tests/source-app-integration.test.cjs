// T1: exact pinned source handler excerpts + actual shared scripts, no network.
// This backend is deliberately a synthetic contract fixture, not PostgreSQL or
// proof of the source apps' authentication lifecycle on a real device.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const source=require('./fixtures/t1-source-entrypoints.json');
const Tasks=require('../js/akatsuki-tasks.js');
const scripts=['js/akatsuki-broadcast-panel.js','js/akatsuki-broadcast.js'].map(p=>fs.readFileSync(p,'utf8'));

function backend(){
  let seq=0,now=Date.now(),loseNext=false,failRead=false;
  const tasks=[],occurrences=[],requests=new Map(),events=[],calls=[];
  const native=Object.freeze({priceAlert:Object.freeze({enabled:true,threshold:2000}),recurringTemplate:Object.freeze({frequency:'monthly',day_value:7,amount:4000}),expenseCount:2,purchaseCount:1});
  const iso=ms=>new Date(ms).toISOString();
  const fail=message=>({data:null,error:{message}});
  const ok=data=>({data:structuredClone(data),error:null});
  const active=o=>['scheduled','paused'].includes(o.state);
  const rowsFor=(owner,table)=>{
    if(table==='akatsuki_task_status')return tasks.filter(t=>t.user_id===owner).map(t=>{
      const own=occurrences.filter(o=>o.user_id===owner&&o.task_id===t.id);
      const current=own.find(active)||own.at(-1),last=own.filter(o=>!active(o)).at(-1);
      return {...t,occurrence_id:current?.id??null,status:!current?'registered':current.state==='scheduled'?(Date.parse(current.snoozed_until)>now?'snoozed':Date.parse(current.show_at)<=now?'pending':'scheduled'):current.state,
        next_show_at:current?.show_at??null,last_result:last?.state??null};
    });
    if(table==='akatsuki_broadcasts')return occurrences.filter(o=>o.user_id===owner);
    if(['akatsuki_task_conditions','akatsuki_places','akatsuki_areas'].includes(table))return [];
    throw Error('Unexpected read '+table);
  };
  function client(owner,device){
    return {
      from(table){
        const filters=[],matches=()=>rowsFor(owner,table).filter(r=>filters.every(f=>f(r)));
        const q={select(){return q},eq(k,v){filters.push(r=>r[k]===v);return q},in(k,v){filters.push(r=>v.includes(r[k]));return q},
          is(k,v){filters.push(r=>r[k]===v);return q},not(){return q},order(){return q},limit(){return q},
          async maybeSingle(){calls.push({owner,device,table,mode:'single'});if(failRead&&table==='akatsuki_task_status')return fail('Fixture read failed');
            const rows=matches();return rows.length>1?fail('Non-unique result'):ok(rows[0]||null);},
          then(resolve,reject){calls.push({owner,device,table,mode:'list'});return Promise.resolve(ok(matches())).then(resolve,reject);}
        };return q;
      },
      async rpc(name,args={}){
        calls.push({owner,device,name,args:structuredClone(args)});
        if(name==='akatsuki_app_task_save'){
          const key=owner+'|'+args.p_source_app+'|'+args.p_source_task_id;
          const retryKey=owner+'|'+args.p_request_id;
          const found=tasks.find(t=>t.key===key);
          const retry=requests.get(retryKey);
          if(retry)return retry.key===key?ok(retry.id):fail('Request belongs to another task');
          const existing=found&&occurrences.find(o=>o.task_id===found.id&&active(o));
          if((existing?.id??null)!==args.p_expected_id)return fail('This task changed in another app. Reopen it before saving.');
          if(!['chatak','cost'].includes(args.p_source_app)||!args.p_source_task_id||!args.p_request_id||args.p_repeat_days!==0)return fail('Unexpected fixture task');
          const task=found||{key,id:'task-'+(++seq),user_id:owner,source_app:args.p_source_app,source_task_id:args.p_source_task_id};
          if(!found)tasks.push(task);
          Object.assign(task,{title:args.p_title,task_type:args.p_task_type,source_url:args.p_source_url});
          const row=existing||{id:'occurrence-'+(++seq),task_id:task.id,user_id:owner};
          if(!existing)occurrences.push(row);
          Object.assign(row,{title:args.p_title,body:args.p_body,state:'scheduled',category:args.p_category,due_at:args.p_due_at,show_at:args.p_due_at,repeat_days:args.p_repeat_days,timezone:args.p_timezone});
          requests.set(retryKey,{key,id:row.id});
          if(loseNext){loseNext=false;return fail('Fixture acknowledgement lost');}
          return ok(row.id);
        }
        if(name==='akatsuki_broadcast_feed')return ok(occurrences.filter(o=>o.user_id===owner&&o.state==='scheduled'&&Date.parse(o.show_at)<=now+6*3600000));
        const row=occurrences.find(o=>o.user_id===owner&&o.id===args.p_id);
        if(!row)return fail('Occurrence not available to owner');
        if(name==='akatsuki_broadcast_shown'){events.push({name,id:row.id,app:args.p_app});return ok(null);}
        if(name==='akatsuki_broadcast_snooze_default'){
          if(!active(row)||row.show_at!==args.p_expected_show_at)return fail('Stale snooze');
          row.show_at=iso(now+3600000);row.snoozed_until=row.show_at;row.snoozes=(row.snoozes||0)+1;
          events.push({name,id:row.id,app:args.p_app});return ok(null);
        }
        if(name==='akatsuki_broadcast_done'){
          if(!active(row))return fail('Already closed');
          row.state='done';row.done_at=iso(now);row.done_by=args.p_app;
          events.push({name,id:row.id,app:args.p_app});return ok(null);
        }
        throw Error('Unexpected mutation '+name);
      }
    };
  }
  return {client,tasks,occurrences,events,calls,native,get now(){return now},advance(ms){now+=ms},loseAck(){loseNext=true},failStatus(value){failRead=value}};
}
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
