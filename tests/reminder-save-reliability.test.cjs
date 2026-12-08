// Real shared editor, isolated transport. No hosted data, Auth or network calls.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const OWNER='reminder-fixture-owner';
const settle=()=>new Promise(resolve=>setTimeout(resolve,20));
const day=offset=>{const d=new Date();d.setDate(d.getDate()+offset);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};

async function fixture(mode='timed'){
  const {Window}=await import('happy-dom');
  const win=new Window({url:'https://isolated-reminder.test/'});
  let online=true,active=true,saved=0;
  Object.defineProperty(win.navigator,'onLine',{configurable:true,get:()=>online});
  const calls=[],records=[],outcomes=[];
  const places=[{id:'home',user_id:OWNER,label:'Home',lat:35,lng:139,retired_at:null}];
  const client={from(table){
    const q={select(){return q},eq(){return q},in(){return q},is(){return q},not(){return q},order(){return q},limit(){return q},abortSignal(){return q},
      async maybeSingle(){return {data:null,error:null}},then(resolve,reject){return Promise.resolve({data:table==='akatsuki_places'?structuredClone(places):[],error:null}).then(resolve,reject)}};
    return q;
  },async rpc(name,args){
    calls.push({name,args:structuredClone(args)});
    assert(['akatsuki_broadcast_create','akatsuki_conditioned_save','akatsuki_app_task_save','akatsuki_broadcast_rule_add'].includes(name),'unexpected RPC');
    const outcome=outcomes.shift()||{commit:true};
    let record;
    if(outcome.commit){
      // R064/R070/R074 return an already-created occurrence for the same key.
      // R063 arrival creation has no such key: a second call creates a new rule.
      record=args.p_request_id?records.find(row=>row.args.p_request_id===args.p_request_id):null;
      if(!record){record={id:'fixture-'+(records.length+1),name,args:structuredClone(args)};records.push(record);}
    }
    if(outcome.throw)throw outcome.error;
    return {data:outcome.error?null:record?.id||null,error:outcome.error||null};
  }};
  win.eval(fs.readFileSync('js/akatsuki-broadcast-panel.js','utf8'));
  const source=mode==='source',legacy=mode==='legacy';
  const panel=win.AkatsukiBroadcastPanel(client,{app:source?'wf':'akatsuki',owner:OWNER,reminderWorkspace:!source&&!legacy,
    compactReminderEditor:source,hideLauncher:true,isCurrent:()=>active,onSaved:()=>saved++}).mount(false);
  const root=()=>win.document.querySelector('[data-akatsuki-broadcast-panel]')?.shadowRoot;
  const input=label=>[...(root()?.querySelectorAll('label')||[])].find(l=>l.firstChild?.textContent===label)?.querySelector('input,textarea,select');
  const set=(label,value)=>{const control=input(label);assert(control,label+' control missing');control.value=value;control.dispatchEvent(new win.Event('input'));control.dispatchEvent(new win.Event('change'));};
  const button=()=>[...(root()?.querySelectorAll('button')||[])].find(b=>b.textContent===(legacy?'Add task':'Save reminder'));
  const save=async()=>{assert(button(),'save button missing');button().click();await settle();};
  if(source)await panel.openTask({sourceTaskId:'["board","week","item"]',title:'Original title',category:'general',type:'do',url:'https://source.test/item'});
  else panel.openNew();
  await settle();
  set('Title','Original title');set('Message','Original message');set('Date',day(1));set('Time','09:00');
  if(mode==='conditioned'){set('When','window');set('Window starts','08:00');set('Window ends','18:00');}
  if(mode==='arrival'){set('When','arrive');await settle();set('Place','p:home');}
  return {calls,records,outcomes,input,set,save,text:()=>root()?.textContent||'',summary:()=>root()?.querySelector('.schedule-summary')?.textContent,
    get saved(){return saved},offline(value){online=!value},retire(){active=false;panel.unmount()},
    async dispose(){panel.unmount();await win.happyDOM.abort();}};
}

// Native workspace timed saves already use RR4's authoritative readback. These
// cases cover the remaining request-key paths without replacing that contract.
for(const mode of ['conditioned','source'])test('uncertain '+mode+' create retains changed draft and permits only the original payload retry',async()=>{
  const f=await fixture(mode);
  try{
    const originalSummary=f.summary();
    f.outcomes.push({commit:true,error:{message:'Fixture acknowledgement lost'}});
    await f.save();assert.equal(f.records.length,1);assert.match(f.text(),/acknowledgement lost/);
    f.set('Title','Changed retry title');f.set('Message','Changed retry message');f.set('Date',day(2));f.set('Time','10:00');
    if(mode==='conditioned')f.set('Window starts','10:30');
    await f.save();
    assert.equal(f.calls.length,1,'changed draft must not dispatch a second save');
    assert.equal(f.records.length,1);assert.equal(f.saved,0);assert.doesNotMatch(f.text(),/Reminder saved/);
    assert.match(f.text(),/previous save.*not confirmed/i);assert.match(f.text(),/close.*refresh/i);
    assert.equal(f.input('Title').value,'Changed retry title');assert.equal(f.input('Message').value,'Changed retry message');
    assert.equal(f.input('Date').value,day(2));assert.equal(f.input('Time').value,'10:00');assert.equal(f.input('Title').disabled,false);
    assert.equal(f.records[0].args.p_title,'Original title');assert.equal(f.records[0].args.p_due_at,new Date(day(1)+'T09:00').toISOString());
    f.set('Title','Original title');f.set('Message','Original message');f.set('Date',day(1));f.set('Time','09:00');
    if(mode==='conditioned')f.set('Window starts','08:00');
    await f.save();
    assert.equal(f.calls.length,2);assert.deepEqual(f.calls[1],f.calls[0]);assert.equal(f.records.length,1);
    assert.equal(f.saved,1);assert.match(f.text(),/Reminder saved/);assert.ok(f.summary().includes(originalSummary));
  }finally{await f.dispose();}
});

test('changing scheduling mode cannot bypass an uncertain save or poison its original retry',async()=>{
  for(const [from,to] of [['conditioned','time'],['source','window'],['conditioned','arrive'],['arrival','time'],['legacy','window']]){
    const f=await fixture(from);
    try{
      f.outcomes.push({commit:true,error:{message:'Fixture acknowledgement lost'}});await f.save();
      f.set('When',to);await settle();if(to==='arrive')f.set('Place','p:home');
      await f.save();
      assert.equal(f.calls.length,1,from+' → '+to+' must stay bound to its first dispatch');
      assert.equal(f.records.length,1);assert.equal(f.input('When').value,to);assert.equal(f.saved,0);
      assert.match(f.text(),/previous save.*not confirmed/i);
      if(from==='conditioned'&&to==='time'){
        f.set('When','window');await f.save();assert.equal(f.calls.length,2);
        assert.deepEqual(f.calls[1],f.calls[0]);assert.equal(f.records.length,1);assert.match(f.text(),/Reminder saved/);
      }
    }finally{await f.dispose();}
  }
});

test('a legacy timed editor binds an uncertain create without changing its normal success navigation',async()=>{
  const f=await fixture('legacy');
  try{
    f.outcomes.push({commit:true,error:{message:'Fixture acknowledgement lost'}});await f.save();
    f.set('Title','Changed legacy draft');f.set('Date',day(2));await f.save();
    assert.equal(f.calls.length,1);assert.equal(f.records.length,1);assert.equal(f.input('Title').value,'Changed legacy draft');
    assert.match(f.text(),/previous save.*not confirmed/i);
    f.set('Title','Original title');f.set('Date',day(1));await f.save();
    assert.equal(f.calls.length,2);assert.deepEqual(f.calls[1],f.calls[0]);assert.equal(f.records.length,1);
    assert.equal(f.input('Title'),undefined,'legacy success returns to the existing folder');
  }finally{await f.dispose();}
});

test('uncertain arrival creation cannot duplicate a rule on an unchanged retry',async()=>{
  const f=await fixture('arrival');
  try{
    f.outcomes.push({commit:true,error:{message:'Fixture acknowledgement lost'}});await f.save();
    assert.equal(f.records.length,1);assert.equal(f.calls[0].name,'akatsuki_broadcast_rule_add');
    assert.equal(f.calls[0].args.p_request_id,undefined);
    await f.save();assert.equal(f.calls.length,1,'arrival RPC has no idempotency key');assert.equal(f.records.length,1);
    assert.equal(f.input('Title').value,'Original title');assert.match(f.text(),/close.*refresh/i);assert.equal(f.saved,0);
  }finally{await f.dispose();}
});

test('a first definite transactional rejection permits correction with the existing request key',async()=>{
  for(const code of ['P0001','AK102','22007','23514','42501','40001','40P01']){
    const f=await fixture('conditioned');
    try{
      f.outcomes.push({commit:false,error:{code,message:'Fixture rejected input'}});await f.save();assert.equal(f.records.length,0);
      f.set('Title','Corrected title');f.set('Date',day(2));await f.save();
      assert.equal(f.calls.length,2,code);assert.equal(f.records.length,1,code);
      assert.equal(f.calls[0].args.p_request_id,f.calls[1].args.p_request_id);
      assert.equal(f.records[0].args.p_title,'Corrected title');assert.match(f.text(),/Reminder saved/);
    }finally{await f.dispose();}
  }
});

test('unknown, connection and completion-unknown errors do not release an uncertain payload',async()=>{
  for(const outcome of [
    {error:{code:'CUSTOM',message:'Unknown server code'}},
    {error:{code:'08006',message:'Connection failure'}},
    {error:{code:'40003',message:'Completion unknown'}},
    {error:Object.assign(Error('Thrown transport failure'),{code:'P0001'}),throw:true}
  ]){
    const f=await fixture('conditioned');
    try{
      f.outcomes.push({commit:true,...outcome});await f.save();f.set('Title','Must remain a draft');await f.save();
      assert.equal(f.calls.length,1,outcome.error.code);assert.equal(f.records.length,1);assert.equal(f.saved,0);
      assert.equal(f.input('Title').value,'Must remain a draft');assert.match(f.text(),/previous save.*not confirmed/i);
    }finally{await f.dispose();}
  }
});

test('a later definite rejection cannot resolve an earlier uncertain commit',async()=>{
  for(const code of ['P0001','42501']){
    const f=await fixture('conditioned');
    try{
      f.outcomes.push({commit:true,error:{message:'Fixture acknowledgement lost'}},{commit:false,error:{code,message:'Fixture retry rejected'}});
      await f.save();await f.save();assert.equal(f.calls.length,2);assert.equal(f.records.length,1);
      f.set('Title','Changed after retry rejection');await f.save();
      assert.equal(f.calls.length,2);assert.equal(f.records.length,1);assert.equal(f.saved,0);
      assert.match(f.text(),/previous save.*not confirmed/i);
      f.set('Title','Original title');await f.save();assert.equal(f.calls.length,3);assert.equal(f.records.length,1);
      assert.deepEqual(f.calls[2],f.calls[0]);assert.match(f.text(),/Reminder saved/);
    }finally{await f.dispose();}
  }
});

test('offline and client validation rejection leave an undispatched draft editable after reconnection',async()=>{
  for(const mode of ['timed','source']){
    const f=await fixture(mode);
    try{
      f.set('Title','');await f.save();assert.equal(f.calls.length,0);
      f.set('Title','Offline draft');f.offline(true);await f.save();assert.equal(f.calls.length,0);assert.match(f.text(),/Offline/);
      f.set('Title','Reconnected draft');f.set('Date',day(2));f.set('When','window');f.offline(false);await f.save();
      assert.equal(f.calls.length,1);assert.equal(f.records.length,1);assert.equal(f.records[0].args.p_title,'Reconnected draft');
      assert.equal(f.records[0].name,mode==='source'?'akatsuki_app_task_save':'akatsuki_conditioned_save');assert.match(f.text(),/Reminder saved/);
    }finally{await f.dispose();}
  }
});
