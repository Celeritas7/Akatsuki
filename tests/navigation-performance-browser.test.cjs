// UX1: actual runtime, stalled reads and repeated navigation. All transport and
// accounts are synthetic; every external request is intercepted or aborted.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const ORIGIN='https://navigation-fixture.test';

function installClient(){
  if(window.fixtureClient)return;
  let owner='owner-a';const listeners=new Set(),pending=new Set();
  const group=table=>table==='akatsuki_task_status'||table==='akatsuki_broadcasts'?'reminders':
    table.startsWith('akatsuki_contract_')?'registry':'hub';
  window.fixtureHold=new Set(['reminders','hub','registry']);
  window.fixtureFail=new Set();window.fixtureReads=[];window.fixtureWrites=[];
  window.fixtureRelease=kind=>{
    fixtureHold.delete(kind);
    for(const p of [...pending])if(p.kind===kind)p.finish();
  };
  const session=()=>owner?{user:{id:owner,email:owner+'@example.test'},access_token:owner+'-token'}:null;
  window.fixtureSwitch=id=>{owner=id;for(const fn of listeners)fn(id?'SIGNED_IN':'SIGNED_OUT',session());};
  const client={
    auth:{getSession:async()=>({data:{session:session()}}),
      onAuthStateChange:fn=>{listeners.add(fn);return {data:{subscription:{unsubscribe:()=>listeners.delete(fn)}}};},
      signOut:async()=>{fixtureSwitch(null);return {};}
    },
    rpc:async(name,args)=>{
      if(name!=='akatsuki_broadcast_feed')fixtureWrites.push({name,args});
      return {data:[],error:null};
    },
    from(table){
      const captured=owner,filters=[];let options={},fields='',signal;
      const read=()=>new Promise(resolve=>{
        const kind=group(table),entry={table,owner:captured,fields,head:!!options.head,filters,aborted:false};
        fixtureReads.push(entry);
        const candidates=table==='akatsuki_task_status'?[{id:'task-'+captured,user_id:captured,source_app:'wf',
          source_task_id:'source-'+captured,source_url:null,occurrence_id:'occurrence-'+captured,
          display_title:'Reminder for '+captured,status:'scheduled',next_show_at:'2090-01-01T12:00:00Z'}]:
          table==='akatsuki_broadcasts'?[{id:'occurrence-'+captured,user_id:captured,task_id:'task-'+captured,
            title:'Reminder for '+captured,body:'',category:'general',repeat_days:0,state:'scheduled',
            due_at:'2090-01-01T12:00:00Z',show_at:'2090-01-01T12:00:00Z'}]:[];
        const rows=candidates.filter(row=>filters.every(([method,key,value])=>
          method==='eq'?row[key]===value:method==='in'?value.includes(row[key]):true));
        const p={kind,finish(){
          pending.delete(p);signal?.removeEventListener('abort',abort);
          resolve(fixtureFail.has(kind)||!navigator.onLine?{data:null,error:{message:'Fixture unavailable'},count:null}:
            {data:options.head?null:rows,error:null,count:options.count==='exact'?rows.length:null});
        }};
        const abort=()=>{entry.aborted=true;pending.delete(p);resolve({data:null,error:{message:'Aborted'},count:null});};
        if(signal?.aborted)return abort();
        signal?.addEventListener('abort',abort,{once:true});
        if(fixtureHold.has(kind))pending.add(p);else p.finish();
      });
      const q={select(selected,opts){fields=selected;options=opts||{};return q;},
        abortSignal(s){signal=s;return q;},order(){return q;},limit(){return q;},range(){return q;},
        maybeSingle:async()=>({data:null,error:null}),then:(resolve,reject)=>read().then(resolve,reject)};
      for(const method of ['eq','in','gte','lt','not','is','neq','lte','ilike'])q[method]=(...args)=>{filters.push([method,...args]);return q;};
      for(const method of ['insert','upsert','update','delete'])q[method]=(...args)=>{
        fixtureWrites.push({table,method,args});return q;
      };
      return q;
    }
  };
  window.fixtureClient=client;window.supabase={createClient:()=>client};
}

test('UX1 actual runtime stays navigable during slow/offline reads at desktop, phone and tablet widths', {timeout:90000},async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  const root=process.cwd(),errors=[];
  const umd=(pkg,file)=>fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')),'umd',file),'utf8');
  try{
    for(const [width,height] of [[1200,850],[390,844],[820,1180]]){
      const context=await browser.newContext({viewport:{width,height},isMobile:width<900,hasTouch:width<900,
        timezoneId:'Asia/Tokyo',serviceWorkers:'block'});
      const page=await context.newPage();page.setDefaultTimeout(5000);
      page.on('pageerror',e=>errors.push(width+': '+e.message));
      await page.addInitScript({content:umd('react','react.production.min.js')+'\n'+umd('react-dom','react-dom.production.min.js')+
        '\nlocalStorage.setItem("akatsuki_loc_on","0");'});
      await page.route('**/*',route=>{
        const u=new URL(route.request().url());
        if(u.hostname==='cdn.jsdelivr.net'&&u.pathname.includes('supabase-js'))
          return route.fulfill({contentType:'application/javascript',body:'('+installClient.toString()+')();'});
        if(u.origin!==ORIGIN)return route.abort();
        if(u.pathname==='/js/config.js')return route.fulfill({contentType:'application/javascript',
          body:"window.AKATSUKI_CONFIG={SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'};window.AKATSUKI_BUILD='fixture';"});
        const file=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':decodeURIComponent(u.pathname)));
        if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:'Not found'});
        return route.fulfill({path:file});
      });
      await page.goto(ORIGIN+'/');
      const heading=name=>page.getByRole('heading',{name,exact:true});
      const summary=page.getByRole('region',{name:'Reminder overview',exact:true});
      const nav=page.getByRole('navigation',{name:width>=900?'Primary navigation':'Sections',exact:true});
      const choose=async name=>{
        if(width<900&&['Channel','Board','Standing'].includes(name)){
          await nav.getByRole('button',{name:'Daily',exact:true}).click();
          await page.getByRole('navigation',{name:'Daily sections',exact:true}).getByRole('button',{name:new RegExp(name)}).click();
        }else await nav.getByRole('button',{name:new RegExp(name)}).click();
      };
      await heading('Today').waitFor();
      await page.waitForFunction(()=>fixtureReads.filter(r=>r.table==='akatsuki_task_status'&&!r.fields.includes('occurrence_id')).length===1);
      for(let round=0;round<3;round++){
        for(const [section,title] of [['Reminders','Reminders'],['Channel','Before the day locks'],['Board','The board'],
          ['Standing','Standing'],['Hub','The hub'],['Contracts','Contracts'],['Today','Today']]){
          await choose(section);await heading(title).waitFor();
        }
      }
      assert.equal(await page.evaluate(()=>fixtureReads.filter(r=>r.table==='akatsuki_task_status'&&!r.fields.includes('occurrence_id')).length),1,'switches share the pending summary read');
      assert.equal(await page.evaluate(()=>fixtureReads.filter(r=>r.table==='akatsuki_broadcasts'&&r.head).length),1);
      assert.deepEqual(await page.evaluate(()=>fixtureWrites),[],'section changes never dispatch writes');

      await page.evaluate(()=>fixtureRelease('reminders'));
      await summary.getByText('Reminder for owner-a',{exact:true}).waitFor();
      // Navigation revalidates even recent results so a source-app action is
      // not hidden by a time-based cache. Repeated refreshes share that read.
      await page.evaluate(()=>fixtureHold.add('reminders'));
      await choose('Reminders');await choose('Today');
      await summary.getByText(/Refreshing reminders… Showing last verified results/).waitFor();
      await summary.getByText('Reminder for owner-a',{exact:true}).waitFor();
      await summary.getByRole('button',{name:'Refresh',exact:true}).click();
      assert.equal(await page.evaluate(()=>fixtureReads.filter(r=>r.table==='akatsuki_task_status'&&!r.fields.includes('occurrence_id')).length),2);
      await choose('Board');await heading('The board').waitFor();
      await context.setOffline(true);
      await page.waitForFunction(()=>fixtureReads.filter(r=>r.table==='akatsuki_task_status'&&!r.fields.includes('occurrence_id')&&r.aborted).length===1);
      await choose('Reminders');await heading('Reminders').waitFor();
      await page.getByRole('region',{name:'Reminder list',exact:true}).getByText(/Sign in and connect|offline|connect to refresh/i).waitFor();
      assert.equal(await summary.getByText('Reminder for owner-a',{exact:true}).count(),0);
      await choose('Channel');await heading('Before the day locks').waitFor();
      await choose('Today');await heading('Today').waitFor();
      await page.evaluate(()=>{fixtureFail.add('reminders');fixtureRelease('reminders');});
      await context.setOffline(false);
      await summary.getByText('Reminder data unavailable. Refresh to try again.',{exact:true}).waitFor();
      await page.evaluate(()=>fixtureFail.delete('reminders'));
      await summary.getByRole('button',{name:'Refresh',exact:true}).click();
      await summary.getByText('Reminder for owner-a',{exact:true}).waitFor();
      // A replacement account retires both the visible snapshot and old read.
      await page.evaluate(()=>fixtureHold.add('reminders'));
      await summary.getByRole('button',{name:'Refresh',exact:true}).click();
      await page.evaluate(()=>fixtureSwitch('owner-b'));
      await page.waitForFunction(()=>fixtureReads.some(r=>r.table==='akatsuki_task_status'&&r.owner==='owner-b'));
      assert.equal(await summary.getByText('Reminder for owner-a',{exact:true}).count(),0);
      await page.evaluate(()=>fixtureRelease('reminders'));
      await summary.getByText('Reminder for owner-b',{exact:true}).waitFor();
      assert.equal(await summary.getByText('Reminder for owner-a',{exact:true}).count(),0);
      assert.deepEqual(await page.evaluate(()=>fixtureWrites),[]);
      assert(await page.locator('body').evaluate(e=>e.scrollWidth<=innerWidth+2),'layout fits '+width);
      await context.close();
    }
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
