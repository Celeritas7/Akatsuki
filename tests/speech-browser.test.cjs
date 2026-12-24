// R086 · Speech block on the real Hub page: phone (390, 320) and desktop (1200), synthetic backend, no network.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  const root=process.cwd(),origin='https://akatsuki.test';
  const row=(scope,app,name,meter,used,cap,free=null)=>({user_id:'fixture-owner',scope,app,name,enabled:true,meter,used,cap,free,resets_at:'2027-01-01T00:00:00+00:00'});
  const app=(id,name,t,s)=>[row('app',id,name,'tts',t,150000),row('app',id,name,'stt',s,7200)];
  const figures=[row('total','*','All apps','tts',372400,450000,500000),row('total','*','All apps','stt',2700,16200,18000),
    ...[app('catalyst','Catalyst',121000,0),app('commonplace','Commonplace',106000,0),app('kg-chart','KG Chart',0,2700),app('scriptura','Scriptura',145400,0),app('speaklear','Speaklear',0,0)].flat()];
  const fake=fs.readFileSync(path.join(root,'tests/fixtures/app-tree-supabase.js'),'utf8')+`
;(function(){const make=window.supabase.createClient;window.__speech={reply:${JSON.stringify(figures)},error:window.__speechMissing?{code:'PGRST205',message:'Could not find the table public.akatsuki_speech_this_month'}:null};
  window.supabase.createClient=(...a)=>{const c=make(...a),from=c.from;c.from=t=>{if(t!=='akatsuki_speech_this_month')return from(t);const s=window.__speech,
    q={select(){return q},eq(){return q},then(a,b){return Promise.resolve(s.error?{data:null,error:s.error}:{data:JSON.parse(JSON.stringify(s.reply)),error:null}).then(a,b)}};return q;};return c;};})();`;
  const umd=(pkg,file)=>fs.readFileSync(path.join(path.dirname(require.resolve(pkg+'/package.json')),'umd',file),'utf8');
  async function open(viewport,missing=false){
    const page=await browser.newPage({viewport,serviceWorkers:'block'});page.setDefaultTimeout(12000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript({content:umd('react','react.production.min.js')+'\n'+umd('react-dom','react-dom.production.min.js')+'\nlocalStorage.setItem("akatsuki_loc_on","0");'+(missing?'window.__speechMissing=true;':'')});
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
    await page.getByRole('button',{name:/Hub$/}).filter({visible:true}).first().click();
    return {page,errors,block:page.getByRole('region',{name:'Speech',exact:true})};
  }
  try {
    for(const [w,h] of [[390,844],[320,700],[1200,900]]){
      const {page,errors,block}=await open({width:w,height:h});
      const tts=block.getByRole('group',{name:'Text to speech',exact:true}),stt=block.getByRole('group',{name:'Speech to text',exact:true});
      await tts.getByText('77,600 characters left',{exact:true}).waitFor();
      assert.match(await tts.innerText(),/▲ Low[\s\S]*372,400 used of 450,000[\s\S]*Scriptura\s+145,400 of 150,000 · low[\s\S]*Speaklear\s+0 of 150,000/);
      assert.match(await stt.innerText(),/● OK[\s\S]*3 h 45 min left[\s\S]*KG Chart\s+45 min of 2 h/);
      const bar=await tts.getByRole('img',{name:'Text to speech: 83% used'}).evaluate(e=>e.firstElementChild.getBoundingClientRect().width/e.getBoundingClientRect().width);
      assert(Math.abs(bar-.8276)<.01,'bar length matches the figure: '+bar);
      assert(await block.evaluate(s=>{const r=s.getBoundingClientRect();return r.left>=-2&&r.right<=innerWidth+2&&[...s.querySelectorAll('*')].every(e=>{const b=e.getBoundingClientRect();return !b.width||b.right<=r.right+2;});}),w+' px must fit');
      if(process.env.SPEECH_SHOT)await block.screenshot({path:`${process.env.SPEECH_SHOT}/speech-${w}.png`});
      // A new account's page must not keep these figures, and a reload shows new ones.
      await page.evaluate(()=>{window.__speech.reply[0].used=450000;});
      await block.getByRole('button',{name:'Refresh speech use'}).click();
      await tts.getByText('■ Limit reached',{exact:true}).waitFor();
      await page.evaluate(()=>{window.__speech.reply[1].user_id='someone-else';});
      await block.getByRole('button',{name:'Refresh speech use'}).click();
      await block.getByText('Speech use could not be loaded. Check your connection and try again.',{exact:true}).waitFor();
      assert.equal(await block.getByRole('group').count(),0,'figures of another account are never shown');
      assert.deepEqual(errors,[]);await page.close();
    }
    const {page,errors,block}=await open({width:390,height:844},true);
    await block.getByText('Speech counting is not set up yet. Run sql/akatsuki_speech_R086.sql once in the Supabase SQL Editor.',{exact:true}).waitFor();
    await page.getByText(/Sources · APIs the hub fetches/i).waitFor();      // the rest of the Hub still works
    await page.evaluate(()=>{window.__speech.error=null;});
    await block.getByRole('button',{name:'Refresh speech use'}).click();
    await block.getByText('77,600 characters left',{exact:true}).waitFor();
    assert.deepEqual(errors,[]);await page.close();
    console.log('PASS speech block');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exit(1);});
