const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Registry=require('../js/akatsuki-contract-registry.js'),view=require('../js/akatsuki-contracts-view.js');
const owner='owner-a';
const app=(key,user_id=owner)=>({user_id,app_key:key,name:'App '+key,lifecycle:'active',offline_capable:true});
const service=(key,user_id=owner)=>({user_id,service_key:key,name:'Service '+key,lifecycle:'active'});
const version=(key,lifecycle='published',user_id=owner)=>({user_id,service_key:key,contract_key:'lex',version:'1.0.0',lifecycle,specification:{resource:'words'},specification_text:'{"resource": "words"}'});
function fixture(tables) {
  const calls=[];
  return {calls,rpc(){throw Error('Read-only workspace must not invoke RPC');},from(table){
    const result=tables[table]||{data:[],count:0};
    const q={then(a,b){return Promise.resolve(result).then(a,b)}};
    for(const method of ['select','eq','in','order','limit']) q[method]=(...args)=>{calls.push([table,method,...args]);return q};
    return q;
  }};
}
const apps='akatsuki_contract_apps', services='akatsuki_contract_services', versions='akatsuki_contract_versions',exactVersions='akatsuki_contract_version_text';
test('owner-scoped exact-count reads preserve real rows and published-only filtering',async()=>{
  const c=fixture({[apps]:{data:[app('catalyst')],count:1},[services]:{data:[service('language')],count:1},[exactVersions]:{data:[version('language')],count:1}});
  const v=view.adapter(Registry);
  const r=await v.load(c,owner);assert.equal(r.status,'ready');assert.equal(r.apps[0].app_key,'catalyst');
  const vs=await v.contracts(c,'language',owner);assert.equal(vs.status,'ready');assert.equal(vs.contracts[0].version,'1.0.0');
  assert.equal(c.calls.filter(x=>x[1]==='eq'&&x[2]==='user_id'&&x[3]===owner).length,3);
  assert(c.calls.some(x=>x[0]===exactVersions&&x[1]==='eq'&&x[2]==='service_key'&&x[3]==='language'));
  assert(c.calls.some(x=>x[0]===exactVersions&&x[1]==='in'&&x[3].join()==='published,deprecated'));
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
    const result=await v.contracts(fixture({[exactVersions]:{data:[wrong],count:1}}),'language',owner);assert.equal(result.status,'error');assert.deepEqual(result.contracts,[]);
  }
});
test('directory and library filters do not mutate records or invent capabilities',()=>{
  const source=[app('catalyst'),app('cost')];
  const rows=view.applicationRows(source,' CAT ');assert.equal(rows.length,1);assert.equal(rows[0].app_key,'catalyst');
  assert.equal(rows[0].offlineLabel,'Offline capability declared');assert(!Object.hasOwn(source[0],'offlineLabel'));
  assert.equal(view.serviceRows([service('language')],'no match').length,0);
  const v=view.versionRows([version('language','deprecated')],'deprecated')[0];
  assert.match(v.specificationLabel,/words/);assert.equal(v.digestLabel,'Not recorded');
  assert.match(view.versionRows([{...version('language'),specification_text:JSON.stringify({x:'a'.repeat(65000)})}],'')[0].specificationLabel,/Preview truncated/);
});
const html=fs.readFileSync('index.html','utf8'),script=html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
function logic(adapterOverride,extraWindow={},connectivity={onLine:true}) {
  const window={AkatsukiContractRegistry:Registry,AkatsukiContractsView:{...view,adapter:()=>adapterOverride},...extraWindow};
  const Component=new vm.Script(script+'\nComponent').runInNewContext({DCLogic:class{setState(p,cb){this.state={...this.state,...(typeof p==='function'?p(this.state):p)};if(cb)cb()}forceUpdate(){}},window,navigator:connectivity,clearTimeout,setTimeout});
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

test('A2A strict registration metadata matches A1B allowlists and validates inputs',()=>{
  const app=view.registrationMetadata('app',{key:'app-1',name:' Example ',realms:'Google\nLocal',offline_capable:true,
    home_url:'https://example.test/home',owner:'other',lifecycle:'active',endpoint_url:'https://ignored.test'});
  assert.deepEqual(app,{app_key:'app-1',name:'Example',identity_realms:['Google','Local'],offline_capable:true,home_url:'https://example.test/home'});
  assert.deepEqual(view.registrationMetadata('service',{key:'svc-1',name:'Service',maintainer:'Team',discovery_url:'https://example.test'}),{
    service_key:'svc-1',name:'Service',identity_realms:[],maintainer:'Team',discovery_url:'https://example.test'});
  for(const change of [{key:'A'},{key:'A-1'},{name:' '},{home_url:'http://example.test'},{home_url:'https://name:password@example.test'},
    {realms:'a\n'.repeat(17)},{realms:'x'.repeat(101)},{name:'x'.repeat(121)},{home_url:'https://'+ 'x'.repeat(500)}]) {
    assert.throws(()=>view.registrationMetadata('app',{key:'ok',name:'App',...change}));
  }
  assert.throws(()=>view.registrationMetadata('app',{key:'ok',name:'App',realms:Array(16).fill('界'.repeat(100)).join('\n')}),/too large/);
});
test('A2A uses the existing RPC, validates acknowledgement, preserves duplicates and distinguishes missing RPC',async()=>{
  const calls=[];let result={data:{kind:'app',key:'app-1',status:'created'}};
  const client={from(){throw Error('registration must not write tables')},rpc:async(name,args)=>{calls.push([name,args]);return result}};
  const a=view.adapter(Registry),metadata={app_key:'app-1',name:'App'};
  assert.equal((await a.register(client,'app',metadata,owner)).status,'created');
  assert.deepEqual(calls[0],['akatsuki_contract_register',{p_kind:'app',p_metadata:metadata}]);
  result={data:{kind:'app',key:'app-1',status:'already_registered'}};
  assert.match((await a.register(client,'app',metadata,owner)).message,/not changed/);
  result={data:{kind:'service',key:'app-1',status:'created'}};
  assert.match((await a.register(client,'app',metadata,owner)).message,/not confirmed/);
  result={error:{code:'PGRST202'}};
  assert.match((await a.register(client,'app',metadata,owner)).message,/not deployed/);
  result={error:{code:'42501'}};
  assert.match((await a.register(client,'app',metadata,owner)).message,/access denied/);
  result={error:{code:'22023'}};
  assert.match((await a.register(client,'app',metadata,owner)).message,/rejected/);
});
function registrationLogic(adapter,extraWindow={},connectivity={onLine:true}) {
  const c=logic(adapter,extraWindow,connectivity);c._accountOwner=owner;c.state.session={user:{id:owner},access_token:'token-a'};
  Object.assign(c.state,{view:'contracts',contractsDataOwner:owner,contractsStatus:'ready'});
  return c;
}
function beginRegistration(c,kind='app') {
  c.state.contractsTab=kind==='app'?'apps':'services';
  c.openRegistration(kind,c.accountTicket(),c._registrationEpoch);
  const ticket=c.accountTicket(),epoch=c._registrationEpoch;
  c.editRegistration('key','app-1',ticket,epoch);
  c.editRegistration('name','App',ticket,epoch);
  return [ticket,epoch];
}
test('A2A pins original token, locks double submissions, refreshes after duplicate and drops stale form handlers',async()=>{
  let resolve,created=0,refreshes=0,tokenReader;
  const c=registrationLogic({
    register:async(client,kind,metadata,actualOwner)=>{created++;assert.equal(kind,'app');assert.equal(metadata.app_key,'app-1');assert.equal(actualOwner,owner);assert.equal(await client.accessToken(),'token-a');return new Promise(r=>resolve=r)},
    load:async()=>{refreshes++;return {status:'ready',apps:[app('app-1')],services:[]}}
  },{AKATSUKI_CONFIG:{SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'},
    supabase:{createClient(_url,_key,options){tokenReader=options.accessToken;assert.equal(options.auth.persistSession,false);return {accessToken:tokenReader}}}});
  const [ticket,epoch]=beginRegistration(c);
  const first=c.submitRegistration(ticket,epoch);
  await c.submitRegistration(ticket,epoch);
  assert.equal(created,1);assert.equal(c.state.registrationBusy,true);
  c.state.session.access_token='new-token';assert.equal(await tokenReader(),'token-a');
  await new Promise(r=>setImmediate(r));resolve({status:'already_registered',message:'Existing entry unchanged'});
  await first;await new Promise(r=>setImmediate(r));
  assert.equal(refreshes,1);assert.equal(c.state.registrationDraft,null);assert.equal(c.state.contractApps[0].app_key,'app-1');
  assert.match(c.state.registrationMessage,/unchanged/);
  c.editRegistration('key','stale',ticket,epoch);assert.equal(c.state.registrationDraft,null);
});
test('A2A account replacement prevents stale write feedback; navigation during a write is blocked',async()=>{
  for(const switchAccount of [false,true]){
    let resolve,refreshes=0;
    const c=registrationLogic({register:()=>new Promise(r=>resolve=r),load:async()=>{refreshes++;return {status:'ready',apps:[],services:[]}}});
    c.registrationClient=()=>({});const [ticket,epoch]=beginRegistration(c);
    const pending=c.submitRegistration(ticket,epoch);
    if(switchAccount){
      c._accountOwner='owner-b';++c._accountEpoch;c.state.session={user:{id:'owner-b'},access_token:'token-b'};c.resetContracts(c.state.session);
      c._accountOwner=owner;++c._accountEpoch;c.state.session={user:{id:owner},access_token:'token-a2'};c.resetContracts(c.state.session);
      clearTimeout(c._contractsQueued);
    }else{
      c.selectView('hub');assert.equal(c.state.view,'contracts');assert.equal(c.state.registrationDraft.key,'app-1');
      c.setContractTab('manage');assert.equal(c.state.contractsTab,'apps');
    }
    resolve({status:'created',message:'old secret'});await pending;await new Promise(r=>setImmediate(r));
    assert.equal(c.state.registrationDraft,null);
    if(switchAccount){assert.equal(c.state.registrationMessage,'');assert.equal(refreshes,0);}
    else{assert.equal(c.state.registrationMessage,'old secret');assert.equal(refreshes,1);c.selectView('hub');assert.equal(c.state.view,'hub');assert.equal(c.state.registrationMessage,'');}
    c.openRegistration('app',ticket,epoch);assert.equal(c.state.registrationDraft,null);
  }
});
test('A2A invalid draft, rejected RPC and directory limit fail clearly without losing editable fields',async()=>{
  let calls=0;
  const c=registrationLogic({register:async()=>{calls++;return {status:'error',message:'Registration unavailable'}}});
  c.registrationClient=()=>({});
  const [ticket,epoch]=beginRegistration(c,'service');
  c.editRegistration('key','INVALID',ticket,epoch);await c.submitRegistration(ticket,epoch);
  assert.equal(calls,0);assert.match(c.state.registrationMessage,/Stable key/);
  c.editRegistration('key','svc-1',ticket,epoch);await c.submitRegistration(ticket,epoch);
  assert.equal(calls,1);assert.equal(c.state.registrationBusy,false);assert.equal(c.state.registrationDraft.key,'svc-1');
  assert.match(c.state.registrationMessage,/unavailable/);
  c.cancelRegistration(ticket,epoch);c.state.contractsTab='apps';c.state.contractApps=Array.from({length:250},(_,i)=>app('key-'+i));
  c.openRegistration('app',c.accountTicket(),c._registrationEpoch);assert.equal(c.state.registrationDraft,null);assert.match(c.state.registrationMessage,/250-record/);
});

const managed=(key,overrides={})=>({...version('one','draft'),contract_key:key,revision:0,reviewed_at:null,reviewed_sha256:null,...overrides});
test('A2B separates exact owner-managed versions from published discovery',async()=>{
  const draft=managed('sample-v1');
  const c=fixture({[exactVersions]:{data:[draft],count:1},[versions]:{data:[draft],count:1}});
  const api=Registry(c,{owner});
  assert.equal((await api.listManagedContracts('one'))[0].lifecycle,'draft');
  assert(c.calls.some(x=>x[0]===exactVersions&&x[1]==='select'&&x[2].includes('reviewed_sha256')));
  assert(!c.calls.some(x=>x[1]==='in'));
  await assert.rejects(()=>api.listContracts('one'),e=>e.code==='AK_SCOPE');
  assert.throws(()=>Registry(c).listManagedContracts('one'),/Owner/);
  for(const wrong of [managed('sample-v1',{user_id:'owner-b'}),managed('sample-v1',{service_key:'other'}),managed('sample-v1',{revision:null})]){
    await assert.rejects(()=>Registry(fixture({[exactVersions]:{data:[wrong],count:1}}),{owner}).listManagedContracts('one'),e=>e.code==='AK_SCOPE');
  }
  const incomplete=await view.adapter(Registry).managedContracts(fixture({[exactVersions]:{data:[draft],count:251}}),'one',owner);
  assert.match(incomplete.message,/250-version limit/);
  const missing=await view.adapter(Registry).managedContracts(fixture({[exactVersions]:{data:null,error:{code:'42703'}}}),'one',owner);
  assert.equal(missing.status,'unavailable');
});
test('A2B validates canonical version, object specification and action-specific fields',()=>{
  const e={action:'create',key:'sample-v1',version:'1.0.0',spec:'{"resource":"words"}',revision:99,user_id:'other'};
  assert.deepEqual(view.versionChange('one',e),{action:'create',service_key:'one',contract_key:'sample-v1',version:'1.0.0',expected_revision:null,specification_text:e.spec});
  for(const change of [{key:'A'},{version:'01.0.0'},{version:'1.0.0-rc1'},{spec:'[]'},{spec:'bad JSON'},{spec:JSON.stringify({x:'界'.repeat(12000)})}]){
    assert.throws(()=>view.versionChange('one',{...e,...change}));
  }
  assert.equal(view.versionChange('one',{...e,action:'publish',revision:2}).specification_text,e.spec);
  assert.equal(view.versionChange('one',{...e,action:'deprecate',revision:2}).specification_text,null);
  assert.throws(()=>view.versionChange('one',{...e,action:'publish',revision:null}),/revision/);
  const draft=managed('sample-v1'),reviewed={...draft,reviewed_at:'2026-11-29T00:00:00Z',reviewed_sha256:'a'.repeat(64)};
  assert.equal(view.allowedVersionAction('review',draft),true);
  assert.equal(view.allowedVersionAction('publish',draft),false);
  assert.equal(view.allowedVersionAction('publish',reviewed),true);
  assert.equal(view.allowedVersionAction('save',reviewed),true);
  assert.equal(view.allowedVersionAction('publish',reviewed,true),false);
  assert.equal(view.allowedVersionAction('deprecate',{...reviewed,lifecycle:'published'},true),true);
  assert.equal(view.allowedVersionAction('save',{...reviewed,lifecycle:'published'}),false);
});
test('A2B narrow lifecycle RPC validates acknowledgement and reports stale, duplicate and missing-schema errors',async()=>{
  const calls=[];const change=view.versionChange('one',{action:'publish',key:'sample-v1',version:'1.0.0',revision:2,spec:'{"resource": "words"}'});
  let result={data:{action:'publish',service_key:'one',contract_key:'sample-v1',version:'1.0.0',revision:3,lifecycle:'published'}};
  const c={from(){throw Error('No direct table DML')},rpc:async(name,args)=>{calls.push([name,args]);return result}};
  const a=view.adapter(Registry);
  assert.equal((await a.changeVersion(c,change,owner)).status,'ready');
  assert.deepEqual(calls[0],['akatsuki_contract_version_change_text',{p_action:'publish',p_service_key:'one',p_contract_key:'sample-v1',p_version:'1.0.0',p_expected_revision:2,p_specification_text:'{"resource": "words"}'}]);
  result={data:{...result.data,revision:4}};
  assert.match((await a.changeVersion(c,change,owner)).message,/not confirmed/);
  for(const [code,pattern] of [['40001',/changed/],['23505',/already exists/],['PGRST202',/not deployed/],['42501',/access denied/]]){
    result={error:{code}};assert.match((await a.changeVersion(c,change,owner)).message,pattern);
  }
});
function manageLogic(adapter,extraWindow={},connectivity={onLine:true}){
  const c=registrationLogic(adapter,extraWindow,connectivity);
  c.state.contractServices=[service('one'),service('two')];c.state.contractsTab='manage';
  c.state.managedService='one';c.state.managedStatus='ready';c.state.managedRows=[managed('sample-v1')];
  return c;
}
test('A2B stale service responses and account A-B-A lifecycle acknowledgements cannot repopulate management',async()=>{
  const pending=[];let resolveWrite,refreshes=0;
  const c=manageLogic({managedContracts:(_c,key)=>{refreshes++;return new Promise(resolve=>pending.push({key,resolve}));},
    changeVersion:()=>new Promise(r=>resolveWrite=r)});
  c.registrationClient=()=>({});
  const a=c.selectManagedService('one',c.accountTicket(),c._manageEpoch);
  const b=c.selectManagedService('two',c.accountTicket(),c._manageEpoch);
  pending[1].resolve({status:'ready',contracts:[managed('sample-v2',{service_key:'two'})]});await b;
  pending[0].resolve({status:'ready',contracts:[managed('sample-v1')]});await a;
  assert.equal(c.state.managedService,'two');assert.equal(c.state.managedRows[0].contract_key,'sample-v2');
  c.openVersion('review',c.state.managedRows[0],c.accountTicket(),c._manageEpoch);
  const write=c.submitVersion(c.accountTicket(),c._manageEpoch);
  c._accountOwner='owner-b';++c._accountEpoch;c.state.session={user:{id:'owner-b'},access_token:'token-b'};c.resetContracts(c.state.session);
  c._accountOwner=owner;++c._accountEpoch;c.state.session={user:{id:owner},access_token:'token-a2'};c.resetContracts(c.state.session);
  clearTimeout(c._contractsQueued);
  resolveWrite({status:'ready',message:'old secret'});await write;
  assert.equal(c.state.managedEditor,null);assert.equal(c.state.managedRows.length,0);assert.equal(c.state.managedMessage,'');assert.equal(refreshes,2);
});
test('A2B pins writes, locks duplicates, refreshes successful actions and preserves failed draft',async()=>{
  let writes=0,resolve,tokenReader;
  const c=manageLogic({changeVersion:async(client,change)=>{writes++;assert.equal(change.action,'save');assert.equal(await client.accessToken(),'token-a');return new Promise(r=>resolve=r)},
    managedContracts:async()=>({status:'ready',contracts:[managed('sample-v1',{revision:1})]})},{
    AKATSUKI_CONFIG:{SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'},
    supabase:{createClient(_u,_k,options){tokenReader=options.accessToken;return {accessToken:tokenReader}}}
  });
  c.openVersion('save',c.state.managedRows[0],c.accountTicket(),c._manageEpoch);
  const ticket=c.accountTicket(),epoch=c._manageEpoch;
  c.editVersion('spec','[]',ticket,epoch);await c.submitVersion(ticket,epoch);assert.equal(writes,0);
  c.editVersion('spec','{"resources":["new"]}',ticket,epoch);
  const first=c.submitVersion(ticket,epoch);await c.submitVersion(ticket,epoch);assert.equal(writes,1);
  await new Promise(r=>setImmediate(r));resolve({status:'error',message:'saved version changed'});await first;
  assert.match(c.state.managedEditor.spec,/new/);assert.equal(c.state.managedBusy,false);
  const second=c.submitVersion(ticket,epoch);await new Promise(r=>setImmediate(r));resolve({status:'ready',message:'Draft saved'});await second;
  assert.equal(c.state.managedEditor,null);assert.equal(c.state.managedRows[0].revision,1);assert.match(c.state.managedMessage,/Draft saved/);
  c.editVersion('spec','stale',ticket,epoch);assert.equal(c.state.managedEditor,null);
});

const requestId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', requestsTable='akatsuki_contract_requests';
const requestRow=(overrides={})=>({user_id:owner,request_id:requestId,app_key:'app-1',service_key:'one',contract_key:'lex',version:'1.0.0',requested_scopes:['content.read'],purpose:'Study',status:'requested',revision:0,requested_at:'2026-11-29T00:00:00Z',reviewed_by:null,decided_by:null,...overrides});
const requestEditor=(overrides={})=>({action:'submit',id:requestId,app:'app-1',service:'one',target:'lex@1.0.0',scopes:'content.read\nprogress.read_own',purpose:'Study',...overrides});
test('A2C validates request payloads, scope labels, notes and exact revision without accepting owner or grant fields',()=>{
  const result=view.requestChange(requestEditor({user_id:'other',status:'approved',grant:true}));
  assert.deepEqual(result,{action:'submit',request_id:requestId,expected_revision:null,payload:{app_key:'app-1',service_key:'one',contract_key:'lex',version:'1.0.0',requested_scopes:['content.read','progress.read_own'],purpose:'Study'}});
  for(const bad of [{target:'lex@01.0.0'},{target:'lex@^1.0.0'},{app:''},{scopes:'*'},{scopes:'content.read\ncontent.read'},{scopes:'content.read\nprivate.*'},{scopes:Array(17).fill('content.read').join('\n')},{purpose:' '}])assert.throws(()=>view.requestChange(requestEditor(bad)));
  const review=view.requestChange({action:'review',id:requestId,revision:0,note:' Reviewed ',scopes:'*',owner:'foreign'});
  assert.deepEqual(review,{action:'review',request_id:requestId,expected_revision:0,payload:{note:'Reviewed'}});
  assert.throws(()=>view.requestChange({action:'approve',id:requestId,revision:0,note:'approve'}),/revision/);
  assert.throws(()=>view.requestChange({action:'reject',id:requestId,revision:1,note:' '}),/note/);
  assert.equal(view.allowedRequestAction('review',requestRow()),true);
  assert.equal(view.allowedRequestAction('approve',requestRow()),false);
  assert.equal(view.allowedRequestAction('approve',requestRow({status:'reviewed',revision:1})),true);
  assert.equal(view.allowedRequestAction('reject',requestRow({status:'approved',revision:2})),false);
});

test('R2C trims required request text consistently for all actions, preserves internal Unicode and counts code points',()=>{
  const codes=[9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279];
  const whitespace=codes.map(c=>String.fromCodePoint(c));
  const pad=whitespace.join('');
  const meaningful='日本語\tStudy\nमराठी';
  for(const action of ['submit','review','approve','reject']){
    const field=action==='submit'?'purpose':'note';
    const editor=value=>action==='submit'?requestEditor({purpose:value}):{action,id:requestId,revision:action==='review'?0:1,note:value};
    for(const value of ['',...whitespace,pad,'😀'.repeat(1001),null,undefined,123,{},[]]){
      assert.throws(()=>view.requestChange(editor(value)),/1–1000 characters after trimming whitespace/);
    }
    assert.equal(view.requestChange(editor(pad+meaningful+pad)).payload[field],meaningful);
    assert.equal(view.requestChange(editor(pad+'😀'.repeat(1000)+pad)).payload[field],'😀'.repeat(1000));
  }
  assert.match(view.requestFailure({code:'22023'}).message,/1–1000 characters after trimming whitespace/);
  assert.equal(view.requestFailure({code:'22023'}).reconcile,undefined);
});

test('A2C owner-filtered complete request reads and published-only targets fail closed',async()=>{
  const row=requestRow(),c=fixture({[requestsTable]:{data:[row],count:1}});
  assert.equal((await Registry(c,{owner}).listRequests())[0].request_id,requestId);
  assert(c.calls.some(x=>x[0]===requestsTable&&x[1]==='eq'&&x[2]==='user_id'&&x[3]===owner));
  assert.throws(()=>Registry(c).listRequests(),/Owner/);
  for(const bad of [requestRow({user_id:'owner-b'}),requestRow({status:'reviewed',revision:1,reviewed_by:'owner-b'}),requestRow({status:'approved',revision:1}),requestRow({requested_scopes:null})]){
    await assert.rejects(()=>Registry(fixture({[requestsTable]:{data:[bad],count:1}}),{owner}).listRequests(),e=>e.code==='AK_SCOPE');
  }
  assert.equal((await view.adapter(Registry).requests(fixture({[requestsTable]:{data:[row],count:251}}),owner)).status,'error');
  assert.equal((await view.adapter(Registry).requests(fixture({[requestsTable]:{data:null,error:{code:'42P01'}}}),owner)).status,'unavailable');
  const targets=await view.adapter(Registry).requestVersions(fixture({[versions]:{data:[version('one','published'),version('one','deprecated')],count:2}}),'one',owner);
  assert.equal(targets.status,'ready');assert.equal(targets.versions.length,1);assert.equal(targets.versions[0].lifecycle,'published');
});
test('A2C calls only the narrow request RPC and verifies acknowledgement',async()=>{
  const change=view.requestChange({action:'approve',id:requestId,revision:1,note:'metadata only'}),calls=[];
  let response={data:{request_id:requestId,action:'approve',status:'approved',revision:2}};
  const client={from(){throw Error('No direct table DML')},rpc:async(name,args)=>{calls.push([name,args]);return response}};
  const a=view.adapter(Registry);
  assert.match((await a.changeRequest(client,change,owner)).message,/No service access was granted/);
  assert.deepEqual(calls[0],['akatsuki_contract_request_change',{p_action:'approve',p_request_id:requestId,p_expected_revision:1,p_payload:{note:'metadata only'}}]);
  response={data:{...response.data,revision:1}};
  assert.match((await a.changeRequest(client,change,owner)).message,/not confirmed/);
  for(const [code,pattern] of [['23505',/already exists/],['40001',/changed/],['55000',/transition rejected/],['PGRST202',/not deployed/],['42501',/access denied/]]){
    response={error:{code}};assert.match((await a.changeRequest(client,change,owner)).message,pattern);
  }
});
function accessLogic(adapter,extraWindow={},connectivity={onLine:true}){
  const c=registrationLogic(adapter,extraWindow,connectivity);
  c.state.contractApps=[app('app-1')];c.state.contractServices=[service('one'),service('two')];c.state.contractsTab='requests';
  c.state.accessStatus='ready';c.state.accessRows=[requestRow()];c.newRequestId=()=>requestId;
  return c;
}
test('A2C stale version reads, cancelled editors and account A-B-A write acknowledgements cannot repopulate requests',async()=>{
  const reads=[];let resolveWrite,refreshes=0;
  const c=accessLogic({requestVersions:(_c,key)=>new Promise(resolve=>reads.push({key,resolve})),
    changeRequest:()=>new Promise(r=>resolveWrite=r),requests:async()=>{refreshes++;return {status:'ready',requests:[]}}});
  c.registrationClient=()=>({});
  c.openAccess('submit',null,c.accountTicket(),c._accessEpoch);
  const ticket=c.accountTicket(),epoch=c._accessEpoch;
  const a=c.selectAccessService('one',ticket,epoch),b=c.selectAccessService('two',ticket,epoch);
  reads[1].resolve({status:'ready',versions:[version('two','published')]});await b;
  reads[0].resolve({status:'ready',versions:[version('one','published')]});await a;
  assert.equal(c.state.accessEditor.service,'two');assert.equal(c.state.accessVersions[0].service_key,'two');
  c.cancelAccess(ticket,epoch);c.editAccess('purpose','stale',ticket,epoch);assert.equal(c.state.accessEditor,null);
  c.openAccess('review',c.state.accessRows[0],c.accountTicket(),c._accessEpoch);
  c.editAccess('note','review',c.accountTicket(),c._accessEpoch);
  const write=c.submitAccess(c.accountTicket(),c._accessEpoch);
  c._accountOwner='owner-b';++c._accountEpoch;c.state.session={user:{id:'owner-b'},access_token:'token-b'};c.resetContracts(c.state.session);
  c._accountOwner=owner;++c._accountEpoch;c.state.session={user:{id:owner},access_token:'token-a2'};c.resetContracts(c.state.session);
  clearTimeout(c._contractsQueued);
  resolveWrite({status:'ready',message:'old secret'});await write;
  assert.equal(c.state.accessEditor,null);assert.equal(c.state.accessRows.length,0);assert.equal(c.state.accessMessage,'');assert.equal(refreshes,0);
});
test('A2C pins submission token, prevents double-clicks, preserves failed notes and refreshes confirmed decisions',async()=>{
  let writes=0,resolve,tokenReader;
  const c=accessLogic({changeRequest:async(client,change)=>{writes++;assert.equal(change.action,'review');assert.equal(await client.accessToken(),'token-a');return new Promise(r=>resolve=r)},
    requests:async()=>({status:'ready',requests:[requestRow({status:'reviewed',revision:1,reviewed_by:owner})]})},{
    AKATSUKI_CONFIG:{SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'},
    supabase:{createClient(_u,_k,options){tokenReader=options.accessToken;return {accessToken:tokenReader}}}
  });
  c.openAccess('review',c.state.accessRows[0],c.accountTicket(),c._accessEpoch);
  const ticket=c.accountTicket(),epoch=c._accessEpoch;
  await c.submitAccess(ticket,epoch);assert.equal(writes,0);
  c.editAccess('note','Reviewed metadata',ticket,epoch);
  const first=c.submitAccess(ticket,epoch);await c.submitAccess(ticket,epoch);assert.equal(writes,1);
  await new Promise(r=>setImmediate(r));resolve({status:'error',message:'request changed'});await first;
  assert.equal(c.state.accessEditor.note,'Reviewed metadata');assert.equal(c.state.accessBusy,false);
  const second=c.submitAccess(ticket,epoch);await new Promise(r=>setImmediate(r));resolve({status:'ready',message:'Owner review recorded'});await second;
  assert.equal(c.state.accessEditor,null);assert.equal(c.state.accessRows[0].revision,1);assert.match(c.state.accessMessage,/Owner review/);
  c.editAccess('note','stale',ticket,epoch);assert.equal(c.state.accessEditor,null);
});

// R2A: controller-level acceptance for all three workspace editors.
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('R2A one active registration editor blocks tabs, refresh, navigation and competing stale actions',async()=>{
  let reads=0;
  const c=registrationLogic({load:async()=>{reads++;return {status:'ready',apps:[app('app-1')],services:[service('one')]}}});
  c.state.contractServices=[service('one')];
  const [ticket,epoch]=beginRegistration(c);const draft=c.state.registrationDraft;
  c.setContractTab('services');c.setContractTab('manage');c.setContractTab('requests');c.selectView('hub');
  await c.selectContractService('one');await c.loadContracts();
  c.openRegistration('service',ticket,epoch);c.openVersion('create',null,ticket,c._manageEpoch);c.openAccess('submit',null,ticket,c._accessEpoch);
  assert.equal(c.state.view,'contracts');assert.equal(c.state.contractsTab,'apps');assert.equal(c.state.registrationDraft,draft);
  assert.equal(c.state.managedEditor,null);assert.equal(c.state.accessEditor,null);assert.equal(reads,0);
  c.cancelRegistration(ticket,epoch);assert.equal(c.state.registrationDraft,null);
  c.setContractTab('services');assert.equal(c.state.contractsTab,'services');
  c.openRegistration('app',c.accountTicket(),c._registrationEpoch);assert.equal(c.state.registrationDraft,null);
  c.openRegistration('service',c.accountTicket(),c._registrationEpoch);assert.equal(c.state.registrationKind,'service');
});
test('R2A a pending lifecycle write cannot be cancelled, refreshed or moved; acknowledgement reloads selected service',async()=>{
  let resolve,loads=0,managedReads=0;
  const c=manageLogic({changeVersion:()=>new Promise(r=>resolve=r),load:async()=>{loads++;return {status:'ready',apps:[],services:[service('one'),service('two')]}},managedContracts:async(_client,key)=>{managedReads++;assert.equal(key,'one');return {status:'ready',contracts:[managed('sample-v1',{revision:1})]}}});
  c.registrationClient=()=>({});c.openVersion('save',c.state.managedRows[0],c.accountTicket(),c._manageEpoch);
  const ticket=c.accountTicket(),epoch=c._manageEpoch;c.editVersion('spec','{"resources":["protected"]}',ticket,epoch);
  const editor=c.state.managedEditor;const write=c.submitVersion(ticket,epoch);
  c.cancelVersion(ticket,epoch);c.cancelActiveRegistryEditor();c.setContractTab('requests');c.selectView('today');
  await c.loadContracts();await c.selectManagedService('two',ticket,epoch);await c.selectContractService('two');
  assert.equal(c.state.managedEditor,editor);assert.equal(c.state.managedService,'one');assert.equal(c.state.contractsTab,'manage');assert.equal(c.state.view,'contracts');
  assert.equal(loads,0);assert.equal(managedReads,0);assert.equal(c.registryPending(),true);
  resolve({status:'ready',message:'Draft saved'});await write;await tick();
  assert.equal(c.state.managedEditor,null);assert.equal(c.registryPending(),false);assert.equal(c.state.managedRows[0].revision,1);assert.equal(managedReads,1);
  c.setContractTab('services');assert.equal(c.state.contractsTab,'services');
});
test('R2A ambiguous request acknowledgement retains notes, prevents retry and reconciles on explicit cancellation',async()=>{
  let writes=0,loads=0,requests=0;
  const saved=requestRow({status:'reviewed',revision:1,reviewed_by:owner});
  const c=accessLogic({changeRequest:async()=>{writes++;return view.requestFailure(new Error('connection dropped'))},load:async()=>{loads++;return {status:'ready',apps:[app('app-1')],services:[service('one')]}},requests:async()=>{requests++;return {status:'ready',requests:[saved]}}});
  c.registrationClient=()=>({});c.openAccess('review',c.state.accessRows[0],c.accountTicket(),c._accessEpoch);
  const ticket=c.accountTicket(),epoch=c._accessEpoch;c.editAccess('note','preserve review',ticket,epoch);
  await c.submitAccess(ticket,epoch);assert.equal(c.state.accessEditor.note,'preserve review');assert.equal(c._registryReconcile,'request');
  await c.submitAccess(ticket,epoch);await c.loadContracts();await c.loadAccess(ticket,epoch);c.setContractTab('manage');
  assert.equal(writes,1);assert.equal(loads,0);assert.equal(requests,0);assert.equal(c.state.contractsTab,'requests');
  c.cancelAccess(ticket,epoch);await tick();
  assert.equal(c.state.accessEditor,null);assert.equal(c._registryReconcile,null);assert.equal(loads,1);assert.equal(requests,1);
  assert.equal(c.state.accessRows[0].revision,1);assert.match(c.state.registryActionNotice,/not confirmed/);
  await c.submitAccess(ticket,epoch);assert.equal(writes,1);
});
test('R2A connectivity changes keep drafts and settle offline acknowledgements without losing the service selection',async()=>{
  const connection={onLine:true};let loads=0,reads=0,resolve;
  const c=manageLogic({changeVersion:()=>new Promise(r=>resolve=r),load:async()=>{loads++;return {status:'ready',apps:[],services:[service('one'),service('two')]}},managedContracts:async(_client,key)=>{reads++;assert.equal(key,'one');return {status:'ready',contracts:[managed('sample-v1',{revision:1})]}}},{},connection);
  c.registrationClient=()=>({});c.openVersion('save',c.state.managedRows[0],c.accountTicket(),c._manageEpoch);
  const ticket=c.accountTicket(),epoch=c._manageEpoch;c.editVersion('spec','{"resources":["offline"]}',ticket,epoch);
  connection.onLine=false;c.registryConnectivityChanged();assert.equal(c.state.managedEditor.spec,'{"resources":["offline"]}');assert.equal(loads,0);
  await c.submitVersion(ticket,epoch);assert.equal(resolve,undefined);
  connection.onLine=true;c.registryConnectivityChanged();assert.equal(loads,0);assert.equal(c.state.managedEditor.spec,'{"resources":["offline"]}');
  const write=c.submitVersion(ticket,epoch);connection.onLine=false;c.registryConnectivityChanged();
  resolve({status:'ready',message:'Draft saved'});await write;await tick();
  assert.equal(c.state.managedEditor,null);assert.equal(c.state.managedService,'one');assert.equal(c.state.contractsStatus,'unavailable');assert.equal(c.registryPending(),false);assert.match(c.state.registryActionNotice,/Draft saved/);assert.equal(loads,0);
  connection.onLine=true;c.registryConnectivityChanged();await tick();assert.equal(loads,1);assert.equal(reads,1);assert.equal(c.state.managedService,'one');assert.equal(c.state.managedRows[0].revision,1);
});
test('R2A ambiguous and stale RPC failures require reconciliation but definite validation errors remain editable',()=>{
  for(const failure of [view.registrationFailure,view.lifecycleFailure,view.requestFailure]){
    assert.equal(failure(new Error('network')).reconcile,true);assert.equal(failure({code:'PGRST202'}).reconcile,undefined);
  }
  for(const failure of [view.lifecycleFailure,view.requestFailure]){assert.equal(failure({code:'40001'}).reconcile,true);assert.equal(failure({code:'23505'}).reconcile,true);}
});

test('R2B exact text transport keeps large numbers, decimal precision, exponents and source whitespace',async()=>{
  const raw='{\n "nested":{"big":9007199254740993,"decimal":0.12345678901234567890123456789,"exponent":1e400}, "text":"日本語"\n}';
  const calls=[];
  const c={from(){throw Error('No table writes')},rpc:async(name,args)=>{calls.push([name,args]);return {data:{action:'create',service_key:'one',contract_key:'precise',version:'1.0.0',revision:0,lifecycle:'draft'}}}};
  const change=view.versionChange('one',{action:'create',key:'precise',version:'1.0.0',spec:raw});
  assert.equal(change.specification_text,raw);
  assert.equal((await view.adapter(Registry).changeVersion(c,change,owner)).status,'ready');
  assert.equal(calls[0][0],'akatsuki_contract_version_change_text');assert.equal(calls[0][1].p_specification_text,raw);
  assert(!Object.hasOwn(calls[0][1],'p_specification'));
  const duplicate='{"outer":[{"a":1,"\\u0061":2}]}';
  assert.equal(view.versionChange('one',{action:'save',key:'precise',version:'1.0.0',revision:0,spec:duplicate}).specification_text,duplicate);
  assert.match(view.lifecycleFailure({code:'22023'}).message,/unique keys/);
  assert.equal(view.lifecycleFailure({code:'22023'}).reconcile,undefined);
});
test('R2B exact canonical text is shown rather than a lossy object; older schema shows only metadata',async()=>{
  const raw='{"big":9007199254740993,"decimal":0.12345678901234567890123456789}';
  const record={...version('one'),specification_text:raw,specification:JSON.parse(raw)};
  const c=fixture({[exactVersions]:{data:[record],count:1}});
  const exact=await view.adapter(Registry).contracts(c,'one',owner);
  assert.equal(view.versionRows(exact.contracts,'')[0].specificationLabel,raw);
  const old=fixture({[exactVersions]:{data:null,error:{code:'PGRST205'}},[versions]:{data:[record],count:1}});
  const fallback=await view.adapter(Registry).contracts(old,'one',owner);
  assert.equal(fallback.status,'ready');assert.match(view.versionRows(fallback.contracts,'')[0].specificationLabel,/Exact specification text unavailable/);
  assert(!view.versionRows(fallback.contracts,'')[0].specificationLabel.includes('9007199254740992'));
  assert(old.calls.some(x=>x[0]===versions&&x[1]==='select'&&!x[2].split(',').includes('specification')));
  const denied=fixture({[exactVersions]:{data:null,error:{code:'42501'}},[versions]:{data:[record],count:1}});
  assert.equal((await view.adapter(Registry).contracts(denied,'one',owner)).status,'error');
  assert(!denied.calls.some(x=>x[0]===versions));
});
test('R2B editor/review/publication use stored exact text; oversized legacy drafts must be shortened',()=>{
  const raw='{"limit":9007199254740993,"nested":{"n":0.12345678901234567890123456789}}';
  const c=manageLogic({});
  c.state.managedRows=[managed('precise',{specification_text:raw,specification:JSON.parse(raw)})];
  for(const action of ['save','review','publish']){
    if(action==='publish'){c.state.managedRows[0].reviewed_at='2026-11-29T00:00:00Z';c.state.managedRows[0].reviewed_sha256='b'.repeat(64);}
    c.openVersion(action,c.state.managedRows[0],c.accountTicket(),c._manageEpoch);
    assert.equal(c.state.managedEditor.spec,raw);
    assert.equal(view.versionChange('one',c.state.managedEditor).specification_text,raw);
    c.cancelVersion(c.accountTicket(),c._manageEpoch);
  }
  const huge=managed('precise',{specification_text:'{"text":"'+'x'.repeat(32768)+'"}'});
  assert.equal(view.allowedVersionAction('save',huge),true);
  assert.equal(view.allowedVersionAction('review',huge),false);
  assert.equal(view.allowedVersionAction('publish',{...huge,reviewed_at:'2026-11-29T00:00:00Z',reviewed_sha256:'b'.repeat(64)}),false);
  assert.equal(view.allowedVersionAction('review',managed('precise',{specification_text:undefined})),false);
});

const depTable='akatsuki_contract_dependencies';
const depRow=(overrides={})=>({user_id:owner,app_key:'app-1',service_key:'one',contract_key:'lex',min_version:'1.0.0',max_version:'2.0.0',
  required_operations:['content.read'],optional_operations:['progress.read_own'],auth_mode:'user-jwt',importance:'required',offline_fallback:true,active:true,revision:0,...overrides});
const candidate=(v,ops=['content.read','progress.read_own'],modes=['user-jwt'],overrides={})=>({...version('one'),version:v,specification_sha256:'a'.repeat(64),specification_text:JSON.stringify({operations:ops,auth_modes:modes}),...overrides});
test('A3A explicit dependency declaration validates identity, numeric range, distinct operations and options',()=>{
  const dep=depRow();
  const e=view.dependencyEditor(dep,'one'),change=view.dependencyChange(e);
  assert.equal(change.expected_revision,0);
  assert.deepEqual(change.metadata,Object.fromEntries(Object.entries(dep).filter(([k])=>!['user_id','revision'].includes(k))));
  assert.equal(view.compareVersions('1.10.0','1.2.0'),1);
  for(const change of [{min_version:'01.0.0'},{min_version:'2.0.0'},{min_version:'1.10.0',max_version:'1.2.0'},{auth_mode:'*'},
    {required_operations:''},{required_operations:'content.*'},{optional_operations:'content.read'},{required_operations:'content.read\ncontent.read'},
    {offline_fallback:'yes'},{importance:'admin'},{app_key:'A'}])assert.throws(()=>view.dependencyChange({...e,...change}));
  const allowed=view.dependencyChange({...e,user_id:'other',grant:true});
  assert(!Object.hasOwn(allowed.metadata,'user_id'));assert(!Object.hasOwn(allowed.metadata,'grant'));
});
test('A3A evaluates compatible, degraded, incompatible, unknown and inactive without claiming access',()=>{
  const d=depRow(),a=app('app-1'),s=service('one'),assess=(v,complete=true,dep=d)=>view.dependencyAssessment(dep,v,complete,a,s);
  const full=candidate('1.2.0'),degraded=candidate('1.10.0',['content.read']),out=candidate('2.0.0');
  const unknown=candidate('1.9.0',undefined,undefined,{specification_text:'{"resources":["words"]}'});
  assert.equal(assess([full,degraded,out]).status,'compatible');assert.equal(assess([full,degraded,out]).candidate,'1.2.0');
  assert.equal(assess([candidate('1.2.0'),candidate('1.10.0')]).candidate,'1.10.0');
  assert.equal(assess([degraded,out]).status,'degraded');assert.equal(assess([degraded,out]).candidate,'1.10.0');
  assert.equal(assess([out]).status,'incompatible');
  assert.equal(assess([candidate('1.0.0',['progress.read_own'])]).status,'incompatible');
  assert.equal(assess([candidate('1.0.0',['content.read'],['public'])]).status,'incompatible');
  assert.equal(assess([unknown,out]).status,'unknown');
  assert.equal(assess([full],false).status,'unknown');
  assert.equal(assess([]).status,'unknown');
  assert.equal(assess([{...full,lifecycle:'deprecated'}]).status,'incompatible');
  assert.equal(assess([{...full,specification_sha256:null}]).status,'unknown');
  assert.equal(assess([{...full,specification_text:'{"operations":["content.read",3],"auth_modes":["user-jwt"]}'}]).status,'unknown');
  assert.equal(assess([full],true,{...d,active:false}).status,'inactive');
  assert.equal(view.dependencyAssessment(d,[full],true,{...a,lifecycle:'retired'},s).status,'incompatible');
  const impact=view.dependencyImpact([d,depRow({app_key:'app-2',auth_mode:'public'}),depRow({app_key:'app-3',active:false})],
    [full],'lex@1.2.0',true,[a,app('app-2'),app('app-3')],s);
  assert.deepEqual(impact.map(x=>[x.app_key,x.status]),[['app-1','compatible'],['app-2','incompatible']]);
  assert.deepEqual(view.dependencyImpact([d],[full],'lex@1.2.0',false,[a],s),[]);
});
test('A3A dependency reads are owner/service scoped; incomplete evidence remains unknown; exact acknowledgements required',async()=>{
  const row=depRow(),v=candidate('1.0.0');
  const c=fixture({[depTable]:{data:[row],count:1},[exactVersions]:{data:[v],count:1}});
  const out=await view.adapter(Registry).dependencies(c,'one',owner);
  assert.equal(out.status,'ready');assert.equal(out.complete,true);
  assert(c.calls.some(x=>x[0]===depTable&&x[1]==='eq'&&x[2]==='user_id'&&x[3]===owner));
  assert(c.calls.some(x=>x[0]===depTable&&x[1]==='eq'&&x[2]==='service_key'&&x[3]==='one'));
  for(const bad of [depRow({user_id:'owner-b'}),depRow({service_key:'two'}),depRow({required_operations:[123]})]){
    assert.equal((await view.adapter(Registry).dependencies(fixture({[depTable]:{data:[bad],count:1}}),'one',owner)).status,'error');
  }
  assert.equal((await view.adapter(Registry).dependencies(fixture({[depTable]:{data:[row],count:251}}),'one',owner)).status,'error');
  const partial=await view.adapter(Registry).dependencies(fixture({[depTable]:{data:[row],count:1},[exactVersions]:{error:{code:'PGRST205'}}}),'one',owner);
  assert.equal(partial.status,'ready');assert.equal(partial.complete,false);assert.equal(partial.dependencies.length,1);
  const change=view.dependencyChange(view.dependencyEditor(row,'one')),calls=[];
  let response={data:{action:'save',revision:1,app_key:'app-1',service_key:'one',contract_key:'lex'}};
  const client={from(){throw Error('No table writes')},rpc:async(name,args)=>{calls.push([name,args]);return response}};
  const adapter=view.adapter(Registry);
  assert.equal((await adapter.changeDependency(client,change,owner)).status,'ready');
  assert.deepEqual(calls[0],['akatsuki_contract_dependency_change',{p_action:'save',p_expected_revision:0,p_metadata:change.metadata}]);
  response={data:{...response.data,contract_key:'other'}};assert.equal((await adapter.changeDependency(client,change,owner)).reconcile,true);
});
test('A3A editor shares R2A lock and stale account acknowledgements cannot repopulate it',async()=>{
  let resolve,reads=0;
  const c=registrationLogic({changeDependency:()=>new Promise(r=>resolve=r),dependencies:async()=>{reads++;return {status:'ready',dependencies:[depRow()],versions:[],complete:true}}});
  c.registrationClient=()=>({});
  Object.assign(c.state,{contractsTab:'dependencies',contractApps:[app('app-1')],contractServices:[service('one'),service('two')],
    dependencyService:'one',dependencyStatus:'ready',dependencyRows:[depRow()]});
  c.openDependency(c.state.dependencyRows[0],c.accountTicket(),c._dependencyEpoch);
  const ticket=c.accountTicket(),epoch=c._dependencyEpoch;
  c.editDependency('min_version','1.2.0',ticket,epoch);
  c.setContractTab('requests');await c.selectDependencyService('two',ticket,epoch);
  assert.equal(c.state.contractsTab,'dependencies');assert.equal(c.state.dependencyService,'one');assert.equal(c.state.dependencyEditor.min_version,'1.2.0');
  const write=c.submitDependency(ticket,epoch);
  c.cancelActiveRegistryEditor();assert.equal(c.registryPending(),true);
  c._accountOwner='owner-b';++c._accountEpoch;c.state.session={user:{id:'owner-b'},access_token:'token-b'};c.resetContracts(c.state.session);
  c._accountOwner=owner;++c._accountEpoch;c.state.session={user:{id:owner},access_token:'token-a2'};c.resetContracts(c.state.session);
  clearTimeout(c._contractsQueued);resolve({status:'ready',message:'stale'});await write;
  assert.equal(c.state.dependencyEditor,null);assert.equal(c.state.dependencyRows.length,0);assert.equal(c.state.dependencyMessage,'');assert.equal(reads,0);
});
test('A3A approval preflight distinguishes published, deprecated and missing evidence without writing',async()=>{
  const saved=requestRow();
  const client=fixture({[versions]:{data:[version('one','published')],count:1}});
  const a=view.adapter(Registry);
  assert.equal((await a.approvalTarget(client,saved,owner)).status,'eligible');
  assert.equal((await a.approvalTarget(fixture({[versions]:{data:[version('one','deprecated')],count:1}}),saved,owner)).status,'ineligible');
  assert.equal((await a.approvalTarget(fixture({[versions]:{error:{code:'42501'}}}),saved,owner)).status,'unknown');
});

const healthTable='akatsuki_contract_health';
const healthNow=Date.parse('2026-11-30T10:00:00.000Z'),healthObserved='2026-11-30T09:00:00.000Z';
const reportRow=(overrides={})=>({user_id:owner,reported_by:owner,app_key:'app-1',service_key:'one',contract_key:'lex',version:'1.0.0',
  revision:0,outcome:'success',sync_mode:'online',error_code:null,cursor_age_seconds:0,
  observed_at:healthObserved,reported_at:'2026-11-30T09:01:00.000Z',last_attempt_at:healthObserved,last_success_at:healthObserved,...overrides});
const healthDraft=(overrides={})=>({...view.healthEditor('one'),dependency:'app-1@lex',version:'1.0.0',outcome:'success',sync_mode:'online',cursor_age_seconds:'0',observed_at:healthObserved,...overrides});
test('A3B observation inputs validate actual result, UTC calendar, sanitized error, cursor and exact eligible target',()=>{
  const make=(editor=healthDraft(),rows=[],deps=[depRow()],vs=[candidate('1.0.0')],as=[app('app-1')],s=service('one'))=>view.healthChange(editor,deps,vs,rows,as,s,healthNow);
  const change=make();
  assert.equal(change.expected_revision,null);
  assert.deepEqual(change.report,{app_key:'app-1',service_key:'one',contract_key:'lex',version:'1.0.0',outcome:'success',sync_mode:'online',error_code:null,cursor_age_seconds:0,observed_at:healthObserved});
  for(const bad of [{outcome:''},{outcome:'healthy'},{sync_mode:'automatic'},{version:'2.0.0'},
    {outcome:'failure',error_code:''},{outcome:'failure',error_code:'secret stack trace'},
    {cursor_age_seconds:'-1'},{cursor_age_seconds:'1.5'},{cursor_age_seconds:'31536001'},
    {observed_at:'2026-02-30T00:00:00.000Z'},{observed_at:'2026-11-30T10:00:00.001Z'},{observed_at:'2026-11-30T09:00:00+00:00'}])
    assert.throws(()=>make(healthDraft(bad)));
  assert.throws(()=>make(healthDraft(),[reportRow()]),/newer/);
  assert.throws(()=>make(healthDraft(),[],[depRow({active:false})]),/active dependency/);
  assert.throws(()=>make(healthDraft(),[],[depRow()],[candidate('1.0.0',undefined,undefined,{lifecycle:'draft'})]),/exact published/);
  assert.throws(()=>make(healthDraft(),[],[depRow()],[candidate('1.0.0')],[{...app('app-1'),lifecycle:'retired'}]),/active dependency/);
  const update=make(healthDraft({outcome:'failure',error_code:'timeout',observed_at:'2026-11-30T09:30:00.000Z',raw_error:'not transported'}),[reportRow()]);
  assert.equal(update.expected_revision,0);assert.equal(update.report.error_code,'timeout');assert(!Object.hasOwn(update.report,'raw_error'));
  const unavailable=make(healthDraft({outcome:'unavailable',cursor_age_seconds:'22',error_code:'network'}));
  assert.equal(unavailable.report.cursor_age_seconds,null);assert.equal(unavailable.report.error_code,null);
});
test('A3B no report, stale, failed, unavailable and inactive are distinct; refresh does not renew observation',()=>{
  const row=reportRow(),v=candidate('1.0.0');
  const assess=(r,eligible=true,version=v,now=healthNow)=>view.healthAssessment(r,eligible,version,now).status;
  assert.equal(assess(null),'unknown');
  assert.equal(assess(row),'reported success');
  assert.equal(assess(row,true,v,Date.parse(healthObserved)+86400000-1),'reported success');
  assert.equal(assess(row,true,v,Date.parse(healthObserved)+86400000),'stale');
  assert.equal(assess({...row,reported_at:'2026-12-01T09:00:00.000Z'},true,v,Date.parse('2026-12-01T09:01:00.000Z')),'stale');
  assert.equal(assess({...row,outcome:'failure',error_code:'network'}),'reported failure');
  assert.equal(assess({...row,outcome:'unavailable'}),'unavailable');
  assert.equal(assess(row,false),'inactive');assert.equal(assess(row,null),'unknown');
  assert.equal(assess(row,true,null),'unknown');
  assert.equal(assess(row,true,v,Date.parse('2026-11-30T09:00:00.000Z')),'unknown');
  const rows=view.healthRows([depRow(),depRow({app_key:'app-2'})],[row],[v],[app('app-1'),app('app-2')],service('one'),'',healthNow);
  assert.equal(rows.length,2);assert.equal(rows[0].status,'reported success');assert.equal(rows[1].status,'unknown');assert.equal(rows[1].successLabel,'Not recorded');
  assert.equal(rows[0].cursorLabel,'0 seconds at observation');
  assert.equal(view.healthRows([depRow()],[row],[v],[],service('one'),'',healthNow)[0].status,'unknown');
});
test('A3B health reads enforce owner/service/reporter and complete evidence; ack must identify exact target and revision',async()=>{
  const row=reportRow(),v=candidate('1.0.0'),a=view.adapter(Registry);
  const f=(r=row)=>fixture({[depTable]:{data:[depRow()],count:1},[healthTable]:{data:[r],count:1},[versions]:{data:[v],count:1}});
  const c=f();const loaded=await a.health(c,'one',owner);
  assert.equal(loaded.status,'ready');assert.equal(loaded.reports.length,1);
  assert(c.calls.some(x=>x[0]===healthTable&&x[1]==='eq'&&x[2]==='user_id'&&x[3]===owner));
  for(const bad of [reportRow({reported_by:'other'}),reportRow({user_id:'other'}),reportRow({service_key:'two'}),reportRow({last_success_at:null}),reportRow({error_code:'credential'}),reportRow({observed_at:'bad'}),reportRow({app_key:'app-2'})])
    assert.equal((await a.health(f(bad),'one',owner)).status,'error');
  const missing=await a.health(fixture({[depTable]:{data:[depRow()],count:1},[healthTable]:{error:{code:'PGRST205'}},[versions]:{data:[v],count:1}}),'one',owner);
  assert.equal(missing.status,'unavailable');assert.deepEqual(missing.reports,[]);
  const change=view.healthChange(healthDraft(),[depRow()],[v],[],[app('app-1')],service('one'),healthNow);
  const calls=[];let response={data:{...change.report,revision:0}};
  const client={from(){throw Error('No table writes')},rpc:async(name,args)=>{calls.push([name,args]);return response}};
  assert.equal((await a.reportHealth(client,change,owner)).status,'ready');
  assert.deepEqual(calls[0],['akatsuki_contract_health_report',{p_expected_revision:null,p_report:change.report}]);
  response={data:{...response.data,version:'2.0.0'}};assert.equal((await a.reportHealth(client,change,owner)).reconcile,true);
});
test('A3B shared editor lock and pinned write remain isolated through account A-B-A replacement',async()=>{
  let resolve,reads=0;
  const c=registrationLogic({reportHealth:()=>new Promise(r=>resolve=r),health:async()=>{reads++;return {status:'ready',dependencies:[depRow()],versions:[candidate('1.0.0')],reports:[]}}});
  c.registrationClient=()=>({});
  Object.assign(c.state,{contractsTab:'health',contractApps:[app('app-1')],contractServices:[service('one'),service('two')],
    healthService:'one',healthStatus:'ready',healthDependencies:[depRow()],healthVersions:[candidate('1.0.0')]});
  c.openHealthEditor(c.accountTicket(),c._healthEpoch);
  const ticket=c.accountTicket(),epoch=c._healthEpoch;
  c.editHealth('dependency','app-1@lex',ticket,epoch);
  c.editHealth('version','1.0.0',ticket,epoch);
  c.editHealth('outcome','success',ticket,epoch);
  c.editHealth('observed_at',new Date(Date.now()-60000).toISOString(),ticket,epoch);
  c.setContractTab('requests');await c.selectHealthService('two',ticket,epoch);
  assert.equal(c.state.contractsTab,'health');assert.equal(c.state.healthService,'one');assert.equal(c.state.healthEditor.version,'1.0.0');
  const write=c.submitHealth(ticket,epoch);c.cancelActiveRegistryEditor();
  assert.equal(c.registryPending(),true);
  c._accountOwner='owner-b';++c._accountEpoch;c.state.session={user:{id:'owner-b'},access_token:'token-b'};c.resetContracts(c.state.session);
  c._accountOwner=owner;++c._accountEpoch;c.state.session={user:{id:owner},access_token:'token-a2'};c.resetContracts(c.state.session);
  clearTimeout(c._contractsQueued);resolve({status:'ready',message:'stale observation'});await write;
  assert.equal(c.state.healthEditor,null);assert.equal(c.state.healthReports.length,0);assert.equal(c.state.healthMessage,'');assert.equal(reads,0);
});

const activityTable='akatsuki_contract_activity';
const activityBase={user_id:owner,actor_id:owner,service_key:'one',contract_key:'lex',app_key:null,version:'1.0.0',request_id:null,
  revision:2,category:'version',action:'publish',result:'published',event_key:'version:one:lex:1.0.0:2',
  occurred_at_utc:'2026-11-30T10:00:00.123456Z',specification_sha256:'a'.repeat(64),min_version:null,max_version:null,observed_at_utc:null,sync_mode:null,error_code:null};
const activityVersion=(overrides={})=>({...activityBase,...overrides});
const activityRequest=(overrides={})=>({...activityBase,category:'request',app_key:'app-1',request_id:'aaaaaaaa-1111-4111-8111-111111111111',
  event_key:'request:aaaaaaaa-1111-4111-8111-111111111111:2',action:'approve',result:'approved',specification_sha256:null,...overrides});
const activityDependency=(overrides={})=>({...activityBase,category:'dependency',app_key:'app-1',version:null,revision:1,
  event_key:'dependency:app-1:one:lex:1',action:'save',result:'inactive',specification_sha256:null,min_version:'1.5.0',max_version:'2.0.0',...overrides});
const activityHealth=(overrides={})=>({...activityBase,category:'health',app_key:'app-1',revision:0,
  event_key:'health:app-1:one:lex:1.0.0:0',action:'report',result:'failure',specification_sha256:null,
  observed_at_utc:'2026-11-28T10:00:00.123000Z',sync_mode:'offline',error_code:'timeout',...overrides});
test('A3C unified read verifies category/owner, stable UTC microsecond order, and bounded exact count',async()=>{
  const a=view.adapter(Registry);
  const data=[activityVersion({occurred_at_utc:'2026-11-30T10:00:00.123457Z'}),activityDependency(),activityHealth(),activityRequest()];
  const c=fixture({[activityTable]:{data,count:4}});
  const result=await a.activity(c,'one','',owner);
  assert.equal(result.status,'ready');assert.equal(result.total,4);assert.deepEqual(result.events,data);
  assert(c.calls.some(x=>x[0]===activityTable&&x[1]==='eq'&&x[2]==='user_id'&&x[3]===owner));
  assert(c.calls.some(x=>x[0]===activityTable&&x[1]==='eq'&&x[2]==='service_key'&&x[3]==='one'));
  assert.deepEqual(c.calls.filter(x=>x[1]==='order'),[[activityTable,'order','event_at',{ascending:false}],[activityTable,'order','event_key',{ascending:true}]]);
  assert(c.calls.some(x=>x[1]==='limit'&&x[2]===100));
  const healthOnly=fixture({[activityTable]:{data:[activityHealth()],count:1}});
  assert.equal((await a.activity(healthOnly,'','health',owner)).status,'ready');
  assert(healthOnly.calls.some(x=>x[1]==='eq'&&x[2]==='category'&&x[3]==='health'));
  const many=Array.from({length:100},(_,i)=>activityVersion({revision:i+1,action:'save',result:'draft',event_key:'version:one:lex:1.0.0:'+(i+1)})).sort((a,b)=>a.event_key<b.event_key?-1:1);
  const limited=await a.activity(fixture({[activityTable]:{data:many,count:156}}),'one','version',owner);
  assert.equal(limited.status,'ready');assert.equal(limited.events.length,100);assert.equal(limited.total,156);
  assert.equal((await a.activity(fixture({[activityTable]:{data:[],count:0}}),'','',owner)).status,'ready');
});
test('A3C fails closed on missing schema, incomplete count, malformed or cross-owner events and stale order',async()=>{
  const a=view.adapter(Registry);
  const load=(data,count=data.length,service='one',category='')=>a.activity(fixture({[activityTable]:{data,count}}),service,category,owner);
  for(const rows of [
    [activityVersion({user_id:'other'})],[activityVersion({actor_id:'other'})],[activityVersion({service_key:'two'})],
    [activityVersion({occurred_at_utc:'2026-02-30T00:00:00.000000Z'})],[activityVersion({result:'draft'})],
    [activityVersion({event_key:'bad'})],[activityVersion({specification_sha256:null})],
    [activityRequest({revision:1})],[activityRequest({request_id:'bad'})],[activityDependency({min_version:'2.0.0'})],
    [activityHealth({observed_at_utc:'2026-12-01T10:00:00.123000Z'})],[activityHealth({error_code:'secret stack'})],
    [activityVersion(),activityVersion()],[activityVersion(),activityVersion({occurred_at_utc:'2026-11-30T10:00:00.123457Z',revision:3,event_key:'version:one:lex:1.0.0:3'})],
    [activityRequest(),activityDependency()]
  ]){
    const r=await load(rows);assert.equal(r.status,'error');assert.deepEqual(r.events,[]);
  }
  for(const count of [null,2,101,-1])assert.equal((await load([activityVersion()],count)).status,'error');
  assert.equal((await load([activityVersion()],1,'one','health')).status,'error');
  assert.equal((await a.activity(fixture({[activityTable]:{error:{code:'PGRST205'}}}),'','',owner)).status,'unavailable');
  assert.equal((await a.activity(fixture({[activityTable]:{error:{code:'42501'}}}),'','',owner)).status,'error');
  assert.equal((await a.activity(fixture({}),'','',null)).status,'error');
});
test('A3C presents historical labels, distinct receipt/observation, recorded range/digest and no private fields',()=>{
  const events=[activityVersion(),activityRequest({purpose:'private-purpose',decision_note:'private-note'}),
    activityDependency({declaration:{secret:'not shown'}}),activityHealth({raw_error:'secret stack'})];
  const rows=view.activityRows(events);
  assert.equal(rows[0].title,'Version published');assert.equal(rows[0].occurredLabel,activityBase.occurred_at_utc);assert.equal(rows[0].digestLabel,'a'.repeat(64));
  assert.match(rows[1].contextLabel,/no service access grant/);assert.equal(rows[1].requestLabel,events[1].request_id);
  assert.equal(rows[2].rangeLabel,'1.5.0 inclusive → 2.0.0 exclusive');assert.match(rows[2].contextLabel,/not current compatibility/);
  assert.equal(rows[3].observedLabel,events[3].observed_at_utc);assert.notEqual(rows[3].observedLabel,rows[3].occurredLabel);
  assert.equal(rows[3].errorLabel,'timeout');assert.match(rows[3].contextLabel,/not independently verified current health/);
  assert(!/private-purpose|private-note|not shown|secret stack/.test(JSON.stringify(rows)));
  assert.equal(view.activityRows(events,' APPROVE ').length,1);
  assert.equal(view.activityRows(events,'unknown search').length,0);
});
test('A3C activity reads ignore superseded filters, old account sessions and offline replies',async()=>{
  const pending=[],connection={onLine:true};
  const c=registrationLogic({activity:(_client,svc,cat,who)=>new Promise(resolve=>pending.push({svc,cat,who,resolve}))},{},connection);
  c.registrationClient=()=>({});
  Object.assign(c.state,{contractsTab:'activity',contractServices:[service('one'),service('two')]});
  const ticket=c.accountTicket(),first=c.loadActivity('one','',ticket,c._activityEpoch);
  const second=c.loadActivity('two','health',ticket,c._activityEpoch);
  pending[1].resolve({status:'ready',events:[activityHealth({service_key:'two'})],total:1});await second;
  pending[0].resolve({status:'ready',events:[activityVersion()],total:1});await first;
  assert.equal(c.state.activityService,'two');assert.equal(c.state.activityCategory,'health');assert.equal(c.state.activityEvents[0].category,'health');
  const offline=c.loadActivity('two','health',ticket,c._activityEpoch);
  connection.onLine=false;c.registryConnectivityChanged();
  pending[2].resolve({status:'ready',events:[activityHealth()],total:1});await offline;
  assert.equal(c.state.activityEvents.length,0);
  connection.onLine=true;
  Object.assign(c.state,{contractsStatus:'ready',contractsDataOwner:owner,contractServices:[service('one')],contractsTab:'activity'});
  const old=c.loadActivity('one','version',ticket,c._activityEpoch);
  c._accountOwner='owner-b';++c._accountEpoch;c.state.session={user:{id:'owner-b'},access_token:'token-b'};c.resetContracts(c.state.session);
  c._accountOwner=owner;++c._accountEpoch;c.state.session={user:{id:owner},access_token:'token-a2'};c.resetContracts(c.state.session);
  clearTimeout(c._contractsQueued);pending[3].resolve({status:'ready',events:[activityVersion()],total:1});await old;
  assert.equal(c.state.activityEvents.length,0);assert.equal(c.state.activityTotal,0);assert.equal(c.state.activityService,'');
});

test('R3A: one immutable snapshot, complete 250 by 250 recommendations, focused details and impact',()=>{
  let parses=0;
  const module={exports:{}},json={parse(value){parses++;return JSON.parse(value)},stringify:JSON.stringify};
  new vm.Script(fs.readFileSync('js/akatsuki-contracts-view.js','utf8')).runInNewContext({module,JSON:json});
  const instrumented=module.exports;
  const deps=Array.from({length:250},(_,i)=>depRow({app_key:'app-'+i,max_version:'3.0.0'}));
  const directory=deps.map(d=>app(d.app_key));
  const versions=Array.from({length:250},(_,i)=>candidate('1.'+i+'.0'));
  versions[249].specification_text='{"operations":[3],"auth_modes":["user-jwt"]}';
  versions[248].specification_text=null;
  versions[246].lifecycle='deprecated';
  const snapshot=instrumented.createDependencySnapshot(deps,versions,true,directory,service('one'));
  const assessments=snapshot.rows();
  assert.equal(parses,249);
  assert.equal(assessments.length,250);
  assert(assessments.every(row=>row.status==='compatible'&&row.candidate==='1.247.0'&&row.checkCount===250&&!Object.hasOwn(row,'checks')));
  assert.equal(snapshot.rows('app-249').length,1);
  const first=snapshot.details('app-0@lex'),last=snapshot.details('app-249@lex');
  assert.equal(first.length,250);assert.equal(last.length,250);
  assert.equal(first.find(x=>x.version==='1.249.0').status,'unknown');
  assert.equal(first.find(x=>x.version==='1.248.0').status,'unknown');
  assert.equal(first.find(x=>x.version==='1.246.0').status,'incompatible');
  assert.equal(snapshot.details('unknown@lex').length,0);
  const impact=snapshot.impact('lex@1.247.0');
  assert.equal(impact.length,250);assert(impact.every(row=>row.status==='compatible'));
  assert(snapshot.impact('lex@1.249.0').every(row=>row.status==='unknown'));
  assert.equal(parses,249,'search, details and impact must reuse evidence');
  versions[247].lifecycle='deprecated';deps[0].required_operations.push('other.read');directory[0].lifecycle='retired';
  assert.equal(snapshot.rows()[0].candidate,'1.247.0');
  assert.equal(snapshot.details('app-0@lex').find(x=>x.version==='1.247.0').status,'compatible');
  const refreshed=instrumented.createDependencySnapshot(deps,versions,true,directory,service('one'));
  assert.equal(refreshed.rows()[0].status,'incompatible');assert.equal(refreshed.rows()[1].candidate,'1.245.0');
  assert.equal(parses,498,'refresh prepares new evidence');
  const missing=instrumented.createDependencySnapshot(deps,versions,false,directory,service('one'));
  assert.equal(missing.rows().filter(row=>row.status==='unknown').length,249);
  assert.equal(missing.details('app-1@lex').length,0);assert.equal(missing.impact('lex@1.245.0').length,0);
  assert.equal(parses,498);
  console.log('R3A 250 × 250: 249 parses (one absent text), zero eager detailed entries, all 250 impact rows and individual checks available');
});
test('R3A: scoped snapshot and focused checks cleared on service change, stale read, and account switch',async()=>{
  const pending=[];
  const c=registrationLogic({dependencies:(_client,key)=>new Promise(resolve=>pending.push({key,resolve}))});
  c.registrationClient=()=>({});
  Object.assign(c.state,{contractsTab:'dependencies',contractApps:[app('app-1')],contractServices:[service('one'),service('two')]});
  const select=key=>c.selectDependencyService(key,c.accountTicket(),c._dependencyEpoch);
  const result=key=>({status:'ready',complete:true,dependencies:[depRow({service_key:key})],versions:[candidate('1.0.0',undefined,undefined,{service_key:key})]});
  const a=select('one');pending[0].resolve(result('one'));await a;
  const old=c.state.dependencySnapshot,oldRow=old.rows()[0],oldTicket=c.accountTicket(),oldEpoch=c._dependencyEpoch;
  c.toggleDependencyChecks(oldRow,oldTicket,oldEpoch);assert.equal(c.state.dependencyChecks.length,1);
  const stale=select('one');assert.equal(c.state.dependencySnapshot,null);assert.equal(c.state.dependencyChecks.length,0);
  const b=select('two');pending[2].resolve(result('two'));await b;
  pending[1].resolve(result('one'));await stale;
  assert.equal(c.state.dependencySnapshot.rows()[0].service_key,'two');
  c.toggleDependencyChecks(oldRow,oldTicket,oldEpoch);assert.equal(c.state.dependencyChecks.length,0);
  const current=c.state.dependencySnapshot.rows()[0];
  c.toggleDependencyChecks(current,c.accountTicket(),c._dependencyEpoch);assert.equal(c.state.dependencyChecks.length,1);
  c.openDependency(current,c.accountTicket(),c._dependencyEpoch);assert.equal(c.state.dependencyChecks.length,0);
  c.toggleDependencyChecks(current,c.accountTicket(),c._dependencyEpoch);assert.equal(c.state.dependencyChecks.length,0);
  c._accountOwner='owner-b';++c._accountEpoch;c.state.session={user:{id:'owner-b'},access_token:'token-b'};c.resetContracts(c.state.session);
  clearTimeout(c._contractsQueued);assert.equal(c.state.dependencySnapshot,null);assert.equal(c.state.dependencyChecks.length,0);
});

test('Review 3 closure: independent 250 by 250 verdict oracle, maximum-size evidence and every individual check',()=>{
  let parses=0,parsedBytes=0;
  const module={exports:{}},json={parse(value){parses++;parsedBytes+=Buffer.byteLength(value);return JSON.parse(value)},stringify:JSON.stringify};
  new vm.Script(fs.readFileSync('js/akatsuki-contracts-view.js','utf8')).runInNewContext({module,JSON:json});
  const instrumented=module.exports;
  const padded=(operations,auth_modes)=>{
    const empty=JSON.stringify({operations,auth_modes,padding:''});
    return JSON.stringify({operations,auth_modes,padding:'x'.repeat(32768-Buffer.byteLength(empty))});
  };
  // A permutation rather than ascending input: no lexical or insertion-order
  // shortcut can supply the correct highest numeric recommendation.
  const versions=Array.from({length:250},(_,index)=>{
    const j=index*73%250,kind=j%5;
    const ops=kind===4?[3]:kind===2?['progress.read_own']:kind===1?['content.read']:['content.read','progress.read_own'];
    const modes=kind===3?['public']:['user-jwt'];
    return candidate('1.'+j+'.0',ops,modes,{lifecycle:j%17===0?'deprecated':'published',specification_text:padded(ops,modes)});
  });
  const declarations=Array.from({length:250},(_,i)=>depRow({app_key:'app-'+i,min_version:'1.'+(i%10)+'.0',
    max_version:'1.'+(240+i%11)+'.0',auth_mode:i%7===0?'public':'user-jwt',
    optional_operations:i%3===0?[]:['progress.read_own']}));
  const directory=declarations.map(d=>app(d.app_key)),target=service('one');
  // Independent fixture oracle: integer interval, known fixture declarations,
  // and explicit precedence; do not call the product's compareCandidate.
  const expected=(i,j)=>{
    if(j%17===0||j<i%10||j>=240+i%11)return 'incompatible';
    const kind=j%5;
    if(kind===4)return 'unknown';
    const publicDep=i%7===0,publicVersion=kind===3;
    if(publicDep!==publicVersion||kind===2)return 'incompatible';
    if(kind===1&&i%3!==0)return 'degraded';
    return 'compatible';
  };
  const snapshot=instrumented.createDependencySnapshot(declarations,versions,true,directory,target);
  const summaries=snapshot.rows();
  assert.equal(parses,250);assert.equal(parsedBytes,250*32768);
  assert.equal(summaries.length,250);
  let inspected=0;
  for(let i=0;i<250;i++){
    const summary=summaries[i],details=snapshot.details('app-'+i+'@lex');
    assert.equal(summary.app_key,'app-'+i);
    assert(!Object.hasOwn(summary,'checks'));assert.equal(summary.checkCount,250);
    assert.equal(details.length,250);assert.equal(new Set(details.map(x=>x.version)).size,250);
    let compatible=-1,degraded=-1,unknown=false;
    for(let j=0;j<250;j++){
      const status=expected(i,j);
      if(status==='compatible')compatible=j;
      if(status==='degraded')degraded=j;
      if(status==='unknown')unknown=true;
    }
    const best=compatible>=0?compatible:degraded;
    assert.equal(summary.status,compatible>=0?'compatible':degraded>=0?'degraded':unknown?'unknown':'incompatible');
    assert.equal(summary.candidate,best<0?'':'1.'+best+'.0');
    for(const check of details){
      const j=Number(check.version.split('.')[1]);
      assert.equal(check.status,expected(i,j),'app '+i+' version '+check.version);
      assert(check.label.startsWith('v'+check.version+' · '+check.status+' — '));
      inspected++;
    }
  }
  assert.equal(inspected,62500);
  assert.equal(snapshot.rows('app-249').length,1);
  assert.equal(snapshot.rows('no-such-application').length,0);
  for(const j of [238,245,249]){
    const impact=snapshot.impact('lex@1.'+j+'.0');
    assert.equal(impact.length,250);
    impact.forEach((row,i)=>{assert.equal(row.app_key,'app-'+i);assert.equal(row.status,expected(i,j));});
  }
  assert.equal(parses,250,'all detail checks, search and impact must reuse the original evidence');
  assert.equal(parsedBytes,8192000);
  console.log('PASS Review 3 closure: 62,500 independently checked verdicts; 250 parses of 32 KiB text (8,192,000 bytes); zero eager detail arrays; complete unfiltered impact');
});

test('B6C-E1 conflict is non-retryable by the editor; legacy and real transaction errors still require reconciliation',()=>{
  for(const failure of [view.lifecycleFailure,view.requestFailure,view.dependencyFailure,view.healthFailure]){
    const corrected=failure({code:'PT409',message:'untrusted response text'});
    assert.equal(corrected.reconcile,true);
    assert.match(corrected.message,/changed/i);
    assert.match(corrected.message,/refresh/i);
    assert(!corrected.message.includes('untrusted response text'));
    assert.deepEqual(corrected,failure({code:'40001'}));
    const deadlock=failure({code:'40P01'});
    assert.equal(deadlock.reconcile,true);
    assert.match(deadlock.message,/not confirmed/i);
    assert.notEqual(deadlock.message,corrected.message);
  }
});
