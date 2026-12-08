/* akatsuki-broadcast-panel.js — add / list / cancel broadcasts, and switch phone push on.  R054 · Oct 28
 *   R062 · Nov 4: "When I arrive" — a rule fires a broadcast on arrival at a saved place (Home, Office…),
 *   on the first arrival of each day or on the next arrival only.
 *   R062b · Nov 4: places are grouped into country hubs (from their coordinates); the picker shows the chosen
 *   hub only.  The choice is remembered on this device.  Rules in every hub stay active.
 *   R063 · Nov 4: each hub lists "My places" and "Areas" (akatsuki_areas — Cost's areas, by their country).
 *
 * The hub page's stand-in until Roadmap's own section exists (Roadmap calls the same RPC: akatsuki_broadcast_add).
 *   AkatsukiBroadcastPanel(supabase, { bottom: 84, app: 'akatsuki' }).mount();   // a 📣 button, bottom-right; opens a sheet
 *   app: recorded as the broadcast's created_by (R058); defaults to 'akatsuki'.
 * Push needs this page's service worker (sw.js, scope ./) and, on iPhone, the hub installed to the Home Screen.
 */
(function () {
  if (window.AkatsukiBroadcastPanel) return;
  const CATEGORIES = { general: 'General', shopping: 'Shopping', cleaning: 'Cleaning', files: 'File Tasks', daily: 'Daily Repetition', expenses: 'Expense Review' };
  const CSS = `
    :host { all: initial; }
    [hidden] { display: none !important; }
    .actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }
    .fab { position: fixed; right: 16px; z-index: 2147483000; width: 52px; height: 52px; border-radius: 50%; border: 1px solid #3a2d33;
      background: #07050a; color: #fff; font-size: 22px; cursor: pointer; box-shadow: 0 8px 24px rgba(0,0,0,.45); }
    .sheet { position: fixed; inset: 0; z-index: 2147483001; display: flex; align-items: flex-end; justify-content: center; background: rgba(0,0,0,.55);
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #efe8e0; }
    .box { width: 100%; max-width: 560px; max-height: 92vh; overflow: auto; box-sizing: border-box; background: #0f0b10; border: 1px solid #2a2127;
      border-radius: 18px 18px 0 0; padding: 18px 16px calc(18px + env(safe-area-inset-bottom)); display: flex; flex-direction: column; gap: 14px; }
    /* Batch 6D: the opt-in Akatsuki schedule directory must not move as async
       folder, archive and settings reads append content. Other hosts and the
       compact editor retain their existing sheet layout. */
    .sheet.workspace-schedules { align-items:center; padding:12px; box-sizing:border-box; }
    .workspace-schedules .box { height:min(760px, calc(100vh - 24px)); height:min(760px, calc(100dvh - 24px));
      max-height:100%; min-height:0; overflow-y:auto; overscroll-behavior-y:contain; touch-action:pan-y;
      scrollbar-gutter:stable; border-radius:18px; }
    .workspace-schedules .box > * { flex-shrink:0; }
    .workspace-schedules .head { position:sticky; top:0; z-index:3; background:#0f0b10; padding:4px 0; }
    @media (max-width:767px) {
      .sheet.workspace-schedules { align-items:flex-end; padding:0; }
      .workspace-schedules .box { height:92vh; height:92dvh; max-height:100%; border-radius:18px 18px 0 0; }
    }
    h2 { margin: 0; font-size: 18px; } h3 { margin: 8px 0 0; font-size: 13px; color: #bfb4aa; font-weight: 600; text-transform: uppercase; letter-spacing: .06em; }
    .head { display: flex; align-items: center; gap: 8px; } .head .x { margin-left: auto; }
    label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #bfb4aa; }
    input, textarea, select { font: inherit; font-size: 16px; color: #efe8e0; background: #1a1418; border: 1px solid #3a2d33; border-radius: 10px; padding: 10px 12px; }
    fieldset { display:flex; flex-wrap:wrap; gap:8px; border:1px solid #3a2d33; border-radius:10px; margin:0; padding:10px; }
    fieldset label { flex-direction:row; align-items:center; min-height:44px; padding:0 6px; }
    fieldset input { width:20px; height:20px; accent-color:#c3242b; }
    .date-row { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
    .date-row label { min-width:0; }
    .date-row input { min-width:0; width:100%; box-sizing:border-box; }
    .schedule-summary { padding:14px; border:1px solid #644047; border-radius:12px; background:#21151b; line-height:1.55; font-size:14px; white-space:pre-line; }
    .save-bar { position:sticky; bottom:0; z-index:2; flex-shrink:0; padding:10px 0; background:#0f0b10; border-top:1px solid #3a2d33; }
    .save-bar .msg { margin-top:6px; overflow-wrap:anywhere; }
    button:disabled { opacity:.7; cursor:wait; }
    .quick-times { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; margin:8px 0; }
    .quick-times button { padding:0 6px; }
    .editor-options { border:1px solid #3a2d33; border-radius:10px; padding:12px; }
    .editor-options > summary { cursor:pointer; font-size:14px; font-weight:600; }
    .editor-options > div { display:flex; flex-direction:column; gap:12px; padding-top:12px; }
    .save-bar button { width:100%; min-height:48px; }
    textarea { min-height: 70px; resize: vertical; }
    button { font: inherit; font-size: 15px; font-weight: 600; min-height: 44px; padding: 0 14px; border-radius: 10px; border: 1px solid #3a2d33;
      background: #1d161b; color: #efe8e0; cursor: pointer; }
    button.primary { background: #c3242b; border-color: #c3242b; color: #fff; }
    button.small { min-height: 34px; font-size: 13px; padding: 0 10px; }
    .item { display: flex; gap: 10px; align-items: flex-start; padding: 10px 0; border-top: 1px solid #221a1f; }
    .item .t { flex: 1; min-width: 0; } .item .t b { display: block; overflow-wrap: anywhere; }
    .muted { color: #9d9188; font-size: 12px; } .msg { min-height: 1em; font-size: 13px; color: #e8a0a0; }
    .ok { color: #9be3a9; } .rowb { display: flex; gap: 8px; flex-wrap: wrap; }
    .folders { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .folder { position: relative; min-height: 64px; display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 3px; text-align: left; }
    .folder::before { content: ''; position: absolute; top: -5px; left: 10px; width: 30px; height: 6px; border: 1px solid #3a2d33; border-bottom: 0; border-radius: 5px 5px 0 0; background: #1d161b; }
    .folder[aria-pressed='true'] { background: #c3242b; border-color: #e64a50; color: #fff; }
    .folder[aria-pressed='true']::before { background: #c3242b; border-color: #e64a50; }
    .folder span { font-size: 12px; font-weight: 400; color: #bfb4aa; }
    .folder[aria-pressed='true'] span { color: #fff; }
    details.task-folder { border: 1px solid #2a2127; border-radius: 12px; overflow: hidden; background: #120e12; }
    details.task-folder > summary { cursor: pointer; list-style: none; min-height: 48px; padding: 0 12px; display: flex; align-items: center; justify-content: space-between; gap: 8px; font-weight: 700; }
    details.task-folder > summary::-webkit-details-marker { display: none; }
    details.task-folder > summary::after { content: '+'; color: #bfb4aa; font-size: 20px; }
    details.task-folder[open] > summary::after { content: '−'; }
    .folder-items { padding: 0 12px 8px; }
    .section-stack { display:flex; flex-direction:column; gap:14px; }
    .section-stack:empty { display:none; }
    @media (min-width: 480px) { .folders { grid-template-columns: repeat(3, minmax(0, 1fr)); } }`;

  const pad = (n) => String(n).padStart(2, '0');
  const localInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const fmt = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  // Country hubs, worked out from a place's coordinates (country-sized boxes; HK is checked before the wider ones).
  const HUBS = [
    { id: 'jp', label: '🇯🇵 Japan', box: [24, 46, 122, 154] },
    { id: 'in', label: '🇮🇳 India', box: [6, 37, 68, 98] },
    { id: 'hk', label: '🇭🇰 Hong Kong', box: [22.1, 22.6, 113.8, 114.5] },
  ];
  const hubOf = (p) => { const inBox = (h) => p.lat >= h.box[0] && p.lat <= h.box[1] && p.lng >= h.box[2] && p.lng <= h.box[3];
    const hk = HUBS[2]; if (inBox(hk)) return 'hk'; const h = HUBS.find(inBox); return h ? h.id : 'other'; };
  const HUB_KEY = 'akatsuki.broadcast.hub';
  const hubGet = () => { try { return localStorage.getItem(HUB_KEY); } catch { return null; } };
  const hubSet = (v) => { try { localStorage.setItem(HUB_KEY, v); } catch { /* private mode: not remembered */ } };
  function b64ToBytes(s) { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, c => c.charCodeAt(0)); }

  function AkatsukiBroadcastPanel(supabase, opts = {}) {
    const app = opts.app || 'akatsuki';
    let host = null, root = null, sheet = null;
    let folderId = null, editor = null, renderVersion = 0, sourceTask = null, settingsMode = false;
    let workspaceTarget=null,workspaceRead=null;
    const workspace=opts.reminderWorkspace===true&&app==='akatsuki'&&!!opts.owner;
    const active=()=>typeof opts.isCurrent!=='function'||opts.isCurrent();
    function navigate(folder, form = null) { if(!active()||!sheet||(workspace&&sheet.querySelector('.box[aria-busy=true]')))return;abortWorkspaceRead();settingsMode=false;folderId=folder;editor=form;render(); }
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

    async function pushState() {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) return { can: false, why: 'This browser has no web push. On iPhone, add the hub to the Home Screen and open it from there.' };
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) return { can: false, why: 'The hub service worker is not registered yet. Reload the page once.' };
      const sub = await reg.pushManager.getSubscription();
      return { can: true, reg, sub, perm: Notification.permission };
    }
    async function turnOn(msg,current=active) {
      if(!current())return;
      msg.textContent = ''; msg.className = 'msg';
      try {
        const st=await pushState();if(!current())return;if(!st.can)throw Error(st.why);
        if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in the browser settings.');
        if(!current())return;
        const { data: pub, error } = await supabase.rpc('akatsuki_vapid_public'); if(!current())return;if(error)throw error;
        if (!pub) throw new Error('The hub has no push key yet. Try again in a minute.');
        const sub = st.sub || await st.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(pub) });
        if(!current())return;
        const j=sub.toJSON();
        const device = (navigator.userAgentData && navigator.userAgentData.platform) || (/iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'Desktop');
        const r = await supabase.rpc('akatsuki_push_subscribe', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_device: device });
        if(!current())return;
        if (r.error) throw r.error;
        msg.className = 'msg ok'; msg.textContent = 'On for this device.'; render();
      } catch (e) { if(current())msg.textContent = e.message || String(e); }
    }
    async function test(msg,current=active) {
      if(!current())return;
      msg.textContent = ''; msg.className = 'msg';
      const { data, error } = await supabase.functions.invoke('akatsuki-broadcast-push', { body: { test: true } });
      if(!current())return;
      if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch { /* keep */ } if(current())msg.textContent = m; return; }
      msg.className = 'msg ok'; msg.textContent = `Sent to ${data.delivered} of ${data.devices} device(s).` + (data.errors?.length ? ' ' + data.errors.join('; ') : '');
    }
    async function turnOff(msg,current=active) {
      if(!current())return;
      const st=await pushState();if(!current()||!st.can||!st.sub)return;
      const endpoint=st.sub.endpoint;await st.sub.unsubscribe();
      if(!current())return;
      const {error}=await supabase.from('akatsuki_push_subscriptions').delete().eq('endpoint',endpoint);
      if(!current())return;if(error)throw error;
      msg.className = 'msg'; msg.textContent = 'Off for this device.'; render();
    }

    async function renderSettings(box,current,retryRender=render,lockBox=box) {
      if(!settingsMode)box.appendChild(el('h3',null,'Reminder settings'));
      const loading=el('div','muted','Loading reminder settings…');loading.setAttribute('role','status');box.appendChild(loading);
      const retry=(message)=>{
        if(!current())return;
        loading.textContent=message;
        const button=el('button','small','Retry settings');button.onclick=()=>{if(current())retryRender();};box.appendChild(button);
      };
      let settingResult;
      try {
        let query=supabase.from('akatsuki_reminder_settings').select('user_id,default_snooze_minutes');
        if(opts.owner)query=query.eq('user_id',opts.owner);
        settingResult=await query.limit(1);
      }catch(e){retry('Reminder settings unavailable. Retry to load your saved settings.');return;}
      if(!current())return;
      const saved=settingResult?.data;
      if(settingResult?.error||!Array.isArray(saved)||saved.length>1||saved.some(row=>
        !row||typeof row!=='object'||(opts.owner&&row.user_id!==opts.owner)||!Number.isInteger(row.default_snooze_minutes)||row.default_snooze_minutes<1||row.default_snooze_minutes>10080)){
        retry('Reminder settings unavailable. Retry to load your saved settings.');return;
      }
      loading.remove();
      const defaultMinutes=el('input');defaultMinutes.type='number';defaultMinutes.min='1';defaultMinutes.max='10080';defaultMinutes.step='1';
      defaultMinutes.value=String(saved[0]?.default_snooze_minutes??60);
      const settingLabel=el('label',null,'Default snooze (minutes)');settingLabel.appendChild(defaultMinutes);
      const settingMsg=el('div','msg');settingMsg.setAttribute('role','status');
      async function action(msg,run) {
        if(!current()||lockBox.getAttribute('aria-busy')==='true')return;
        if(navigator.onLine===false){msg.textContent='Offline — reconnect before changing reminder settings.';return;}
        const controls=[...lockBox.querySelectorAll('button,input,select')].filter(control=>!control.disabled);
        controls.forEach(control=>control.disabled=true);lockBox.setAttribute('aria-busy','true');msg.textContent='Saving…';
        try {await run();}
        catch(e){if(current())msg.textContent=e.message||String(e);}
        finally {if(current()){controls.forEach(control=>control.disabled=false);lockBox.removeAttribute('aria-busy');}}
      }
      const saveSettings=el('button','small','Save snooze setting');
      saveSettings.onclick=()=>{
        if(!current()||saveSettings.disabled)return;
        const minutes=Number(defaultMinutes.value);
        if(!Number.isInteger(minutes)||minutes<1||minutes>10080){settingMsg.textContent='Choose 1–10080 minutes.';return;}
        return action(settingMsg,async()=>{
          const {error}=await supabase.rpc('akatsuki_reminder_settings_set',{p_minutes:minutes});
          if(!current())return;if(error)throw error;
          settingMsg.textContent='Saved for all connected apps.';
        });
      };
      box.append(settingLabel,el('div','muted','Used by Snooze and Do later. Starts at 60 minutes until you change it.'),saveSettings,settingMsg);
      box.appendChild(el('h3',null,'Phone notifications'));
      const pm=el('div','msg');pm.setAttribute('role','status');
      const rowb=el('div','rowb');box.append(rowb,pm);
      const notificationFailure=()=>{
        if(!current())return;
        pm.textContent='Notification settings unavailable.';
        const retry=el('button','small','Retry notifications');
        retry.onclick=()=>{if(current()&&lockBox.getAttribute('aria-busy')!=='true')retryRender();};rowb.appendChild(retry);
      };
      let st,deviceResult;
      try {
        let query=supabase.from('akatsuki_push_subscriptions').select('user_id,device,last_ok_at,last_error,created_at');
        if(opts.owner)query=query.eq('user_id',opts.owner);
        [st,deviceResult]=await Promise.all([pushState().catch(e=>({can:false,why:e.message})),query.order('created_at')]);
      }catch(e){notificationFailure();return;}
      if(!current())return;
      const devs=deviceResult?.data;
      if(deviceResult?.error||!Array.isArray(devs)||devs.some(row=>!row||typeof row!=='object'||(opts.owner&&row.user_id!==opts.owner))){
        notificationFailure();return;
      }
      rowb.before(el('div','muted',devs.length?'On for: '+devs.map(d=>d.device||'device').join(', '):'No device is switched on yet.'));
      if(!st.can)rowb.before(el('div','muted',st.why));
      else if(st.sub&&st.perm==='granted'){
        const tb=el('button','small','Send a test');tb.onclick=()=>action(pm,()=>test(pm,current));
        const ob=el('button','small','Turn off on this device');ob.onclick=()=>action(pm,()=>turnOff(pm,current));rowb.append(tb,ob);
      }else{
        const on=el('button','primary','Turn on for this device');on.onclick=()=>action(pm,()=>turnOn(pm,current));rowb.appendChild(on);
      }
    }

    // A direct action uses the existing occurrence/rule identity, not a reconstructed source task.
    // Only the Akatsuki host opts in. A new owner or a closed sheet retires every pending read.
    function abortWorkspaceRead(){if(workspaceRead)workspaceRead.abort();workspaceRead=null;}
    async function workspaceReads(current,run){
      abortWorkspaceRead();
      const controller=new AbortController();workspaceRead=controller;
      let timer;
      const stop=new Promise((_,reject)=>{
        controller.signal.addEventListener('abort',()=>reject(Error('Reminder read cancelled.')),{once:true});
        timer=setTimeout(()=>{reject(Error('Reminder read timed out. Close and reopen to retry.'));controller.abort();},15000);
      });
      const read=async query=>{
        if(!current()||controller.signal.aborted)throw Error('Reminder read cancelled.');
        if(typeof query.abortSignal==='function')query=query.abortSignal(controller.signal);
        const result=await query;
        if(!current()||controller.signal.aborted)throw Error('Reminder read cancelled.');
        if(result?.error)throw result.error;
        if(!result||!('data' in result))throw Error('Reminder read could not be verified.');
        return result.data;
      };
      try{return await Promise.race([run(read),stop]);}
      finally{clearTimeout(timer);if(workspaceRead===controller)workspaceRead=null;}
    }
    const activeStatuses=['scheduled','pending','snoozed','paused','waiting_for_conditions','waiting_for_arrival'];
    const changed=()=>Error('This reminder changed or is unavailable. Close, refresh and reopen it.');
    const sameTime=(a,b)=>typeof a==='string'&&typeof b==='string'&&Number.isFinite(Date.parse(a))&&Date.parse(a)===Date.parse(b);
    function revision(row,condition){
      return JSON.stringify([row.id,row.user_id,row.task_id,row.updated_at,row.title,row.body,row.state,row.due_at,row.show_at,
        row.repeat_days,row.category,row.timezone,row.rule_id,row.place_id,row.area_id,row.mode,
        condition&&[condition.task_id,condition.user_id,condition.updated_at,condition.mode,condition.place_id,condition.area_id,
          condition.window_start,condition.window_end,condition.weekdays,condition.timezone]]);
    }
    async function workspaceTargetRead(seed,current,verifyList){
      return workspaceReads(current,async read=>{
        const owner=opts.owner;
        const status=await read(supabase.from('akatsuki_task_status').select('id,user_id,source_app,source_task_id,display_title,status,occurrence_id')
          .eq('user_id',owner).eq('id',seed.taskId).maybeSingle());
        if(!status||status.id!==seed.taskId||status.user_id!==owner||status.source_app!==seed.source||status.source_task_id!==seed.sourceTaskId||
          !activeStatuses.includes(status.status)||status.status!==seed.status)throw changed();
        if(seed.status==='waiting_for_arrival'){
          const row=await read(supabase.from('akatsuki_broadcast_rules').select('id,user_id,task_id,title,body,place_id,area_id,mode,state,updated_at')
            .eq('user_id',owner).eq('task_id',seed.taskId).eq('state','active').maybeSingle());
          if(!row?.id||row.user_id!==owner||row.task_id!==seed.taskId||row.state!=='active'||typeof row.title!=='string'||!row.updated_at||
            !['once','daily_first'].includes(row.mode)||(!row.place_id===!row.area_id))throw changed();
          return {row:{...row,kind:'arrival'},condition:null,signature:revision(row,null)};
        }
        if(status.occurrence_id!==seed.id)throw changed();
        const row=await read(supabase.from('akatsuki_broadcasts').select('id,user_id,task_id,title,body,category,state,due_at,show_at,repeat_days,timezone,rule_id,updated_at')
          .eq('user_id',owner).eq('task_id',seed.taskId).eq('id',seed.id).maybeSingle());
        if(!row||row.id!==seed.id||row.user_id!==owner||row.task_id!==seed.taskId||!row.updated_at||
          row.state!==(seed.status==='paused'?'paused':'scheduled')||!Object.hasOwn(CATEGORIES,row.category)||
          typeof row.title!=='string'||!sameTime(row.due_at,row.due_at)||!sameTime(row.show_at,row.show_at)||
          !Number.isInteger(row.repeat_days)||row.repeat_days<0||row.repeat_days>3650||
          (verifyList&&(row.title!==seed.title||row.category!==seed.category||String(row.body||'')!==seed.body||
            !sameTime(row.show_at,seed.showAt)||!sameTime(row.due_at,seed.dueAt)||row.repeat_days!==seed.repeatDays)))throw changed();
        const condition=await read(supabase.from('akatsuki_task_conditions').select('user_id,task_id,mode,place_id,area_id,window_start,window_end,weekdays,timezone,updated_at')
          .eq('user_id',owner).eq('task_id',seed.taskId).maybeSingle());
        if(condition&&(condition.user_id!==owner||condition.task_id!==seed.taskId||!condition.updated_at||
          !['time','presence','arrival'].includes(condition.mode)||!Array.isArray(condition.weekdays)))throw changed();
        return {row:{...row,conditions:condition,kind:row.repeat_days?'rule':'task'},condition,signature:revision(row,condition)};
      });
    }
    async function verifyWorkspaceTarget(current){
      if(!current()||navigator.onLine===false)throw Error('Offline or reminder editor closed. Reconnect to continue.');
      if(!workspaceTarget)return;
      const target=workspaceTarget,latest=await workspaceTargetRead(target.seed,current,false);
      if(!current()||workspaceTarget!==target||latest.signature!==target.signature)throw changed();
      if(navigator.onLine===false)throw Error('Offline — reconnect before saving.');
    }
    function savedConfirmation(box,summary,wasSource=false){
      const confirmation=el('div','schedule-summary');confirmation.setAttribute('role','status');
      confirmation.append(el('strong','ok','Reminder saved'),el('div',null,summary),
        el('div','muted',wasSource?'Your checklist completion is unchanged.':'The originating task and completed reminder history are unchanged.'));
      const finish=el('button','primary','Close');finish.type='button';finish.onclick=close;
      abortSectionReads();++renderVersion;box.replaceChildren(el('h2',null,'Reminder saved'),confirmation,finish);finish.focus();
      // An optional observer must not turn an already confirmed write into a retry.
      try{opts.onSaved?.();}catch{}
    }
    function renderCancel(target,current,box){
      box.replaceChildren(el('h2',null,'Cancel reminder'),el('p',null,target.row.title),
        el('div','muted',target.row.kind==='arrival'?'Stop this arrival rule. Existing reminder occurrences and completed history are retained.':
          'Cancel this reminder and stop its future repeats. Completed history and the originating task are retained.'+(target.row.rule_id?' The separate arrival rule is not cancelled.':'')));
      const message=el('div','msg');message.setAttribute('role','status');
      const confirmButton=el('button','primary','Confirm cancellation'),back=el('button','small','Close');back.onclick=close;
      box.append(confirmButton,back,message);
      confirmButton.onclick=async()=>{
        if(!current()||confirmButton.disabled)return;
        if(navigator.onLine===false){message.textContent='Offline — reconnect before cancelling.';return;}
        confirmButton.disabled=back.disabled=true;box.setAttribute('aria-busy','true');message.textContent='Cancelling reminder…';
        let dispatched=false;
        try{
          await verifyWorkspaceTarget(current);
          if(!current())return;
          if(navigator.onLine===false)throw Error('Offline — reconnect before cancelling.');
          dispatched=true;
          const isArrival=target.row.kind==='arrival',table=isArrival?'akatsuki_broadcast_rules':'akatsuki_broadcasts';
          const {error}=await supabase.rpc(isArrival?'akatsuki_broadcast_rule_cancel':'akatsuki_broadcast_manage',
            isArrival?{p_id:target.row.id}:{p_id:target.row.id,p_action:'delete'});
          if(!current())return;if(error)throw error;
          const saved=await workspaceReads(current,read=>read(supabase.from(table).select('id,user_id,task_id,state')
            .eq('user_id',opts.owner).eq('id',target.row.id).eq('task_id',target.row.task_id).maybeSingle()));
          if(!current())return;
          if(!saved||saved.id!==target.row.id||saved.user_id!==opts.owner||saved.task_id!==target.row.task_id||saved.state!=='cancelled')
            throw Error('Cancellation could not be confirmed.');
          ++renderVersion;box.removeAttribute('aria-busy');box.replaceChildren(el('h2',null,'Reminder cancelled'),el('div','muted','Completed history and the originating task are unchanged.'));
          const finish=el('button','primary','Close');finish.onclick=close;box.appendChild(finish);finish.focus();
          try{opts.onSaved?.();}catch{}
        }catch(e){if(current())message.textContent=dispatched?'Cancellation not confirmed. Close and refresh before attempting it again.':(e.message||String(e));}
        finally{if(current()){box.removeAttribute('aria-busy');back.disabled=false;confirmButton.disabled=dispatched;}}
      };
    }
    // B6D-F2: owner-bound workspace only. Mutable reminders and history are
    // always read fresh. Only the verified location catalog is reused, for
    // at most 30 seconds, inside the current open window.
    const sectionReads=new Set();
    let locationCache=null;
    const abortSectionReads=()=>{for(const controller of sectionReads)controller.abort();sectionReads.clear();};
    function clearDirectoryReads(){abortSectionReads();locationCache=null;}
    async function ownedRows(query,current){
      if(!current()||navigator.onLine===false)throw Error('Reconnect to load this section.');
      const controller=new AbortController();sectionReads.add(controller);
      let timer;
      const stop=new Promise((_,reject)=>{
        controller.signal.addEventListener('abort',()=>reject(Error('Read cancelled.')),{once:true});
        timer=setTimeout(()=>{reject(Error('Read timed out.'));controller.abort();},15000);
      });
      try{
        query=query.eq('user_id',opts.owner);
        if(typeof query.abortSignal==='function')query=query.abortSignal(controller.signal);
        const result=await Promise.race([Promise.resolve(query),stop]);
        if(!current()||controller.signal.aborted)throw Error('Read cancelled.');
        if(result?.error)throw result.error;
        if(!Array.isArray(result?.data)||result.data.some(row=>!row||row.user_id!==opts.owner))throw Error('Section ownership could not be verified.');
        return result.data;
      }finally{clearTimeout(timer);sectionReads.delete(controller);}
    }
    async function workspaceLocations(current){
      if(!current()||navigator.onLine===false)throw Error('Reconnect to load places.');
      if(locationCache?.owner===opts.owner&&performance.now()-locationCache.at<30000)return locationCache.rows;
      const [places,areas]=await Promise.all([
        ownedRows(supabase.from('akatsuki_places').select('id,user_id,label,lat,lng,retired_at').is('retired_at',null).not('lat','is',null).order('ord',{nullsFirst:false}),current),
        ownedRows(supabase.from('akatsuki_areas').select('id,user_id,label,country,lat,lng,retired_at').is('retired_at',null).not('lat','is',null).order('label'),current)
      ]);
      if(!current())throw Error('Read cancelled.');
      const rows=[places.map(p=>({...p,hub:hubOf(p),key:'p:'+p.id})),
        areas.map(a=>({...a,key:'a:'+a.id,hub:({JP:'jp',IN:'in',HK:'hk'})[String(a.country||'').toUpperCase()]||hubOf(a)}))];
      locationCache={owner:opts.owner,at:performance.now(),rows};
      return rows;
    }
    function appendRules(box,rules,places,areas,current){
      if (folderId === 'general' && (rules || []).length) {
        const label = (r) => { const p = r.area_id ? areas.find(q => q.id === r.area_id) : (places || []).find(q => q.id === r.place_id);
          if (!p) return r.place_id || 'area'; const h = HUBS.find(x => x.id === p.hub); return (h ? h.label.split(' ')[0] + ' ' : '') + p.label + (r.area_id ? ' (area)' : ''); };
        box.appendChild(el('h3', null, 'When I arrive'));
        for (const r of rules) {
          const it = el('div', 'item'); const tx = el('div', 't'); tx.appendChild(el('b', null, r.title));
          tx.appendChild(el('div', 'muted', `${label(r)} · ${r.mode === 'once' ? 'next arrival only' : 'first arrival each day'}` + (r.last_fired_at ? ` · last ${fmt(r.last_fired_at)}` : ' · not fired yet')));
          const controls = el('div', 'actions');
          const edit = el('button', 'small', 'Edit');
          edit.onclick = () => navigate('general', {...r, kind:'arrival'});
          const c = el('button', 'small', 'Cancel');
          c.onclick=async()=>{if(!current()||(workspace&&sheet.querySelector('.box[aria-busy=true]'))||!confirm(`Stop "${r.title}"?`)||!current())return;const {error}=await supabase.rpc('akatsuki_broadcast_rule_cancel',{p_id:r.id});if(!current())return;if(error)alert(error.message);render();};
          controls.append(edit, c); tx.appendChild(controls); it.append(tx); box.appendChild(it);
        }
      }

    }
    function appendScheduled(box,sched,current){
      if (folderId) {
      for (const [kind, label] of [['task', workspace?'One-time reminders':'Tasks'], ['rule', workspace?'Repeating reminders':'Rules']]) {
        const grouped = sched.filter(r => (r.category || 'general') === folderId && (r.repeat_days > 0) === (kind === 'rule'));
        const folder = el('section', 'task-folder');
        folder.appendChild(el('h3', null, `${label} · ${grouped.length}`));
        const items = el('div', 'folder-items');
        if (!grouped.length) items.appendChild(el('div', 'muted', `No ${label.toLowerCase()} in this folder yet.`));
        for (const r of grouped) {
          const it = el('div', 'item'); const tx = el('div', 't'); tx.appendChild(el('b', null, r.title));
          tx.appendChild(el('div', 'muted', (r.snoozes ? `snoozed to ${fmt(r.show_at)} · due ${fmt(r.due_at)}` : fmt(r.due_at)) + (r.push_note ? ' · ' + r.push_note : '')));
          if (r.conditions) tx.appendChild(el('div','muted',`${({time:'Time window',presence:'At place',arrival:'Arrival'})[r.conditions.mode]} · ${r.conditions.window_start.slice(0,5)}–${r.conditions.window_end.slice(0,5)} · ${r.conditions.weekdays.map(d=>['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][d-1]).join(', ')} · ${r.conditions.timezone}`));
          const actions = el('div', 'actions');
          const edit = el('button', 'small', 'Edit'); edit.onclick = () => navigate(folderId, {...r, kind}); actions.appendChild(edit);
          const itemError = el('div', 'msg'); itemError.setAttribute('role', 'status');
          for (const [action, label] of [[r.state === 'paused' ? 'resume' : 'pause', r.state === 'paused' ? 'Resume' : 'Pause'], ['delete', workspace?'Cancel reminder':'Delete']]) {
            const control = el('button', 'small', label);
            control.onclick = async () => {
              if(!current()||(workspace&&sheet.querySelector('.box[aria-busy=true]'))||(action==='delete'&&!confirm(`Delete "${r.title}" and stop its future reminders?`))||!current())return;
              control.disabled = true;
              try {
                const {error} = await supabase.rpc('akatsuki_broadcast_manage', {p_id:r.id,p_action:action});
                if(!current())return;
                if(error)throw error;
                render();
              } catch (e) { itemError.textContent = e.message; control.disabled = false; }
            };
            actions.appendChild(control);
          }
          tx.appendChild(el('div', 'muted', (r.state === 'paused' ? 'Paused' : Date.parse(r.show_at) <= Date.now() ? 'Pending' : 'Scheduled') + (r.repeat_days ? ` · every ${r.repeat_days} day(s)` : ' · once')));
          const change = el('select'); change.setAttribute('aria-label', `Move ${r.title} to folder`);
          for (const [value, folderLabel] of Object.entries(CATEGORIES)) { const o = el('option', null, folderLabel); o.value = value; change.appendChild(o); }
          change.value = r.category || 'general';
          change.onchange=async()=>{if(!current()||(workspace&&sheet.querySelector('.box[aria-busy=true]'))){change.value=r.category||'general';return;}change.disabled=true;const {error}=await supabase.rpc('akatsuki_broadcast_category',{p_id:r.id,p_category:change.value});if(!current())return;if(error)alert(error.message);render();};
          tx.appendChild(change);
          tx.append(actions, itemError); it.append(tx); items.appendChild(it);
        }
        folder.appendChild(items); box.appendChild(folder);
      }
      }
    }
    function appendArchive(box,history){
      const past = (history || []).filter(r => !folderId || (r.category || 'general') === folderId).sort((a, b) => (b.done_at || b.due_at).localeCompare(a.done_at || a.due_at));
      const archive = el('details', 'task-folder');
      const archiveSummary = el('summary'); archiveSummary.append(el('span', null, 'Archive'), el('span', 'muted', `${past.length} completed or closed`)); archive.appendChild(archiveSummary);
      const archiveItems = el('div', 'folder-items');
      if (!past.length) archiveItems.appendChild(el('div', 'muted', 'The archive is empty.'));
      for (const r of past) {
        const it = el('div', 'item'); const tx = el('div', 't'); tx.appendChild(el('b', null, r.title));
        const folderLabel = CATEGORIES[r.category || 'general'] || CATEGORIES.general;
        tx.appendChild(el('div', 'muted', `${folderLabel} · ` + (r.state === 'done' ? `done ${fmt(r.done_at)} in ${r.done_by || '?'}` : r.state === 'skipped' ? 'skipped this occurrence' : 'cancelled'))); it.appendChild(tx); archiveItems.appendChild(it);
      }
      archive.appendChild(archiveItems); box.appendChild(archive);

    }
    function appendActivity(box,eventResult){
      const log = el('details', 'task-folder'); log.appendChild(el('summary', null, 'Activity history'));
      const logItems = el('div', 'folder-items');
      if (eventResult.error) logItems.appendChild(el('div','msg',eventResult.error.message));
      const events = (eventResult.data || []).filter(e => !folderId || (e.details?.category || 'general') === folderId);
      if (!events.length && !eventResult.error) logItems.appendChild(el('div','muted','No activity recorded yet. History starts with this update.'));
      for (const e of events) {
        const item = el('div','item'); const tx = el('div','t');
        tx.append(el('b',null,e.details?.title || 'Task'),el('div','muted',`${e.event_type.replaceAll('_',' ')} · ${fmt(e.happened_at)}${e.app ? ' · ' + e.app : ''}`));
        if (e.event_type === 'snoozed' && e.details?.show_at) tx.appendChild(el('div','muted','Remind again: ' + fmt(e.details.show_at)));
        item.appendChild(tx); logItems.appendChild(item);
      }
      log.appendChild(logItems); box.appendChild(log);
    }
    function renderWorkspaceDirectory(box,current){
      const folderCounts=new Map();
      if(!folderId){
        const folders=el('div','folders');
        for(const [value,label] of Object.entries(CATEGORIES)){
          const folder=el('button','folder');folder.dataset.category=value;
          const count=el('span','muted','Loading…');
          folder.append(document.createTextNode(label),count);folderCounts.set(value,count);
          folder.onclick=()=>navigate(value);folders.appendChild(folder);
        }
        box.appendChild(folders);
      }else{
        const actions=el('div','actions');
        const task=el('button','primary','+ New reminder');task.onclick=()=>navigate(folderId,{kind:'task'});
        const rule=el('button','primary','+ Repeating reminder');rule.onclick=()=>navigate(folderId,{kind:'rule'});
        actions.append(task,rule);box.appendChild(actions);
      }
      // Independent sections render in place. Retries leave other sections,
      // expanded history and scroll position intact.
      function section(slot,label,fetch,show,lazy=false,onFailure=()=>{}){
        let state='idle';
        const load=async()=>{
          if(!current()||state==='loading'||state==='ready')return;
          state='loading';slot.replaceChildren();const status=el('div','muted','Loading '+label+'…');
          status.setAttribute('role','status');slot.appendChild(status);
          try{
            const data=await fetch();
            if(!current())return;
            slot.replaceChildren();show(data);state='ready';
          }catch(error){
            if(!current())return;
            state='failed';onFailure();slot.replaceChildren(el('div','msg',label+' unavailable. Retry to load.'));
            const retry=el('button','small','Retry '+label);retry.onclick=load;slot.appendChild(retry);
          }
        };
        if(!lazy)void load();
        return load;
      }
      const activeSlot=el('div','section-stack');box.appendChild(activeSlot);
      section(activeSlot,'schedules',()=>Promise.all([
        ownedRows(supabase.from('akatsuki_broadcasts').select('id,user_id,title,body,due_at,show_at,state,snoozes,done_at,done_by,push_note,category,repeat_days,timezone,task_id')
          .in('state',['scheduled','paused']).order('show_at'),current),
        folderId?ownedRows(supabase.from('akatsuki_task_conditions').select('*'),current):Promise.resolve([])
      ]),([rows,conditions])=>{
        const sched=rows.map(row=>({...row,conditions:conditions.find(c=>c.task_id===row.task_id)||null}));
        if(folderId)appendScheduled(activeSlot,sched,current);
        else for(const [value,count] of folderCounts){
          const entries=sched.filter(r=>(r.category||'general')===value);
          const pending=entries.filter(r=>r.state==='scheduled'&&Date.parse(r.show_at)<=Date.now()).length;
          count.textContent=pending+' pending · '+entries.length+' reminders';
        }
      },false,()=>{for(const count of folderCounts.values())count.textContent='Unavailable';});
      if(folderId==='general'){
        const arrivalSlot=el('div','section-stack');activeSlot.before(arrivalSlot);
        section(arrivalSlot,'arrival rules',async()=>{
          const rows=await ownedRows(supabase.from('akatsuki_broadcast_rules').select('id,user_id,place_id,area_id,title,body,mode,state,last_fired_at,fired_count').eq('state','active').order('created_at'),current);
          const [places,areas]=rows.length?await workspaceLocations(current):[[],[]];
          return {rows,places,areas};
        },({rows,places,areas})=>appendRules(arrivalSlot,rows,places,areas,current));
      }
      function lazyDetails(label,fetch,append){
        const detail=el('details','task-folder'),summary=el('summary',null,label),slot=el('div','folder-items');
        detail.append(summary,slot);box.appendChild(detail);
        const load=section(slot,label.toLowerCase(),fetch,data=>{
          const temp=el('div');append(temp,data);
          const built=temp.firstElementChild;
          summary.replaceChildren(...built.querySelector('summary').childNodes);
          slot.replaceChildren(...built.querySelector('.folder-items').childNodes);
        },true);
        detail.addEventListener('toggle',()=>{if(detail.open)void load();});
      }
      lazyDetails('Archive',()=>ownedRows(supabase.from('akatsuki_broadcasts').select('id,user_id,title,state,done_at,done_by,due_at,category')
        .in('state',['done','skipped','cancelled']).order('updated_at',{ascending:false}).limit(100),current),appendArchive);
      lazyDetails('Activity history',()=>ownedRows(supabase.from('akatsuki_task_events').select('id,user_id,event_type,happened_at,app,details,task_id')
        .order('happened_at',{ascending:false}).limit(100),current),(slot,data)=>appendActivity(slot,{data}));
      if(!folderId){
        const settingsSlot=el('div','section-stack');box.appendChild(settingsSlot);
        const reload=()=>{if(!current())return;settingsSlot.replaceChildren();void renderSettings(settingsSlot,current,reload,box);};
        reload();
      }
    }
    async function render() {
      if(!active()||!sheet)return;
      abortSectionReads();
      const version = ++renderVersion;
      const scheduleDirectory=workspace&&!editor&&!settingsMode;
      sheet.classList.toggle('workspace-schedules',scheduleDirectory);
      const box = sheet.querySelector('.box'); box.replaceChildren();box.removeAttribute('aria-busy');
      if(scheduleDirectory)box.scrollTop=0;
      const current=()=>active()&&sheet&&version===renderVersion;
      const back = el('button', 'small', editor ? '← Back to folder' : '← All folders');
      back.onclick = () => navigate(editor ? folderId : null);
      if (folderId && !sourceTask && !(workspace&&editor)) box.appendChild(back);
      // Roadmap mirrors also use source_app=wf. Only an explicitly updated host
      // opts into the new editor contract; historical and mirror callers retain
      // their existing labels and close-on-success behavior.
      const compact = !!(editor && ((sourceTask && app === 'wf' && opts.compactReminderEditor === true)||(workspace&&!sourceTask)));
      const head = el('div', 'head'); head.append(el('h2', null, settingsMode ? 'Reminder settings' : compact ? (workspaceTarget?.action==='reschedule'?'Reschedule reminder':editor.id ? 'Edit reminder' : 'Set reminder') : editor ? (editor.id ? 'Edit ' : 'Add ') + (editor.kind !== 'task' ? 'rule' : 'task') : (CATEGORIES[folderId] || (workspace?'Reminder schedules':'📣 Broadcasts'))));
      const x = el('button', 'small x', 'Close'); x.onclick = close; head.appendChild(x); box.appendChild(head);
      if(settingsMode){await renderSettings(box,current);return;}
      if(!compact) box.appendChild(el('div', 'muted', workspace?'A reminder appears when its time and place conditions match. Complete it, snooze it, or choose Skip. Unfinished windows use your default snooze.':'A broadcast appears when its time and place conditions match. Complete it, snooze it, or choose Skip. Unfinished windows use your default snooze.'));

      if(scheduleDirectory){renderWorkspaceDirectory(box,current);return;}
      let sched=[];
      const scheduleLoading=scheduleDirectory?el('div','muted','Loading schedules…'):null;
      if(scheduleLoading){scheduleLoading.setAttribute('role','status');box.appendChild(scheduleLoading);}
      if(!(workspace&&editor)){
      const { data: list, error } = await supabase.from('akatsuki_broadcasts')
        .select('id,title,body,due_at,show_at,state,snoozes,done_at,done_by,push_note,category,repeat_days,timezone,task_id')
        .in('state', ['scheduled', 'paused']).order('show_at');
      if (!current()) return;
      if (error) { scheduleLoading?.remove();box.appendChild(el('div', 'msg', error.message)); return; }
      sched = list || [];
      const conditionResult = await supabase.from('akatsuki_task_conditions').select('*');
      if (!current()) return;
      if (conditionResult.error) { scheduleLoading?.remove();box.appendChild(el('div','msg',conditionResult.error.message)); return; }
      const conditions = conditionResult.data || [];
      for (const row of sched) row.conditions = conditions.find(c => c.task_id === row.task_id) || null;
      }
      scheduleLoading?.remove();
      if (!folderId) {
        const folders = el('div', 'folders');
        for (const [value, label] of Object.entries(CATEGORIES)) {
          const entries = sched.filter(r => (r.category || 'general') === value);
          const folder = el('button', 'folder'); folder.dataset.category = value;
          const pending = entries.filter(r => r.state === 'scheduled' && Date.parse(r.show_at) <= Date.now()).length;
          folder.append(document.createTextNode(label), el('span', null, `${pending} pending · ${entries.length} ${workspace?'reminders':'tasks and rules'}`));
          folder.onclick = () => navigate(value);
          folders.appendChild(folder);
        }
        box.appendChild(folders);
      } else if (!editor) {
        const actions = el('div', 'actions');
        const task = el('button', 'primary', workspace?'+ New reminder':'+ Add task'); task.onclick = () => navigate(folderId, {kind:'task'});
        const rule = el('button', 'primary', workspace?'+ Repeating reminder':'+ Add rule'); rule.onclick = () => navigate(folderId, {kind:'rule'});
        actions.append(task, rule); box.appendChild(actions);
      }
      let places,areaRows;
      if(workspace&&editor){
        places=[];areaRows=[];
      }else{
        ({data:places}=await supabase.from('akatsuki_places').select('id,label,lat,lng,retired_at').is('retired_at',null).not('lat','is',null).order('ord',{nullsFirst:false}));
        if(!current())return;
        ({data:areaRows}=await supabase.from('akatsuki_areas').select('id,label,country,lat,lng,retired_at').is('retired_at',null).not('lat','is',null).order('label'));
      }
      if(!current())return;
      (places || []).forEach(p=>{p.hub=hubOf(p);p.key='p:'+p.id;});
      let areas = (areaRows || []).map(a => ({ ...a, key: 'a:' + a.id, hub: ({ JP: 'jp', IN: 'in', HK: 'hk' })[String(a.country || '').toUpperCase()] || hubOf(a) }));
      if (editor) {
        const editing = editor;
        if(compact && sourceTask) {
          const labels={scheduled:'Scheduled',pending:'Due',snoozed:'Snoozed',paused:'Paused',waiting_for_conditions:'Waiting for conditions',done:'Completed',cancelled:'Cancelled',skipped:'Skipped'};
          const status=labels[sourceTask.status] || (sourceTask.status ? 'See reminder history' : 'Not scheduled');
          const last=sourceTask.last_result ? ' · Last result: '+(labels[sourceTask.last_result]||sourceTask.last_result) : '';
          box.appendChild(el('div','muted','Weekly Focus · '+status+last));
        } else if(sourceTask) box.appendChild(el('div','schedule-summary',`From ${app} · ${sourceTask.status || 'Not scheduled'}${sourceTask.last_result?' · Last result: '+sourceTask.last_result:''}. This reminder tracks your task; it does not record a purchase or expense for you.`));
        if(workspace&&compact&&!sourceTask)box.appendChild(el('div','muted',(workspaceTarget?.seed.sourceName||'Akatsuki')+' · '+CATEGORIES[folderId]+(workspaceTarget?.action==='reschedule'?' · Change the scheduled date and time.':'')));
        const condition = editing.conditions;
        // One request key survives retries until this form is successfully submitted.
        const requestId = crypto.randomUUID();
        const category = {value: folderId};
        if(!compact) box.appendChild(el('div', 'muted', `Folder · ${CATEGORIES[folderId]}`));
        const repeat = el('select'); repeat.setAttribute('aria-label','Repeat');
        for (const [value, label] of [['0','Once only'],['1','Every day'],['7','Every week'],['custom','Every N days']]) { const o = el('option', null, label); o.value = value; repeat.appendChild(o); }
        repeat.value = editing.repeat_days ? ([1,7].includes(editing.repeat_days) ? String(editing.repeat_days) : 'custom') : editing.kind === 'rule' ? '1' : '0';
        const lr = el('label', null, 'Repeat'); lr.appendChild(repeat);
        const days = el('input'); days.type = 'number'; days.min = '1'; days.max = '3650'; days.step = '1'; days.value = String(editing.repeat_days || 14);
        const ld = el('label', null, 'Every how many days?'); ld.appendChild(days); ld.hidden = true;
        repeat.onchange = () => { ld.hidden = repeat.value !== 'custom'; };
        const zone = editing.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tokyo';
        const conversionHint = el('div', 'muted', 'Saving as a timed reminder stops this arrival rule and replaces its pending arrival messages. Completed history is kept.');
        conversionHint.hidden = true;
        const recurrenceHint = el('div', 'muted', `Uses ${zone}. Unfinished items stay pending. After Done or Skip, the next future scheduled day is used.`);
        // add
        const t = el('input'); t.maxLength = 120; t.placeholder = 'What needs doing'; t.value = editing.title || '';
        const b = el('textarea'); b.maxLength = 1000; b.placeholder = 'Details (optional)'; b.value = editing.body || '';
        const w = el('input'); w.type = 'datetime-local';
        const soon = new Date(Date.now() + 3600e3); soon.setMinutes(Math.ceil(soon.getMinutes() / 5) * 5, 0, 0); w.value = localInput(editing.id ? new Date(editing.due_at || soon) : soon);
        const lt = el('label', null, 'Title'); lt.appendChild(t);
        const lb = el('label', null, 'Message'); lb.appendChild(b);
        // Keep one internal local datetime value for the existing save contract.
        const lw = el('div');
        const dueHeading=el('h3',null,'Date and time');lw.appendChild(dueHeading);
        const dateRow=el('div','date-row');
        const dateInput=el('input');dateInput.type='date';dateInput.value=w.value.slice(0,10);
        const timeInput=el('input');timeInput.type='time';timeInput.value=w.value.slice(11,16);
        const dateLabel=el('label',null,'Date');dateLabel.appendChild(dateInput);
        const timeLabel=el('label',null,'Time');timeLabel.appendChild(timeInput);dateRow.append(dateLabel,timeLabel);
        const shortcuts=el('div','actions');
        const syncDate=()=>{w.value=dateInput.value&&timeInput.value?dateInput.value+'T'+timeInput.value:'';w.dispatchEvent(new Event('input'));};
        for(const [label,offset] of [['Today',0],['Tomorrow',1],['In 7 days',7]]) {
          const btn=el('button',null,label);btn.type='button';btn.onclick=()=>{const d=new Date();d.setDate(d.getDate()+offset);dateInput.value=localInput(d).slice(0,10);syncDate();};shortcuts.appendChild(btn);
        }
        const quick=el('div','quick-times');
        for(const [label,minutes] of [['In 5 min',5],['In 10 min',10],['In 30 min',30],['In 1 hour',60],['In 3 hours',180]]) {
          const btn=el('button',null,label);btn.type='button';btn.onclick=()=>{
            const d=localInput(new Date(Date.now()+minutes*60e3));dateInput.value=d.slice(0,10);timeInput.value=d.slice(11,16);syncDate();
          };quick.appendChild(btn);
        }
        dateInput.addEventListener('input',syncDate);timeInput.addEventListener('input',syncDate);
        lw.append(quick,shortcuts,dateRow,el('div','muted',`Date and time use this device's timezone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}.`));
        // R062: when = a time, or arrival at a saved place
        const when = el('select'); [['time', 'At a time'], ['arrive', 'When I arrive at a place'], ['window', 'During a time window'], ['presence', 'At a place during a time window'], ['arrival_window', 'Arrive during a time window']].forEach(([v, l]) => { const o = el('option', null, l); o.value = v; when.appendChild(o); });
        if (sourceTask || folderId !== 'general' || (editing.id && editing.kind !== 'arrival')) when.querySelector('option[value=arrive]').remove();
        if (editing.kind === 'arrival') { when.value = 'arrive'; }
        if (condition) when.value = ({time:'window',presence:'presence',arrival:'arrival_window'})[condition.mode];
        const lwhen = el('label', null, 'When'); when.setAttribute('aria-label','When'); lwhen.appendChild(when);
        const pl = el('select'), md = el('select');
        [['daily_first', 'First arrival of each day'], ['once', 'Next arrival only']].forEach(([v, l]) => { const o = el('option', null, l); o.value = v; md.appendChild(o); });
        // hub switch: only hubs that have places; remembered on this device; Japan first by default
        const hb=el('select');
        let locationState=workspace?'idle':'ready';
        const locationStatus=el('div','muted');locationStatus.setAttribute('role','status');
        const locationRetry=el('button','small','Retry places');locationRetry.type='button';locationRetry.hidden=true;
        if (editing.kind === 'arrival') md.value = editing.mode;
        const fillPlaces = () => {
          pl.replaceChildren();
          for (const [name, list] of [['My places', places || []], ['Areas', areas]]) {
            const mine = list.filter(p => p.hub === hb.value); if (!mine.length) continue;
            const g = el('optgroup'); g.label = name;
            mine.forEach(p => { const o = el('option', null, p.label); o.value = p.key; g.appendChild(o); });
            pl.appendChild(g);
          }
          if ([...pl.options].some(o => o.value === 'p:home')) pl.value = 'p:home';
        };
        const populatePlaces=()=>{
          const targets=[...(places||[]),...areas];
          const hubs=HUBS.filter(h=>targets.some(p=>p.hub===h.id));
          if(targets.some(p=>p.hub==='other'))hubs.push({id:'other',label:'🌐 Other'});
          hb.replaceChildren();hubs.forEach(h=>{const o=el('option',null,h.label);o.value=h.id;hb.appendChild(o);});
          const saved = condition ? targets.find(p => p.key === (condition.area_id ? 'a:' + condition.area_id : 'p:' + condition.place_id))?.hub : editing.kind === 'arrival' ? targets.find(p => p.key === (editing.area_id ? 'a:' + editing.area_id : 'p:' + editing.place_id))?.hub : hubGet();
          hb.value=hubs.some(h=>h.id===saved)?saved:(hubs[0]?.id||'');
          fillPlaces();
          if (editing.kind === 'arrival') pl.value = editing.area_id ? 'a:' + editing.area_id : 'p:' + editing.place_id;
          if (condition && condition.mode !== 'time') pl.value = condition.area_id ? 'a:' + condition.area_id : 'p:' + condition.place_id;
        };
        hb.addEventListener('change',()=>{hubSet(hb.value);fillPlaces();});
        if(!workspace)populatePlaces();
        const needsPlace=()=>['arrive','presence','arrival_window'].includes(when.value);
        const loadPlaces=async()=>{
          if(!current()||!workspace||!needsPlace()||['loading','ready'].includes(locationState))return;
          locationState='loading';hb.disabled=pl.disabled=true;locationRetry.hidden=true;locationStatus.textContent='Loading places…';
          try{
            [places,areas]=await workspaceLocations(current);
            if(!current())return;
            populatePlaces();locationState='ready';hb.disabled=pl.disabled=false;
            locationStatus.textContent=pl.options.length?'':'No saved places available.';
            updateSummary();
          }catch(error){
            if(!current())return;
            locationState='failed';locationStatus.textContent='Place options unavailable.';locationRetry.hidden=!needsPlace();
          }
        };
        locationRetry.onclick=loadPlaces;
        const lhb = el('label', null, 'Hub'); hb.setAttribute('aria-label','Hub'); lhb.appendChild(hb);
        const lpl = el('label', null, 'Place'); pl.setAttribute('aria-label','Place'); lpl.appendChild(pl);
        const lmd = el('label', null, 'Arrival frequency'); md.setAttribute('aria-label','Arrival frequency'); lmd.appendChild(md);
        const fromTime=el('input');fromTime.type='time';fromTime.value=condition?.window_start?.slice(0,5)||'18:00';
        const toTime=el('input');toTime.type='time';toTime.value=condition?.window_end?.slice(0,5)||'22:00';
        const fromLabel=el('label',null,'Window starts');fromLabel.appendChild(fromTime);
        const toLabel=el('label',null,'Window ends');toLabel.appendChild(toTime);
        const weekBox=el('fieldset');weekBox.appendChild(el('legend',null,'Allowed days'));
        const dayChoices=[];
        ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].forEach((name,i)=>{
          const label=el('label',null,name);const input=el('input');input.type='checkbox';input.value=String(i+1);input.checked=(condition?.weekdays||[1,2,3,4,5,6,7]).includes(i+1);label.appendChild(input);weekBox.appendChild(label);dayChoices.push(input);
        });
        const dayPresets=el('div','actions');
        for(const [label,values] of [['Every day',[1,2,3,4,5,6,7]],['Weekdays',[1,2,3,4,5]],['Weekends',[6,7]]]) {
          const btn=el('button',null,label);btn.type='button';btn.onclick=()=>{dayChoices.forEach(d=>d.checked=values.includes(Number(d.value)));updateSummary();};dayPresets.appendChild(btn);
        }
        const conditionHint=el('div','muted','A window crossing midnight belongs to its start day. Unfinished windows use your default snooze. Place rules require a location update within 5 minutes.');
        const showWhen = () => {
          const a=when.value==='arrive', combined=['window','presence','arrival_window'].includes(when.value), place=a||when.value==='presence'||when.value==='arrival_window';
          conversionHint.hidden=editing.kind!=='arrival'||a;
          lw.style.display=lr.style.display=recurrenceHint.style.display=a?'none':'';
          ld.hidden=a||repeat.value!=='custom';lhb.style.display=lpl.style.display=place?'':'none';lmd.style.display=a?'':'none';
          if(workspace){locationStatus.hidden=!place;locationRetry.hidden=!place||locationState!=='failed';if(place&&locationState==='idle')void loadPlaces();}
          fromLabel.hidden=toLabel.hidden=weekBox.hidden=conditionHint.hidden=dayPresets.hidden=!combined;
          dueHeading.textContent=combined?'Start checking from':'Date and time';
          recurrenceHint.textContent=`Repeats use ${zone}. After Done or Skip, the next future scheduled date is used. ${combined?'Allowed days and hours limit when it appears; unfinished windows use your default snooze.':'Unfinished tasks remain pending until snoozed, completed or skipped.'}`;
        };
        when.addEventListener('change', showWhen);
        // Say the picked time back in words: a picker left on today's date with an after-midnight time is easy to miss.
        const hint = el('div', 'muted');
        const sayWhen = () => {
          if (!w.value) { hint.textContent = ''; return; }
          const ms = new Date(w.value).getTime() - Date.now(), min = Math.round(ms / 60e3);
          const rel = ms < -60e3 ? 'in the past' : min <= 1 ? 'in about a minute' : min < 90 ? `in ${min} min` : min < 48 * 60 ? `in ${Math.round(min / 60)} h` : `in ${Math.round(min / 1440)} days`;
          hint.textContent = `${fmt(new Date(w.value).toISOString())} — ${rel}`;
          hint.style.color = ms < -60e3 ? '#ffb4b4' : '';
        };
        w.addEventListener('input', sayWhen); sayWhen(); lw.appendChild(hint);
        const summary=el('div','schedule-summary');summary.setAttribute('role','status');summary.setAttribute('aria-live','polite');
        const updateSummary=()=>{
          const place=pl.selectedOptions[0]?.textContent||'choose a place';
          const combined=['window','presence','arrival_window'].includes(when.value);
          let message;
          if(when.value==='arrive') message=`When you arrive at ${place}: ${md.value==='once'?'next arrival only':'first arrival of each day'}.`;
          else {
            const valid=w.value&&!Number.isNaN(new Date(w.value).getTime());
            const start=valid?fmt(new Date(w.value).toISOString()):'choose a date and time';
            const interval=Number(repeat.value==='custom'?days.value:repeat.value);
            const repeats=repeat.value==='custom'&&(!Number.isInteger(interval)||interval<1||interval>3650)?'Choose an interval of 1–3650 days.':interval===0?'One occurrence.':`After Done or Skip, repeat on the next future date in the schedule (every ${interval===1?'day':interval===7?'week':interval+' days'}).`;
            if(combined){
              const names=dayChoices.filter(d=>d.checked).map(d=>['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][Number(d.value)-1]).join(', ')||'choose allowed days';
              const where=when.value==='presence'?`Only while you are at ${place}. Being there before the window opens counts.`:when.value==='arrival_window'?`Only when you arrive at ${place} during the window.`:'No place required.';
              message=`Start checking from ${start}.\n${names}, ${fromTime.value||'…'}–${toTime.value||'…'} (${zone})${toTime.value<fromTime.value?' — ends the following day':''}. ${where}\n${repeats} Unfinished windows are logged and snoozed using your setting.`;
            }else message=`Show at ${start}. ${repeats}`;
          }
          summary.textContent=message;
        };
        for(const control of [when,pl,hb,md,repeat,days,fromTime,toTime,...dayChoices]) {control.addEventListener('change',updateSummary);control.addEventListener('input',updateSummary);}
        w.addEventListener('input',updateSummary);
        const saveLabel=compact?'Save reminder':editing.id?'Save changes':editing.kind==='rule'?'Add rule':'Add task';
        const addMsg=el('div','msg');addMsg.setAttribute('role','status');addMsg.setAttribute('aria-live','polite');
        const add=el('button','primary',saveLabel);add.type='button';
        let locked=[];
        // The R064 create RPC returns the original row for a repeated request
        // ID, even if the retry payload changed. Track dispatched native timed
        // creates within this one editor; never rotate the key or replay on reconnect.
        let nativeTimedAttempted=false;
        async function confirmNativeTimedRetry(id,args,current){
          const unavailable=()=>Error('Reminder save could not be verified. Your draft is retained. Reconnect and retry, or close and review your reminders.');
          if(typeof id!=='string'||!id||!current()||navigator.onLine===false)throw unavailable();
          let row;
          try{
            row=await workspaceReads(current,read=>read(supabase.from('akatsuki_broadcasts')
              .select('id,user_id,request_id,title,body,due_at,category,repeat_days,timezone,state')
              .eq('user_id',opts.owner).eq('request_id',args.p_request_id).eq('id',id).maybeSingle()));
          }catch(e){throw unavailable();}
          if(!current()||navigator.onLine===false||!row||row.id!==id||
            row.user_id!==opts.owner||row.request_id!==args.p_request_id)throw unavailable();
          // Match the existing R058 btrim(text) and nullif(body,'') contract.
          const trimSpaces=v=>String(v??'').replace(/^ +| +$/g,'');
          if(row.title!==trimSpaces(args.p_title)||row.body!==(trimSpaces(args.p_body)||null)||
            !sameTime(row.due_at,args.p_due_at)||row.category!==args.p_category||
            row.repeat_days!==args.p_repeat_days||row.timezone!==args.p_timezone||row.state!=='scheduled'){
            throw Error('An earlier save exists with different details or state. Your draft is retained. Close and review that reminder before creating another.');
          }
        }
        const beginSave=()=>{
          locked=[...box.querySelectorAll('button,input,textarea,select')].filter(control=>!control.disabled);
          locked.forEach(control=>control.disabled=true);add.textContent='Saving…';
          addMsg.className='msg';addMsg.textContent='Saving reminder…';box.setAttribute('aria-busy','true');
        };
        const endSave=()=>{locked.forEach(control=>control.disabled=false);locked=[];add.textContent=saveLabel;addMsg.textContent='';box.removeAttribute('aria-busy');};
        // RR4 reconciles native timed retries with a saved-row read. The other
        // save contracts still need an exact endpoint/payload binding after a
        // lost acknowledgement; changing modes must not bypass that binding.
        let pendingSave=null,savedSummary='';
        const rejectedSave=error=>{
          const code=typeof error?.code==='string'?error.code:'';
          // These returned SQL errors abort the RPC transaction. AK102 is the
          // reminder creator's input rejection (R058/R017). Connection errors,
          // unknown codes and 40003 (completion unknown) remain uncertain.
          return /^(22|23)[0-9A-Z]{3}$/.test(code)||['P0001','AK102','42501','40001','40P01'].includes(code);
        };
        const reconcileSave=()=> 'The previous save is not confirmed. '+(pendingSave?.retryable?
          'Restore its original details to retry, or copy this draft before you close and refresh to check your reminders.':
          'Copy this draft before you close and refresh to check your reminders. Check the earlier result before creating another reminder.');
        const uncertainSave=error=>Error((error?.message||String(error))+' '+(pendingSave?.retryable?
          'Save not confirmed. Retry without changing these details, or copy this draft before you close and refresh to check your reminders.':
          'Save not confirmed. Copy this draft before you close and refresh to check whether it was saved before trying again.'));
        async function saveRpc(name,args,retryable=true){
          const signature=JSON.stringify([name,args]),wasUncertain=!!pendingSave;
          if(pendingSave&&(!pendingSave.retryable||pendingSave.signature!==signature))throw Error(reconcileSave());
          const attempt=pendingSave||{signature,retryable,summary:summary.textContent};
          // Validation and owner/revision checks happen before this point.
          pendingSave=attempt;
          let result;
          try{result=await supabase.rpc(name,args);}catch(error){throw uncertainSave(error);}
          if(!result||typeof result!=='object'||!Object.hasOwn(result,'error'))throw uncertainSave(Error('Save response could not be verified.'));
          if(result.error){
            // A later rejection cannot establish whether an earlier call
            // committed. Only a definite first rejection releases the draft.
            if(!wasUncertain&&rejectedSave(result.error)){pendingSave=null;return result;}
            throw uncertainSave(result.error);
          }
          savedSummary=attempt.summary;
          return result;
        }
        add.onclick = async () => {
          if(!current()||add.disabled)return;
          if(navigator.onLine===false){addMsg.textContent='Offline — reconnect before saving. Your reminder draft is retained.';return;}
          addMsg.className = 'msg'; addMsg.textContent = '';
          // A different scheduling mode can bypass or reuse the original timed
          // request key under a different contract. Do not dispatch that mutation
          // while a prior timed save has not been reconciled.
          if(workspace&&nativeTimedAttempted&&when.value!=='time'){
            addMsg.textContent='An earlier timed save is not confirmed. Restore At a time to retry, or close and review your reminders before changing the schedule type.';
            return;
          }
          if (!t.value.trim()) { addMsg.textContent = 'Give it a title.'; return; }
          if(workspace&&needsPlace()&&locationState!=='ready'){addMsg.textContent='Load your place options before saving this location reminder.';return;}
          if (when.value === 'arrive') {
            if (!pl.value) { addMsg.textContent = 'Pick a place.'; return; }
            beginSave();
            const isArea = pl.value.startsWith('a:'), id = pl.value.slice(2);
            let r;
            try {
              if(workspace)await verifyWorkspaceTarget(current);
              if(!current())return;
              const args = { p_place_id: isArea ? null : id, p_area_id: isArea ? id : null, p_title: t.value, p_body: b.value || null, p_mode: md.value };
              r = editing.kind === 'arrival'
                ? await saveRpc('akatsuki_broadcast_rule_edit', {...args, p_id: editing.id})
                : await saveRpc('akatsuki_broadcast_rule_add', {...args, p_app: app},false);
            } catch (error) { r = {error}; }
            if(!current())return;
            endSave();
            if (r.error) { addMsg.textContent = r.error.message; return; }
            if(workspace&&compact)savedConfirmation(box,savedSummary);else navigate(folderId); return;
          }
          if (!w.value || Number.isNaN(new Date(w.value).getTime())) { addMsg.textContent = 'Choose a date and time.'; return; }
          if ((!editing.id || editing.kind === 'arrival') && new Date(w.value).getTime() < Date.now() - 60e3) { addMsg.textContent = 'That time has already passed — check the date.'; return; }
          const interval = Number(repeat.value === 'custom' ? days.value : repeat.value);
          if (!Number.isInteger(interval) || interval < (repeat.value === 'custom' ? 1 : 0) || interval > 3650) { addMsg.textContent = 'Choose an interval of 1–3650 days.'; return; }
          beginSave();
          let error;
          try {
            if(workspace)await verifyWorkspaceTarget(current);
            if(!current())return;
            const combined=['window','presence','arrival_window'].includes(when.value);
            if (sourceTask || combined || condition) {
              const selectedDays=dayChoices.filter(x=>x.checked).map(x=>Number(x.value));
              if (combined && (!fromTime.value||!toTime.value||fromTime.value===toTime.value||!selectedDays.length)) throw new Error('Choose different start/end times and at least one day.');
              if (combined && when.value!=='window' && !pl.value) throw new Error('Choose a place.');
              const c=combined?{mode:({window:'time',presence:'presence',arrival_window:'arrival'})[when.value],window_start:fromTime.value,window_end:toTime.value,weekdays:selectedDays,place_id:when.value!=='window'&&pl.value.startsWith('p:')?pl.value.slice(2):null,area_id:when.value!=='window'&&pl.value.startsWith('a:')?pl.value.slice(2):null}:null;
              if(sourceTask) {
                ({error}=await saveRpc('akatsuki_app_task_save',{p_source_app:app,p_source_task_id:sourceTask.sourceTaskId,p_task_type:sourceTask.type||'other',p_source_url:sourceTask.url||null,p_title:t.value,p_body:b.value,p_due_at:editing.due_at&&w.value===localInput(new Date(editing.due_at))?editing.due_at:new Date(w.value).toISOString(),p_repeat_days:interval,p_timezone:zone,p_category:folderId,p_request_id:requestId,p_conditions:c,p_expected_id:editing.id||null}));
              } else ({error}=await saveRpc('akatsuki_conditioned_save',{p_id:editing.kind==='arrival'?null:editing.id||null,p_arrival_id:editing.kind==='arrival'?editing.id:null,p_title:t.value,p_body:b.value,p_due_at:editing.due_at&&w.value===localInput(new Date(editing.due_at))?editing.due_at:new Date(w.value).toISOString(),p_repeat_days:interval,p_timezone:zone,p_category:folderId,p_app:app,p_request_id:requestId,p_conditions:c}));
            } else if (editing.kind === 'arrival') {
              ({error} = await saveRpc('akatsuki_broadcast_rule_to_time', {p_id:editing.id,p_title:t.value,p_body:b.value,p_due_at:new Date(w.value).toISOString(),p_repeat_days:interval,p_timezone:zone,p_app:app}));
            } else if (editing.id) {
              ({error} = await saveRpc('akatsuki_broadcast_manage', {p_id:editing.id,p_action:'edit',p_title:t.value,p_body:b.value,p_due_at:w.value === localInput(new Date(editing.due_at)) ? editing.due_at : new Date(w.value).toISOString(),p_repeat_days:interval}));
            } else {
              const args={p_title:t.value,p_body:b.value||null,p_due_at:new Date(w.value).toISOString(),p_app:app,p_category:category.value,p_repeat_days:interval,p_timezone:zone,p_request_id:requestId};
              // Do not set RR4's native-mode latch for a blocked transition:
              // the original conditioned/arrival draft must remain retryable.
              if(workspace&&pendingSave)throw Error(reconcileSave());
              const retryNative=workspace&&nativeTimedAttempted;
              if(workspace)nativeTimedAttempted=true;
              const submittedSummary=summary.textContent;
              const result=workspace?await supabase.rpc('akatsuki_broadcast_create',args):await saveRpc('akatsuki_broadcast_create',args);
              if(!current())return;
              error=result.error;
              if(!error&&retryNative)await confirmNativeTimedRetry(result.data,args,current);
              if(!error&&workspace)savedSummary=submittedSummary;
            }
          } catch (e) { error = e; }
          if(!current())return;
          endSave();
          if (error) { addMsg.textContent = error.message||String(error); return; }
          if(compact) {
            savedConfirmation(box,savedSummary,!!sourceTask);
          } else if(sourceTask) { close(); opts.onSaved?.(); } else navigate(folderId);
        };
        const saveBar=el('div','save-bar');saveBar.append(add,addMsg);
        if(compact) {
          const advanced=el('details','editor-options');advanced.open=!!condition||editing.kind==='arrival';
          advanced.appendChild(el('summary',null,'Message and advanced scheduling'));
          const fields=el('div');fields.append(lb,lwhen,conversionHint,lhb,lpl,lmd,fromLabel,toLabel,dayPresets,weekBox,conditionHint,recurrenceHint);
          if(workspace)fields.append(locationStatus,locationRetry);
          advanced.appendChild(fields);
          box.append(lt,lw,lr,ld,advanced,summary,saveBar);
        } else box.append(lt,lb,lwhen,conversionHint,lhb,lpl,lmd,lw,fromLabel,toLabel,dayPresets,weekBox,conditionHint,lr,ld,recurrenceHint,summary,saveBar);
        showWhen();updateSummary();
        if(workspaceTarget?.action==='reschedule')dateInput.focus();
        return;
      }

      // R062: arrival rules
      const { data: rules } = await supabase.from('akatsuki_broadcast_rules').select('id,place_id,area_id,title,body,mode,state,last_fired_at,fired_count')
        .eq('state', 'active').order('created_at');
      if (!current()) return;
      appendRules(box,rules,places,areas,current);
      appendScheduled(box,sched,current);
      const {data: history, error: historyError} = await supabase.from('akatsuki_broadcasts').select('id,title,state,done_at,done_by,due_at,category').in('state',['done','skipped','cancelled']).order('updated_at',{ascending:false}).limit(100);
      if (!current()) return;
      if (historyError) box.appendChild(el('div','msg',historyError.message));
      appendArchive(box,history);

      // History is deliberately separate from Archive: it records repeated actions.
      const eventResult = await supabase.from('akatsuki_task_events').select('id,event_type,happened_at,app,details,task_id').order('happened_at',{ascending:false}).limit(100);
      if (!current()) return;
      appendActivity(box,eventResult);
      if (folderId) return;
      await renderSettings(box,current);
    }

    function open(settings=false,deferRender=false) {
      if(!active()||!root)return;
      sourceTask=null;
      if (sheet) return;
      settingsMode=settings===true;
      sheet = el('div', 'sheet'); sheet.appendChild(el('div', 'box'));
      sheet.addEventListener('click', (e) => { if (e.target === sheet && !sheet.querySelector('.box[aria-busy=true]')) close(); });
      folderId = null; editor = null; root.appendChild(sheet); if(!deferRender)render();
    }
    function close() { clearDirectoryReads();abortWorkspaceRead();workspaceTarget=null;sourceTask=null; ++renderVersion; if (sheet) { sheet.remove(); sheet = null; opts.onClosed?.(); } }

    return {
      mount(openFromHash=true) {
        if(host||!active())return this;
        host=document.createElement('div'); host.setAttribute('data-akatsuki-broadcast-panel', '');
        root = host.attachShadow({ mode: 'open' });
        const s = document.createElement('style'); s.textContent = CSS; root.appendChild(s);
        const fab = el('button', 'fab', '📣'); fab.title = 'Broadcasts'; fab.setAttribute('aria-label', 'Broadcasts');
        fab.style.bottom = `calc(${opts.bottom ?? 16}px + env(safe-area-inset-bottom, 0px))`;
        fab.onclick = open; if(!opts.hideLauncher) root.appendChild(fab);
        document.body.appendChild(host);
        if (openFromHash && location.hash === '#broadcast') open();
        return this;
      },
      unmount() { clearDirectoryReads();abortWorkspaceRead();workspaceTarget=null;++renderVersion; sourceTask=null; if (host) host.remove(); host = null; root = null; sheet = null; },
      openSettings() { if(!active()||sheet?.querySelector('.box[aria-busy=true]'))return;this.mount(false);if(sheet)close();open(true); },
      openNew() {
        if(!active()||sheet?.querySelector('.box[aria-busy=true]'))return;
        if(workspace){this.mount(false);if(sheet)return;open(false,true);navigate('general',{kind:'task'});return;}
        this.mount();if(sheet)close();open();navigate('general',{kind:'task'});
      },
      async openWorkspaceReminder(seed,action){
        if(!workspace||!active()||sheet||navigator.onLine===false||!seed||!activeStatuses.includes(seed.status)||
          !['edit','reschedule','cancel'].includes(action)||(action==='reschedule'&&seed.status==='waiting_for_arrival'))return;
        this.mount(false);open(false,true);
        const version=++renderVersion,box=sheet.querySelector('.box'),current=()=>active()&&!!sheet&&version===renderVersion;
        const dismiss=el('button','small','Close');dismiss.onclick=close;
        box.replaceChildren(el('div','muted','Loading reminder…'),dismiss);
        try{
          const target=await workspaceTargetRead(seed,current,true);
          if(!current())return;
          workspaceTarget={...target,seed:{...seed},action};
          if(action==='cancel')renderCancel(workspaceTarget,current,box);
          else navigate(target.row.category||'general',target.row);
        }catch(e){if(current())box.replaceChildren(el('div','msg',e.message||String(e)),dismiss);}
      },
      async openTask(seed) {
        if(!active())return;
        if(seed.sourceTaskId==null || !String(seed.sourceTaskId).trim()) throw new Error('Task ID required');
        this.mount();close();open();
        const version=++renderVersion;const box=sheet.querySelector('.box');box.replaceChildren(el('div','muted','Loading task status…'));
        try {
          const {data:status,error}=await supabase.from('akatsuki_task_status').select('*').eq('source_app',app).eq('source_task_id',String(seed.sourceTaskId)).maybeSingle();if(error) throw error;
          if(!active()||!sheet||version!==renderVersion)return;
          let row=null,c=null;
          if(status?.occurrence_id && ['scheduled','pending','snoozed','paused','waiting_for_conditions'].includes(status.status)) {
            const result=await supabase.from('akatsuki_broadcasts').select('*').eq('id',status.occurrence_id).maybeSingle();if(result.error)throw result.error;row=result.data;
            if(!row || !['scheduled','paused'].includes(row.state))throw new Error('Task changed. Close and reopen to refresh.');
            if(!active()||!sheet||version!==renderVersion)return;
            const cr=await supabase.from('akatsuki_task_conditions').select('*').eq('task_id',status.id).maybeSingle();if(cr.error)throw cr.error;c=cr.data;
          }
          if(!active()||!sheet||version!==renderVersion)return;
          sourceTask={...seed,sourceTaskId:String(seed.sourceTaskId),status:status?.status,last_result:status?.last_result};
          navigate(row?.category||seed.category||'general',row?{...row,conditions:c,kind:'task'}:{title:seed.title,body:seed.body||'',kind:'task'});
        } catch(error) { if(active()&&sheet&&version===renderVersion){box.replaceChildren(el('div','msg',error.message||String(error)));const back=el('button',null,'Close');back.onclick=close;box.appendChild(back);} }
      },
      open, close
    };
  }
  window.AkatsukiBroadcastPanel = AkatsukiBroadcastPanel;
})();
