// T2: actual pinned Solitro HTTP handler, adapter, engine and example consumer.
// Only the backend resolver/transport is synthetic; no external network, secret,
// hosted database, or real transport dataset is used.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {pathToFileURL}=require('node:url');
const view=require('../js/akatsuki-contracts-view.js');
const spec=require('./fixtures/t2-solitro-stations.json');
const root=path.resolve(__dirname,'../.github/fixtures/t2-solitro');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
const load=name=>import(pathToFileURL(path.join(root,name)).href);
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const NETWORK='11111111-1111-4111-8111-111111111111',CLIENT='22222222-2222-4222-8222-222222222222';
const TOKEN='ta_live_'+CLIENT+'.'+'A'.repeat(43),WRONG='ta_live_'+CLIENT+'.'+'B'.repeat(43);
const SERVER_KEY='sb_secret_fixture_only_never_valid';
const API='https://solitro-fixture.invalid/functions/v1/transit-atlas-client/v1';
const NOW=Date.parse('2026-11-19T16:00:00Z'),REVISION=4;
const iso=ms=>new Date(ms).toISOString();

test('T2 exact provider snapshots and narrow contract evidence',async()=>{
  assert.equal(manifest.repository,spec.provider_repository);
  assert.equal(manifest.commit,spec.provider_commit);
  for(const file of manifest.files){
    const bytes=fs.readFileSync(path.join(root,file.path));
    const blob=crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
    assert.equal(bytes.length,file.bytes,file.path);assert.equal(blob,file.gitBlobSha,file.path);
  }
  const {API_VERSION}=await load('api-handler.mjs');
  assert.equal(spec.api_version,API_VERSION);
  assert.deepEqual(spec.operations,['stations.read']);assert.deepEqual(spec.auth_modes,['scoped-server-credential']);
  assert.equal(spec.route.service_scope,'stations:read');assert.equal(spec.route.path,new URL(API+'/stations').pathname);
  assert.equal(spec.contract_status,'repository-only-not-deployed');assert.equal(spec.registry_approval,'metadata-only');
  assert(!JSON.stringify(spec).includes(TOKEN));assert(!JSON.stringify(spec).includes(SERVER_KEY));
});

test('T2 direct Solitro station pilot: compatibility is not access; independent scoped resolver, exact revision, denial and no fallback',async()=>{
  const [{createApiHandler},{createSupabaseRepository},{Engine},{createTransitClient}]=await Promise.all([
    load('api-handler.mjs'),load('supabase-adapter.mjs'),load('transit-engine.mjs'),load('server-consumer.mjs')]);
  // A real implementation contract can be described in Akatsuki before any
  // production publication. This row is a test-only representation of the
  // isolated registry SQL publication; it is NOT a deployed service record.
  const raw=JSON.stringify(spec),version={service_key:'solitro',contract_key:'solitro-stations-v1',version:'1.0.0',lifecycle:'published',
    specification_text:raw,specification_sha256:hash(raw)};
  const dep={app_key:'solitro-pilot',service_key:'solitro',contract_key:'solitro-stations-v1',min_version:'1.0.0',max_version:'2.0.0',
    required_operations:['stations.read'],optional_operations:[],auth_mode:'scoped-server-credential',importance:'required',offline_fallback:false,active:true,revision:0};
  const app={app_key:'solitro-pilot',name:'Isolated server consumer',lifecycle:'proposed'},service={service_key:'solitro',lifecycle:'proposed'};
  const snapshot=view.createDependencySnapshot([dep],[version],true,[app],service);
  assert.equal(snapshot.rows()[0].status,'compatible');assert.equal(snapshot.rows()[0].candidate,'1.0.0');
  assert.equal(snapshot.impact('solitro-stations-v1@1.0.0')[0].status,'compatible');
  assert.equal(view.createDependencySnapshot([dep],[],false,[app],service).rows()[0].status,'unknown');
  const wrongMode={...dep,auth_mode:'user-jwt'};
  assert.equal(view.createDependencySnapshot([wrongMode],[version],true,[app],service).rows()[0].status,'incompatible');
  const network=Engine.fresh();assert(network.stations.length>0);
  const station=network.stations[0],stationQuery=station.id;
  let granted=false,revoked=false,publishedRevision=REVISION,expires=NOW+86400000,unavailable=false;
  const resolverCalls=[],httpCalls=[];
  const rejection=(status,code,message)=>Response.json({error:{status,code,message}});
  const repository=createSupabaseRepository({url:'https://resolver-fixture.invalid',serviceRoleKey:SERVER_KEY,
    fetchImpl:async(url,options)=>{
      assert.equal(url,'https://resolver-fixture.invalid/rest/v1/rpc/ta_resolve_api_client');
      assert.equal(options.method,'POST');assert.equal(options.headers.get('apikey'),SERVER_KEY);
      assert.equal(options.headers.get('authorization'),null,'modern server key must stay in apikey');
      const args=JSON.parse(options.body);resolverCalls.push(args);
      assert.deepEqual(Object.keys(args).sort(),['p_client_id','p_network_id','p_revision','p_scope','p_token_hash']);
      assert(!options.body.includes(TOKEN));assert(!options.body.includes(SERVER_KEY));
      if(unavailable)throw Error('synthetic transport outage');
      if(args.p_client_id!==CLIENT||args.p_token_hash!==hash(TOKEN)||revoked||!granted)return rejection(403,'FORBIDDEN','Credential unavailable');
      if(args.p_network_id!==NETWORK||args.p_scope!=='stations:read')return rejection(403,'FORBIDDEN','Scope or network denied');
      if(args.p_revision!==publishedRevision)return rejection(409,'DATASET_REVISION_MISMATCH','Review the published revision');
      return Response.json({networkId:NETWORK,revision:publishedRevision,contentSha256:hash(JSON.stringify(network)),
        networkName:'Synthetic API test network',publishedAt:iso(NOW-3600000),expiresAt:iso(expires),network,
        rateLimit:{limit:60,remaining:59,resetAt:iso(NOW+60000)}});
    }});
  const handler=createApiHandler({repository,mode:'client',basePath:'/transit-atlas-client/v1',now:()=>NOW});
  const makeClient=(token=TOKEN,revision=REVISION,net=NETWORK)=>createTransitClient({baseUrl:API,token,revision,networkId:net,now:()=>NOW,
    fetch:async(url,options)=>{
      const parsed=new URL(url);assert.equal(parsed.origin,'https://solitro-fixture.invalid');
      assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');assert.equal(options.cache,'no-store');
      assert(!parsed.href.includes(token));httpCalls.push({path:parsed.pathname,method:options.method});
      return handler(new Request(url,options));
    }});
  const client=makeClient();
  const health=await handler(new Request(API+'/health'));assert.equal(health.status,200);
  const info=await health.json();assert.equal(info.backendChecked,false);assert.equal(info.networkIncluded,false);assert(!Object.hasOwn(info,'result'));
  assert.equal(resolverCalls.length,0,'metadata-only health is not a backend health observation');
  const unauth=await handler(new Request(API+'/stations?networkId='+NETWORK+'&revision=4'));assert.equal(unauth.status,401);
  const browser=await handler(new Request(API+'/stations?networkId='+NETWORK+'&revision=4',{headers:{Authorization:'Bearer '+TOKEN,Origin:'https://browser-fixture.invalid'}}));
  assert.equal(browser.status,403);assert.equal((await browser.json()).error.code,'BROWSER_CREDENTIAL_FORBIDDEN');
  assert.equal(resolverCalls.length,0);
  // Registry compatibility and a reviewed/approved metadata declaration must
  // not authorize this independent service. The actual SQL workflow is tested
  // in contract-registry-t2.sql; no registry flag enters the resolver at all.
  await assert.rejects(client.stations(stationQuery),e=>e.code==='FORBIDDEN'&&e.status===403);
  assert.equal(resolverCalls.at(-1).p_scope,'stations:read');
  granted=true; // separate synthetic service-owner credential decision
  const result=await client.stations(stationQuery);
  assert.equal(result.apiVersion,'1.0');assert.equal(result.snapshot.networkId,NETWORK);assert.equal(result.snapshot.revision,REVISION);
  assert.equal(result.snapshot.contentSha256,hash(JSON.stringify(network)));assert(result.result.some(s=>s.id===station.id));
  assert.deepEqual(result.result,network.stations.filter(s=>[s.id,s.name,s.ja].some(v=>typeof v==='string'&&v.toLowerCase().includes(stationQuery.toLowerCase()))));
  assert.equal(result.inputFreshness.independentlyVerified,false);
  assert(!JSON.stringify(result).includes(TOKEN));assert(!JSON.stringify(result).includes(SERVER_KEY));
  await assert.rejects(client.network(),e=>e.code==='FORBIDDEN'&&e.status===403);
  await assert.rejects(makeClient(WRONG).stations(stationQuery),e=>e.code==='FORBIDDEN');
  await assert.rejects(makeClient(TOKEN,REVISION,'33333333-3333-4333-8333-333333333333').stations(stationQuery),e=>e.code==='FORBIDDEN');
  publishedRevision=REVISION+1;
  await assert.rejects(client.stations(stationQuery),e=>e.code==='DATASET_REVISION_MISMATCH'&&e.status===409);
  const next=makeClient(TOKEN,REVISION+1);
  assert.equal((await next.stations(stationQuery)).snapshot.revision,REVISION+1);
  expires=NOW-1;
  await assert.rejects(next.stations(stationQuery),e=>e.code==='DATASET_STALE'&&e.status===409);
  expires=NOW+86400000;revoked=true;
  await assert.rejects(next.stations(stationQuery),e=>e.code==='FORBIDDEN');
  revoked=false;unavailable=true;
  await assert.rejects(next.stations(stationQuery),e=>e.code==='BACKEND_UNAVAILABLE'&&e.status===503);
  assert(httpCalls.every(c=>c.method==='GET'&&['/stations','/network'].some(s=>c.path.endsWith(s))));
  assert.equal(snapshot.rows()[0].status,'compatible','metadata compatibility remains distinct from service availability');
  console.log('PASS T2: pinned Solitro implementation and server consumer; direct read, independent credential/scope, revision and expiry pin, browser rejection, revocation, outage and no fallback');
});
