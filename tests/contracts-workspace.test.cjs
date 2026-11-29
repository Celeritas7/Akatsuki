const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Registry=require('../js/akatsuki-contract-registry.js'),view=require('../js/akatsuki-contracts-view.js');
const owner='owner-a';
const app=(key,user_id=owner)=>({user_id,app_key:key,name:'App '+key,lifecycle:'active',offline_capable:true});
const service=(key,user_id=owner)=>({user_id,service_key:key,name:'Service '+key,lifecycle:'active'});
const version=(key,lifecycle='published',user_id=owner)=>({user_id,service_key:key,contract_key:'lex',version:'1.0.0',lifecycle,specification:{resource:'words'}});
function fixture(tables) {
  const calls=[];
  return {calls,rpc(){throw Error('Read-only workspace must not invoke RPC');},from(table){
    const result=tables[table]||{data:[],count:0};
    const q={then(a,b){return Promise.resolve(result).then(a,b)}};
    for(const method of ['select','eq','in','order','limit']) q[method]=(...args)=>{calls.push([table,method,...args]);return q};
    return q;
  }};
}
const apps='akatsuki_contract_apps', services='akatsuki_contract_services', versions='akatsuki_contract_versions';
test('owner-scoped exact-count reads preserve real rows and published-only filtering',async()=>{
  const c=fixture({[apps]:{data:[app('catalyst')],count:1},[services]:{data:[service('language')],count:1},[versions]:{data:[version('language')],count:1}});
  const v=view.adapter(Registry);
  const r=await v.load(c,owner);assert.equal(r.status,'ready');assert.equal(r.apps[0].app_key,'catalyst');
  const vs=await v.contracts(c,'language',owner);assert.equal(vs.status,'ready');assert.equal(vs.contracts[0].version,'1.0.0');
  assert.equal(c.calls.filter(x=>x[1]==='eq'&&x[2]==='user_id'&&x[3]===owner).length,3);
  assert(c.calls.some(x=>x[0]===versions&&x[1]==='eq'&&x[2]==='service_key'&&x[3]==='language'));
  assert(c.calls.some(x=>x[0]===versions&&x[1]==='in'&&x[3].join()==='published,deprecated'));
  assert.equal(c.calls.filter(x=>x[1]==='limit'&&x[2]===250).length,3);
});
test('missing schema, permission denial, incomplete rows and foreign owner are not empty-success',async()=>{
  const v=view.adapter(Registry);
  for(const [result,expected] of [
    [{data:null,error:{code:'PGRST205'}},'unavailable'],
    [{data:null,error:{code:'42501'}},'error'],
    [{data:[app('catalyst')],count:251},'error'],
    [{data:[],count:null},'error'],
    [{data:[app('foreign','owner-b')],count:1},'error']
  ]) {
    const r=await v.load(fixture({[apps]:result}),owner);assert.equal(r.status,expected);assert.deepEqual(r.apps,[]);assert.deepEqual(r.services,[]);
  }
  const r=await v.load(fixture({}),owner);assert.equal(r.status,'ready');assert.deepEqual(r.apps,[]);
  for(const wrong of [version('other'),version('language','draft'),version('language','published','owner-b')]) {
    const result=await v.contracts(fixture({[versions]:{data:[wrong],count:1}}),'language',owner);assert.equal(result.status,'error');assert.deepEqual(result.contracts,[]);
  }
});
test('directory and library filters do not mutate records or invent capabilities',()=>{
  const source=[app('catalyst'),app('cost')];
  const rows=view.applicationRows(source,' CAT ');assert.equal(rows.length,1);assert.equal(rows[0].app_key,'catalyst');
  assert.equal(rows[0].offlineLabel,'Offline capability declared');assert(!Object.hasOwn(source[0],'offlineLabel'));
  assert.equal(view.serviceRows([service('language')],'no match').length,0);
  const v=view.versionRows([version('language','deprecated')],'deprecated')[0];
  assert.match(v.specificationLabel,/words/);assert.equal(v.digestLabel,'Not recorded');
  assert.match(view.versionRows([{...version('language'),specification:{x:'a'.repeat(65000)}}],'')[0].specificationLabel,/Preview truncated/);
});
const html=fs.readFileSync('index.html','utf8'),script=html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
function logic(adapterOverride) {
  const window={AkatsukiContractRegistry:Registry,AkatsukiContractsView:{...view,adapter:()=>adapterOverride}};
  const Component=new vm.Script(script+'\nComponent').runInNewContext({DCLogic:class{setState(p,cb){this.state={...this.state,...(typeof p==='function'?p(this.state):p)};if(cb)cb()}},window,navigator:{onLine:true},clearTimeout,setTimeout});
  const c=new Component();c.sb={};c.state.session={user:{id:owner}};c._contractsOwner=owner;return c;
}
test('dedicated workspace and legacy hub remain independent',()=>{
  new vm.Script(script);
  assert.match(html,/<sc-if value="\{\{ isContracts \}\}">\s*<section id="contracts-registry"/);
  assert.match(html,/aria-label="Contract registry shortcut"/);
  assert.match(script,/showLegacyHeader:isHub\|\|isDaily/);
  assert.match(script,/currentHub:current\(isHub\),currentContracts:current\(isContracts\)/);
  assert.match(script,/goContracts:\(\)=>this.selectView\('contracts'\)/);
  assert.doesNotMatch(html,/contractsExpanded|contractsShortcut/);
});
test('late registry responses after leaving the view or changing account cannot repopulate it',async()=>{
  let resolve;const c=logic({load:()=>new Promise(r=>{resolve=r})});
  c.selectView('contracts');c.selectView('hub');resolve({status:'ready',apps:[app('secret')],services:[]});
  await new Promise(r=>setImmediate(r));assert.equal(c.state.contractsDataOwner,null);assert.equal(c.state.contractApps.length,0);
  c.selectView('contracts');c.state.session={user:{id:'owner-b'}};c.resetContracts(null);
  resolve({status:'ready',apps:[app('secret')],services:[]});await new Promise(r=>setImmediate(r));
  assert.equal(c.state.contractApps.length,0);
});
test('rapid service changes, refresh and unregistered selections fail closed',async()=>{
  const pending=[];let calls=0;
  const c=logic({load:async()=>({status:'ready',apps:[],services:[service('one'),service('two')]}),
    contracts:(_client,key)=>{calls++;return new Promise(resolve=>pending.push({key,resolve}));}});
  c.state.view='contracts';await c.loadContracts();
  const a=c.selectContractService('one'),b=c.selectContractService('two');
  pending[1].resolve({status:'ready',contracts:[version('two')]});await b;
  pending[0].resolve({status:'ready',contracts:[version('one')]});await a;
  assert.equal(c.state.contractServiceKey,'two');assert.equal(c.state.contractVersions[0].service_key,'two');
  await c.selectContractService('not-registered');assert.equal(calls,2);assert.equal(c.state.contractVersions.length,0);
  const p=c.selectContractService('one');await c.loadContracts(); // refresh starts a new one read
  pending[2].resolve({status:'ready',contracts:[version('one')]});await p;
  assert.equal(c.state.contractVersions.length,0);
  pending[3].resolve({status:'ready',contracts:[version('one')]});await new Promise(r=>setImmediate(r));
  assert.equal(c.state.contractVersions.length,1);
});
