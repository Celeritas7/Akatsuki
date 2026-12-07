// B6D-F4: exercise the exact service worker at a GitHub Pages-like subpath.
// Local-only fixture: no accounts, cloud requests, or external CDN dependency.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require('playwright');

test('cold offline launch has an independent recovery screen and reconnects without private data', {timeout:60000}, async()=>{
  const worker=fs.readFileSync(path.join(__dirname,'../sw.js'),'utf8');
  const config=fs.readFileSync(path.join(__dirname,'../js/config.js'),'utf8');
  const scope='/Akatsuki/';
  let available=true;
  const seen=[];
  const server=http.createServer((req,res)=>{
    const u=new URL(req.url,'http://localhost');
    seen.push(u.pathname);
    res.setHeader('Cache-Control','no-store');
    if(u.pathname===scope+'sw.js'){
      res.setHeader('Content-Type','application/javascript');
      return res.end(worker);
    }
    if(u.pathname===scope+'js/config.js'){
      res.setHeader('Content-Type','application/javascript');
      return res.end(config);
    }
    if(u.pathname===scope||u.pathname===scope+'index.html'){
      if(!available){req.socket.destroy();return;}
      res.setHeader('Content-Type','text/html; charset=utf-8');
      return res.end('<!doctype html><h1>Online fixture</h1><script>navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"})</script>');
    }
    // Deliberately fail every nonessential cached asset.
    res.statusCode=404;res.end('missing optional fixture asset');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try {
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:820,height:1180},hasTouch:true,serviceWorkers:'allow'});
    const page=await context.newPage();
    await page.goto(origin+'/outside');
    await page.evaluate(async()=>{
      const c=await caches.open('unrelated-app-test');
      await c.put(new Request('/outside'),new Response('preserve'));
      await caches.open('akatsuki-obsolete-fixture');
    });
    await page.goto(origin+scope);
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller,{},{timeout:20000});
    assert.equal(await page.evaluate(()=>caches.has('unrelated-app-test')),true);
    assert.equal(await page.evaluate(()=>caches.has('akatsuki-obsolete-fixture')),false);
    // Simulate iOS eviction of app assets while the installed SW remains.
    await page.evaluate(async()=>{
      for(const key of await caches.keys())if(key.startsWith('akatsuki-'))await caches.delete(key);
    });
    await page.close();
    available=false;
    await context.setOffline(true);
    const cold=await context.newPage();
    const launch=origin+scope+'?code=fixture-only&state=example';
    await cold.goto(launch);
    await cold.getByRole('heading',{name:'Connection unavailable'}).waitFor();
    assert.equal(await cold.getByRole('heading',{name:'Online fixture'}).count(),0);
    assert.equal(await cold.getByRole('button',{name:'Try again'}).count(),1);
    assert.equal(cold.url(),launch,'retry must preserve the original callback URL');
    assert.equal(await cold.evaluate(()=>caches.has('unrelated-app-test')),true);
    await cold.goto(origin+scope+'index.html');
    await cold.getByRole('heading',{name:'Connection unavailable'}).waitFor();
    // Recover through the explicit retry even if an online event was missed.
    available=true;
    await context.setOffline(false);
    await cold.getByRole('heading',{name:'Online fixture'}).waitFor({timeout:15000}).catch(async()=>{
      await cold.getByRole('button',{name:'Try again'}).click();
      await cold.getByRole('heading',{name:'Online fixture'}).waitFor();
    });
    assert.equal(await cold.evaluate(async()=>{
      for(const name of await caches.keys()){
        const cache=await caches.open(name);
        if((await cache.keys()).some(r=>r.url.includes('code=fixture-only')))return true;
      }
      return false;
    }),false,'authorization callback URLs are not cached');
    // A connection failure while the browser still claims to be online
    // should also be recoverable via the offline screen's retry button.
    available=false;
    await cold.goto(origin+scope);
    await cold.getByRole('heading',{name:'Connection unavailable'}).waitFor();
    available=true;
    await cold.getByRole('button',{name:'Try again'}).click();
    await cold.getByRole('heading',{name:'Online fixture'}).waitFor();
    await context.close();
  }finally{
    if(browser)await browser.close();
    await new Promise(resolve=>server.close(resolve));
  }
});
