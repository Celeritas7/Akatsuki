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
          {id:'arrival',user_id:owner,display_title:'Fixture arrival',source_app:'akatsuki',status:'waiting_for_arrival',next_show_at:'2020-01-01T10:00:00Z'},
          {id:'condition',user_id:owner,display_title:'Fixture condition',source_app:'cost',status:'waiting_for_conditions',next_show_at:'2020-01-02T10:00:00Z'},
          {id:'scheduled',user_id:owner,display_title:'Fixture scheduled',source_app:'chatak',status:'scheduled',next_show_at:'2090-01-01T10:00:00Z'},
          {id:'snoozed',user_id:owner,display_title:'Fixture snoozed',source_app:'akatsuki',status:'snoozed',next_show_at:'2090-01-02T10:00:00Z'}
        ],
        akatsuki_contract_apps:[{user_id:owner,app_key:'fixture-app',name:'Fixture App',lifecycle:'proposed',offline_capable:true}],
        akatsuki_contract_services:[{user_id:owner,service_key:'fixture-service',name:'Fixture Service',lifecycle:'active',maintainer:'Fixture Team'}],
        akatsuki_contract_versions:[{user_id:owner,service_key:'fixture-service',contract_key:'fixture-contract',version:'1.0.0',lifecycle:'published',specification:{resources:['fixture-resource']},specification_sha256:'a'.repeat(64)}]
      };
      const session={user:{id:owner,email:'fixture@example.test'},access_token:'fixture-token'};
      const client={
        auth:{getSession:async()=>({data:{session}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({})},
        rpc:async(name,args)=>{if(name!=='akatsuki_broadcast_feed')fixtureWrites.push(name);return {data:[],error:null}},
        from(table){
          const filters=[];let count=false;
          const q={select(_fields,opts){count=opts?.count==='exact';return q},
            eq(k,v){filters.push(r=>r[k]===v);return q},
            in(k,v){filters.push(r=>v.includes(r[k]));return q},
            order(){return q},limit(){return q},gte(){return q},lt(){return q},lte(){return q},neq(){return q},is(){return q},not(){return q},
            async maybeSingle(){const rows=(data[table]||[]).filter(r=>filters.every(f=>f(r)));return {data:rows[0]||null,error:null};},
            then(resolve,reject){
              fixtureReads.push(table);
              if(table==='akatsuki_task_status'&&fixtureReminderMode==='missing')return Promise.resolve({data:null,error:{code:'PGRST205'}}).then(resolve,reject);
              if(table.startsWith('akatsuki_contract_')&&fixtureMode==='missing')return Promise.resolve({data:null,error:{code:'PGRST205'}}).then(resolve,reject);
              const rows=(data[table]||[]).filter(r=>filters.every(f=>f(r)));
              return Promise.resolve({data:rows,error:null,count:count?rows.length:null}).then(resolve,reject);
            }
          };return q;
        }
      };
      window.supabase={createClient:(_url,_key,options)=>{
        if(!options?.accessToken)return client;
        return {...client,rpc:async(name,args)=>{
          if(name!=='akatsuki_contract_register'||await options.accessToken()!=='fixture-token')throw Error('Unexpected registration RPC/token');
          fixtureWrites.push(name);
          if(window.fixtureRegistrationMissing)return {error:{code:'PGRST202'}};
          const kind=args.p_kind,m=args.p_metadata,keyField=kind==='app'?'app_key':'service_key';
          const rows=data[kind==='app'?'akatsuki_contract_apps':'akatsuki_contract_services'];
          const duplicate=rows.some(row=>row[keyField]===m[keyField]);
          if(!duplicate)rows.push({...m,user_id:owner,lifecycle:'proposed'});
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
    await overview.getByText('akatsuki · On eligible arrival · No fixed time',{exact:true}).waitFor();
    await overview.getByText('cost · Waiting for matching time or place',{exact:true}).waitFor();
    await overview.getByText(/chatak · Scheduled for /).waitFor();
    await overview.getByText(/akatsuki · Snoozed until /).waitFor();
    assert(!((await overview.innerText()).includes('2020')));
    for(const width of [320,390,820]){
      await page.setViewportSize({width,height:844});
      await bottom.waitFor();
      await fits('Today '+width);
      const sizes=await bottom.locator('button').evaluateAll(nodes=>nodes.map(n=>({width:n.getBoundingClientRect().width,height:n.getBoundingClientRect().height})));
      assert.equal(sizes.length,5);assert(sizes.every(s=>s.width>=44&&s.height>=44));
      await choose('Reminders');await heading('Reminders').waitFor();
      await overview.getByText('Fixture arrival',{exact:true}).waitFor();
      await fits('Reminders '+width);
      await choose('Today');await heading('Today').waitFor();
    }
    await page.setViewportSize({width:390,height:844});
    await overview.getByRole('button',{name:/New reminder/}).click();
    await page.getByText('Folder · General',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Add task',exact:true}).waitFor();
    await page.getByRole('button',{name:'Close',exact:true}).click();
    await overview.getByRole('button',{name:'Manage reminders',exact:true}).click();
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
    assert.deepEqual(errors,[]);
    console.log('PASS A2A real runtime: registration validation, app and service creation, duplicate protection, missing RPC retry, mobile fit');
    console.log('PASS UI-3 real runtime: mobile and desktop navigation, search, service versions, specification, missing-schema isolation, no registry writes');
    console.log('PASS UI-R1B real runtime: 320/390/820/1200px Today and Reminders, reminder shortcuts, settings, Daily continuity after claim, unavailable and recovered summary');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
