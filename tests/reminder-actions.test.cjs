// UX3: opt-in Akatsuki editor and guarded direct actions. Synthetic data only.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const OWNER='fixture-owner-a',OTHER='fixture-owner-b',NOW='2090-01-01T12:00:00.000Z',NEXT='2090-01-02T12:00:00.000Z';
const settle=()=>new Promise(r=>setTimeout(r,30));
async function fixture(){
  const {Window}=await import('happy-dom');
  const win=new Window({url:'https://fixture.test/'});
  let active=true,offline=false,failed=false,hold=null,condition=null,rule=null;
  Object.defineProperty(win.navigator,'onLine',{configurable:true,get:()=>!offline});
  const task={id:'task-1',user_id:OWNER,source_app:'wf',source_task_id:'["board","week","item"]',display_title:'Weekly review',status:'scheduled',occurrence_id:'occ-1'};
  const occurrence={id:'occ-1',user_id:OWNER,task_id:task.id,title:'Weekly review',body:'Preserve this',category:'daily',state:'scheduled',due_at:NOW,show_at:NOW,repeat_days:7,timezone:'Asia/Tokyo',rule_id:null,updated_at:NOW};
  const seed={id:occurrence.id,taskId:task.id,source:task.source_app,sourceTaskId:task.source_task_id,sourceName:'Weekly Focus',status:task.status,title:occurrence.title,body:occurrence.body,category:occurrence.category,showAt:NOW,dueAt:NOW,repeatDays:7};
  const calls=[],reads=[];let saved=0;
  const rows=table=>table==='akatsuki_task_status'?[task]:table==='akatsuki_broadcasts'?[occurrence]:table==='akatsuki_task_conditions'?(condition?[condition]:[]):table==='akatsuki_broadcast_rules'?(rule?[rule]:[]):[];
  const sb={from(table){
    const filters=[];let signal;
    const q={select(){return q},eq(k,v){filters.push([k,v]);return q},is(){return q},not(){return q},order(){return q},abortSignal(s){signal=s;return q},
      maybeSingle(){return query(true)},then(a,b){return query(false).then(a,b)}};
    async function query(single){
      reads.push({table,filters:[...filters]});
      if(hold&&table==='akatsuki_task_status')await hold;
      if(signal?.aborted)return {error:{message:'cancelled'}};
      const list=rows(table).filter(row=>filters.every(([k,v])=>row[k]===v));
      return {data:structuredClone(single?(list[0]||null):list),error:null};
    }
    return q;
  },async rpc(name,args){
    calls.push({name,args:JSON.parse(JSON.stringify(args))});
    if(failed)return {error:{message:'Fixture write failure'}};
    if(name==='akatsuki_broadcast_manage'&&args.p_action==='delete')occurrence.state='cancelled';
    if(name==='akatsuki_broadcast_rule_cancel')rule.state='cancelled';
    if(name==='akatsuki_broadcast_manage'&&args.p_action==='edit'){occurrence.title=args.p_title;occurrence.due_at=args.p_due_at;occurrence.show_at=args.p_due_at;occurrence.updated_at=NEXT;}
    return {data:null,error:null};
  }};
  win.eval(fs.readFileSync('js/akatsuki-broadcast-panel.js','utf8'));
  const panel=win.AkatsukiBroadcastPanel(sb,{app:'akatsuki',owner:OWNER,hideLauncher:true,reminderWorkspace:true,isCurrent:()=>active,onSaved:()=>saved++}).mount(false);
  const root=()=>win.document.querySelector('[data-akatsuki-broadcast-panel]')?.shadowRoot;
  const button=label=>[...(root()?.querySelectorAll('button')||[])].find(b=>b.textContent===label);
  const input=label=>[...(root()?.querySelectorAll('label')||[])].find(l=>l.firstChild?.textContent===label)?.querySelector('input,textarea,select');
  const message=()=>root()?.textContent||'';
  async function open(action,selected=seed){await panel.openWorkspaceReminder(selected,action);await settle();}
  async function dispose(){panel.unmount();await win.happyDOM.abort();}
  return {win,panel,task,occurrence,seed,calls,reads,button,input,message,open,dispose,get saved(){return saved},
    offline(v){offline=v},fail(v){failed=v},retire(){active=false},hold(p){hold=p},setCondition(c){condition=c},setRule(r){rule=r}};
}
test('UX3 compact direct edit retains linked identity, exact occurrence, draft and explicit retry',async()=>{
  const f=await fixture();
  try{
    await f.open('edit');
    assert.match(f.message(),/Edit reminder/);assert.match(f.message(),/Weekly Focus/);
    assert.equal(f.input('Title').value,'Weekly review');assert.equal(f.input('Repeat').value,'7');
    assert.equal(f.calls.length,0);
    assert.ok(f.reads.every(r=>r.filters.some(([k,v])=>k==='user_id'&&v===OWNER)));
    assert.equal(f.reads.filter(r=>r.table==='akatsuki_broadcasts').length,1,'no broad schedule lookup');
    const save=f.button('Save reminder');assert.ok(save);
    f.input('Title').value='Updated weekly review';
    f.offline(true);save.click();await settle();assert.equal(f.calls.length,0);assert.match(f.message(),/Offline/);
    f.offline(false);f.fail(true);save.click();await settle();assert.equal(f.calls.length,1);assert.match(f.message(),/Fixture write failure/);
    assert.equal(f.input('Title').value,'Updated weekly review');
    f.fail(false);save.click();save.click();await settle();assert.equal(f.calls.length,2);
    const rpc=f.calls.at(-1);
    assert.equal(rpc.name,'akatsuki_broadcast_manage');assert.equal(rpc.args.p_action,'edit');
    assert.equal(rpc.args.p_id,f.occurrence.id);assert.equal(rpc.args.p_repeat_days,7);
    assert.equal(f.task.source_task_id,f.seed.sourceTaskId);assert.equal(f.saved,1);assert.match(f.message(),/Reminder saved/);
    save.click();await settle();assert.equal(f.calls.length,2);
  }finally{await f.dispose();}
});
test('UX3 stale and foreign direct targets fail closed before writes',async()=>{
  for(const kind of ['foreign','changed','completed','retired']){
    const f=await fixture();
    try{
      if(kind==='foreign')f.occurrence.user_id=OTHER;
      if(kind==='completed')f.seed.status='completed';
      if(kind==='retired'){
        let release;f.hold(new Promise(r=>release=r));const pending=f.open('edit');
        await settle();f.retire();f.panel.unmount();release();await pending;
        assert.equal(f.button('Save reminder'),undefined);
      }else{
        await f.open('edit');
        if(kind==='changed'){
          const save=f.button('Save reminder');assert.ok(save);f.occurrence.updated_at=NEXT;save.click();await settle();assert.match(f.message(),/changed or is unavailable/);
        }else assert.equal(f.button('Save reminder'),undefined);
      }
      assert.equal(f.calls.length,0);
    }finally{await f.dispose();}
  }
});
test('UX3 cancellation targets exact occurrence, requires confirmation and verifies cancellation',async()=>{
  const f=await fixture();
  try{
    await f.open('cancel');assert.equal(f.calls.length,0);assert.match(f.message(),/Completed history/);
    const confirm=f.button('Confirm cancellation');assert.ok(confirm);
    confirm.click();confirm.click();await settle();assert.equal(f.calls.length,1);
    assert.deepEqual(f.calls[0],{name:'akatsuki_broadcast_manage',args:{p_id:'occ-1',p_action:'delete'}});
    assert.equal(f.occurrence.state,'cancelled');assert.match(f.message(),/Reminder cancelled/);assert.equal(f.saved,1);
    confirm.click();assert.equal(f.calls.length,1);
  }finally{await f.dispose();}
});
test('UX3 waiting arrival resolves the current rule, never a historical occurrence',async()=>{
  const f=await fixture();
  try{
    f.task.status='waiting_for_arrival';f.task.occurrence_id='historical-occurrence';
    f.seed.status='waiting_for_arrival';f.seed.id=f.task.id;
    const rule={id:'arrival-rule',user_id:OWNER,task_id:f.task.id,title:'Arrival pickup',body:'',place_id:'home',area_id:null,mode:'once',state:'active',updated_at:NOW};
    f.setRule(rule);
    await f.open('reschedule');assert.equal(f.button('Save reminder'),undefined);
    await f.open('cancel');assert.match(f.message(),/Arrival pickup/);assert.equal(f.calls.length,0);
    assert.equal(f.reads.filter(r=>r.table==='akatsuki_broadcasts').length,0);
    f.button('Confirm cancellation').click();await settle();
    assert.deepEqual(f.calls,[{name:'akatsuki_broadcast_rule_cancel',args:{p_id:'arrival-rule'}}]);
    assert.equal(rule.state,'cancelled');assert.match(f.message(),/Reminder cancelled/);
  }finally{await f.dispose();}
});
