const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    page.setDefaultTimeout(12000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const umd=(pkg,file)=>fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')),'umd',file),'utf8');
    await page.addInitScript({content:umd('react','react.production.min.js')+'\n'+umd('react-dom','react-dom.production.min.js')+'\nlocalStorage.setItem("akatsuki_loc_on","0");'});
    const fake=`(function(){
      if(window.__fixtureSupabaseInstalled) return;
      window.__fixtureSupabaseInstalled=true;
      const owner='fixture-owner';
      window.fixtureMode='ready';window.fixtureReminderMode='ready';window.fixtureReads=[];window.fixtureWrites=[];
      const data={
        akatsuki_task_status:[
          {id:'arrival',user_id:owner,source_task_id:'arrival-source',display_title:'Fixture arrival',source_app:'akatsuki',status:'waiting_for_arrival',next_show_at:'2020-01-01T10:00:00Z'},
          {id:'condition',user_id:owner,source_task_id:'condition-source',occurrence_id:'condition-occurrence',display_title:'Fixture condition',source_app:'cost',status:'waiting_for_conditions',next_show_at:'2020-01-02T10:00:00Z'},
          {id:'scheduled',user_id:owner,source_task_id:'scheduled-source',occurrence_id:'scheduled-occurrence',display_title:'Fixture scheduled',source_app:'chatak',status:'scheduled',next_show_at:'2090-01-01T10:00:00Z'},
          {id:'snoozed',user_id:owner,source_task_id:'snoozed-source',occurrence_id:'snoozed-occurrence',display_title:'Fixture snoozed',source_app:'akatsuki',status:'snoozed',next_show_at:'2090-01-02T10:00:00Z'}
        ],
        akatsuki_broadcasts:[
          {id:'condition-occurrence',user_id:owner,task_id:'condition',title:'Fixture condition',body:'',category:'expenses',repeat_days:0,state:'scheduled',show_at:'2020-01-02T10:00:00Z'},
          {id:'scheduled-occurrence',user_id:owner,task_id:'scheduled',title:'Fixture scheduled',body:'',category:'general',repeat_days:0,state:'scheduled',show_at:'2090-01-01T10:00:00Z'},
          {id:'snoozed-occurrence',user_id:owner,task_id:'snoozed',title:'Fixture snoozed',body:'',category:'general',repeat_days:0,state:'scheduled',show_at:'2090-01-02T10:00:00Z'}
        ],
        akatsuki_contract_apps:[{user_id:owner,app_key:'fixture-app',name:'Fixture App',lifecycle:'proposed',offline_capable:true}],
        akatsuki_contract_services:[{user_id:owner,service_key:'fixture-service',name:'Fixture Service',lifecycle:'active',maintainer:'Fixture Team'}],
        akatsuki_contract_requests:[],
        akatsuki_contract_dependencies:[],
        akatsuki_contract_health:[],
        akatsuki_contract_activity:[],
        akatsuki_contract_versions:[{user_id:owner,service_key:'fixture-service',contract_key:'fixture-contract',version:'1.0.0',lifecycle:'published',specification_text:'{"resources": ["fixture-resource"]}',specification_sha256:'a'.repeat(64),revision:0,reviewed_at:null,reviewed_sha256:null}]
      };
      // Synthetic fixture only: let the review compare unrelated metadata byte-for-byte.
      window.fixtureRegistryMetadata=()=>JSON.parse(JSON.stringify({
        apps:data.akatsuki_contract_apps,services:data.akatsuki_contract_services,versions:data.akatsuki_contract_versions
      }));
      // Simulate the A3C projection from successful fixture mutations. The SQL
      // suite independently verifies the real union of append-only journals.
      const utc6=value=>value.replace('Z','000Z');
      const recordActivity=(category,row,action,result,overrides={})=>{
        const app_key=category==='version'?null:row.app_key,version=category==='dependency'?null:row.version;
        const key=category==='request'?['request',row.request_id,row.revision]:
          category==='version'?[category,row.service_key,row.contract_key,version,row.revision]:
          category==='dependency'?[category,app_key,row.service_key,row.contract_key,row.revision]:
          [category,app_key,row.service_key,row.contract_key,version,row.revision];
        const time=utc6(category==='health'?row.reported_at:new Date().toISOString());
        data.akatsuki_contract_activity.push({user_id:owner,actor_id:owner,event_key:key.join(':'),category,app_key,service_key:row.service_key,
          contract_key:row.contract_key,version,request_id:category==='request'?row.request_id:null,revision:row.revision,action,result,
          occurred_at_utc:time,specification_sha256:category==='version'?(row.specification_sha256||'d'.repeat(64)):null,
          min_version:category==='dependency'?row.min_version:null,max_version:category==='dependency'?row.max_version:null,
          observed_at_utc:category==='health'?utc6(row.observed_at):null,sync_mode:category==='health'?row.sync_mode:null,
          error_code:category==='health'?row.error_code:null,...overrides});
      };
      const sortedActivity=rows=>rows.slice().sort((a,b)=>a.occurred_at_utc===b.occurred_at_utc?(a.event_key<b.event_key?-1:a.event_key>b.event_key?1:0):(a.occurred_at_utc>b.occurred_at_utc?-1:1));
      window.fixtureActivityEvidence=()=>JSON.parse(JSON.stringify(sortedActivity(data.akatsuki_contract_activity)));
      window.fixtureActivityOverflow=()=>{
        // Older synthetic entries only: exercise the bounded view contract.
        for(let i=1;i<=105;i++)recordActivity('version',{service_key:'fixture-service',contract_key:'old-history',version:'1.0.0',revision:i},'save','draft',{occurred_at_utc:'2000-01-01T00:00:00.000000Z'});
      };
      window.fixtureHealthEvidence=()=>JSON.parse(JSON.stringify(data.akatsuki_contract_health));
      window.fixtureHealthRelated=()=>JSON.parse(JSON.stringify({dependencies:data.akatsuki_contract_dependencies,requests:data.akatsuki_contract_requests}));
      window.fixtureCompatibilityEvidence=()=>{
        const versions=data.akatsuki_contract_versions;
        for(const [v,operations] of [['1.2.0',['content.read','progress.read_own']],['1.10.0',['content.read']],['2.0.0',['content.read','progress.read_own']]]){
          versions.push({user_id:owner,service_key:'new-service',contract_key:'compat-contract',version:v,lifecycle:'published',
            specification_text:JSON.stringify({operations,auth_modes:['user-jwt']}),specification_sha256:'c'.repeat(64),revision:2,
            reviewed_at:'2026-11-29T01:00:00Z',reviewed_sha256:'c'.repeat(64)});
        }
      };
      window.fixtureCompatibilityBoundary=()=>{
        data.akatsuki_contract_apps=Array.from({length:250},(_,i)=>({user_id:owner,app_key:'boundary-'+i,name:'Boundary '+i,lifecycle:'active'}));
        data.akatsuki_contract_services=[{user_id:owner,service_key:'boundary-service',name:'Boundary Service',lifecycle:'active'}];
        data.akatsuki_contract_dependencies=data.akatsuki_contract_apps.map(a=>({user_id:owner,app_key:a.app_key,service_key:'boundary-service',contract_key:'boundary-contract',
          min_version:'1.0.0',max_version:'3.0.0',required_operations:['content.read'],optional_operations:[],auth_mode:'user-jwt',importance:'required',offline_fallback:false,active:true,revision:0}));
        data.akatsuki_contract_versions=Array.from({length:250},(_,i)=>({user_id:owner,service_key:'boundary-service',contract_key:'boundary-contract',
          version:'1.'+i+'.0',lifecycle:'published',specification_sha256:'c'.repeat(64),specification_text:JSON.stringify({operations:['content.read'],auth_modes:['user-jwt']}),revision:2}));
      };
      window.fixtureBoundaryDeprecateLatest=()=>{
        const latest=data.akatsuki_contract_versions.find(v=>v.service_key==='boundary-service'&&v.contract_key==='boundary-contract'&&v.version==='1.249.0');
        if(!latest)throw Error('Missing boundary fixture');
        latest.lifecycle='deprecated';latest.revision++;
      };
      const targetEligible=(row)=>data.akatsuki_contract_apps.some(a=>a.user_id===owner&&a.app_key===row.app_key&&a.lifecycle!=='retired')&&
        data.akatsuki_contract_services.some(s=>s.user_id===owner&&s.service_key===row.service_key&&s.lifecycle!=='retired')&&
        data.akatsuki_contract_versions.some(v=>v.user_id===owner&&v.service_key===row.service_key&&v.contract_key===row.contract_key&&v.version===row.version&&v.lifecycle==='published');
      const session={user:{id:owner,email:'fixture@example.test'},access_token:'fixture-token'};
      const client={
        auth:{getSession:async()=>({data:{session}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({})},
        rpc:async(name,args)=>{if(name!=='akatsuki_broadcast_feed')fixtureWrites.push(name);return {data:[],error:null}},
        from(table){
          const source=table==='akatsuki_contract_version_text'?'akatsuki_contract_versions':table;
          const filters=[];let count=false,limit=null;
          const q={select(_fields,opts){count=opts?.count==='exact';return q},
            eq(k,v){filters.push(r=>r[k]===v);return q},
            in(k,v){filters.push(r=>v.includes(r[k]));return q},
            order(){return q},limit(n){limit=n;return q},gte(){return q},lt(){return q},lte(){return q},neq(){return q},is(){return q},not(){return q},
            async maybeSingle(){const rows=(data[source]||[]).filter(r=>filters.every(f=>f(r)));return {data:rows[0]||null,error:null};},
            then(resolve,reject){
              fixtureReads.push(table);
              if(table==='akatsuki_task_status'&&fixtureReminderMode==='missing')return Promise.resolve({data:null,error:{code:'PGRST205'}}).then(resolve,reject);
              if(table.startsWith('akatsuki_contract_')&&fixtureMode==='missing')return Promise.resolve({data:null,error:{code:'PGRST205'}}).then(resolve,reject);
              if(table==='akatsuki_contract_version_text'&&window.fixtureExactMissing)return Promise.resolve({data:null,error:{code:'PGRST205'}}).then(resolve,reject);
              if(table==='akatsuki_contract_activity'&&window.fixtureActivityMissing)return Promise.resolve({data:null,error:{code:'PGRST205'}}).then(resolve,reject);
              if(table==='akatsuki_contract_health'&&window.fixtureHealthMissing)return Promise.resolve({data:null,error:{code:'PGRST205'}}).then(resolve,reject);
              if(table==='akatsuki_contract_dependencies'&&window.fixtureDependencyMissing)return Promise.resolve({data:null,error:{code:'PGRST205'}}).then(resolve,reject);
              if(table==='akatsuki_contract_requests'&&window.fixtureAccessTableMissing)return Promise.resolve({data:null,error:{code:'PGRST205'}}).then(resolve,reject);
              const rows=(data[source]||[]).filter(r=>filters.every(f=>f(r)));
              if(table==='akatsuki_contract_activity'){
                const sorted=sortedActivity(rows),slice=sorted.slice(0,limit??sorted.length);
                if(window.fixtureActivityIncomplete)slice.pop();
                return Promise.resolve({data:slice,error:null,count:count?rows.length:null}).then(resolve,reject);
              }
              return Promise.resolve({data:rows,error:null,count:count?rows.length:null}).then(resolve,reject);
            }
          };return q;
        }
      };
      window.supabase={createClient:(_url,_key,options)=>{
        if(!options?.accessToken)return client;
        return {...client,rpc:async(name,args)=>{
          if(await options.accessToken()!=='fixture-token')throw Error('Unexpected account token');
          fixtureWrites.push(name);
          if(window.fixtureDelayNext===name){window.fixtureDelayNext=null;await new Promise(resolve=>{window.fixtureReleaseWrite=()=>{window.fixtureReleaseWrite=null;resolve();};});}
          if(name==='akatsuki_contract_health_report'){
            const {p_expected_revision:revision,p_report:m}=args;
            const rows=data.akatsuki_contract_health;
            const dep=data.akatsuki_contract_dependencies.find(d=>d.active&&['app_key','service_key','contract_key'].every(k=>d[k]===m[k]));
            const v=data.akatsuki_contract_versions.find(v=>['published','deprecated'].includes(v.lifecycle)&&['service_key','contract_key','version'].every(k=>v[k]===m[k]));
            if(!dep||!v)return {error:{code:'55000'}};
            let row=rows.find(d=>['app_key','service_key','contract_key','version'].every(k=>d[k]===m[k]));
            if(row?row.revision!==revision:revision!==null)return {error:{code:'40001'}};
            if(row&&Date.parse(m.observed_at)<=Date.parse(row.observed_at))return {error:{code:'22023'}};
            const now=new Date().toISOString(),next={...m,user_id:owner,reported_by:owner,reported_at:now,revision:row?row.revision+1:0,
              last_attempt_at:m.outcome==='unavailable'?row?.last_attempt_at||null:m.observed_at,
              last_success_at:m.outcome==='success'?m.observed_at:row?.last_success_at||null};
            if(row)Object.assign(row,next);else{row=next;rows.push(row);}
            recordActivity('health',row,'report',row.outcome);
            if(window.fixtureLoseHealthAck){window.fixtureLoseHealthAck=false;return {data:null,error:{code:'NETWORK_LOST'}};}
            return {data:{app_key:row.app_key,service_key:row.service_key,contract_key:row.contract_key,version:row.version,outcome:row.outcome,revision:row.revision}};
          }
          if(name==='akatsuki_contract_dependency_change'){
            const {p_action:action,p_expected_revision:revision,p_metadata:m}=args;
            const rows=data.akatsuki_contract_dependencies;
            let row=rows.find(d=>d.app_key===m.app_key&&d.service_key===m.service_key&&d.contract_key===m.contract_key);
            if(action==='create'){
              if(row)return {error:{code:'23505'}};
              row={...m,user_id:owner,revision:0};rows.push(row);
            }else{
              if(!row||row.revision!==revision)return {error:{code:'40001'}};
              Object.assign(row,m,{revision:revision+1});
            }
            recordActivity('dependency',row,action,row.active?'active':'inactive');
            return {data:{action,app_key:row.app_key,service_key:row.service_key,contract_key:row.contract_key,revision:row.revision}};
          }
          if(name==='akatsuki_contract_request_change'){
            if(window.fixtureAccessMissing)return {error:{code:'PGRST202'}};
            const {p_action:action,p_request_id:request_id,p_expected_revision:revision,p_payload:payload}=args;
            window.fixtureLastRequestPayload=payload;
            const rows=data.akatsuki_contract_requests;
            let row=rows.find(r=>r.request_id===request_id);
            if(action==='submit'){
              if(row||rows.some(r=>['requested','reviewed'].includes(r.status)&&['app_key','service_key','contract_key','version'].every(k=>r[k]===payload[k])))return {error:{code:'23505'}};
              if(!targetEligible(payload))return {error:{code:'55000'}};
              row={...payload,user_id:owner,request_id,status:'requested',revision:0,requested_at:'2026-11-29T00:00:00Z'};rows.push(row);
            }else{
              if(!row||row.revision!==revision)return {error:{code:'40001'}};
              if(action==='review'&&row.status==='requested'){
                row.status='reviewed';row.revision=1;row.reviewed_by=owner;row.reviewed_at='2026-11-29T01:00:00Z';row.review_note=payload.note;
              }else if(['approve','reject'].includes(action)&&row.status==='reviewed'){
                if(action==='approve'&&!targetEligible(row))return {error:{code:'55000'}};
                row.status=action==='approve'?'approved':'rejected';row.revision=2;row.decided_by=owner;row.decided_at='2026-11-29T02:00:00Z';row.decision_note=payload.note;
              }else return {error:{code:'55000'}};
            }
            recordActivity('request',row,action,row.status);
            if(window.fixtureLoseRequestAck){window.fixtureLoseRequestAck=false;return {data:null,error:{code:'NETWORK_LOST'}};}
            return {data:{action,request_id,status:row.status,revision:row.revision}};
          }
          if(name==='akatsuki_contract_version_change_text'){
            if(window.fixtureLifecycleMissing)return {error:{code:'PGRST202'}};
            const {p_action:action,p_service_key:service_key,p_contract_key:contract_key,p_version:version,p_expected_revision:revision,p_specification_text:spec}=args;
            window.fixtureLastSpecificationText=spec;
            if(window.fixtureRejectSpecification){window.fixtureRejectSpecification=false;return {error:{code:'22023'}};}
            if(['create','save'].includes(action)&&typeof spec!=='string')throw Error('Expected raw specification text');
            const rows=data.akatsuki_contract_versions;
            let row=rows.find(r=>r.service_key===service_key&&r.contract_key===contract_key&&r.version===version);
            if(action==='create'){
              if(row)return {error:{code:'23505'}};
              row={user_id:owner,service_key,contract_key,version,lifecycle:'draft',specification_text:spec,revision:0,reviewed_at:null,reviewed_sha256:null};rows.push(row);
            }else{
              if(!row||row.revision!==revision||(['review','publish'].includes(action)&&spec!==row.specification_text))return {error:{code:'40001'}};
              row.revision++;
              if(action==='save'){row.specification_text=spec;row.reviewed_at=null;row.reviewed_sha256=null;}
              if(action==='review'){row.reviewed_at='2026-11-29T00:00:00Z';row.reviewed_sha256='b'.repeat(64);}
              if(action==='publish'){row.lifecycle='published';row.published_at='2026-11-29T00:00:00Z';row.specification_sha256=row.reviewed_sha256;}
              if(action==='deprecate'){row.lifecycle='deprecated';row.deprecated_at='2026-11-29T01:00:00Z';}
            }
            recordActivity('version',row,action,row.lifecycle);
            return {data:{action,service_key,contract_key,version,revision:row.revision,lifecycle:row.lifecycle}};
          }
          if(name!=='akatsuki_contract_register')throw Error('Unexpected registration RPC');
          if(window.fixtureRegistrationMissing)return {error:{code:'PGRST202'}};
          const kind=args.p_kind,m=args.p_metadata,keyField=kind==='app'?'app_key':'service_key';
          const rows=data[kind==='app'?'akatsuki_contract_apps':'akatsuki_contract_services'];
          const duplicate=rows.some(row=>row[keyField]===m[keyField]);
          if(!duplicate)rows.push({...m,user_id:owner,lifecycle:'proposed'});
          if(window.fixtureLoseRegistrationAck){window.fixtureLoseRegistrationAck=false;return {data:null,error:{message:'response lost'}};}
          return {data:{kind,key:m[keyField],status:duplicate?'already_registered':'created'}};
        }};
      }};
    })();`;
    // The deployed app runs on HTTPS; the reminder editor requires a secure-context UUID.
    const root=process.cwd(),origin='https://akatsuki.test';
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.hostname==='cdn.jsdelivr.net'&&url.pathname.includes('supabase-js'))return route.fulfill({contentType:'application/javascript',body:fake});
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/js/config.js')return route.fulfill({contentType:'application/javascript',body:"window.AKATSUKI_CONFIG={SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'};window.AKATSUKI_BUILD='fixture';"});
      const file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));
      if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:'Not found'});
      return route.fulfill({path:file});
    });
    await page.goto(origin+'/');
    assert.equal(await page.evaluate(()=>window.isSecureContext && typeof crypto.randomUUID==='function'),true,'fixture must provide secure-context UUIDs');
    await page.getByRole('heading',{name:'Today',exact:true}).waitFor();
    const bottom=page.getByRole('navigation',{name:'Sections',exact:true});
    const daily=page.getByRole('navigation',{name:'Daily sections',exact:true});
    const overview=page.getByRole('region',{name:'Reminder overview',exact:true});
    const heading=title=>page.getByRole('heading',{name:title,exact:true});
    const choose=(label)=>bottom.getByRole('button',{name:label,exact:true}).click();
    const fits=async label=>assert(await page.locator('body').evaluate(e=>e.scrollWidth<=window.innerWidth+2),label+' must fit the viewport');
    await overview.getByText('Akatsuki · On eligible arrival · No fixed time',{exact:true}).waitFor();
    await overview.getByText('Cost · Waiting for matching time or place',{exact:true}).waitFor();
    await overview.getByText(/Chatak · Scheduled for /).waitFor();
    await overview.getByText(/Akatsuki · Snoozed until /).waitFor();
    assert(!((await overview.innerText()).includes('2020')));
    for(const width of [320,390,820]){
      await page.setViewportSize({width,height:844});
      await bottom.waitFor();
      await fits('Today '+width);
      const sizes=await bottom.locator('button').evaluateAll(nodes=>nodes.map(n=>({width:n.getBoundingClientRect().width,height:n.getBoundingClientRect().height})));
      assert.equal(sizes.length,5);assert(sizes.every(s=>s.width>=44&&s.height>=44));
      await choose('Reminders');await heading('Reminders').waitFor();
      await page.getByRole('navigation',{name:'Reminder views',exact:true}).getByRole('button',{name:'Waiting for arrival',exact:true}).click();
      await overview.getByText('Fixture arrival',{exact:true}).waitFor();
      await fits('Reminders '+width);
      await choose('Today');await heading('Today').waitFor();
    }
    await page.setViewportSize({width:390,height:844});
    await overview.getByRole('button',{name:/New reminder/}).click();
    await page.getByText('Akatsuki · General',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Save reminder',exact:true}).waitFor();
    await page.getByRole('button',{name:'Close',exact:true}).click();
    await overview.getByRole('button',{name:'Edit schedules',exact:true}).click();
    await page.getByRole('button',{name:/Shopping/}).waitFor();
    await page.getByRole('button',{name:'Close',exact:true}).click();
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await page.getByRole('dialog',{name:'Settings'}).waitFor();
    await page.getByRole('dialog',{name:'Settings'}).getByRole('button',{name:'Close',exact:true}).click();
    await choose('Daily');await heading('Before the day locks').waitFor();
    await daily.getByRole('button',{name:/Standing/}).click();await heading('Standing').waitFor();
    await choose('Today');await choose('Daily');await heading('Standing').waitFor();
    await daily.getByRole('button',{name:/Board/}).click();await heading('The board').waitFor();
    await page.getByRole('button',{name:/Post a claim/}).click();
    await page.getByPlaceholder('What is this for?').fill('UI-R1B synthetic claim');
    await page.getByRole('button',{name:'Post to the channel',exact:true}).click();
    await heading('Before the day locks').waitFor();
    await page.getByText(/UI-R1B synthetic claim/).waitFor();
    await choose('Today');await choose('Daily');await heading('Before the day locks').waitFor();
    await choose('Today');
    await page.evaluate(()=>window.fixtureReminderMode='missing');
    await overview.getByRole('button',{name:'Refresh',exact:true}).click();
    await overview.getByText(/Reminder data unavailable/).waitFor();
    assert.equal(await overview.getByText('Fixture arrival',{exact:true}).count(),0);
    await page.evaluate(()=>window.fixtureReminderMode='ready');
    await overview.getByRole('button',{name:'Refresh',exact:true}).click();
    await overview.getByText('Fixture arrival',{exact:true}).waitFor();
    await page.setViewportSize({width:1200,height:850});
    const rail=page.getByRole('navigation',{name:'Primary navigation',exact:true});
    await rail.waitFor();await fits('Desktop Today');
    await rail.getByRole('button',{name:/Reminders/}).click();await heading('Reminders').waitFor();
    await rail.getByRole('button',{name:/Board/}).click();await heading('The board').waitFor();
    await rail.getByRole('button',{name:/Today/}).click();await heading('Today').waitFor();
    await page.setViewportSize({width:390,height:844});
    await bottom.getByRole('button',{name:'Contracts',exact:true}).click();
    await page.getByRole('heading',{name:'Contracts',exact:true}).waitFor();
    await page.getByRole('heading',{name:'Fixture App',exact:true}).waitFor();
    assert.equal(await bottom.getByRole('button',{name:'Contracts',exact:true}).getAttribute('aria-current'),'page');
    assert.equal(await bottom.getByRole('button',{name:'Hub',exact:true}).getAttribute('aria-current'),'false');
    const search=page.getByRole('searchbox');
    await search.fill('no-match');
    await page.getByText('No matching applications.',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Clear search',exact:true}).click();
    await page.getByRole('heading',{name:'Fixture App',exact:true}).waitFor();
    await page.getByRole('navigation',{name:'Registry sections'}).getByRole('button',{name:'Services',exact:true}).click();
    await page.getByRole('heading',{name:'Fixture Service',exact:true}).waitFor();
    await page.getByRole('button',{name:'View contract versions',exact:true}).click();
    await page.getByRole('heading',{name:'fixture-contract · v1.0.0',exact:true}).waitFor();
    await page.getByText('Specification and digest',{exact:true}).click();
    await page.getByText(/fixture-resource/).waitFor();
    assert.equal(await page.locator('body').evaluate(e=>e.scrollWidth<=window.innerWidth+2),true);
    await page.setViewportSize({width:1200,height:850});
    await page.getByRole('button',{name:'Legacy Hub',exact:true}).click();
    await page.getByRole('heading',{name:'The hub',exact:true}).waitFor();
    await page.getByRole('button',{name:'Open Contracts',exact:true}).click();
    await page.getByRole('heading',{name:'Fixture App',exact:true}).waitFor();
    await page.evaluate(()=>window.fixtureMode='missing');
    await page.getByRole('button',{name:'Refresh registry',exact:true}).click();
    await page.getByText(/registry is not deployed in this database yet/).waitFor();
    assert.equal(await page.getByRole('heading',{name:'Fixture App',exact:true}).count(),0);
    await page.getByRole('button',{name:'Legacy Hub',exact:true}).click();
    await page.getByRole('heading',{name:'The hub',exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>fixtureWrites),[]);
    // A2A exercises the actual runtime and a fully synthetic registration RPC.
    await page.evaluate(()=>window.fixtureMode='ready');
    await page.setViewportSize({width:320,height:844});
    await page.getByRole('button',{name:'Open Contracts',exact:true}).click();
    await heading('Fixture App').waitFor();
    await page.getByRole('button',{name:'Register application',exact:true}).click();
    const form=page.getByRole('region',{name:'Metadata registration'});
    await form.getByRole('heading',{name:'Register an application'}).waitFor();
    const key=form.getByLabel('Stable key (required)'),name=form.getByLabel('Display name (required)');
    const submit=form.getByRole('button',{name:'Submit registration'});
    await submit.click();
    await page.getByText(/Stable key must have/).waitFor();
    assert.deepEqual(await page.evaluate(()=>fixtureWrites),[]);
    await key.fill('new-app');await name.fill('New App');
    await form.getByLabel(/Identity realm labels/).fill('Google\nLocal');
    await form.getByLabel('Home URL (optional)').fill('https://example.test');
    await form.getByLabel('Offline capability').selectOption('yes');
    await fits('Registration 320');
    await submit.click();
    await page.getByText(/Registered new-app as proposed metadata/).waitFor();
    await heading('New App').waitFor();
    await page.getByRole('button',{name:'Register application',exact:true}).click();
    await key.fill('new-app');await name.fill('Not a replacement');await submit.click();
    await page.getByText(/existing entry was not changed/).waitFor();
    await heading('New App').waitFor();
    assert.equal(await heading('Not a replacement').count(),0);
    await page.getByRole('navigation',{name:'Registry sections'}).getByRole('button',{name:'Services',exact:true}).click();
    await page.getByRole('button',{name:'Register service',exact:true}).click();
    await key.fill('new-service');await name.fill('New Service');
    await form.getByLabel('Maintainer (optional)').fill('Fixture Team');
    await form.getByLabel('Endpoint URL (optional)').fill('https://example.test/service');
    await page.evaluate(()=>window.fixtureRegistrationMissing=true);
    await submit.click();await page.getByText(/registration RPC or schema is not deployed/).waitFor();
    assert.equal(await key.inputValue(),'new-service');
    await page.evaluate(()=>window.fixtureRegistrationMissing=false);
    await submit.click();await heading('New Service').waitFor();
    assert.equal(await page.getByRole('region',{name:'Metadata registration'}).count(),0);
    assert.equal(await page.evaluate(()=>fixtureWrites.length),4);
    // A2B: management is distinct from published discovery, even at 320px.
    const tabs=page.getByRole('navigation',{name:'Registry sections'});
    await tabs.getByRole('button',{name:'Manage versions',exact:true}).click();
    const manager=page.getByRole('region',{name:'Contract version management'});
    await manager.getByLabel('Manage service').selectOption('new-service');
    await manager.getByText('No versions yet.',{exact:true}).waitFor();
    await manager.getByRole('button',{name:'New contract version'}).click();
    const editor=manager.getByRole('region',{name:'Contract version editor'});
    await editor.getByLabel('Contract key',{exact:true}).fill('new-contract');
    await editor.getByLabel('Version',{exact:true}).fill('01.0.0');
    await editor.getByRole('button',{name:'Create draft',exact:true}).click();
    await manager.getByText(/canonical numeric version/).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.length),4);
    await editor.getByLabel('Version',{exact:true}).fill('1.0.0');
    const spec=editor.getByLabel(/Specification JSON/);
    await spec.fill('{"resources":["words"]}');
    await fits('Contract editor 320');
    await editor.getByRole('button',{name:'Create draft',exact:true}).click();
    const card=manager.getByRole('article').filter({has:heading('new-contract · v1.0.0')});
    await card.getByText(/Unreviewed draft · Revision 0/).waitFor();
    assert.equal(await card.getByRole('button',{name:'Publish reviewed version'}).count(),0);
    await tabs.getByRole('button',{name:'Contract library'}).click();
    const library=page.getByRole('region',{name:'Published contract library'});
    await library.getByRole('combobox').selectOption('new-service');
    await library.getByText('No published or deprecated versions for this service.').waitFor();
    await tabs.getByRole('button',{name:'Manage versions',exact:true}).click();
    await manager.getByLabel('Manage service').selectOption('new-service');
    await card.getByRole('button',{name:'Review saved draft'}).click();
    await editor.getByText(/Confirm that you reviewed/).waitFor();
    await editor.getByRole('button',{name:'Confirm owner review'}).click();
    await card.getByText(/Reviewed draft · Revision 1/).waitFor();
    await card.getByRole('button',{name:'Edit draft'}).click();
    assert.equal(await editor.getByLabel('Version',{exact:true}).isDisabled(),true);
    await spec.fill('{"resources":["updated"]}');
    await editor.getByRole('button',{name:'Save draft'}).click();
    await card.getByText(/Unreviewed draft · Revision 2/).waitFor();
    await card.getByRole('button',{name:'Review saved draft'}).click();
    await editor.getByRole('button',{name:'Confirm owner review'}).click();
    await card.getByText(/Reviewed draft · Revision 3/).waitFor();
    await card.getByRole('button',{name:'Publish reviewed version'}).click();
    await page.evaluate(()=>window.fixtureLifecycleMissing=true);
    await editor.getByRole('button',{name:'Confirm publication'}).click();
    await manager.getByText(/Contract lifecycle is not deployed/).waitFor();
    await page.evaluate(()=>window.fixtureLifecycleMissing=false);
    await editor.getByRole('button',{name:'Confirm publication'}).click();
    await card.getByText(/published · Revision 4/).waitFor();
    assert.equal(await card.getByRole('button',{name:'Edit draft'}).count(),0);
    await card.getByRole('button',{name:'Deprecate version'}).click();
    await editor.getByRole('button',{name:'Confirm deprecation'}).click();
    await card.getByText(/deprecated · Revision 5/).waitFor();
    await tabs.getByRole('button',{name:'Contract library'}).click();
    // Re-select if required; published discovery must show the final deprecated state.
    await library.getByRole('combobox').selectOption('new-service');
    await library.getByText('Lifecycle: deprecated',{exact:true}).waitFor();
    await library.getByText('Specification and digest',{exact:true}).click();
    await library.getByText(/updated/).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_version_change_text').length),7);
    // A2C: exact published version selection, scoped declarations and recorded decisions.
    await tabs.getByRole('button',{name:'Access requests',exact:true}).click();
    const access=page.getByRole('region',{name:'Access request workspace'});
    await access.getByText('Registry approval does not enable service access.',{exact:true}).waitFor();
    await access.getByText('No access requests yet.',{exact:true}).waitFor();
    await access.getByRole('button',{name:'New access request'}).click();
    const requestForm=access.getByRole('region',{name:'Access request editor'});
    const combos=requestForm.getByRole('combobox');
    await combos.nth(0).selectOption('new-app');
    await combos.nth(1).selectOption('new-service');
    await requestForm.getByText('No eligible published versions for this service.',{exact:true}).waitFor();
    assert.equal(await combos.nth(2).isDisabled(),true);
    await combos.nth(1).selectOption('fixture-service');
    await combos.nth(2).selectOption('fixture-contract@1.0.0');
    const scopes=requestForm.getByLabel(/Requested scope labels/),purpose=requestForm.getByLabel('Purpose (required)');
    await scopes.fill('*');await purpose.fill('Approved test purpose');
    await requestForm.getByRole('button',{name:'Submit access request',exact:true}).click();
    await access.getByText(/explicit resource.operation labels/).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_request_change').length),0);
    await scopes.fill('content.read\nprogress.read_own');
    // R2C: whitespace-only purposes and overlength values must fail locally,
    // without making an RPC or silently truncating the entered text.
    await purpose.fill('\t\n\u00a0\u3000\ufeff');
    await requestForm.getByRole('button',{name:'Submit access request',exact:true}).click();
    await access.getByText(/Enter a purpose \(1–1000 characters after trimming whitespace/).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_request_change').length),0);
    const boundary='😀'.repeat(1000);
    await purpose.fill(boundary);
    assert.equal(await purpose.inputValue(),boundary);
    await purpose.fill(boundary+'😀');
    assert.equal(await purpose.inputValue(),boundary+'😀');
    await requestForm.getByRole('button',{name:'Submit access request',exact:true}).click();
    await access.getByText(/Enter a purpose \(1–1000 characters after trimming whitespace/).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_request_change').length),0);
    await purpose.fill('\u3000Approved test purpose\u00a0');
    await fits('Access request editor 320');
    await page.evaluate(()=>window.fixtureAccessMissing=true);
    await requestForm.getByRole('button',{name:'Submit access request',exact:true}).click();
    await access.getByText(/Access request workflow is not deployed/).waitFor();
    assert.equal(await purpose.inputValue(),'\u3000Approved test purpose\u00a0');
    await page.evaluate(()=>window.fixtureAccessMissing=false);
    await requestForm.getByRole('button',{name:'Submit access request',exact:true}).click();
    const approvalCard=access.getByRole('article').filter({hasText:'Approved test purpose'});
    await approvalCard.getByText('Status: requested · Revision 0',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureLastRequestPayload.purpose),'Approved test purpose');
    assert.equal(await approvalCard.getByRole('button',{name:'Approve in registry'}).count(),0);
    await approvalCard.getByRole('button',{name:'Review request'}).click();
    const note=requestForm.getByLabel(/Review or decision note/);
    await note.fill('\t\n\u2003\u202f');
    await requestForm.getByRole('button',{name:'Confirm owner review'}).click();
    await access.getByText(/Enter a review or decision note \(1–1000 characters after trimming whitespace/).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_request_change').length),2);
    await note.fill('\u3000Reviewed metadata 日本語\u00a0');
    await requestForm.getByRole('button',{name:'Confirm owner review'}).click();
    await approvalCard.getByText('Status: reviewed · Revision 1',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureLastRequestPayload.note),'Reviewed metadata 日本語');
    await approvalCard.getByRole('button',{name:'Approve in registry'}).click();
    await note.fill('\n\u2028\u00a0\ufeff');
    await requestForm.getByRole('button',{name:'Confirm registry approval'}).click();
    await access.getByText(/Enter a review or decision note \(1–1000 characters after trimming whitespace/).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_request_change').length),3);
    await note.fill('\tRegistry decision only\u3000');
    await requestForm.getByRole('button',{name:'Confirm registry approval'}).click();
    await approvalCard.getByText('Status: approved · Revision 2',{exact:true}).waitFor();
    await access.getByText(/No service access was granted/).waitFor();
    await approvalCard.getByText('Review and decision record',{exact:true}).click();
    await approvalCard.getByText('Decision note: Registry decision only',{exact:true}).waitFor();
    assert.equal(await approvalCard.getByRole('button',{name:'Approve in registry'}).count(),0);
    await access.getByRole('button',{name:'New access request'}).click();
    await combos.nth(0).selectOption('new-app');await combos.nth(1).selectOption('fixture-service');
    await combos.nth(2).selectOption('fixture-contract@1.0.0');
    await scopes.fill('content.read');await purpose.fill('Rejected test purpose');
    await requestForm.getByRole('button',{name:'Submit access request',exact:true}).click();
    const rejectionCard=access.getByRole('article').filter({hasText:'Rejected test purpose'});
    await rejectionCard.getByRole('button',{name:'Review request'}).click();
    await note.fill('Reviewed second request');await requestForm.getByRole('button',{name:'Confirm owner review'}).click();
    await rejectionCard.getByRole('button',{name:'Reject in registry'}).click();
    await note.fill('\t\n\u1680\u205f');
    await requestForm.getByRole('button',{name:'Confirm registry rejection'}).click();
    await access.getByText(/Enter a review or decision note \(1–1000 characters after trimming whitespace/).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_request_change').length),6);
    await note.fill('\u3000Registry rejection reason मराठी\u00a0');await requestForm.getByRole('button',{name:'Confirm registry rejection'}).click();
    await rejectionCard.getByText('Status: rejected · Revision 2',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureLastRequestPayload.note),'Registry rejection reason मराठी');
    console.log('PASS R2C real runtime: blank purpose/review/approval/rejection blocked locally, 1000/1001 code-point boundary retained, valid multilingual metadata normalized');
    await access.getByRole('button',{name:'Refresh requests'}).click();
    await approvalCard.getByText('Status: approved · Revision 2',{exact:true}).waitFor();
    await rejectionCard.getByText('Status: rejected · Revision 2',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_request_change').length),7);
    assert.equal(await page.evaluate(()=>fixtureWrites.length),18);
    // Review 2: use the same newly registered A2A app and service, create a
    // successor through A2B, then use it directly in A2C (no seeded version).
    await page.evaluate(()=>window.fixtureAccessTableMissing=true);
    await access.getByRole('button',{name:'Refresh requests'}).click();
    await access.getByText(/Access request workflow is not deployed/).waitFor();
    assert.equal(await access.getByRole('article').count(),0);
    await tabs.getByRole('button',{name:'Contract library'}).click();
    await library.getByRole('combobox').selectOption('new-service');
    await library.getByText('Lifecycle: deprecated',{exact:true}).waitFor();
    await page.evaluate(()=>window.fixtureAccessTableMissing=false);

    await tabs.getByRole('button',{name:'Manage versions',exact:true}).click();
    await manager.getByLabel('Manage service').selectOption('new-service');
    await card.getByText(/deprecated · Revision 5/).waitFor();
    await manager.getByRole('button',{name:'New contract version'}).click();
    await editor.getByLabel('Contract key',{exact:true}).fill('new-contract');
    await editor.getByLabel('Version',{exact:true}).fill('2.0.0');
    await spec.fill('{"resources":["successor"]}');
    await editor.getByRole('button',{name:'Create draft',exact:true}).click();
    const successor=manager.getByRole('article').filter({has:heading('new-contract · v2.0.0')});
    await successor.getByText(/Unreviewed draft · Revision 0/).waitFor();

    await tabs.getByRole('button',{name:'Access requests',exact:true}).click();
    await access.getByRole('button',{name:'New access request'}).click();
    await combos.nth(0).selectOption('new-app');
    await combos.nth(1).selectOption('new-service');
    await requestForm.getByText('No eligible published versions for this service.',{exact:true}).waitFor();
    assert.equal(await combos.nth(2).isDisabled(),true);
    await requestForm.getByRole('button',{name:'Cancel request action'}).click();

    await tabs.getByRole('button',{name:'Manage versions',exact:true}).click();
    await manager.getByLabel('Manage service').selectOption('new-service');
    await successor.getByRole('button',{name:'Review saved draft'}).click();
    await editor.getByRole('button',{name:'Confirm owner review'}).click();
    await successor.getByText(/Reviewed draft · Revision 1/).waitFor();
    await successor.getByRole('button',{name:'Publish reviewed version'}).click();
    await editor.getByRole('button',{name:'Confirm publication'}).click();
    await successor.getByText(/published · Revision 2/).waitFor();

    const registryBeforeDecision=await page.evaluate(()=>window.fixtureRegistryMetadata());
    await tabs.getByRole('button',{name:'Access requests',exact:true}).click();
    const submitSuccessor=async requestPurpose=>{
      await access.getByRole('button',{name:'New access request'}).click();
      await combos.nth(0).selectOption('new-app');await combos.nth(1).selectOption('new-service');
      await combos.nth(2).selectOption('new-contract@2.0.0');
      assert.deepEqual(await combos.nth(2).locator('option').evaluateAll(nodes=>nodes.map(n=>n.value)),['','new-contract@2.0.0']);
      await scopes.fill('content.read');await purpose.fill(requestPurpose);
      await requestForm.getByRole('button',{name:'Submit access request',exact:true}).click();
    };
    await submitSuccessor('Integrated successor approval');
    const integrated=access.getByRole('article').filter({hasText:'Integrated successor approval'});
    await integrated.getByText('new-contract · v2.0.0',{exact:true}).waitFor();
    await integrated.getByRole('button',{name:'Review request'}).click();
    await note.fill('Review successor metadata');await requestForm.getByRole('button',{name:'Confirm owner review'}).click();
    await integrated.getByRole('button',{name:'Approve in registry'}).click();
    await note.fill('Registry-only decision');await requestForm.getByRole('button',{name:'Confirm registry approval'}).click();
    await integrated.getByText('Status: approved · Revision 2',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.fixtureRegistryMetadata()),registryBeforeDecision);

    await submitSuccessor('Integrated successor rejection');
    const blocked=access.getByRole('article').filter({hasText:'Integrated successor rejection'});
    await blocked.getByRole('button',{name:'Review request'}).click();
    await note.fill('Reviewed before deprecation');await requestForm.getByRole('button',{name:'Confirm owner review'}).click();
    await blocked.getByText('Status: reviewed · Revision 1',{exact:true}).waitFor();
    await tabs.getByRole('button',{name:'Manage versions',exact:true}).click();
    await manager.getByLabel('Manage service').selectOption('new-service');
    await successor.getByRole('button',{name:'Deprecate version'}).click();
    await editor.getByRole('button',{name:'Confirm deprecation'}).click();
    await successor.getByText(/deprecated · Revision 3/).waitFor();
    const registryAfterDeprecation=await page.evaluate(()=>window.fixtureRegistryMetadata());
    await tabs.getByRole('button',{name:'Access requests',exact:true}).click();
    // The server rejects approval after deprecation. This exercises the existing
    // explicit error/rejection path; UI eligibility presentation is not claimed.
    await blocked.getByRole('button',{name:'Approve in registry'}).click();
    await access.getByText(/Target is no longer published/).waitFor();
    assert.equal(await requestForm.getByRole('button',{name:'Confirm registry approval'}).isDisabled(),true);
    await blocked.getByText('Status: reviewed · Revision 1',{exact:true}).waitFor();
    await requestForm.getByRole('button',{name:'Cancel request action'}).click();
    await blocked.getByRole('button',{name:'Reject in registry'}).click();
    await note.fill('Successor deprecated');await requestForm.getByRole('button',{name:'Confirm registry rejection'}).click();
    await blocked.getByText('Status: rejected · Revision 2',{exact:true}).waitFor();
    await integrated.getByText('Status: approved · Revision 2',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.fixtureRegistryMetadata()),registryAfterDeprecation);
    await access.getByRole('button',{name:'Refresh requests'}).click();
    await integrated.getByText('Status: approved · Revision 2',{exact:true}).waitFor();
    await blocked.getByText('Status: rejected · Revision 2',{exact:true}).waitFor();
    await fits('Integrated request history 320');
    assert.equal(await page.evaluate(()=>fixtureWrites.length),28);
    // R2A: protect an unsaved editor, then a delayed registration and its acknowledgement.
    await tabs.getByRole('button',{name:'Applications',exact:true}).click();
    await page.getByRole('button',{name:'Register application',exact:true}).click();
    await key.fill('protected-app');await name.fill('Protected App');
    const protection=page.getByRole('region',{name:'Registry editor protection'});
    const refreshRegistry=page.getByRole('button',{name:'Refresh registry',exact:true});
    await protection.getByText(/Finish or cancel the current editor/).waitFor();
    for(const label of ['Services','Contract library','Manage versions','Access requests'])assert.equal(await tabs.getByRole('button',{name:label,exact:true}).isDisabled(),true);
    assert.equal(await refreshRegistry.isDisabled(),true);
    await choose('Today');await heading('Contracts').waitFor();
    assert.equal(await key.inputValue(),'protected-app');
    // Simulate the browser connectivity events without interrupting the synthetic transport.
    await page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});window.dispatchEvent(new Event('offline'));});
    await protection.getByText(/Offline. Your current editor is retained/).waitFor();
    assert.equal(await form.count(),0);
    await page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});window.dispatchEvent(new Event('online'));});
    await form.waitFor();assert.equal(await key.inputValue(),'protected-app');assert.equal(await name.inputValue(),'Protected App');
    await page.evaluate(()=>window.fixtureDelayNext='akatsuki_contract_register');
    await submit.click();await page.waitForFunction(()=>typeof window.fixtureReleaseWrite==='function');
    await protection.getByText(/A registry action is in progress/).waitFor();
    assert.equal(await form.getByRole('button',{name:'Cancel registration'}).isDisabled(),true);
    assert.equal(await refreshRegistry.isDisabled(),true);assert.equal(await tabs.getByRole('button',{name:'Manage versions',exact:true}).isDisabled(),true);
    await choose('Hub');await heading('Contracts').waitFor();
    await page.evaluate(()=>window.fixtureReleaseWrite());
    await heading('Protected App').waitFor();
    await tabs.getByRole('button',{name:'Manage versions',exact:true}).click();
    await manager.getByLabel('Manage service').selectOption('new-service');await successor.getByText(/deprecated · Revision 3/).waitFor();
    await manager.getByRole('button',{name:'New contract version'}).click();
    await editor.getByLabel('Contract key',{exact:true}).fill('guarded-contract');
    await spec.fill('{"resources":["guarded"]}');
    assert.equal(await manager.getByLabel('Manage service').isDisabled(),true);
    assert.equal(await refreshRegistry.isDisabled(),true);
    await page.evaluate(()=>window.fixtureDelayNext='akatsuki_contract_version_change_text');
    await editor.getByRole('button',{name:'Create draft',exact:true}).click();
    await page.waitForFunction(()=>typeof window.fixtureReleaseWrite==='function');
    assert.equal(await editor.getByRole('button',{name:'Cancel version action'}).isDisabled(),true);
    await page.evaluate(()=>window.fixtureReleaseWrite());
    const guarded=manager.getByRole('article').filter({has:heading('guarded-contract · v1.0.0')});
    await guarded.getByText(/Unreviewed draft · Revision 0/).waitFor();
    await tabs.getByRole('button',{name:'Access requests',exact:true}).click();
    await access.getByRole('button',{name:'New access request'}).click();
    await combos.nth(0).selectOption('protected-app');await combos.nth(1).selectOption('fixture-service');
    await combos.nth(2).selectOption('fixture-contract@1.0.0');await scopes.fill('content.read');await purpose.fill('Guarded request');
    assert.equal(await tabs.getByRole('button',{name:'Services',exact:true}).isDisabled(),true);
    await page.evaluate(()=>window.fixtureDelayNext='akatsuki_contract_request_change');
    await requestForm.getByRole('button',{name:'Submit access request',exact:true}).click();await page.waitForFunction(()=>typeof window.fixtureReleaseWrite==='function');
    assert.equal(await requestForm.getByRole('button',{name:'Cancel request action'}).isDisabled(),true);
    assert.equal(await access.getByRole('button',{name:'Refresh requests'}).isDisabled(),true);
    await choose('Today');await heading('Contracts').waitFor();
    await page.evaluate(()=>window.fixtureReleaseWrite());
    await access.getByRole('article').filter({hasText:'Guarded request'}).getByText('Status: requested · Revision 0',{exact:true}).waitFor();
    // The fixture commits the next registration but loses its acknowledgement.
    // The UI must retain input and refuse a second submission until the user
    // explicitly cancels and the same directory is reread.
    await tabs.getByRole('button',{name:'Applications',exact:true}).click();
    await page.getByRole('button',{name:'Register application',exact:true}).click();
    await key.fill('lost-ack-app');await name.fill('Lost Ack App');
    await page.evaluate(()=>window.fixtureLoseRegistrationAck=true);
    await submit.click();await page.getByText(/Registration was not confirmed/).waitFor();
    await protection.getByText(/The saved result must be checked/).waitFor();
    assert.equal(await key.inputValue(),'lost-ack-app');assert.equal(await submit.isDisabled(),true);
    const countBeforeReconcile=await page.evaluate(()=>fixtureWrites.length);
    await form.getByRole('button',{name:'Cancel registration'}).click();
    await heading('Lost Ack App').waitFor();
    await page.getByText(/Previous write was not confirmed/).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.length),countBeforeReconcile);
    assert.equal(countBeforeReconcile,32);
    await tabs.getByRole('button',{name:'Services',exact:true}).click();
    await page.getByRole('button',{name:'Register service',exact:true}).click();
    await key.fill('cancel-offline');
    await page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});window.dispatchEvent(new Event('offline'));});
    await protection.getByRole('button',{name:'Cancel current editor'}).click();
    await protection.waitFor({state:'hidden'});
    await page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});window.dispatchEvent(new Event('online'));});
    await heading('New Service').waitFor();
    assert.equal(await form.count(),0);assert.equal(await page.evaluate(()=>fixtureWrites.length),32);
    await fits('R2A editor protection 320');
    console.log('PASS R2A real runtime: one active editor, pending registration/version/request locks, offline draft recovery and cancellation, lost acknowledgement reconciliation');
    // R2B transport fixture: retain exact text, not JS numeric values. SQL
    // acceptance independently verifies real PostgreSQL canonicalization.
    await tabs.getByRole('button',{name:'Manage versions',exact:true}).click();
    await manager.getByLabel('Manage service').selectOption('new-service');
    await guarded.getByRole('button',{name:'Edit draft'}).click();
    const exactSpec='{"big":9007199254740993,"nested":{"decimal":0.12345678901234567890123456789,"large":1e400},"text":"日本語"}';
    const duplicateSpec='{"outer":[{"key":1,"key":2}]}';
    await spec.fill(duplicateSpec);
    await page.evaluate(()=>window.fixtureRejectSpecification=true);
    await editor.getByRole('button',{name:'Save draft'}).click();
    await manager.getByText(/unique keys at every depth/).waitFor();
    assert.equal(await spec.inputValue(),duplicateSpec);
    assert.equal(await page.evaluate(()=>window.fixtureLastSpecificationText),duplicateSpec);
    await spec.fill(exactSpec);
    await editor.getByRole('button',{name:'Save draft'}).click();
    await guarded.getByText(/Unreviewed draft · Revision 1/).waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureLastSpecificationText),exactSpec);
    await guarded.getByRole('button',{name:'Edit draft'}).click();
    assert.equal(await spec.inputValue(),exactSpec);
    await editor.getByRole('button',{name:'Cancel version action'}).click();
    await guarded.getByRole('button',{name:'Review saved draft'}).click();
    assert.equal(await editor.locator('pre').innerText(),exactSpec);
    await editor.getByRole('button',{name:'Confirm owner review'}).click();
    await guarded.getByText(/Reviewed draft · Revision 2/).waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureLastSpecificationText),exactSpec);
    await guarded.getByRole('button',{name:'Publish reviewed version'}).click();
    assert.equal(await editor.locator('pre').innerText(),exactSpec);
    await editor.getByRole('button',{name:'Confirm publication'}).click();
    await guarded.getByText(/published · Revision 3/).waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureLastSpecificationText),exactSpec);
    await tabs.getByRole('button',{name:'Contract library'}).click();
    await library.getByRole('combobox').selectOption('new-service');
    const exactCard=library.getByRole('article').filter({has:heading('guarded-contract · v1.0.0')});
    await exactCard.getByText('Specification and digest',{exact:true}).click();
    assert.equal(await exactCard.locator('pre').innerText(),exactSpec);
    await page.evaluate(()=>window.fixtureExactMissing=true);
    await refreshRegistry.click();
    await exactCard.getByText('Specification and digest',{exact:true}).click();
    await exactCard.getByText(/Exact specification text unavailable/).waitFor();
    await tabs.getByRole('button',{name:'Manage versions',exact:true}).click();
    await manager.getByLabel('Manage service').selectOption('new-service');
    await manager.getByText(/Contract lifecycle is not deployed/).waitFor();
    assert.equal(await manager.getByRole('button',{name:'New contract version'}).count(),0);
    await page.evaluate(()=>window.fixtureExactMissing=false);
    await manager.getByRole('button',{name:'Refresh versions'}).click();
    await guarded.getByText(/published · Revision 3/).waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS R2B real runtime: raw text save, exact editor/review/publication, duplicate rejection feedback, metadata-only fallback and management recovery');

    // Review 2 correction closure: target the precise version published above.
    // Exercise R2C rejection under the R2A editor lock, then reconcile an
    // acknowledged-by-server but unconfirmed-by-client decision. The fixture
    // checks the browser path; the separate SQL test checks actual transactions.
    const closureMetadata=await page.evaluate(()=>window.fixtureRegistryMetadata());
    await tabs.getByRole('button',{name:'Access requests',exact:true}).click();
    await access.getByRole('button',{name:'New access request'}).click();
    await combos.nth(0).selectOption('protected-app');
    await combos.nth(1).selectOption('new-service');
    await combos.nth(2).selectOption('guarded-contract@1.0.0');
    await scopes.fill('content.read');
    const closureWriteBase=await page.evaluate(()=>fixtureWrites.length);
    const blankNote='\t\n\u3000\u00a0\ufeff';
    await purpose.fill(blankNote);
    await requestForm.getByRole('button',{name:'Submit access request',exact:true}).click();
    await access.getByText(/Enter a purpose \(1–1000 characters after trimming whitespace/).waitFor();
    assert.equal(await tabs.getByRole('button',{name:'Manage versions',exact:true}).isDisabled(),true);
    assert.equal(await refreshRegistry.isDisabled(),true);
    assert.equal(await purpose.inputValue(),blankNote);
    assert.equal(await page.evaluate(()=>fixtureWrites.length),closureWriteBase);
    await purpose.fill('\u3000Closure purpose 日本語\u00a0');
    await requestForm.getByRole('button',{name:'Submit access request',exact:true}).click();
    const closureCard=access.getByRole('article').filter({hasText:'Closure purpose 日本語'});
    await closureCard.getByText('Status: requested · Revision 0',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureLastRequestPayload.purpose),'Closure purpose 日本語');
    await closureCard.getByRole('button',{name:'Review request'}).click();
    await note.fill('\u00a0Closure review मराठी\u3000');
    await requestForm.getByRole('button',{name:'Confirm owner review'}).click();
    await closureCard.getByText('Status: reviewed · Revision 1',{exact:true}).waitFor();
    await closureCard.getByRole('button',{name:'Approve in registry'}).click();
    await note.fill(blankNote);
    await requestForm.getByRole('button',{name:'Confirm registry approval'}).click();
    await access.getByText(/Enter a review or decision note \(1–1000 characters after trimming whitespace/).waitFor();
    assert.equal(await note.inputValue(),blankNote);
    assert.equal(await page.evaluate(()=>fixtureWrites.length),closureWriteBase+2);
    const validDecision='\u3000Closure approval 日本語\u00a0';
    await note.fill(validDecision);
    await page.evaluate(()=>window.fixtureLoseRequestAck=true);
    await requestForm.getByRole('button',{name:'Confirm registry approval'}).click();
    await access.getByText(/Request action was not confirmed/).waitFor();
    await protection.getByText(/The saved result must be checked/).waitFor();
    assert.equal(await note.inputValue(),validDecision);
    assert.equal(await requestForm.getByRole('button',{name:'Confirm registry approval'}).isDisabled(),true);
    assert.equal(await tabs.getByRole('button',{name:'Contract library',exact:true}).isDisabled(),true);
    await requestForm.getByRole('button',{name:'Cancel request action'}).click();
    await closureCard.getByText('Status: approved · Revision 2',{exact:true}).waitFor();
    assert.equal(await closureCard.count(),1);
    assert.equal(await page.evaluate(()=>fixtureWrites.length),closureWriteBase+3);
    assert.deepEqual(await page.evaluate(()=>window.fixtureRegistryMetadata()),closureMetadata);
    await tabs.getByRole('button',{name:'Contract library',exact:true}).click();
    await library.getByRole('combobox').selectOption('new-service');
    await exactCard.getByText('Specification and digest',{exact:true}).click();
    assert.equal(await exactCard.locator('pre').innerText(),exactSpec);
    await fits('Review 2 correction closure');
    console.log('PASS Review 2 correction closure: exact published target, invalid note retention, editor lock, lost decision acknowledgement reconciliation, no duplicate mutation or specification change');

    // A3A: explicit synthetic evidence and actual dependency workspace runtime.
    // No real downstream service is contacted.
    await page.evaluate(()=>window.fixtureCompatibilityEvidence());
    await tabs.getByRole('button',{name:'Dependencies',exact:true}).click();
    const deps=page.getByRole('region',{name:'Dependency workspace'});
    const depService=deps.getByLabel('Dependency service');
    const depForm=deps.getByRole('region',{name:'Dependency editor'});
    const impact=deps.getByRole('region',{name:'Version impact'});
    await depService.selectOption('new-service');
    await deps.getByText('No dependencies declared.',{exact:true}).waitFor();
    const depWriteStart=await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_dependency_change').length);
    const createDep=async(appKey,contractKey,auth,optional)=>{
      await deps.getByRole('button',{name:'New dependency',exact:true}).click();
      await depForm.getByLabel('Dependent application').selectOption(appKey);
      await depForm.getByLabel('Contract key',{exact:true}).fill(contractKey);
      await depForm.getByLabel('Authentication mode (declared label)').fill(auth);
      await depForm.getByLabel('Required operations (one per line)').fill('content.read');
      await depForm.getByLabel('Optional operations (one per line)').fill(optional);
    };
    const saveDep=depForm.getByRole('button',{name:'Save dependency',exact:true});
    await createDep('new-app','compat-contract','user-jwt','progress.read_own');
    await depForm.getByLabel('Maximum version (exclusive)').fill('1.0.0');
    await saveDep.click();await deps.getByText(/Minimum version must be lower/).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_dependency_change').length),depWriteStart);
    assert.equal(await tabs.getByRole('button',{name:'Access requests',exact:true}).isDisabled(),true);
    assert.equal(await refreshRegistry.isDisabled(),true);
    await depForm.getByLabel('Maximum version (exclusive)').fill('2.0.0');
    await depForm.getByLabel('Offline fallback').selectOption('yes');
    await page.evaluate(()=>window.fixtureDelayNext='akatsuki_contract_dependency_change');
    await saveDep.click();await page.waitForFunction(()=>typeof window.fixtureReleaseWrite==='function');
    assert.equal(await depForm.getByRole('button',{name:'Cancel dependency editor'}).isDisabled(),true);
    await page.evaluate(()=>window.fixtureReleaseWrite());
    const primary=deps.getByRole('article').filter({has:heading('New App → compat-contract')});
    await primary.getByText('Compatibility: compatible',{exact:true}).waitFor();
    await primary.getByText('Suggested version: 1.2.0',{exact:true}).waitFor();

    await createDep('protected-app','compat-contract','public','');await saveDep.click();
    const wrongAuth=deps.getByRole('article').filter({has:heading('Protected App → compat-contract')});
    await wrongAuth.getByText('Compatibility: incompatible',{exact:true}).waitFor();
    await createDep('new-app','guarded-contract','user-jwt','');await saveDep.click();
    const unknownDep=deps.getByRole('article').filter({has:heading('New App → guarded-contract')});
    await unknownDep.getByText('Compatibility: unknown',{exact:true}).waitFor();
    await impact.getByLabel('Compare published or deprecated version').selectOption('compat-contract@1.10.0');
    await impact.getByText(/2 declared active dependent application\(s\); 2 need attention/).waitFor();
    await impact.getByText(/New App \(new-app\).*degraded/).waitFor();
    await impact.getByText(/Protected App \(protected-app\).*incompatible/).waitFor();

    // A publication lifecycle change is reflected by a fresh evidence read.
    await tabs.getByRole('button',{name:'Manage versions',exact:true}).click();
    await manager.getByLabel('Manage service').selectOption('new-service');
    const compatVersion=manager.getByRole('article').filter({has:heading('compat-contract · v1.2.0')});
    await compatVersion.getByRole('button',{name:'Deprecate version'}).click();
    await editor.getByRole('button',{name:'Confirm deprecation'}).click();
    await compatVersion.getByText(/deprecated · Revision 3/).waitFor();
    await tabs.getByRole('button',{name:'Dependencies',exact:true}).click();
    await depService.selectOption('new-service');
    await primary.getByText('Compatibility: degraded',{exact:true}).waitFor();
    await primary.getByText('Suggested version: 1.10.0',{exact:true}).waitFor();
    await impact.getByLabel('Compare published or deprecated version').selectOption('compat-contract@1.2.0');
    await impact.getByText(/2 declared active dependent application\(s\); 2 need attention/).waitFor();

    await primary.getByRole('button',{name:'Edit dependency'}).click();
    assert.equal(await depForm.getByLabel('Contract key',{exact:true}).isDisabled(),true);
    await depForm.getByLabel('Optional operations (one per line)').fill('');
    await saveDep.click();await primary.getByText('Compatibility: compatible',{exact:true}).waitFor();
    await primary.getByText('Suggested version: 1.10.0',{exact:true}).waitFor();
    await primary.getByRole('button',{name:'Edit dependency'}).click();
    await depForm.getByLabel('Dependency state').selectOption('no');
    await saveDep.click();await primary.getByText('Compatibility: inactive',{exact:true}).waitFor();

    await page.evaluate(()=>window.fixtureExactMissing=true);
    await deps.getByRole('button',{name:'Refresh dependencies',exact:true}).click();
    await deps.getByText(/Exact contract evidence unavailable; compatibility is unknown/).waitFor();
    await wrongAuth.getByText('Compatibility: unknown',{exact:true}).waitFor();
    await page.evaluate(()=>window.fixtureExactMissing=false);
    await deps.getByRole('button',{name:'Refresh dependencies',exact:true}).click();
    await wrongAuth.getByText('Compatibility: incompatible',{exact:true}).waitFor();
    await page.evaluate(()=>window.fixtureDependencyMissing=true);
    await deps.getByRole('button',{name:'Refresh dependencies',exact:true}).click();
    await deps.getByText(/Dependency registry is not deployed/).waitFor();
    assert.equal(await deps.getByRole('article').count(),0);
    await page.evaluate(()=>window.fixtureDependencyMissing=false);
    await deps.getByRole('button',{name:'Refresh dependencies',exact:true}).click();
    await primary.getByText('Compatibility: inactive',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_dependency_change').length),depWriteStart+5);
    await fits('A3A dependencies 320');
    console.log('PASS A3A real runtime: declaration validation and revisioned edits, editor lock, compatibility and impact, deprecation, missing evidence and recovery');

    // A3B health records are independent of compatibility and access grants.
    const healthMetadata=await page.evaluate(()=>window.fixtureRegistryMetadata());
    const healthRelated=await page.evaluate(()=>window.fixtureHealthRelated());
    await tabs.getByRole('button',{name:'Integration health',exact:true}).click();
    const health=page.getByRole('region',{name:'Integration health workspace'});
    const healthForm=health.getByRole('region',{name:'Health observation editor'});
    const healthService=health.getByLabel('Health service');
    await healthService.selectOption('new-service');
    const hUnknown=health.getByRole('article').filter({has:heading('Protected App → compat-contract')});
    await hUnknown.getByText('Health: unknown',{exact:true}).waitFor();
    await hUnknown.getByText('Last success: Not recorded',{exact:true}).waitFor();
    await health.getByRole('article').filter({has:heading('New App → compat-contract')}).getByText('Health: inactive',{exact:true}).waitFor();
    const healthWriteStart=await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_health_report').length);
    const times=await page.evaluate(()=>[48*3600000,15*60000,10*60000,5*60000].map(x=>new Date(Date.now()-x).toISOString()));
    const beginHealth=async(version,outcome,when)=>{
      await health.getByRole('button',{name:'Record observation',exact:true}).click();
      await healthForm.getByRole('combobox').nth(0).selectOption('protected-app@compat-contract');
      await healthForm.getByRole('combobox').nth(1).selectOption(version);
      await healthForm.getByRole('combobox').nth(2).selectOption(outcome);
      await healthForm.getByRole('combobox').nth(3).selectOption('online');
      await healthForm.getByLabel('Observation time (UTC)',{exact:false}).fill(when);
    };
    const saveHealth=healthForm.getByRole('button',{name:'Save observation',exact:true});
    await beginHealth('1.2.0','success','bad timestamp');
    await saveHealth.click();await health.getByText(/Enter a valid observation time/).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_health_report').length),healthWriteStart);
    assert.equal(await tabs.getByRole('button',{name:'Dependencies',exact:true}).isDisabled(),true);
    assert.equal(await health.getByRole('button',{name:'Refresh observations'}).isDisabled(),true);
    await healthForm.getByLabel('Observation time (UTC)',{exact:false}).fill(times[0]);
    await healthForm.getByLabel('Cursor age in seconds (optional)').fill('0');
    await page.evaluate(()=>window.fixtureDelayNext='akatsuki_contract_health_report');
    await saveHealth.click();await page.waitForFunction(()=>typeof window.fixtureReleaseWrite==='function');
    assert.equal(await healthForm.getByRole('button',{name:'Cancel observation'}).isDisabled(),true);
    await page.evaluate(()=>window.fixtureReleaseWrite());
    const hOld=health.getByRole('article').filter({has:heading('Protected App → compat-contract')}).filter({hasText:'v1.2.0 · deprecated'});
    await hOld.getByText('Health: stale',{exact:true}).waitFor();
    await hOld.getByText('Observation evidence',{exact:true}).click();
    await hOld.getByText('Cursor age: 0 seconds at observation',{exact:true}).waitFor();
    const successText=await hOld.getByText(/^Last success:/).innerText();

    await beginHealth('1.2.0','failure',times[1]);
    await saveHealth.click();await health.getByText(/Choose a sanitized error category/).waitFor();
    await healthForm.getByRole('combobox').nth(4).selectOption('timeout');
    await saveHealth.click();await hOld.getByText('Health: reported failure',{exact:true}).waitFor();
    assert.equal(await hOld.getByText(/^Last success:/).innerText(),successText);
    const attemptText=await hOld.getByText(/^Last attempt:/).innerText();
    assert.notEqual(attemptText,successText.replace('Last success:','Last attempt:'));
    await beginHealth('1.2.0','unavailable',times[2]);
    await saveHealth.click();await hOld.getByText('Health: unavailable',{exact:true}).waitFor();
    assert.equal(await hOld.getByText(/^Last success:/).innerText(),successText);
    assert.equal(await hOld.getByText(/^Last attempt:/).innerText(),attemptText);

    // Old reports are rejected locally without another mutation. A new version
    // starts with independent success/attempt times.
    await beginHealth('1.2.0','success',times[1]);
    await saveHealth.click();await health.getByText(/Observation must be newer/).waitFor();
    await healthForm.getByRole('button',{name:'Cancel observation'}).click();
    await beginHealth('1.10.0','success',times[3]);
    await page.evaluate(()=>window.fixtureLoseHealthAck=true);
    await saveHealth.click();
    await health.getByText(/Health report was not confirmed/).waitFor();
    await protection.getByText(/The saved result must be checked/).waitFor();
    assert.equal(await saveHealth.isDisabled(),true);
    await healthForm.getByRole('button',{name:'Cancel observation'}).click();
    const hNew=health.getByRole('article').filter({has:heading('Protected App → compat-contract')}).filter({hasText:'v1.10.0 · published'});
    await hNew.getByText('Health: reported success',{exact:true}).waitFor();
    await hOld.getByText('Health: unavailable',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.filter(n=>n==='akatsuki_contract_health_report').length),healthWriteStart+4);
    const evidence=await page.evaluate(()=>window.fixtureHealthEvidence());
    assert.equal(evidence.length,2);assert.equal(evidence.find(x=>x.version==='1.2.0').last_success_at,times[0]);
    assert.equal(evidence.find(x=>x.version==='1.2.0').last_attempt_at,times[1]);assert.equal(evidence.find(x=>x.version==='1.10.0').last_success_at,times[3]);
    const refreshHealth=health.getByRole('button',{name:'Refresh observations',exact:true});
    await page.evaluate(()=>window.fixtureHealthMissing=true);
    await refreshHealth.click();await health.getByText(/Integration health registry is not deployed/).waitFor();
    assert.equal(await health.getByRole('article').count(),0);
    await page.evaluate(()=>window.fixtureHealthMissing=false);
    await refreshHealth.click();await hNew.getByText('Health: reported success',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.fixtureHealthEvidence()),evidence);
    assert.deepEqual(await page.evaluate(()=>window.fixtureRegistryMetadata()),healthMetadata);
    assert.deepEqual(await page.evaluate(()=>window.fixtureHealthRelated()),healthRelated);
    await fits('A3B health 320');
    console.log('PASS A3B real runtime: unknown/inactive/stale/reported failure/unavailable/success, preserved clocks, editor protection, lost acknowledgement reconciliation and missing schema recovery');

    // A3C: read the same journals produced by the complete integrated journey.
    const activityWriteBase=await page.evaluate(()=>fixtureWrites.length);
    const activityEvidence=await page.evaluate(()=>window.fixtureActivityEvidence());
    assert(activityEvidence.length>20&&activityEvidence.length<100);
    assert.equal(new Set(activityEvidence.map(e=>e.event_key)).size,activityEvidence.length);
    assert.deepEqual([...new Set(activityEvidence.map(e=>e.category))].sort(),['dependency','health','request','version']);
    await tabs.getByRole('button',{name:'Activity history',exact:true}).click();
    const activity=page.getByRole('region',{name:'Registry activity workspace'});
    const activityService=activity.getByLabel('Activity service');
    const activityType=activity.getByLabel('Activity type');
    const activityRefresh=activity.getByRole('button',{name:'Refresh activity'});
    const activityArticles=activity.getByRole('article');
    await activity.getByText('Showing '+activityEvidence.length+' of '+activityEvidence.length+' loaded event(s); '+activityEvidence.length+' total for the service/type filters.',{exact:true}).waitFor();
    assert.equal(await activityArticles.count(),activityEvidence.length);
    assert.deepEqual(await activityArticles.getByText(/^Recorded \(UTC\): /).allTextContents(),activityEvidence.map(e=>'Recorded (UTC): '+e.occurred_at_utc));
    await activityService.selectOption('new-service');
    await activityType.selectOption('health');
    await activity.getByText('Showing 4 of 4 loaded event(s); 4 total for the service/type filters.',{exact:true}).waitFor();
    const failed=activityArticles.filter({has:heading('Failed attempt reported')});
    await failed.getByText('Health observation · failure · Revision 1',{exact:true}).waitFor();
    await failed.getByText('Event details',{exact:true}).click();
    await failed.getByText('Error category: timeout',{exact:true}).waitFor();
    await failed.getByText('Observed (UTC): '+times[1].replace('Z','000Z'),{exact:true}).waitFor();
    await failed.getByText('Historical owner observation; not independently verified current health.',{exact:true}).waitFor();
    await activityType.selectOption('dependency');
    const inactiveEvent=activityArticles.filter({hasText:'Dependency · inactive · Revision 2'});
    await inactiveEvent.waitFor();
    await inactiveEvent.getByText('Historical declaration revision; not current compatibility.',{exact:true}).waitFor();
    await activityType.selectOption('request');
    await activity.getByRole('heading',{name:'Registry approval recorded',exact:true}).first().waitFor();
    assert(!(await activity.innerText()).includes('Closure approval 日本語'));
    await activityType.selectOption('version');
    await activity.getByRole('heading',{name:'Version published',exact:true}).first().waitFor();

    // Missing/incomplete data is not an empty successful timeline.
    await page.evaluate(()=>window.fixtureActivityMissing=true);
    await activityRefresh.click();await activity.getByText(/Activity history is not deployed/).waitFor();
    assert.equal(await activityArticles.count(),0);
    await page.evaluate(()=>{window.fixtureActivityMissing=false;window.fixtureActivityIncomplete=true;});
    await activityRefresh.click();await activity.getByText(/Activity history response was incomplete/).waitFor();
    assert.equal(await activityArticles.count(),0);
    await page.evaluate(()=>window.fixtureActivityIncomplete=false);
    await activityRefresh.click();
    await activity.getByRole('heading',{name:'Version published',exact:true}).first().waitFor();

    // Show an explicit limit rather than pretending the latest slice is all history.
    await page.evaluate(()=>window.fixtureActivityOverflow());
    await activityService.selectOption('');
    await activityType.selectOption('');
    const total=activityEvidence.length+105;
    await activity.getByText('Showing 100 of 100 loaded event(s); '+total+' total for the service/type filters.',{exact:true}).waitFor();
    await activity.getByText(/Older matching events remain stored/).waitFor();
    assert.equal(await activityArticles.count(),100);
    const activitySearch=page.getByLabel('Search loaded activity by application, contract, action or result');
    await activitySearch.fill('not-a-real-event-key');
    await activity.getByText('Showing 0 of 100 loaded event(s); '+total+' total for the service/type filters.',{exact:true}).waitFor();
    assert.equal(await activityArticles.count(),0);
    await activitySearch.fill('');
    await activityService.selectOption('new-service');await activityType.selectOption('health');
    await activity.getByText('Showing 4 of 4 loaded event(s); 4 total for the service/type filters.',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>fixtureWrites.length),activityWriteBase);
    assert.deepEqual(await page.evaluate(()=>window.fixtureHealthEvidence()),evidence);
    assert.deepEqual(await page.evaluate(()=>window.fixtureRegistryMetadata()),healthMetadata);
    assert.deepEqual(await page.evaluate(()=>window.fixtureHealthRelated()),healthRelated);
    await fits('A3C activity 320');
    console.log('PASS A3C real runtime: four historical event types, UTC order, redaction, service/type/search filters, bounded slice, missing/incomplete data and read-only history');

    // Review 3: change the live declaration after health reports exist. All
    // three workspaces must distinguish current declaration state, prior
    // observations and the immutable event history of the same dependency.
    const review3HealthEvents=await page.evaluate(()=>window.fixtureActivityEvidence().filter(e=>e.category==='health'));
    const review3PriorDepEvents=await page.evaluate(()=>window.fixtureActivityEvidence().filter(e=>e.category==='dependency'));
    const review3Writes=await page.evaluate(()=>fixtureWrites.length);
    await tabs.getByRole('button',{name:'Dependencies',exact:true}).click();
    await depService.selectOption('new-service');
    await wrongAuth.getByText('Compatibility: incompatible',{exact:true}).waitFor();
    await wrongAuth.getByRole('button',{name:'Edit dependency'}).click();
    await depForm.getByLabel('Dependency state').selectOption('no');
    await saveDep.click();
    await wrongAuth.getByText('Compatibility: inactive',{exact:true}).waitFor();
    await tabs.getByRole('button',{name:'Integration health',exact:true}).click();
    await healthService.selectOption('new-service');
    await hOld.getByText('Health: inactive',{exact:true}).waitFor();
    await hNew.getByText('Health: inactive',{exact:true}).waitFor();
    assert.equal(await hOld.getByText(/^Last success:/).innerText(),successText);
    assert.equal(await hOld.getByText(/^Last attempt:/).innerText(),attemptText);
    await health.getByRole('button',{name:'Record observation',exact:true}).click();
    assert.equal(await healthForm.getByRole('combobox').nth(0).locator('option[value="protected-app@compat-contract"]').count(),0);
    assert.equal(await tabs.getByRole('button',{name:'Activity history',exact:true}).isDisabled(),true);
    await healthForm.getByRole('button',{name:'Cancel observation'}).click();
    await tabs.getByRole('button',{name:'Activity history',exact:true}).click();
    await activityService.selectOption('new-service');
    await activityType.selectOption('health');
    await activity.getByText('Showing 4 of 4 loaded event(s); 4 total for the service/type filters.',{exact:true}).waitFor();
    await activityArticles.filter({has:heading('Failed attempt reported')}).getByText('Health observation · failure · Revision 1',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.fixtureActivityEvidence().filter(e=>e.category==='health')),review3HealthEvents);
    assert.deepEqual(await page.evaluate(()=>window.fixtureHealthEvidence()),evidence);
    await activityType.selectOption('dependency');
    const review3Disabled=activityArticles.filter({hasText:'Dependency · inactive · Revision 1'}).filter({hasText:'protected-app → new-service · compat-contract'});
    await review3Disabled.waitFor();
    const review3AfterDepEvents=await page.evaluate(()=>window.fixtureActivityEvidence().filter(e=>e.category==='dependency'));
    assert.equal(review3AfterDepEvents.length,review3PriorDepEvents.length+1);
    assert.deepEqual(review3AfterDepEvents.filter(e=>e.event_key!=='dependency:protected-app:new-service:compat-contract:1'),review3PriorDepEvents);
    assert.deepEqual(await page.evaluate(()=>window.fixtureRegistryMetadata()),healthMetadata);
    assert.equal(await page.evaluate(()=>fixtureWrites.length),review3Writes+1);
    await fits('Review 3 integration management 320');
    console.log('PASS Review 3 combined integration: disable dependency, preserve observations and attempt/success clocks, retain historical activity, prevent inactive reporting and block timeline navigation while editing');
    // R3A: full supported mobile directory. No detailed entries until one
    // declaration is explicitly selected; switching and refresh discard them.
    await page.evaluate(()=>window.fixtureCompatibilityBoundary());
    await refreshRegistry.click();
    await tabs.getByRole('button',{name:'Dependencies',exact:true}).click();
    await depService.selectOption('boundary-service');
    await deps.getByText('250 matching dependency declaration(s).',{exact:true}).waitFor();
    const boundaryCards=deps.getByRole('article'),checks=deps.locator('.aka-version-check');
    assert.equal(await boundaryCards.count(),250);assert.equal(await checks.count(),0);
    assert.equal(await deps.getByText('Suggested version: 1.249.0',{exact:true}).count(),250);
    const first=boundaryCards.filter({has:heading('Boundary 0 → boundary-contract')});
    const last=boundaryCards.filter({has:heading('Boundary 249 → boundary-contract')});
    await first.getByRole('button',{name:'Show 250 version checks'}).click();
    assert.equal(await checks.count(),250);
    await first.getByText(/^v1\.249\.0 · compatible/).waitFor();
    await last.getByRole('button',{name:'Show 250 version checks'}).click();
    assert.equal(await first.locator('.aka-version-check').count(),0);assert.equal(await last.locator('.aka-version-check').count(),250);
    await impact.getByLabel('Compare published or deprecated version').selectOption('boundary-contract@1.249.0');
    await impact.getByText('250 declared active dependent application(s); 0 need attention (degraded, incompatible or unknown).',{exact:true}).waitFor();
    await fits('R3A 250 × 250 mobile boundary');
    await last.getByRole('button',{name:'Hide version checks'}).click();assert.equal(await checks.count(),0);
    await first.getByRole('button',{name:'Show 250 version checks'}).click();
    await first.getByRole('button',{name:'Edit dependency'}).click();
    assert.equal(await checks.count(),0);assert.equal(await first.getByRole('button',{name:'Show 250 version checks'}).isDisabled(),true);
    await depForm.getByRole('button',{name:'Cancel dependency editor'}).click();
    await first.getByRole('button',{name:'Show 250 version checks'}).click();
    await deps.getByRole('button',{name:'Refresh dependencies'}).click();
    await deps.getByText('250 matching dependency declaration(s).',{exact:true}).waitFor();
    assert.equal(await checks.count(),0);
    console.log('PASS R3A 320px: 250 summaries, zero closed detailed checks, one 250-check panel, complete impact, editor lock and refresh');

    // Review 3 closure: changing search, focused checks, and impact must not
    // reread the registry or lose other active dependent applications.
    const closureWrites=await page.evaluate(()=>fixtureWrites.length);
    const boundaryReadCount=()=>page.evaluate(()=>fixtureReads.filter(n=>n==='akatsuki_contract_dependencies'||n==='akatsuki_contract_version_text').length);
    const closureReads=await boundaryReadCount();
    await first.getByRole('button',{name:'Show 250 version checks'}).click();
    await impact.getByLabel('Compare published or deprecated version').selectOption('boundary-contract@1.249.0');
    const allCompatible='250 declared active dependent application(s); 0 need attention (degraded, incompatible or unknown).';
    await impact.getByText(allCompatible,{exact:true}).waitFor();
    await search.fill('boundary-249');
    await deps.getByText('1 matching dependency declaration(s).',{exact:true}).waitFor();
    assert.equal(await boundaryCards.count(),1);assert.equal(await checks.count(),0);
    await impact.getByText(allCompatible,{exact:true}).waitFor();
    await impact.getByText(/Boundary 0 \(boundary-0\).*compatible/).waitFor();
    await last.getByRole('button',{name:'Show 250 version checks'}).click();
    assert.equal(await checks.count(),250);
    await search.fill('no-such-boundary-app');
    await deps.getByText('0 matching dependency declaration(s).',{exact:true}).waitFor();
    assert.equal(await boundaryCards.count(),0);assert.equal(await checks.count(),0);
    await impact.getByText(allCompatible,{exact:true}).waitFor();
    await page.getByRole('button',{name:'Clear search',exact:true}).click();
    await deps.getByText('250 matching dependency declaration(s).',{exact:true}).waitFor();
    assert.equal(await checks.count(),0);assert.equal(await boundaryReadCount(),closureReads);
    await first.getByRole('button',{name:'Show 250 version checks'}).click();
    // A fresh read must replace the former lifecycle evidence even though
    // the same version identity remains in the directory.
    await page.evaluate(()=>window.fixtureBoundaryDeprecateLatest());
    await deps.getByRole('button',{name:'Refresh dependencies'}).click();
    await first.getByText('Suggested version: 1.248.0',{exact:true}).waitFor();
    assert.equal(await checks.count(),0);
    assert.equal(await deps.getByText('Suggested version: 1.248.0',{exact:true}).count(),250);
    await first.getByRole('button',{name:'Show 250 version checks'}).click();
    await first.getByText(/^v1\.249\.0 · incompatible — Deprecated/).waitFor();
    await impact.getByLabel('Compare published or deprecated version').selectOption('boundary-contract@1.249.0');
    await impact.getByText('250 declared active dependent application(s); 250 need attention (degraded, incompatible or unknown).',{exact:true}).waitFor();
    await fits('Review 3 correction closure 320');
    await depService.selectOption('');
    await deps.getByText('Choose a registered service.',{exact:true}).waitFor();
    assert.equal(await boundaryCards.count(),0);assert.equal(await checks.count(),0);
    await depService.selectOption('boundary-service');
    await first.getByText('Suggested version: 1.248.0',{exact:true}).waitFor();
    assert.equal(await checks.count(),0);
    assert.equal(await page.evaluate(()=>fixtureWrites.length),closureWrites);
    console.log('PASS Review 3 closure: search-independent complete impact, no extra reads or writes on presentation, fresh lifecycle evidence, focused detail reset and service reselection');
    assert.deepEqual(errors,[]);
    console.log('PASS Review 2 integrated A2A→A2B→A2C: registered target, draft exclusion, successor publication, decisions, deprecation denial, unchanged registry metadata and partial-schema isolation');
    console.log('PASS A2C real runtime: published target selection, validation, missing RPC retry, review, approval, rejection, persisted records and mobile fit');
    console.log('PASS A2B real runtime: create, private draft, review, edit/re-review, missing RPC retry, publish, deprecate, mobile fit');
    console.log('PASS A2A real runtime: registration validation, app and service creation, duplicate protection, missing RPC retry, mobile fit');
    console.log('PASS UI-3 real runtime: mobile and desktop navigation, search, service versions, specification, missing-schema isolation, no registry writes');
    console.log('PASS UI-R1B real runtime: 320/390/820/1200px Today and Reminders, reminder shortcuts, settings, Daily continuity after claim, unavailable and recovered summary');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
