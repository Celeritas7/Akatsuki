// npm install --no-save happy-dom@20.8.4
// node tests/broadcast-dom.test.mjs
const {Window} = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom');
import fs from 'node:fs';
import assert from 'node:assert/strict';
const window=new Window({url:'https://test.local'});const document=window.document;
let rows=[['1','Soap','shopping'],['2','Coffee','shopping'],['3','Room','cleaning'],['4','Legacy',undefined]].map(([id,title,category])=>({id,title,category,due_at:new Date(Date.now()-1000).toISOString(),show_at:new Date(Date.now()-1000).toISOString(),state:'scheduled'}));
let fail=false;let sourceStatus=null;let saveGate=null;const calls=[];
const arrivals=[{id:'arrival1',title:'Wash clothes',body:'Laundry details',place_id:'home',mode:'daily_first',state:'active'}];
const places=[{id:'home',label:'Home',lat:35,lng:139},{id:'office',label:'Office',lat:36,lng:139}];
const sb={from(table){const filters=[];const q={async maybeSingle(){return {data:table==='akatsuki_task_status'?sourceStatus:table==='akatsuki_broadcasts'?rows.find(r=>filters.every(f=>f(r)))||null:null,error:fail?{message:'test failure'}:null}},select(){return q},eq(k,v){filters.push(r=>r[k]===v);return q},in(k,v){filters.push(r=>v.includes(r[k]));return q},neq(k,v){filters.push(r=>r[k]!==v);return q},lte(){return q},order(){return q},limit(){return q},is(){return q},not(){return q},then(resolve){resolve({data:table==='akatsuki_broadcasts'?rows.filter(r=>filters.every(f=>f(r))):table==='akatsuki_broadcast_rules'?arrivals:table==='akatsuki_places'?places:[]})}};return q},async rpc(name,args){calls.push({name,args});if(fail)return {error:{message:'test failure'}};if(name==='akatsuki_app_task_save'){if(saveGate)await saveGate;return {data:'source-occurrence',error:null};}if(name==='akatsuki_broadcast_feed')return {data:rows.filter(r=>r.state==='scheduled'),error:null};if(name==='akatsuki_broadcast_shown'||name==='akatsuki_reminder_settings_set')return {error:null};if(name==='akatsuki_broadcast_manage'){const r=rows.find(r=>r.id===args.p_id);if(args.p_action==='pause')r.state='paused';if(args.p_action==='resume')r.state='scheduled';if(args.p_action==='delete')r.state='cancelled';if(args.p_action==='edit')Object.assign(r,{title:args.p_title,repeat_days:args.p_repeat_days});}else if(name==='akatsuki_broadcast_create'){rows.push({id:'new',title:args.p_title,category:args.p_category,repeat_days:args.p_repeat_days,due_at:args.p_due_at,show_at:args.p_due_at,state:'scheduled'});}else rows=rows.filter(r=>r.id!==args.p_id);return {error:null}}};
const settle=()=>new Promise(resolve=>setTimeout(resolve,50));
window.eval(fs.readFileSync('js/akatsuki-broadcast.js','utf8'));
const broadcast=window.AkatsukiBroadcast(sb,'test');broadcast.start(3600000);await settle();
const root=document.querySelector('[data-akatsuki-broadcast]').shadowRoot;
const tasks=()=>[...root.querySelectorAll('.task')];
const task=title=>tasks().find(t=>t.querySelector('h2').textContent===title);
const button=(target,label)=>[...target.querySelectorAll('button')].find(b=>b.textContent===label);
assert.equal(tasks().length,4);assert(root.textContent.includes('Shopping · 2'));
button(task('Soap'),'Done').click();await settle();assert.equal(tasks().length,3);assert(root.textContent.includes('Shopping · 1'));
fail=true;button(task('Coffee'),'Done').click();await settle();assert.equal(tasks().length,3);assert(task('Coffee').textContent.includes('test failure'));
fail=false;task('Room').querySelector('input').value='2090-01-01T09:00';button(task('Room'),'Schedule for…').click();await settle();assert.equal(tasks().length,2);
button(task('Coffee'),'Skip…').click();assert(button(task('Coffee'),'Do later'));button(task('Coffee'),'Skip this occurrence').click();await settle();assert.equal(tasks().length,1);assert(task('Legacy'));
assert(calls.some(c=>c.name==='akatsuki_broadcast_shown'));button(task('Legacy'),'Snooze').click();await settle();assert(calls.some(c=>c.name==='akatsuki_broadcast_snooze_default' && c.args.p_expected_show_at));broadcast.stop();
window.eval(fs.readFileSync('js/akatsuki-broadcast-panel.js','utf8'));
const panel=window.AkatsukiBroadcastPanel(sb).mount();panel.open();await settle();
const panelRoot=document.querySelector('[data-akatsuki-broadcast-panel]').shadowRoot;
const input=label=>[...panelRoot.querySelectorAll('label')].find(l=>l.firstChild.textContent===label)?.querySelector('input,select');
assert.equal(panelRoot.querySelectorAll('button.folder').length,6);assert(panelRoot.textContent.includes('Activity history'));input('Default snooze (minutes)').value='90';button(panelRoot,'Save snooze setting').click();await settle();assert(calls.some(c=>c.name==='akatsuki_reminder_settings_set'&&c.args.p_minutes===90));
assert.equal(input('Title'),undefined);
panelRoot.querySelector('[data-category=expenses]').click();await settle();
button(panelRoot,'+ Add rule').click();await settle();
assert.equal(input('Repeat').value,'1');
assert.equal(window.getComputedStyle(input('Every how many days?').parentElement).display,'none');
input('Title').value='Receipt review';input('Repeat').value='custom';input('Repeat').dispatchEvent(new window.Event('change'));input('Every how many days?').value='14';
assert.notEqual(window.getComputedStyle(input('Every how many days?').parentElement).display,'none');
button(panelRoot,'Add rule').click();await settle();
const create=calls.find(c=>c.name==='akatsuki_broadcast_create');assert(create);assert.equal(create.args.p_category,'expenses');assert.equal(create.args.p_repeat_days,14);assert(create.args.p_request_id);
assert(panelRoot.textContent.includes('Receipt review'));assert(!panelRoot.textContent.includes('Legacy'));
button(panelRoot,'Pause').click();await settle();assert(button(panelRoot,'Resume'));
button(panelRoot,'Resume').click();await settle();assert(button(panelRoot,'Pause'));
button(panelRoot,'Edit').click();await settle();assert.equal(input('Title').value,'Receipt review');
input('Title').value='Weekly receipts';button(panelRoot,'Save changes').click();await settle();assert(panelRoot.textContent.includes('Weekly receipts'));
fail=true;button(panelRoot,'Pause').click();await settle();assert(panelRoot.textContent.includes('test failure'));fail=false;
window.confirm=()=>true;button(panelRoot,'Delete').click();await settle();assert.equal(rows.find(r=>r.id==='new').state,'cancelled');assert(!button(panelRoot,'Edit'));
button(panelRoot,'← All folders').click();await settle();panelRoot.querySelector('[data-category=shopping]').click();await settle();button(panelRoot,'+ Add task').click();await settle();assert.equal(input('Repeat').value,'0');assert.equal(window.getComputedStyle(input('Every how many days?').parentElement).display,'none');
assert(calls.some(c=>c.name==='akatsuki_broadcast_reschedule'));assert(calls.some(c=>c.name==='akatsuki_broadcast_skip'));
panel.close();panel.open();await settle();panelRoot.querySelector('[data-category=general]').click();await settle();
const arrivalItem=[...panelRoot.querySelectorAll('.item')].find(n=>n.textContent.includes('Wash clothes'));
button(arrivalItem,'Edit').click();await settle();assert.equal(input('Title').value,'Wash clothes');assert.equal(input('Place').value,'p:home');assert.equal(input('When').value,'arrive');
input('Title').value='Wash towels';input('Place').value='p:office';
const arrivalRepeat=[...panelRoot.querySelectorAll('label')].find(l=>l.firstChild.textContent==='Arrival frequency' && l.querySelector('option[value=once]')).querySelector('select');arrivalRepeat.value='once';
fail=true;button(panelRoot,'Save changes').click();await settle();assert(panelRoot.textContent.includes('test failure'));assert(!button(panelRoot,'Save changes').disabled);
fail=false;button(panelRoot,'Save changes').click();await settle();const edited=calls.filter(c=>c.name==='akatsuki_broadcast_rule_edit').at(-1);assert.equal(edited.args.p_id,'arrival1');assert.equal(edited.args.p_place_id,'office');assert.equal(edited.args.p_title,'Wash towels');assert.equal(edited.args.p_mode,'once');assert.equal(edited.args.p_body,'Laundry details');
const arrivalAgain=[...panelRoot.querySelectorAll('.item')].find(n=>n.textContent.includes('Wash clothes'));button(arrivalAgain,'Edit').click();await settle();
assert.equal(input('When').disabled,false);input('When').value='time';input('When').dispatchEvent(new window.Event('change'));assert.notEqual(window.getComputedStyle(input('Date').parentElement.parentElement.parentElement).display,'none');assert.equal(window.getComputedStyle(input('Place').parentElement).display,'none');
input('Repeat').value='custom';input('Repeat').dispatchEvent(new window.Event('change'));input('Every how many days?').value='14';
fail=true;button(panelRoot,'Save changes').click();await settle();assert(button(panelRoot,'Save changes'));assert(panelRoot.textContent.includes('test failure'));
fail=false;button(panelRoot,'Save changes').click();await settle();const converted=calls.filter(c=>c.name==='akatsuki_broadcast_rule_to_time').at(-1);assert.equal(converted.args.p_id,'arrival1');assert.equal(converted.args.p_repeat_days,14);assert(converted.args.p_due_at);
// Phase 3: create and validate combined place/window rules.
panel.close();panel.open();await settle();panelRoot.querySelector('[data-category=shopping]').click();await settle();button(panelRoot,'+ Add task').click();await settle();
// Phase 4: mobile date shortcuts preserve time and summarize the actual schedule.
assert.equal(input('Date').type,'date');assert.equal(input('Time').type,'time');
input('Time').value='09:30';input('Time').dispatchEvent(new window.Event('input'));
button(panelRoot,'Tomorrow').click();const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);
const localDay=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
assert.equal(input('Date').value,localDay(tomorrow));assert.equal(input('Time').value,'09:30');
button(panelRoot,'In 1 hour').click();assert(Math.abs(new Date(input('Date').value+'T'+input('Time').value).getTime()-Date.now()-3600000)<61000);
input('Date').value='';input('Date').dispatchEvent(new window.Event('input'));input('Title').value='Validation';button(panelRoot,'Add task').click();await settle();assert(panelRoot.textContent.includes('Choose a date and time.'));
button(panelRoot,'Tomorrow').click();
input('Title').value='Buy soap near home';input('When').value='presence';input('When').dispatchEvent(new window.Event('change'));
assert.equal(input('Window starts').parentElement.hidden,false);assert.equal(input('Place').parentElement.style.display,'');
button(panelRoot,'Weekends').click();assert.equal([...panelRoot.querySelectorAll('fieldset input:checked')].map(d=>d.value).join(','),'6,7');assert(panelRoot.querySelector('.schedule-summary').textContent.includes('Being there before'));
input('Window starts').value='22:00';input('Window ends').value='02:00';input('Window ends').dispatchEvent(new window.Event('input'));assert(panelRoot.querySelector('.schedule-summary').textContent.includes('following day'));
input('Window starts').value='18:00';input('Window ends').value='18:00';button(panelRoot,'Add task').click();await settle();assert(panelRoot.textContent.includes('different start/end'));
input('Window ends').value='22:00';input('Place').value='p:home';
const days=[...panelRoot.querySelectorAll('fieldset input')];days.forEach(d=>d.checked=d.value==='5');
button(panelRoot,'Add task').click();await settle();let combined=calls.filter(c=>c.name==='akatsuki_conditioned_save').at(-1);assert(combined);assert.equal(combined.args.p_conditions.mode,'presence');assert.equal(combined.args.p_conditions.place_id,'home');assert.equal(combined.args.p_conditions.weekdays.join(','),'5');assert.equal(combined.args.p_conditions.window_end,'22:00');
// The overlay expires cached eligibility even while a feed refresh fails.
rows=[{id:'expiring',title:'Only in window',state:'scheduled',show_at:new Date(Date.now()-1000).toISOString(),condition_valid_until:new Date(Date.now()+200).toISOString()}];
fail=false;broadcast.start(3600000);await settle();assert(document.querySelector('[data-akatsuki-broadcast]').shadowRoot.textContent.includes('Only in window'));fail=true;await new Promise(resolve=>setTimeout(resolve,350));assert.equal(document.querySelector('[data-akatsuki-broadcast]')?.shadowRoot.querySelectorAll('.task').length||0,0);broadcast.stop();fail=false;
// Phase 5: native source identity, status and guarded edits use the atomic RPC.
panel.close();await panel.openTask({sourceTaskId:'product:soap',title:'Check soap',type:'check',category:'shopping',url:'https://example.com/soap'});await settle();
assert(!button(panelRoot,'← Back to folder'));assert(panelRoot.textContent.includes('Not scheduled'));assert(!input('When').querySelector('option[value=arrive]'));
button(panelRoot,'Add task').click();await settle();const linked=calls.filter(c=>c.name==='akatsuki_app_task_save').at(-1);assert.equal(linked.args.p_source_task_id,'product:soap');assert.equal(linked.args.p_expected_id,null);assert.equal(linked.args.p_source_url,'https://example.com/soap');
rows=[{id:'linked',task_id:'task-linked',title:'Check soap',state:'scheduled',category:'shopping',due_at:new Date(Date.now()+3600000).toISOString(),show_at:new Date(Date.now()+3600000).toISOString(),repeat_days:0}];sourceStatus={id:'task-linked',occurrence_id:'linked',status:'snoozed',last_result:'skipped'};
await panel.openTask({sourceTaskId:'product:soap',title:'Check soap',category:'shopping'});await settle();assert(panelRoot.textContent.includes('snoozed'));assert(panelRoot.textContent.includes('Last result: skipped'));button(panelRoot,'Save changes').click();await settle();assert.equal(calls.filter(c=>c.name==='akatsuki_app_task_save').at(-1).args.p_expected_id,'linked');
fail=true;await panel.openTask({sourceTaskId:'bad',title:'Offline'});await settle();assert(panelRoot.textContent.includes('test failure'));assert(!button(panelRoot,'Add task'));fail=false;panel.close();
// Weekly Focus compact source editor: shortcuts, exact scoped save, failure/retry and confirmation.
panel.unmount();sourceStatus=null;rows=[];let savedCount=0;
// A mirror or an older Weekly Focus build uses the same source app and must
// retain the original integration contract until its host opts in.
const legacyWF=window.AkatsukiBroadcastPanel(sb,{app:'wf',hideLauncher:true}).mount();
await legacyWF.openTask({sourceTaskId:'["board","entry","legacy"]',title:'Legacy WF source',type:'do'});await settle();
const legacyRoot=document.querySelector('[data-akatsuki-broadcast-panel]').shadowRoot;
assert(button(legacyRoot,'Add task'));assert(!button(legacyRoot,'Save reminder'));assert(legacyRoot.textContent.includes('From wf · Not scheduled'));
button(legacyRoot,'Add task').click();await settle();assert(!legacyRoot.querySelector('.sheet'));legacyWF.unmount();
const wf=window.AkatsukiBroadcastPanel(sb,{app:'wf',hideLauncher:true,compactReminderEditor:true,onSaved:()=>savedCount++}).mount();
await wf.openTask({sourceTaskId:'["board","entry","check"]',title:'Weekly focus test',type:'do'});await settle();
assert(panelRoot!==document.querySelector('[data-akatsuki-broadcast-panel]').shadowRoot);
const wr=document.querySelector('[data-akatsuki-broadcast-panel]').shadowRoot;
const wi=label=>[...wr.querySelectorAll('label')].find(l=>l.firstChild.textContent===label)?.querySelector('input,select');
assert(wr.textContent.includes('Set reminder'));assert(wr.textContent.includes('Weekly Focus · Not scheduled'));assert(!wr.textContent.includes('purchase or expense'));assert.equal(wr.querySelector('.editor-options').open,false);
for(const [label,minutes] of [['In 5 min',5],['In 10 min',10],['In 30 min',30],['In 1 hour',60],['In 3 hours',180]]) {button(wr,label).click();assert(Math.abs(new Date(wi('Date').value+'T'+wi('Time').value).getTime()-Date.now()-minutes*60000)<61000);}
const save=button(wr,'Save reminder');assert(save);fail=true;save.click();await settle();assert(wr.textContent.includes('test failure'));assert.equal(save.disabled,false);assert.equal(savedCount,0);assert.equal(wi('Title').value,'Weekly focus test');
const first=calls.filter(c=>c.name==='akatsuki_app_task_save').at(-1);fail=false;let release;saveGate=new Promise(r=>release=r);save.click();await settle();assert.equal(save.textContent,'Saving…');assert.equal(save.disabled,true);assert.equal(button(wr,'Close').disabled,true);assert(wr.textContent.includes('Saving reminder…'));assert.equal(savedCount,0);save.click();
release();await settle();saveGate=null;const last=calls.filter(c=>c.name==='akatsuki_app_task_save').at(-1);assert.equal(last.args.p_request_id,first.args.p_request_id);assert.equal(last.args.p_source_app,'wf');assert.equal(last.args.p_source_task_id,'["board","entry","check"]');assert.equal(savedCount,1);assert(wr.textContent.includes('Reminder saved'));assert(wr.textContent.includes('Your checklist completion is unchanged.'));const writes=calls.length;save.click();assert.equal(calls.length,writes);button(wr,'Close').click();wf.unmount();

// UX2: settings has its own entry point and never loads the reminder browser.
// The broadcast hash must not start the legacy list before this explicit mode.
const settingsWindow=new Window({url:'https://settings.test/#broadcast'});
let settingsActive=true,settingsFail=false,settingsForeign=false,pushFail=false,settingsReadGate=null,settingsSaveGate=null,permissionGate=null;
const settingsReads=[],settingsWrites=[];let permissions=0,subscriptions=0;
Object.defineProperty(settingsWindow.navigator,'serviceWorker',{configurable:true,value:{getRegistration:async()=>({pushManager:{
  getSubscription:async()=>null,subscribe:async()=>{subscriptions++;return {toJSON:()=>({endpoint:'https://push.test',keys:{p256dh:'fixture',auth:'fixture'}})};}
}})}});
settingsWindow.PushManager=class {};
Object.defineProperty(settingsWindow,'Notification',{configurable:true,value:{permission:'default',requestPermission:async()=>{permissions++;if(permissionGate)await permissionGate;return 'granted';}}});
const settingsClient={
  from(table){
    const filters=[];const q={select(){return q;},eq(k,v){filters.push([k,v]);return q;},limit(){return q;},order(){return q;},
      async then(resolve,reject){
        settingsReads.push({table,filters});
        if(table==='akatsuki_reminder_settings'&&settingsReadGate)await settingsReadGate;
        return Promise.resolve(table==='akatsuki_reminder_settings'
          ?{data:settingsFail?null:[{user_id:settingsForeign?'foreign-owner':'settings-owner',default_snooze_minutes:75}],error:settingsFail?{message:'unavailable'}:null}
          :{data:pushFail?null:[],error:pushFail?{message:'unavailable'}:null}).then(resolve,reject);
      }
    };return q;
  },
  async rpc(name,args){settingsWrites.push({name,args});if(settingsSaveGate)await settingsSaveGate;return {data:name==='akatsuki_vapid_public'?'AQID':null,error:null};},
  functions:{invoke:async(name,args)=>{settingsWrites.push({name,args});return {data:{delivered:0,devices:0},error:null};}}
};
settingsWindow.eval(fs.readFileSync('js/akatsuki-broadcast-panel.js','utf8'));
const settingsPanel=settingsWindow.AkatsukiBroadcastPanel(settingsClient,{owner:'settings-owner',hideLauncher:true,isCurrent:()=>settingsActive});
settingsPanel.openSettings();await settle();
const settingsRoot=settingsWindow.document.querySelector('[data-akatsuki-broadcast-panel]').shadowRoot;
const settingInput=()=>settingsRoot.querySelector('input[type=number]');
assert.equal(settingInput().value,'75');
assert.deepEqual(settingsReads.map(r=>r.table),['akatsuki_reminder_settings','akatsuki_push_subscriptions']);
assert(settingsReads.every(r=>r.filters.some(([k,v])=>k==='user_id'&&v==='settings-owner')));
assert.equal(settingsWrites.length,0);assert.equal(permissions,0);assert.equal(subscriptions,0);
assert.equal(settingsRoot.querySelectorAll('.folder, .task-folder, textarea').length,0);
assert(!settingsRoot.textContent.includes('Activity history'));assert(!settingsRoot.textContent.includes('Broadcasts'));
settingInput().value='90';let releaseSetting;
settingsSaveGate=new Promise(resolve=>releaseSetting=resolve);
const saveSetting=button(settingsRoot,'Save snooze setting');saveSetting.click();await settle();saveSetting.click();
assert.equal(settingsWrites.length,1);assert.deepEqual(JSON.parse(JSON.stringify(settingsWrites[0])),{name:'akatsuki_reminder_settings_set',args:{p_minutes:90}});
assert.equal(saveSetting.disabled,true);assert.equal(button(settingsRoot,'Close').disabled,true);
const readCount=settingsReads.length;settingsPanel.openSettings();assert.equal(settingsReads.length,readCount);assert.equal(settingInput().value,'90');
releaseSetting();await settle();settingsSaveGate=null;
assert(settingsRoot.textContent.includes('Saved for all connected apps.'));assert.equal(saveSetting.disabled,false);
settingsPanel.close();const writeCount=settingsWrites.length;saveSetting.click();await settle();assert.equal(settingsWrites.length,writeCount,'closed settings handler cannot write');

settingsFail=true;settingsPanel.openSettings();await settle();
assert(settingsRoot.textContent.includes('Reminder settings unavailable'));assert.equal(settingInput(),null);
assert(!button(settingsRoot,'Save snooze setting'));assert(button(settingsRoot,'Retry settings'));
settingsFail=false;button(settingsRoot,'Retry settings').click();await settle();assert.equal(settingInput().value,'75');
assert.equal(settingsWrites.length,writeCount);assert.equal(permissions,0);
settingsPanel.close();settingsForeign=true;settingsPanel.openSettings();await settle();
assert.equal(settingInput(),null);assert(settingsRoot.textContent.includes('Reminder settings unavailable'));
settingsForeign=false;pushFail=true;button(settingsRoot,'Retry settings').click();await settle();
assert(button(settingsRoot,'Retry notifications'));assert(!button(settingsRoot,'Turn on for this device'));
pushFail=false;button(settingsRoot,'Retry notifications').click();await settle();
assert(button(settingsRoot,'Turn on for this device'));assert.equal(settingsWrites.length,writeCount);assert.equal(permissions,0);

// Explicit permission choice is still required; a closed render must not go
// on to subscribe or write after the permission prompt eventually resolves.
let releasePermission;permissionGate=new Promise(resolve=>releasePermission=resolve);
button(settingsRoot,'Turn on for this device').click();await settle();assert.equal(permissions,1);
settingsPanel.close();releasePermission();await settle();permissionGate=null;
assert.equal(settingsWrites.length,writeCount);assert.equal(subscriptions,0);

// A replacement account retires delayed reads and settings acknowledgements.
let releaseRead;settingsReadGate=new Promise(resolve=>releaseRead=resolve);
settingsPanel.openSettings();await settle();settingsActive=false;settingsPanel.unmount();releaseRead();await settle();settingsReadGate=null;
assert.equal(settingsWindow.document.querySelector('[data-akatsuki-broadcast-panel]'),null);assert.equal(settingsWrites.length,writeCount);
settingsActive=true;settingsPanel.openSettings();await settle();
const newerRoot=settingsWindow.document.querySelector('[data-akatsuki-broadcast-panel]').shadowRoot;
settingsSaveGate=new Promise(resolve=>releaseSetting=resolve);
button(newerRoot,'Save snooze setting').click();await settle();settingsActive=false;settingsPanel.unmount();
releaseSetting();await settle();settingsSaveGate=null;
assert(!newerRoot.textContent.includes('Saved for all connected apps.'));assert.equal(settingsWindow.document.querySelector('[data-akatsuki-broadcast-panel]'),null);
await settingsWindow.happyDOM.abort();
console.log('PASS DOM tests: grouped rendering, legacy rows, individual completion, failed saves, reschedule, skip, custom recurring creation, folder navigation, editing, pause/resume/delete');
await window.happyDOM.abort();
