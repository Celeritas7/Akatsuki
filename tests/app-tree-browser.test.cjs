// R075 · App tree in the real page: phone (320/390) and desktop (1200), synthetic backend, no network.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  const root=process.cwd(),origin='https://akatsuki.test';
  const fake=fs.readFileSync(path.join(root,'tests/fixtures/app-tree-supabase.js'),'utf8');
  const umd=(pkg,file)=>fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')),'umd',file),'utf8');
  async function open(viewport,{missing=false,noPurpose=false}={}){
    const page=await browser.newPage({viewport,serviceWorkers:'block'});
    page.setDefaultTimeout(12000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript({content:umd('react','react.production.min.js')+'\n'+umd('react-dom','react-dom.production.min.js')+
      '\nlocalStorage.setItem("akatsuki_loc_on","0");'+(missing?'window.__appTreeStartMissing=true;':'')+(noPurpose?'window.__appTreeNoPurpose=true;':'')});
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
    return {page,errors};
  }
  // Checks the tree itself: nothing in it sticks out sideways or past the screen edge.
  const fits=async(page,label)=>assert(await page.evaluate(()=>{const t=document.getElementById('app-tree'),r=t.getBoundingClientRect();
    return t.scrollWidth<=t.clientWidth+2&&r.right<=window.innerWidth+2&&r.left>=-2&&[...t.querySelectorAll('*')].every(e=>{const b=e.getBoundingClientRect();return !b.width||b.right<=r.right+2;});}),label+' must fit the viewport');
  const lastWrite=page=>page.evaluate(()=>window.__appTreeFixture.writes.at(-1));
  try {
    // Phone: bottom navigation → Hub → App tree.
    {
      const {page,errors}=await open({width:390,height:844});
      await page.getByRole('navigation',{name:'Sections',exact:true}).getByRole('button',{name:'Hub',exact:true}).click();
      const tree=page.getByRole('region',{name:'App tree',exact:true});
      await tree.getByText('0 of 4 apps ongoing · 1 contract pending · 4 without a status',{exact:true}).waitFor();
      // The tree sits above Location, below the Hub counts.
      const order=await page.evaluate(()=>{const t=document.getElementById('app-tree').getBoundingClientRect().top;
        const loc=[...document.querySelectorAll('span')].find(s=>s.textContent.startsWith('📍 Location'));return {t,loc:loc.getBoundingClientRect().top};});
      assert(order.t<order.loc,'App tree must sit above Location');
      const kg=tree.getByRole('button',{name:/^KG chart/});
      await kg.getByText('Contract pending',{exact:true}).waitFor();
      await kg.getByText('★ Five #1',{exact:true}).waitFor();
      assert((await tree.innerText()).replace(/\s+/g,' ').includes('Services on the hub: Speech (Azure TTS)'),'services are listed apart from apps');
      assert.equal(await tree.getByRole('button',{name:/^Speech/}).count(),0);
      // Set a status you choose.
      await tree.getByRole('button',{name:/^Calendar/}).click();
      const cal=tree.getByRole('region',{name:'Calendar settings',exact:true});
      await cal.getByText('Matched by name. Choose another app to change it.',{exact:true}).waitFor();
      assert.equal(await cal.getByLabel('Weekly Focus app for Calendar').inputValue(),'app:cal1');
      await cal.getByRole('group',{name:'Status of Calendar'}).getByRole('button',{name:'Ongoing',exact:true}).click();
      await tree.getByText('Calendar is now Ongoing.',{exact:true}).waitFor();
      assert.deepEqual(await lastWrite(page),{op:'upsert',table:'akatsuki_app_plan',payload:[{user_id:'fixture-owner',app_key:'cal',name:'Calendar',status:'ongoing'}]});
      await tree.getByRole('heading',{name:'Ongoing · 1',exact:true}).waitFor();
      // Priority set here stays in Akatsuki.
      await cal.getByRole('group',{name:'Priority of Calendar'}).getByRole('button',{name:'High',exact:true}).click();
      await tree.getByText('Calendar priority is now High.',{exact:true}).waitFor();
      assert.equal((await lastWrite(page)).payload[0].priority,'high');
      // Add a Weekly Focus app: it joins as Contract pending.
      await tree.getByLabel('Weekly Focus app to add').selectOption('app:astro');
      await tree.getByRole('button',{name:'Add to tree',exact:true}).click();
      await tree.getByText('Astrocyte was added to the tree as Contract pending.',{exact:true}).waitFor();
      await tree.getByRole('button',{name:/^Astrocyte.*Contract pending/}).waitFor();
      // Every write went to the plan table only; Weekly Focus is never written.
      const writes=await page.evaluate(()=>window.__appTreeFixture.writes);
      assert(writes.length===3&&writes.every(w=>w.table==='akatsuki_app_plan'));
      const sizes=await tree.locator('button,select').evaluateAll(n=>n.filter(e=>e.offsetParent).map(e=>e.getBoundingClientRect().height));
      assert(sizes.every(h=>h>=44),'tree controls must be at least 44px tall');
      await fits(page,'App tree 390');
      await page.setViewportSize({width:320,height:700});
      await fits(page,'App tree 320');
      assert.deepEqual(errors,[]);
      console.log('PASS App tree phone: Hub placement, contract pending, Five, status and priority you set, add from Weekly Focus, 320/390 fit');
      await page.close();
    }
    // Desktop: primary navigation → Hub → Build order.
    {
      const {page,errors}=await open({width:1200,height:900});
      await page.getByRole('navigation',{name:'Primary navigation'}).getByRole('button',{name:/Hub/}).click();
      const tree=page.getByRole('region',{name:'App tree',exact:true});
      await tree.getByRole('button',{name:'Build order',exact:true}).click();
      const names=()=>tree.locator('.aka-tree-order-row strong').allInnerTexts();
      await tree.getByRole('list',{name:'Build order'}).waitFor();
      const before=await names();
      assert.equal(before[0],'KG chart','the Five leads until you set an order');
      assert.equal(await tree.getByRole('button',{name:'Move KG chart up'}).isDisabled(),true);
      await tree.getByRole('button',{name:'Move '+before[1]+' up'}).click();
      await tree.getByText(before[1]+' moved up to 1.',{exact:true}).waitFor();
      const after=await names();
      assert.deepEqual(after.slice(0,2),[before[1],before[0]]);
      assert.deepEqual((await lastWrite(page)).payload.map(r=>r.rank),after.map((_,i)=>i+1));
      // A failed save says so and keeps the tree.
      await page.evaluate(()=>{window.__appTreeFixture.failNextWrite={code:'08006',message:'offline'};});
      await tree.getByRole('button',{name:'Move '+after[1]+' up'}).click();
      await tree.getByText('Not saved. Check your connection and try again.',{exact:true}).waitFor();
      assert.deepEqual(await names(),after);
      await fits(page,'Build order 1200');
      assert.deepEqual(errors,[]);
      console.log('PASS App tree desktop: build order from the Five, move up saves ranks, failed save keeps the order, 1200 fit');
      await page.close();
    }
    // R088: write what each app is for; other drafts survive a save; a missing column only affects this tab.
    for(const width of [320,390,1200]){
      const {page,errors}=await open({width,height:844});
      await page.getByRole('button',{name:/Hub$/}).filter({visible:true}).first().click();
      const tree=page.getByRole('region',{name:'App tree',exact:true});
      await tree.getByRole('button',{name:'What each app is for',exact:true}).click();
      await tree.getByText(/0 of 4 written/).waitFor();
      assert.equal(await tree.getByRole('button',{name:'Save Calendar',exact:true}).isDisabled(),true);
      await tree.getByLabel('What Chatak is for').fill('Unsaved draft');
      await tree.getByLabel('What Calendar is for').fill('Dates and times');
      await tree.getByLabel('How Calendar links to your other apps').fill('Weekly Focus sends it tasks with a date');
      await tree.getByRole('button',{name:'Save Calendar',exact:true}).click();
      await tree.getByText('Saved what Calendar is for.',{exact:true}).waitFor();
      assert.deepEqual((await lastWrite(page)).payload,[{user_id:'fixture-owner',app_key:'cal',name:'Calendar',purpose:'Dates and times',links_note:'Weekly Focus sends it tasks with a date'}]);
      await tree.getByText(/1 of 4 written/).waitFor();
      assert.equal(await tree.getByLabel('What Chatak is for').inputValue(),'Unsaved draft');
      await page.evaluate(()=>{window.__appTreeFixture.failNextWrite={code:'08006'};});
      await tree.getByRole('button',{name:'Save Chatak',exact:true}).click();
      await tree.getByRole('group',{name:'Chatak',exact:true}).getByText('Not saved. Check your connection and try again.',{exact:true}).waitFor();
      assert.equal(await tree.getByLabel('What Chatak is for').inputValue(),'Unsaved draft','a failed save keeps the text');
      await fits(page,'Purposes '+width);
      if(process.env.SHOTS)await tree.screenshot({path:path.join(process.env.SHOTS,'purpose-'+width+'.png')});
      await tree.getByRole('button',{name:'Tree',exact:true}).click();
      await tree.getByRole('button',{name:/^Calendar.*Dates and times/}).waitFor();
      if(process.env.SHOTS)await tree.screenshot({path:path.join(process.env.SHOTS,'tree-'+width+'.png')});
      assert.deepEqual(errors,[]);await page.close();
    }
    {
      const {page,errors}=await open({width:390,height:844},{noPurpose:true});
      await page.getByRole('button',{name:/Hub$/}).filter({visible:true}).first().click();
      const tree=page.getByRole('region',{name:'App tree',exact:true});
      await tree.getByRole('button',{name:/^Calendar/}).waitFor();
      await tree.getByRole('button',{name:'What each app is for',exact:true}).click();
      await tree.getByText(/akatsuki_app_purpose_R088\.sql/).waitFor();
      assert.deepEqual(errors,[]);await page.close();
      console.log('PASS App purposes: write, save, draft kept, failed save keeps text, shown in tree, before R088, 320/390/1200 fit');
    }
    // Missing table: the Hub still works and the tree says what to run.
    {
      const {page,errors}=await open({width:390,height:844},{missing:true});
      await page.getByRole('navigation',{name:'Sections',exact:true}).getByRole('button',{name:'Hub',exact:true}).click();
      const tree=page.getByRole('region',{name:'App tree',exact:true});
      await tree.getByText(/Run sql\/akatsuki_app_plan_R075\.sql once/).waitFor();
      await page.getByText('Speech (Azure TTS)',{exact:true}).first().waitFor();
      await page.evaluate(()=>{window.__appTreeFixture.treeMissing=false;});
      await tree.getByRole('button',{name:'Try again',exact:true}).click();
      await tree.getByText('0 of 4 apps ongoing · 1 contract pending · 4 without a status',{exact:true}).waitFor();
      assert.deepEqual(errors,[]);
      console.log('PASS App tree missing table: Hub cards still load, setup message, recovers on Try again');
      await page.close();
    }
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
