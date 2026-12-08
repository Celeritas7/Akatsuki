// UX2 exercises the actual application, with account-owned fixture data and
// every external request intercepted or blocked. No hosted account or write.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const ORIGIN='https://reminder-browsing-fixture.test';
const NOW='2026-12-07T03:00:00Z',TODAY='2026-12-07';

function installClient(){
  if(window.fixtureClient)return;
  let owner='owner-a';const listeners=new Set(),pending=new Set();
  window.fixtureReads=[];window.fixtureWrites=[];window.fixturePermissionRequests=0;
  window.fixtureHold=false;window.fixtureFail=false;window.fixtureIgnoreAbort=false;
  window.fixtureHoldScheduleHistory=false;window.fixtureHoldDirectory=false;window.fixtureHoldPlaces=false;window.fixtureFailPlaces=false;
  // Opt-in for the native reminder reliability case only. This models the
  // existing R064 owner/request-key contract; it is not a hosted SQL test.
  const created=new Map();
  window.fixtureCreated=()=>[...created.values()];
  window.fixtureNativeCreate=false;window.fixtureLoseCreateAck=false;
  window.fixtureRejectCreate=false;window.fixtureFailNativeReadback=false;
  if(window.Notification)Object.defineProperty(Notification,'requestPermission',{configurable:true,value:async()=>{
    fixturePermissionRequests++;return 'denied';
  }});
  const session=()=>owner?{user:{id:owner,email:owner+'@example.test'},access_token:owner+'-token'}:null;
  window.fixtureSwitch=id=>{owner=id;for(const fn of listeners)fn(id?'SIGNED_IN':'SIGNED_OUT',session());};
  window.fixtureRelease=account=>{
    if(!account)fixtureHold=false;
    for(const p of [...pending])if(!account||p.owner===account)p.finish();
  };
  function dataFor(account){
    const status=[],occurrences=[];
    const add=(key,title,state,source,category,time,repeat=0)=>{
      const task={id:key+'-'+account,user_id:account,source_app:source,source_task_id:key+'-source',
        source_url:'https://source.example.test/'+key,display_title:title,status:state,
        occurrence_id:key+'-active-'+account,next_show_at:time};
      status.push(task);
      occurrences.push({id:task.occurrence_id,user_id:account,task_id:task.id,title,body:'Fixture detail for '+title,
        category,repeat_days:repeat,state:state==='paused'?'paused':'scheduled',due_at:time,show_at:time,timezone:'Asia/Tokyo',rule_id:null,updated_at:'2026-12-07T03:00:00Z'});
      return task;
    };
    const recurring=add('repeat',account==='owner-a'?'Weekly review — next occurrence':'Other account — next occurrence',
      'scheduled','wf','daily','2026-12-08T03:00:00Z',7);
    add('expense','Upcoming expense check','scheduled','cost','expenses','2026-12-09T03:00:00Z');
    add('due','Due receipt','pending','cost','expenses','2026-12-07T01:00:00Z');
    add('snoozed','Snoozed inbox','snoozed','chatak','general','2026-12-07T06:00:00Z');
    add('paused','Paused filing','paused','akatsuki','files','2026-12-08T04:00:00Z');
    add('condition','Waiting expense condition','waiting_for_conditions','cost','expenses','2020-01-01T03:00:00Z');
    status.push({id:'arrival-'+account,user_id:account,source_app:'akatsuki',source_task_id:'arrival-source',
      source_url:null,display_title:'Arrival pickup',status:'waiting_for_arrival',
      occurrence_id:'previous-arrival-'+account,next_show_at:'2020-01-01T03:00:00Z'});
    const done=(id,title,time,source='wf',category='general',taskId=id+'-task',repeat=0)=>{
      occurrences.push({id:id+'-'+account,user_id:account,task_id:taskId,title,body:'Preserved completed detail',
        category,repeat_days:repeat,state:'done',done_at:time,done_by:'akatsuki',
        task:{id:taskId,user_id:account,source_app:source,source_task_id:taskId===recurring.id?'repeat-source':id+'-source',
          source_url:'https://source.example.test/'+id}});
    };
    done('repeat-done','Weekly review — completed occurrence','2026-12-07T02:55:00Z','wf','daily',recurring.id,7);
    for(let i=1;i<=30;i++)done('archive-'+String(i).padStart(2,'0'),'Completed archive '+String(i).padStart(2,'0'),
      new Date(Date.parse('2026-12-07T02:00:00Z')-i*60000).toISOString(),i%2?'chatak':'wf');
    done('yesterday','Yesterday completed review','2026-12-06T03:00:00Z');
    done('older','Older completed review','2026-11-01T03:00:00Z');
    for(const record of created.values()){
      if(record.task.user_id!==account)continue;
      status.push(record.task);occurrences.push(record.occurrence);
    }
    return {akatsuki_task_status:status,akatsuki_broadcasts:occurrences,
      akatsuki_broadcast_rules:[{id:'rule-'+account,user_id:account,place_id:'home',area_id:null,title:'Arrival rule '+account,body:'',mode:'once',state:'active',fired_count:0}],
      akatsuki_places:[{id:'home',user_id:account,label:'Home '+account,lat:35,lng:139,retired_at:null,ord:1}],
      akatsuki_reminder_settings:[{user_id:account,default_snooze_minutes:45}],akatsuki_push_subscriptions:[]};
  }
  const value=(row,key)=>key.split('.').reduce((r,k)=>r?.[k],row);
  const literal=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const like=pattern=>{
    let regex='';for(let i=0;i<pattern.length;i++){
      const char=pattern[i];
      if(char==='\\'&&i+1<pattern.length)regex+=literal(pattern[++i]);
      else regex+=char==='%'?'.*':char==='_'?'.':literal(char);
    }
    return new RegExp('^'+regex+'$','i');
  };
  const cmp=(a,b)=>{
    if(typeof a==='string'&&typeof b==='string'&&/^\d{4}-\d\d-\d\dT/.test(a)&&/^\d{4}-\d\d-\d\dT/.test(b))
      return Date.parse(a)-Date.parse(b);
    return a===b?0:a==null?-1:b==null?1:a<b?-1:1;
  };
  const client={auth:{getSession:async()=>({data:{session:session()}}),
    onAuthStateChange:fn=>{listeners.add(fn);return {data:{subscription:{unsubscribe:()=>listeners.delete(fn)}}};},
    signOut:async()=>{fixtureSwitch(null);return {};}
  },rpc:async(name,args)=>{
    if(name!=='akatsuki_broadcast_feed')fixtureWrites.push({method:'rpc',name,args});
    if(name==='akatsuki_broadcast_create'&&fixtureNativeCreate){
      if(!navigator.onLine||!owner||!args.p_request_id)return {data:null,error:{message:'Fixture create unavailable'}};
      if(fixtureRejectCreate){fixtureRejectCreate=false;return {data:null,error:{message:'Fixture rejected before commit'}};}
      const key=owner+'|'+args.p_request_id;
      if(!created.has(key)){
        const id='native-'+args.p_request_id,taskId=id+'-task';
        const trimSpaces=v=>String(v??'').replace(/^ +| +$/g,'');
        created.set(key,{
          task:{id:taskId,user_id:owner,source_app:'akatsuki',source_task_id:'legacy-broadcast:'+id,
            source_url:null,display_title:trimSpaces(args.p_title),status:'scheduled',occurrence_id:id,next_show_at:args.p_due_at},
          occurrence:{id,user_id:owner,task_id:taskId,request_id:args.p_request_id,title:trimSpaces(args.p_title),body:trimSpaces(args.p_body)||null,
            category:args.p_category,repeat_days:args.p_repeat_days,state:'scheduled',
            due_at:args.p_due_at,show_at:args.p_due_at,timezone:args.p_timezone,rule_id:null,updated_at:args.p_due_at}
        });
      }
      if(fixtureLoseCreateAck){fixtureLoseCreateAck=false;return {data:null,error:{message:'Fixture lost save acknowledgement'}};}
      return {data:created.get(key).occurrence.id,error:null};
    }
    return {data:[],error:null};
  },from(table){
    const account=owner,filters=[],orders=[];let fields='',options={},limit=null,range=null,signal;
    const read=single=>new Promise(resolve=>{
      const isList=fields.includes('occurrence_id')||fields.includes('task:akatsuki_tasks!inner')||
        table==='akatsuki_broadcasts'&&filters.some(([m,k])=>m==='in'&&k==='id');
      const entry={table,owner:account,fields,filters:[...filters],orders:[...orders],range,limit,isList,
        head:!!options.head,aborted:false,settled:false};fixtureReads.push(entry);
      const p={owner:account,finish(){
        if(entry.settled)return;entry.settled=true;pending.delete(p);signal?.removeEventListener('abort',abort);
        if(table==='akatsuki_broadcasts'&&fields.includes('request_id')&&(fixtureFailNativeReadback||!navigator.onLine))
          return resolve({data:null,error:{message:'Fixture readback unavailable'},count:null});
        if((['akatsuki_places','akatsuki_areas'].includes(table)&&fields.includes('retired_at')&&fixtureFailPlaces)||(isList&&(fixtureFail||!navigator.onLine)))return resolve({data:null,error:{message:'Fixture network unavailable'},count:null});
        let rows=(dataFor(account)[table]||[]).filter(row=>filters.every(([method,key,operand,extra])=>{
          const actual=value(row,key),comparison=cmp(actual,operand);
          return method==='eq'||method==='is'?actual===operand:method==='neq'?actual!==operand:
            method==='in'?operand.includes(actual):method==='gte'?comparison>=0:method==='gt'?comparison>0:
            method==='lt'?comparison<0:method==='lte'?comparison<=0:method==='ilike'?like(operand).test(actual||''):
            method==='filter'&&operand==='imatch'?new RegExp(extra,'i').test(actual||''):
            method==='not'&&operand==='is'?actual!==extra:true;
        }));
        const count=rows.length;
        rows.sort((a,b)=>{for(const [key,opts] of orders){const c=cmp(value(a,key),value(b,key));if(c)return opts.ascending===false?-c:c;}return 0;});
        if(range)rows=rows.slice(range[0],range[1]+1);
        if(limit!=null)rows=rows.slice(0,limit);
        entry.ids=rows.map(r=>r.id);
        resolve({data:options.head?null:single?rows[0]||null:rows,error:null,count:options.count==='exact'?count:null});
      }};
      const abort=()=>{
        entry.aborted=true;if(fixtureIgnoreAbort)return;
        if(entry.settled)return;entry.settled=true;pending.delete(p);
        resolve({data:null,error:{message:'Fixture cancelled'},count:null});
      };
      if(signal?.aborted){abort();if(!fixtureIgnoreAbort)return;}
      signal?.addEventListener('abort',abort,{once:true});
      const scheduleHistory=table==='akatsuki_broadcasts'&&filters.some(([method,key,values])=>
        method==='in'&&key==='state'&&Array.isArray(values)&&values.includes('cancelled'));
      const directory=table==='akatsuki_broadcasts'&&fields.includes('snoozes')&&filters.some(([m,k])=>m==='in'&&k==='state');
      const locationOptions=['akatsuki_places','akatsuki_areas'].includes(table)&&fields.includes('retired_at')&&fields.includes('user_id');
      if((isList&&fixtureHold)||(scheduleHistory&&fixtureHoldScheduleHistory)||(directory&&fixtureHoldDirectory)||(locationOptions&&fixtureHoldPlaces))pending.add(p);else p.finish();
    });
    const q={select(selected,opts){fields=selected;options=opts||{};return q;},
      order(key,opts={}){orders.push([key,opts]);return q;},limit(n){limit=n;return q;},
      range(from,to){range=[from,to];return q;},abortSignal(s){signal=s;return q;},
      maybeSingle:()=>read(true),single:()=>read(true),then:(resolve,reject)=>read(false).then(resolve,reject)};
    for(const method of ['eq','is','neq','in','gte','gt','lt','lte','ilike','not','filter'])q[method]=(...args)=>{filters.push([method,...args]);return q;};
    for(const method of ['insert','update','upsert','delete'])q[method]=(...args)=>{fixtureWrites.push({table,method,args});return q;};
    return q;
  }};
  window.fixtureClient=client;window.supabase={createClient:()=>client};
}

async function fixturePage(browser,width=1200){
  const context=await browser.newContext({viewport:{width,height:width===820?1180:850},isMobile:width<900,
    hasTouch:width<900,timezoneId:'Asia/Tokyo',locale:'en-US',serviceWorkers:'block'});
  const page=await context.newPage(),errors=[],transports=[];page.setDefaultTimeout(7000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date(NOW));
  const root=process.cwd(),umd=(pkg,file)=>fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')),'umd',file),'utf8');
  await page.addInitScript({content:umd('react','react.production.min.js')+'\n'+umd('react-dom','react-dom.production.min.js')+
    '\nlocalStorage.setItem("akatsuki_loc_on","0");'});
  await page.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.hostname==='cdn.jsdelivr.net'&&u.pathname.includes('supabase-js'))
      return route.fulfill({contentType:'application/javascript',body:'('+installClient.toString()+')();'});
    if(u.origin!==ORIGIN){
      if(/\/rest\/v1|\/auth\/v1|\.supabase\./.test(u.href))transports.push(u.href);
      return route.abort();
    }
    if(u.pathname==='/js/config.js')return route.fulfill({contentType:'application/javascript',
      body:"window.AKATSUKI_CONFIG={SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'};window.AKATSUKI_BUILD='fixture';"});
    const file=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':decodeURIComponent(u.pathname)));
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:'Not found'});
    return route.fulfill({path:file});
  });
  await page.goto(ORIGIN+'/');
  const nav=page.getByRole('navigation',{name:width>=900?'Primary navigation':'Sections',exact:true});
  const choose=async name=>{
    if(width<900&&['Channel','Board','Standing'].includes(name)){
      await nav.getByRole('button',{name:'Daily',exact:true}).click();
      await page.getByRole('navigation',{name:'Daily sections',exact:true}).getByRole('button',{name:new RegExp(name)}).click();
    }else await nav.getByRole('button',{name:new RegExp(name)}).click();
  };
  const list=page.getByRole('region',{name:'Reminder list',exact:true});
  const view=name=>page.getByRole('navigation',{name:'Reminder views',exact:true}).getByRole('button',{name,exact:true}).click();
  const title=name=>list.getByRole('heading',{name,exact:true});
  await page.getByRole('heading',{name:'Today',exact:true}).waitFor();
  await page.getByRole('region',{name:'Reminder overview',exact:true}).getByText('Weekly review — next occurrence',{exact:true}).waitFor();
  return {context,page,list,choose,view,title,errors,transports};
}

test('UX2 cards, direct lists, completed occurrences, filters and settings work at desktop, phone and tablet widths', {timeout:150000},async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  try{
    for(const width of [320,390,820,1200]){
      const {context,page,list,choose,view,title,errors,transports}=await fixturePage(browser,width);
      const overview=page.getByRole('region',{name:'Reminder overview',exact:true});
      await overview.getByRole('button',{name:'Open Upcoming reminders',exact:true}).click();
      await page.getByRole('heading',{name:'Reminders',exact:true}).waitFor();
      await title('Weekly review — next occurrence').waitFor();
      assert.equal(await list.getByRole('article').count(),2);
      assert.equal(await list.evaluate(e=>!!e.closest('[role="dialog"]')),false,'the list is inline');
      assert.equal(await page.getByRole('dialog').count(),0,'browsing opens no nested dialog');
      const repeat=list.getByRole('article').filter({has:page.getByRole('heading',{name:'Weekly review — next occurrence',exact:true})});
      assert.match(await repeat.innerText(),/Weekly Focus/);
      assert.match(await repeat.innerText(),/Repeats weekly/);
      const summaryReads=await page.evaluate(()=>fixtureReads.filter(r=>r.table==='akatsuki_task_status'&&!r.isList).length);
      for(const [status,expected] of [['Due','Due receipt'],['Snoozed','Snoozed inbox'],['Paused','Paused filing'],
        ['Waiting for conditions','Waiting expense condition'],['Waiting for arrival','Arrival pickup']]){
        await view(status);await title(expected).waitFor();
        assert.equal(await list.getByRole('article').count(),1);
        if(status.startsWith('Waiting')||status==='Paused'){
          assert.equal(await list.getByLabel('From date',{exact:true}).isDisabled(),true);
          assert.equal(await list.getByLabel('To date',{exact:true}).isDisabled(),true);
          assert(!((await list.getByRole('article').innerText()).includes('2020')),'conditions and arrival do not promise old alarm times');
        }
      }
      assert.equal(await page.evaluate(()=>fixtureReads.filter(r=>r.table==='akatsuki_task_status'&&!r.isList).length),summaryReads,
        'the Reminders page does not reread Today summaries');
      await choose('Today');
      await overview.getByRole('button',{name:'Open Due now reminders',exact:true}).click();
      await title('Due receipt').waitFor();
      await choose('Today');
      await overview.getByRole('button',{name:'Open completed reminders for today',exact:true}).click();
      await title('Weekly review — completed occurrence').waitFor();
      assert.equal(await list.getByLabel('From date',{exact:true}).inputValue(),TODAY);
      assert.equal(await list.getByLabel('To date',{exact:true}).inputValue(),TODAY);
      assert.equal(await list.getByRole('article').count(),25);
      assert.equal(await title('Weekly review — next occurrence').count(),0,'history shows completed occurrences rather than current status');
      const completed=list.getByRole('article').filter({has:page.getByRole('heading',{name:'Weekly review — completed occurrence',exact:true})});
      assert.match(await completed.innerText(),/Weekly Focus/,'origin stays Weekly Focus although Akatsuki acknowledged it');
      assert.match(await completed.innerText(),/Preserved completed detail/);
      const firstPage=await list.getByRole('heading',{level:3}).allTextContents();
      await list.getByRole('button',{name:'Next page',exact:true}).click();
      await title('Completed archive 30').waitFor();
      assert.equal(await list.getByRole('article').count(),6);
      assert.equal(await list.getByRole('button',{name:'Next page',exact:true}).isDisabled(),true);
      const secondPage=await list.getByRole('heading',{level:3}).allTextContents();
      assert(!secondPage.some(t=>firstPage.includes(t)),'completed pagination has no duplicates');
      await list.getByRole('button',{name:'Previous page',exact:true}).click();
      await title('Weekly review — completed occurrence').waitFor();
      await list.getByLabel('Originating application',{exact:true}).selectOption('wf');
      await page.waitForFunction(()=>document.querySelector('[aria-label="Reminder list"]')?.querySelectorAll('article').length===16);
      await list.getByLabel('Category',{exact:true}).selectOption('daily');
      await page.waitForFunction(()=>document.querySelector('[aria-label="Reminder list"]')?.querySelectorAll('article').length===1);
      await list.getByLabel('Search reminders',{exact:true}).fill('weekly review');
      await page.waitForFunction(()=>fixtureReads.some(r=>r.isList&&r.filters.some(f=>f[0]==='ilike'&&f[2]==='%weekly review%')));
      await title('Weekly review — completed occurrence').waitFor();
      const narrowed=await page.evaluate(()=>fixtureReads.filter(r=>r.fields.includes('task:akatsuki_tasks!inner')).at(-1));
      assert(narrowed.filters.some(f=>f[0]==='eq'&&f[1]==='task.source_app'&&f[2]==='wf'));
      assert(narrowed.filters.some(f=>f[0]==='eq'&&f[1]==='category'&&f[2]==='daily'));
      assert(narrowed.filters.some(f=>f[0]==='eq'&&f[1]==='task.user_id'&&f[2]==='owner-a'));
      assert.deepEqual(narrowed.range,[0,24],'filter changes reset completed pagination');
      await list.getByRole('button',{name:'Clear filters',exact:true}).click();
      await title('Weekly review — completed occurrence').waitFor();
      assert.equal(await list.getByLabel('Search reminders',{exact:true}).inputValue(),'');
      assert.equal(await list.getByLabel('From date',{exact:true}).inputValue(),'');
      assert.equal(await list.getByLabel('To date',{exact:true}).inputValue(),'');
      await view('Upcoming');await title('Weekly review — next occurrence').waitFor();
      await view('Completed');await title('Weekly review — completed occurrence').waitFor();
      assert.equal(await list.getByLabel('From date',{exact:true}).inputValue(),'2026-11-08');
      assert.equal(await list.getByLabel('To date',{exact:true}).inputValue(),TODAY);
      await list.getByLabel('From date',{exact:true}).fill('2026-12-06');
      await list.getByLabel('To date',{exact:true}).fill('2026-12-06');
      await title('Yesterday completed review').waitFor();
      assert.equal(await list.getByRole('article').count(),1,'date range uses the completed occurrence date');
      await list.getByLabel('From date',{exact:true}).fill('2026-11-01');
      await list.getByLabel('To date',{exact:true}).fill('2026-11-01');
      await title('Older completed review').waitFor();
      assert.equal(await list.getByRole('article').count(),1,'older history remains accessible');
      await view('Upcoming');await title('Weekly review — next occurrence').waitFor();
      await list.getByLabel('Originating application',{exact:true}).selectOption('wf');
      await list.getByLabel('Category',{exact:true}).selectOption('daily');
      await list.getByLabel('Search reminders',{exact:true}).fill('next occurrence');
      await page.waitForFunction(()=>fixtureReads.some(r=>r.fields.includes('occurrence_id')&&r.filters.some(f=>f[0]==='ilike'&&f[2]==='%next occurrence%')));
      await title('Weekly review — next occurrence').waitFor();
      assert.equal(await list.getByRole('article').count(),1,'active filters retain the recurring next occurrence');
      await list.getByLabel('Search reminders',{exact:true}).fill('next*');
      await list.getByText('No reminders match these filters.',{exact:true}).waitFor();
      assert(await page.evaluate(()=>fixtureReads.some(r=>r.isList&&r.filters.some(f=>f[0]==='filter'&&f[1]==='display_title'&&f[2]==='imatch'&&f[3]==='next\\*'))),
        'an asterisk in the title search stays literal');
      await list.getByLabel('Search reminders',{exact:true}).fill('next occurrence');
      await title('Weekly review — next occurrence').waitFor();
      assert.equal(await list.getByLabel('From date',{exact:true}).isDisabled(),false);
      assert(await page.locator('body').evaluate(e=>e.scrollWidth<=innerWidth+2),'the reminder list fits '+width);
      const beforeSettings=await page.evaluate(()=>fixtureReads.length);
      await overview.getByRole('button',{name:'Reminder settings',exact:true}).click();
      await page.getByRole('heading',{name:'Reminder settings',exact:true}).waitFor();
      await page.getByText('No device is switched on yet.',{exact:true}).waitFor();
      assert.equal(await page.getByLabel('Default snooze (minutes)',{exact:true}).inputValue(),'45');
      const settingsReads=await page.evaluate(start=>fixtureReads.slice(start),beforeSettings);
      assert.deepEqual(settingsReads.map(r=>r.table).sort(),['akatsuki_push_subscriptions','akatsuki_reminder_settings']);
      assert(settingsReads.every(r=>r.filters.some(f=>f[0]==='eq'&&f[1]==='user_id'&&f[2]==='owner-a')),'settings reads are explicitly owner scoped');
      assert.equal(await page.evaluate(()=>fixturePermissionRequests),0,'opening settings never requests push permission');
      await page.getByRole('button',{name:'Close',exact:true}).click();
      await title('Weekly review — next occurrence').waitFor();
      assert.deepEqual(await page.evaluate(()=>fixtureWrites),[],'browsing, filtering and opening settings never write');
      assert.deepEqual(transports,[],'no hosted REST/Auth request escaped the fixture');
      assert.deepEqual(errors,[]);
      await context.close();
    }
  }finally{await browser.close();}
});

test('UX2 slow, offline and retired-account list reads keep navigation responsive without stale rows or writes', {timeout:60000},async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  try{
    const {context,page,list,choose,view,title,errors,transports}=await fixturePage(browser);
    const overview=page.getByRole('region',{name:'Reminder overview',exact:true});
    await overview.getByRole('button',{name:'Manage reminders',exact:true}).click();
    await title('Weekly review — next occurrence').waitFor();
    await page.evaluate(()=>fixtureHold=true);
    await view('Due');
    await page.waitForFunction(()=>fixtureReads.some(r=>r.isList&&!r.settled&&r.filters.some(f=>f[1]==='status'&&f[2]==='pending')));
    for(const [section,heading] of [['Channel','Before the day locks'],['Board','The board'],['Standing','Standing'],
      ['Hub','The hub'],['Contracts','Contracts'],['Reminders','Reminders']]){
      await choose(section);await page.getByRole('heading',{name:heading,exact:true}).waitFor();
    }
    await view('Snoozed');
    await page.waitForFunction(()=>fixtureReads.some(r=>r.isList&&!r.settled&&r.filters.some(f=>f[1]==='status'&&f[2]==='snoozed')));
    assert(await page.evaluate(()=>fixtureReads.some(r=>r.isList&&r.aborted&&r.filters.some(f=>f[1]==='status'&&f[2]==='pending'))),
      'leaving or replacing a pending view retires its read');
    await page.evaluate(()=>fixtureRelease());
    await title('Snoozed inbox').waitFor();
    assert.equal(await title('Due receipt').count(),0);
    await context.setOffline(true);
    await list.getByText(/Sign in and connect|offline|connect to refresh/i).waitFor();
    assert.equal(await title('Snoozed inbox').count(),0,'offline mode does not present an unverified snapshot');
    await choose('Today');await page.getByRole('heading',{name:'Today',exact:true}).waitFor();
    await choose('Reminders');await page.getByRole('heading',{name:'Reminders',exact:true}).waitFor();
    await page.evaluate(()=>fixtureFail=true);
    await context.setOffline(false);
    await list.getByText(/Reminder list unavailable/).waitFor();
    await page.evaluate(()=>fixtureFail=false);
    await overview.getByRole('button',{name:'Refresh',exact:true}).click();
    await title('Snoozed inbox').waitFor();
    await view('Upcoming');await title('Weekly review — next occurrence').waitFor();
    await page.evaluate(()=>{fixtureHold=true;fixtureIgnoreAbort=true;});
    await overview.getByRole('button',{name:'Refresh',exact:true}).click();
    await page.waitForFunction(()=>fixtureReads.some(r=>r.isList&&r.owner==='owner-a'&&!r.settled));
    await page.evaluate(()=>fixtureSwitch('owner-b'));
    await page.waitForFunction(()=>fixtureReads.some(r=>r.isList&&r.owner==='owner-b'&&!r.settled));
    assert.equal(await title('Weekly review — next occurrence').count(),0,'old account rows disappear immediately');
    await page.evaluate(()=>fixtureRelease('owner-a'));
    assert.equal(await title('Weekly review — next occurrence').count(),0,'late responses cannot restore retired-account rows');
    await page.evaluate(()=>fixtureRelease());
    await title('Other account — next occurrence').waitFor();
    assert.equal(await title('Weekly review — next occurrence').count(),0);
    await page.evaluate(()=>fixtureSwitch(null));
    await page.locator('[data-screen-label="Login"]').waitFor();
    assert.equal(await title('Other account — next occurrence').count(),0,'sign-out clears account-owned reminders');
    assert.deepEqual(await page.evaluate(()=>fixtureWrites),[]);
    assert.deepEqual(transports,[]);assert.deepEqual(errors,[]);
    await context.close();
  }finally{await browser.close();}
});

// UX3 uses the actual UI and shared editor; opening actions is read-only.
test('UX3 active row actions open the exact saved reminder and completed history remains read-only',{timeout:60000},async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  try{
    for(const width of [390,1200]){
      const {context,page,list,title,view,errors,transports}=await fixturePage(browser,width);
      const overview=page.getByRole('region',{name:'Reminder overview',exact:true});
      await overview.getByRole('button',{name:'Open Upcoming reminders',exact:true}).click();
      await title('Weekly review — next occurrence').waitFor();
      const row=list.getByRole('article').filter({has:page.getByRole('heading',{name:'Weekly review — next occurrence',exact:true})});
      const sheet=page.locator('[data-akatsuki-broadcast-panel] .box');
      await row.getByRole('button',{name:'Edit reminder',exact:true}).click();
      await sheet.getByRole('heading',{name:'Edit reminder',exact:true}).waitFor();
      await sheet.getByRole('button',{name:'Save reminder',exact:true}).waitFor();
      assert.equal(await sheet.getByLabel('Title',{exact:true}).inputValue(),'Weekly review — next occurrence');
      assert.equal(await sheet.getByLabel('Repeat',{exact:true}).inputValue(),'7');
      assert.match(await sheet.innerText(),/Weekly Focus/);
      await sheet.getByRole('button',{name:'Close',exact:true}).click();
      await row.getByRole('button',{name:'Reschedule',exact:true}).click();
      await sheet.getByRole('heading',{name:'Reschedule reminder',exact:true}).waitFor();
      await sheet.getByRole('button',{name:'In 10 min',exact:true}).waitFor();
      await sheet.getByRole('button',{name:'Close',exact:true}).click();
      await row.getByRole('button',{name:'Cancel reminder',exact:true}).click();
      await sheet.getByRole('button',{name:'Confirm cancellation',exact:true}).waitFor();
      assert.match(await sheet.innerText(),/Weekly review — next occurrence/);
      await sheet.getByRole('button',{name:'Close',exact:true}).click();
      await view('Completed');
      await title('Weekly review — completed occurrence').waitFor();
      assert.equal(await list.getByRole('button',{name:'Edit reminder',exact:true}).count(),0);
      assert.equal(await list.getByRole('button',{name:'Cancel reminder',exact:true}).count(),0);
      assert.deepEqual(await page.evaluate(()=>fixtureWrites),[]);
      assert.deepEqual(transports,[]);
      assert.deepEqual(errors,[]);
      await context.close();
    }
  }finally{await browser.close();}
});


// Batch 6D: the legacy schedule directory had content-dependent sheet height.
// Hold the actual archive read, then release it while the panel is visible.
test('B6D schedule directory keeps its geometry and close control while history loads and scrolls',{timeout:60000},async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  try{
    for(const width of [390,1200]){
      const {context,page,errors,transports}=await fixturePage(browser,width);
      const overview=page.getByRole('region',{name:'Reminder overview',exact:true});
      await page.evaluate(()=>fixtureHoldScheduleHistory=true);
      await overview.getByRole('button',{name:'Edit schedules',exact:true}).click();
      const sheet=page.locator('[data-akatsuki-broadcast-panel] .workspace-schedules .box');
      await sheet.getByRole('heading',{name:'Reminder schedules',exact:true}).waitFor();
      await sheet.getByText('No device is switched on yet.',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>fixtureReads.some(r=>r.table==='akatsuki_broadcasts'&&!r.settled&&
        r.filters.some(f=>f[0]==='in'&&f[1]==='state'&&f[2].includes('cancelled')))),false,'closed Archive starts no read');
      await sheet.locator('summary').filter({hasText:'Archive'}).click();
      await page.waitForFunction(()=>fixtureReads.some(r=>r.table==='akatsuki_broadcasts'&&!r.settled&&
        r.filters.some(f=>f[0]==='in'&&f[1]==='state'&&f[2].includes('cancelled'))));
      const before=await sheet.boundingBox();
      assert(before&&before.height>300,'directory has its full scrollable height before archive loads');
      await page.evaluate(()=>{fixtureHoldScheduleHistory=false;fixtureRelease();});
      await sheet.getByText('No device is switched on yet.',{exact:true}).waitFor();
      const after=await sheet.boundingBox();
      assert(after&&Math.abs(after.y-before.y)<=2&&Math.abs(after.height-before.height)<=2,
        'late archive/settings reads do not move or resize the sheet');
      await sheet.getByText('Completed archive 30',{exact:true}).waitFor({state:'attached'});
      assert(await sheet.evaluate(e=>e.scrollHeight>e.clientHeight),'expanded history scrolls internally');
      await sheet.evaluate(e=>{e.scrollTop=e.scrollHeight;});
      assert(await sheet.evaluate(e=>e.scrollTop>0),'bottom is reachable');
      const close=sheet.getByRole('button',{name:'Close',exact:true});
      const cr=await close.boundingBox(),br=await sheet.boundingBox();
      assert(cr&&br&&cr.y>=br.y-1&&cr.y+cr.height<=br.y+br.height+1,'close remains in the visible panel');
      await sheet.evaluate(e=>{e.scrollTop=0;});
      assert(await sheet.evaluate(e=>e.scrollTop<=1),'top is reachable again');
      await close.click();
      assert.equal(await sheet.count(),0);
      await overview.getByRole('button',{name:'New reminder (General)'}).click();
      await page.getByRole('heading',{name:'Set reminder',exact:true}).waitFor();
      assert.equal(await sheet.count(),0,'compact editor retains its previous layout');
      await page.getByRole('button',{name:'Close',exact:true}).click();
      assert.deepEqual(await page.evaluate(()=>fixtureWrites),[]);
      assert.deepEqual(transports,[]);assert.deepEqual(errors,[]);
      await context.close();
    }
  }finally{await browser.close();}
});


// Deterministic latency test: the old directory gated navigation on sequential
// reads; the new shell and editor must work even while those reads are held.
test('B6D-F2 directory and time editor stay usable during pending reads; place failures retry without losing draft',{timeout:60000},async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  try{
    for(const width of [390,820,1200]){
      const {context,page,errors,transports}=await fixturePage(browser,width);
      const overview=page.getByRole('region',{name:'Reminder overview',exact:true});
      const start=await page.evaluate(()=>fixtureReads.length);
      await page.evaluate(()=>{fixtureHoldDirectory=true;fixtureHoldPlaces=true;});
      await overview.getByRole('button',{name:'Edit schedules',exact:true}).click();
      const box=page.locator('[data-akatsuki-broadcast-panel] .box');
      await box.getByRole('button',{name:/^General/}).waitFor();
      await page.waitForFunction(n=>fixtureReads.slice(n).some(r=>r.fields.includes('snoozes')&&!r.settled),start);
      await box.getByText('No device is switched on yet.',{exact:true}).waitFor();
      const initial=await page.evaluate(n=>fixtureReads.slice(n),start);
      assert.equal(initial.some(r=>r.table==='akatsuki_task_events'||r.table==='akatsuki_task_conditions'||r.table==='akatsuki_broadcast_rules'||r.table==='akatsuki_places'||r.table==='akatsuki_areas'),false,'root does not fetch collapsed or irrelevant sections');
      await box.getByRole('button',{name:/^General/}).click();
      await box.getByRole('button',{name:'+ New reminder',exact:true}).waitFor();
      await page.waitForFunction(n=>fixtureReads.slice(n).some(r=>r.table==='akatsuki_task_conditions'&&r.filters.some(f=>f[1]==='user_id')),start);
      await box.getByRole('button',{name:'+ New reminder',exact:true}).click();
      await box.getByLabel('Title',{exact:true}).fill('Draft retained');
      await box.getByRole('button',{name:'In 10 min',exact:true}).click();
      await box.getByRole('button',{name:'Save reminder',exact:true}).waitFor();
      const beforePlaces=await page.evaluate(()=>fixtureReads.length);
      await box.locator('summary').filter({hasText:'Message and advanced scheduling'}).click();
      await box.getByLabel('When',{exact:true}).selectOption('presence');
      await page.waitForFunction(n=>['akatsuki_places','akatsuki_areas'].every(table=>fixtureReads.slice(n).some(r=>r.table===table&&!r.settled)),beforePlaces);
      await box.getByRole('button',{name:'Save reminder',exact:true}).click();
      await box.getByText('Load your place options before saving this location reminder.',{exact:true}).waitFor();
      await page.evaluate(()=>{fixtureFailPlaces=true;fixtureHoldPlaces=false;fixtureHoldDirectory=false;fixtureRelease();});
      await box.getByRole('button',{name:'Retry places',exact:true}).waitFor();
      assert.equal(await box.getByLabel('Title',{exact:true}).inputValue(),'Draft retained');
      await page.evaluate(()=>fixtureFailPlaces=false);
      await box.getByRole('button',{name:'Retry places',exact:true}).click();
      await box.getByLabel('Place',{exact:true}).locator('option').filter({hasText:'Home owner-a'}).waitFor({state:'attached'});
      assert.equal(await box.getByLabel('Place',{exact:true}).inputValue(),'p:home');
      await box.getByRole('button',{name:'Close',exact:true}).click();
      assert.deepEqual(await page.evaluate(()=>fixtureWrites),[]);
      assert.deepEqual(transports,[]);assert.deepEqual(errors,[]);
      await context.close();
    }
  }finally{await browser.close();}
});

test('B6D-F2 location cache stays inside the current account window; history is loaded once per expansion session',{timeout:60000},async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  try{
    const {context,page,errors,transports}=await fixturePage(browser);
    const overview=page.getByRole('region',{name:'Reminder overview',exact:true});
    const box=page.locator('[data-akatsuki-broadcast-panel] .box');
    await overview.getByRole('button',{name:'Edit schedules',exact:true}).click();
    const activity=box.locator('summary').filter({hasText:'Activity history'});
    const start=await page.evaluate(()=>fixtureReads.length);
    await activity.click();await box.getByText('No activity recorded yet. History starts with this update.',{exact:true}).waitFor();
    await activity.click();await activity.click();
    assert.equal(await page.evaluate(n=>fixtureReads.slice(n).filter(r=>r.table==='akatsuki_task_events').length,start),1);
    await box.getByRole('button',{name:/^General/}).click();
    await box.getByText('Arrival rule owner-a',{exact:true}).waitFor();
    const cached=await page.evaluate(()=>fixtureReads.length);
    await box.getByRole('button',{name:'+ New reminder',exact:true}).click();
    await box.locator('summary').filter({hasText:'Message and advanced scheduling'}).click();
    await box.getByLabel('When',{exact:true}).selectOption('presence');
    await box.getByLabel('Place',{exact:true}).locator('option').filter({hasText:'Home owner-a'}).waitFor({state:'attached'});
    assert.equal(await page.evaluate(n=>fixtureReads.slice(n).filter(r=>['akatsuki_places','akatsuki_areas'].includes(r.table)).length,cached),0,'catalog reused in same open window');
    await box.getByRole('button',{name:'Close',exact:true}).click();
    assert.equal(await box.count(),0,'closing retires the previous editor');
    await page.evaluate(()=>{fixtureHoldPlaces=true;fixtureIgnoreAbort=true;});
    await overview.getByRole('button',{name:'＋ New reminder (General)',exact:true}).click();
    await box.locator('summary').filter({hasText:'Message and advanced scheduling'}).click();
    await box.getByLabel('When',{exact:true}).selectOption('presence');
    await page.waitForFunction(()=>fixtureReads.some(r=>r.table==='akatsuki_places'&&r.owner==='owner-a'&&!r.settled));
    await page.evaluate(()=>fixtureSwitch('owner-b'));
    await overview.getByText('Other account — next occurrence',{exact:true}).waitFor();
    await overview.getByRole('button',{name:'＋ New reminder (General)',exact:true}).click();
    await box.locator('summary').filter({hasText:'Message and advanced scheduling'}).click();
    await box.getByLabel('When',{exact:true}).selectOption('presence');
    await page.waitForFunction(()=>fixtureReads.some(r=>r.table==='akatsuki_places'&&r.owner==='owner-b'&&!r.settled));
    await page.evaluate(()=>fixtureRelease('owner-a'));
    assert.equal(await box.getByLabel('Place',{exact:true}).locator('option').filter({hasText:'Home owner-a'}).count(),0);
    await page.evaluate(()=>{fixtureHoldPlaces=false;fixtureRelease();});
    await box.getByLabel('Place',{exact:true}).locator('option').filter({hasText:'Home owner-b'}).waitFor({state:'attached'});
    assert.equal(await box.getByLabel('Place',{exact:true}).locator('option').filter({hasText:'Home owner-a'}).count(),0);
    assert.deepEqual(await page.evaluate(()=>fixtureWrites),[]);
    assert.deepEqual(transports,[]);assert.deepEqual(errors,[]);
    await context.close();
  }finally{await browser.close();}
});


// Native Akatsuki creation (not a linked Weekly Focus form). The running
// application sees actual browser connectivity events; all backend calls
// remain intercepted. The existing same-key retry contract is modelled
// by the fixture above, not verified against a live server.
test('Reminder reliability: native draft survives disconnection, explicit reconnect save and lost acknowledgement retry',{timeout:90000},async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  try{
    for(const width of [390,820,1200]){
      const {context,page,title,errors,transports}=await fixturePage(browser,width);
      try{
        const overview=page.getByRole('region',{name:'Reminder overview',exact:true});
        const box=page.locator('[data-akatsuki-broadcast-panel] .box');
        const field=name=>box.getByLabel(name,{exact:true});
        const save=box.getByRole('button',{name:'Save reminder',exact:true});
        const draft='Native reconnect fixture';
        const writes=()=>page.evaluate(()=>fixtureWrites);
        const values=async()=>Promise.all(['Title','Message','Date','Time','Repeat'].map(name=>field(name).inputValue()));
        await page.evaluate(()=>{fixtureNativeCreate=true;fixtureLoseCreateAck=true;});
        await overview.getByRole('button',{name:'New reminder (General)'}).click();
        await box.getByRole('heading',{name:'Set reminder',exact:true}).waitFor();
        await field('Title').fill(draft);
        await box.getByRole('button',{name:'In 1 hour',exact:true}).click();
        await field('Repeat').selectOption('7');
        await box.locator('summary').filter({hasText:'Message and advanced scheduling'}).click();
        await field('Message').fill('Preserve this synthetic draft');
        const initial=await values();
        assert.equal(initial[0],draft);
        assert.equal(initial[1],'Preserve this synthetic draft');
        assert.equal(initial[4],'7');
        assert.deepEqual(await writes(),[]);
        await context.setOffline(true);
        await page.waitForFunction(()=>navigator.onLine===false);
        await save.click();
        await box.getByText('Offline — reconnect before saving. Your reminder draft is retained.',{exact:true}).waitFor();
        assert.deepEqual(await values(),initial);
        assert.deepEqual(await writes(),[],'offline Save does not dispatch an RPC');
        assert.deepEqual(await page.evaluate(()=>fixtureCreated()),[]);
        await context.setOffline(false);
        await page.waitForFunction(()=>navigator.onLine===true);
        await overview.getByText('Weekly review — next occurrence',{exact:true}).waitFor({state:'attached'});
        assert.deepEqual(await values(),initial);
        assert.deepEqual(await writes(),[],'reconnection does not replay a save');
        await save.click();
        await box.getByText('Fixture lost save acknowledgement',{exact:true}).waitFor();
        assert.deepEqual(await values(),initial,'failed acknowledgement retains every entered field');
        assert.equal(await save.isEnabled(),true);
        const first=await writes();
        assert.equal(first.length,1);
        assert.equal(first[0].name,'akatsuki_broadcast_create');
        assert.ok(first[0].args.p_request_id);
        assert.equal(first[0].args.p_title,draft);
        assert.equal(first[0].args.p_body,initial[1]);
        assert.equal(first[0].args.p_repeat_days,7);
        assert.equal(first[0].args.p_category,'general');
        assert.equal(first[0].args.p_due_at,new Date(initial[2]+'T'+initial[3]+':00+09:00').toISOString());
        assert.equal((await page.evaluate(()=>fixtureCreated())).length,1);
        await save.click();
        await box.getByRole('heading',{name:'Reminder saved',exact:true}).waitFor();
        assert.deepEqual(await writes(),[first[0],first[0]],'explicit retry reuses the complete original request');
        const records=await page.evaluate(()=>fixtureCreated());
        assert.equal(records.length,1,'fixture has one task and one occurrence for the request');
        assert.equal(records[0].task.occurrence_id,records[0].occurrence.id);
        assert.equal(records[0].task.user_id,'owner-a');
        await box.getByRole('button',{name:'Close',exact:true}).click();
        await overview.getByRole('button',{name:'Open Upcoming reminders',exact:true}).click();
        await title(draft).waitFor();
        assert.equal(await title(draft).count(),1);
        assert.deepEqual(await writes(),[first[0],first[0]]);
        assert.deepEqual(transports,[]);assert.deepEqual(errors,[]);
      }finally{await context.close();}
    }
  }finally{await browser.close();}
});


// RR4: same-key replay returns the first saved record, not a write of the
// edited payload. The browser must not claim the edited draft was saved.
test('RR4 timed reminder retry reconciles exact saved details, retains a changed draft and blocks cross-mode replay',{timeout:60000},async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  try{
    const {context,page,title,errors,transports}=await fixturePage(browser,390);
    try{
      const overview=page.getByRole('region',{name:'Reminder overview',exact:true});
      const box=page.locator('[data-akatsuki-broadcast-panel] .box');
      const field=name=>box.getByLabel(name,{exact:true});
      const save=box.getByRole('button',{name:'Save reminder',exact:true});
      const writes=()=>page.evaluate(()=>fixtureWrites);
      const records=()=>page.evaluate(()=>fixtureCreated());
      const open=async()=>{
        await overview.getByRole('button',{name:'New reminder (General)'}).click();
        await box.getByRole('heading',{name:'Set reminder',exact:true}).waitFor();
        await box.locator('summary').filter({hasText:'Message and advanced scheduling'}).click();
        await box.getByRole('button',{name:'In 1 hour',exact:true}).click();
      };
      await page.evaluate(()=>{fixtureNativeCreate=true;fixtureLoseCreateAck=true;});
      await open();
      await field('Title').fill(' Original synthetic reminder ');
      await field('Message').fill(' Original detail ');
      await field('Repeat').selectOption('7');
      await save.click();
      await box.getByText('Fixture lost save acknowledgement',{exact:true}).waitFor();
      const first=(await writes())[0],before=await records();
      assert.equal(before.length,1);
      await field('Title').fill('Edited synthetic reminder');
      await field('Message').fill('Edited detail');
      await box.getByRole('button',{name:'In 3 hours',exact:true}).click();
      await field('Repeat').selectOption('1');
      const draft=await Promise.all(['Title','Message','Date','Time','Repeat'].map(n=>field(n).inputValue()));
      await save.click();
      await box.getByText('An earlier save exists with different details or state. Your draft is retained. Close and review that reminder before creating another.',{exact:true}).waitFor();
      assert.equal(await box.getByRole('heading',{name:'Reminder saved',exact:true}).count(),0);
      assert.deepEqual(await Promise.all(['Title','Message','Date','Time','Repeat'].map(n=>field(n).inputValue())),draft);
      assert.equal(await save.isEnabled(),true);
      const attempts=await writes();
      assert.equal(attempts.length,2);
      assert.equal(attempts[1].args.p_request_id,first.args.p_request_id);
      assert.notEqual(attempts[1].args.p_title,first.args.p_title);
      assert.deepEqual(await records(),before,'retry did not overwrite or duplicate the original');
      const reads=await page.evaluate(()=>fixtureReads.filter(r=>r.fields.includes('request_id')));
      assert(reads.some(r=>r.table==='akatsuki_broadcasts'&&
        [['user_id','owner-a'],['request_id',first.args.p_request_id],['id',before[0].occurrence.id]]
          .every(([key,value])=>r.filters.some(f=>f[0]==='eq'&&f[1]===key&&f[2]===value))));
      await field('When').selectOption('window');
      await save.click();
      await box.getByText('An earlier timed save is not confirmed. Restore At a time to retry, or close and review your reminders before changing the schedule type.',{exact:true}).waitFor();
      assert.deepEqual(await writes(),attempts,'switching mode cannot dispatch a different write');
      await field('When').selectOption('time');
      await field('Title').fill(first.args.p_title);
      await field('Message').fill(first.args.p_body);
      await box.getByRole('button',{name:'In 1 hour',exact:true}).click();
      await field('Repeat').selectOption('7');
      await page.evaluate(()=>fixtureFailNativeReadback=true);
      await save.click();
      await box.getByText('Reminder save could not be verified. Your draft is retained. Reconnect and retry, or close and review your reminders.',{exact:true}).waitFor();
      assert.equal(await field('Title').inputValue(),first.args.p_title);
      assert.equal(await save.isEnabled(),true);
      assert.deepEqual(await records(),before);
      await page.evaluate(()=>fixtureFailNativeReadback=false);
      await save.click();
      await box.getByRole('heading',{name:'Reminder saved',exact:true}).waitFor();
      assert.deepEqual((await writes()).slice(2),[first,first]);
      assert.deepEqual(await records(),before);
      await box.getByRole('button',{name:'Close',exact:true}).click();

      // A first attempt that definitely did not create anything can still be
      // corrected in the open form and retried under the original key.
      await page.evaluate(()=>fixtureRejectCreate=true);
      await open();
      await field('Title').fill('Rejected synthetic draft');
      await save.click();
      await box.getByText('Fixture rejected before commit',{exact:true}).waitFor();
      await field('Title').fill('Corrected synthetic draft');
      await save.click();
      await box.getByRole('heading',{name:'Reminder saved',exact:true}).waitFor();
      const all=await writes();
      assert.equal(all.length,6);
      assert.equal(all[4].args.p_request_id,all[5].args.p_request_id);
      assert.notEqual(all[4].args.p_request_id,first.args.p_request_id);
      assert.equal((await records()).length,2);
      assert.equal((await records())[1].occurrence.title,'Corrected synthetic draft');
      await box.getByRole('button',{name:'Close',exact:true}).click();
      await overview.getByRole('button',{name:'Open Upcoming reminders',exact:true}).click();
      await title('Original synthetic reminder').waitFor();
      await title('Corrected synthetic draft').waitFor();
      assert.equal(await title('Original synthetic reminder').count(),1);
      assert.equal(await title('Edited synthetic reminder').count(),0);
      assert.deepEqual(transports,[]);assert.deepEqual(errors,[]);
    }finally{await context.close();}
  }finally{await browser.close();}
});
