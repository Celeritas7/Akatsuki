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
      window.fixtureMode='ready';window.fixtureReads=[];window.fixtureWrites=[];
      const data={
        akatsuki_contract_apps:[{user_id:owner,app_key:'fixture-app',name:'Fixture App',lifecycle:'proposed',offline_capable:true}],
        akatsuki_contract_services:[{user_id:owner,service_key:'fixture-service',name:'Fixture Service',lifecycle:'active',maintainer:'Fixture Team'}],
        akatsuki_contract_versions:[{user_id:owner,service_key:'fixture-service',contract_key:'fixture-contract',version:'1.0.0',lifecycle:'published',specification:{resources:['fixture-resource']},specification_sha256:'a'.repeat(64)}]
      };
      const session={user:{id:owner,email:'fixture@example.test'}};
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
              if(table.startsWith('akatsuki_contract_')&&fixtureMode==='missing')return Promise.resolve({data:null,error:{code:'PGRST205'}}).then(resolve,reject);
              const rows=(data[table]||[]).filter(r=>filters.every(f=>f(r)));
              return Promise.resolve({data:rows,error:null,count:count?rows.length:null}).then(resolve,reject);
            }
          };return q;
        }
      };
      window.supabase={createClient:()=>client};
    })();`;
    const root=process.cwd(),origin='http://akatsuki.test';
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
    await page.getByRole('heading',{name:'Today',exact:true}).waitFor();
    const bottom=page.getByRole('navigation',{name:'Sections',exact:true});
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
    assert.deepEqual(errors,[]);
    console.log('PASS UI-3 real runtime: mobile and desktop navigation, search, service versions, specification, missing-schema isolation, no registry writes');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
