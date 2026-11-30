// Historical Review 4 defect reproduction, NOT security acceptance.
 // Actual pinned source launch/editor/auth excerpts; native rendering, Auth,
 // transport and authorization are synthetic. Never connect to a live project.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {stripTypeScriptTypes}=require('node:module');
const backend=require('./source-app-integration-fixture.cjs');
const Tasks=require('../js/akatsuki-tasks.js');
const t1=require('./fixtures/t1-source-entrypoints.json'),t3=require('./fixtures/t3-source-entrypoints.json');
const e=require('./fixtures/review-4-source-lifecycle.json');
const scripts=['js/akatsuki-broadcast-panel.js','js/akatsuki-broadcast.js'].map(p=>fs.readFileSync(p,'utf8'));
const A='review-owner-a',B='review-owner-b';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(predicate,label){
  for(let i=0;i<200;i++){const x=predicate();if(x)return x;await sleep(20);}
  assert.fail('Timed out: '+label);
}
const root=(w,name)=>w.document.querySelector('[data-akatsuki-broadcast'+(name==='panel'?'-panel':'')+']')?.shadowRoot;
const button=(r,name)=>[...(r?.querySelectorAll('button')||[])].find(b=>b.textContent===name);

test('Review 4 pinned historical source wrappers: reproduce stale feed and cross-owner editor intent; not rollout acceptance',async()=>{
  const {Window}=await import('happy-dom');
  const rmCode=stripTypeScriptTypes(t3.roadmap.source.replace(/^import .*$/gm,'').replace(/^export /gm,''));
  for(const app of ['chatak','cost','wf','rm']){
    const w=new Window({url:'https://review-'+app+'.test/'}),f=backend();
    const feeds=[],panels=[],authListeners=new Set(),requests=[],errors=[];
    let owner=A,feedReads=0,initial=deferred(),pending=false;
    const session=()=>owner?{user:{id:owner},access_token:'synthetic-'+owner}:null;
    const switchOwner=(id,event=id?'SIGNED_IN':'SIGNED_OUT')=>{
      owner=id;for(const cb of [...authListeners])cb(event,session());
    };
    const client={
      auth:{getSession:async()=>({data:{session:session()},error:null}),onAuthStateChange:cb=>{authListeners.add(cb);return {data:{subscription:{unsubscribe(){authListeners.delete(cb);}}}}}},
      from(table){return f.client(owner,app).from(table);},
      async rpc(name,args={}){
        const captured=owner;requests.push({owner:captured,name,args:structuredClone(args)});
        if(name==='akatsuki_broadcast_feed'&&++feedReads===1){
          const result=await f.client(captured,app).rpc(name,args);pending=true;
          await initial.promise;return result;
        }
        return f.client(captured,app).rpc(name,args);
      }
    };
    w.Date=class extends Date{constructor(...args){super(...(args.length?args:[f.now]));}static now(){return f.now;}};
    for(const script of scripts)w.eval(script);
    const realFeed=w.AkatsukiBroadcast,realPanel=w.AkatsukiBroadcastPanel;
    w.AkatsukiBroadcast=(...args)=>{const h=realFeed(...args);feeds.push(h);return h;};
    w.AkatsukiBroadcastPanel=(...args)=>{const h=realPanel(...args);panels.push(h);return h;};
    try{
      const aOccurrence=await Tasks(f.client(A,'seed'),app).schedule({sourceTaskId:'review-existing',title:'Owner A private due '+app,type:'check',category:'general',dueAt:new Date(f.now-1000).toISOString(),requestId:'review-seed-'+app});
      let open,transition;
      if(app==='chatak'){
        const component={_session:session(),_api:{db:client,signOut:async()=>switchOwner(null)},state:{},setState(p){Object.assign(this.state,p);}};
        const entry=w.eval('(function(p,L,S){return ({'+t1.chatak.source+'});})');
        const logout=w.eval('({'+e.chatakLogout.source+'})').signOutLive;
        w.eval('(function(db){'+e.chatakFeed.source+'})')(client);
        open=()=>entry.call(component,{id:'review-source',name:'Owner A draft'},{status:'ready'},component.state).remindProduct();
        transition=async()=>{await logout.call(component);assert.equal(component._session,null);switchOwner(B);component._session=session();};
      }else if(app==='cost'){
        const ref={current:null};let state=session();
        w.eval('(function(supabase){'+e.costFeed.source+'})')(client);
        w.eval('(function(supabase,alive,SIGNED_IN_AT,setSession,setReady){'+e.costAuth.source+'})')(client,true,'review-signin',s=>{state=s;},()=>{});
        const handler=w.eval('(function(supabase,taskPanel,setToast){'+t1.cost.source+';return openTaskReminder;})')(client,ref,m=>errors.push(m));
        open=()=>handler({id:'review-source',name:'Owner A draft',frequency:'monthly'});
        transition=async()=>{switchOwner(B);assert.equal(state.user.id,B);};
      }else if(app==='wf'){
        const code='(function(sb,session,cloud,activeSubs,subs,toast){var lastUid=session.user.id,ENTER=false;const resetBoardState=()=>{},renderAll=()=>{},renderAuthUI=()=>{},updateCloudStatus=()=>{},$=()=>null,syncReady=()=>false;'+e.wfEditor.source+'\n'+e.wfFeed.source+'\n'+e.wfAuth.source+'\nstartBroadcast();return openSubReminder;})';
        const handler=w.eval(code)(client,session(),{board:'review-board'},rows=>rows,()=>[{id:'review-source',t:'Owner A draft'}],m=>errors.push(m));
        open=()=>handler('review-item','review-source');
        transition=async()=>switchOwner(B);
      }else{
        const api=w.eval('(function(supabase,hubAddrOf,MIRROR_TAG){'+rmCode+'\nreturn {openTaskReminder,startTaskBroadcasts};})')(client,()=>null,'wf');
        api.startTaskBroadcasts();
        open=()=>api.openTaskReminder({id:'review-source',title:'Owner A draft',tags:[]});
        transition=async()=>switchOwner(B);
      }
      await until(()=>pending,'initial owner A feed captured '+app);
      await open();
      const oldRoot=root(w,'panel'),oldSave=await until(()=>button(oldRoot,'Add task'),'source editor '+app);
      assert.match(oldRoot.querySelector('input[placeholder="What needs doing"]').value,/Owner A draft/,app+' source draft input');
      assert.equal(f.occurrences.length,1);
      await transition();
      assert.equal(owner,B);
      // The actual pinned WF auth callback unmounts the editor; the other
      // three tested source lifecycles do not fence this retained editor.
      if(app==='wf'){
        assert.equal(root(w,'panel'),undefined,'WF explicit owner-change editor teardown');
        oldSave.click();await sleep(30);assert.equal(f.occurrences.length,1);
      }else{
        assert(oldSave.isConnected,'historical retained editor '+app);
        oldSave.click();
        await until(()=>f.occurrences.length===2,'synthetic wrong-context save '+app);
        const save=requests.find(x=>x.name==='akatsuki_app_task_save');
        assert.equal(save.owner,B);assert.match(save.args.p_title,/Owner A draft/);
        assert.equal(f.occurrences[1].user_id,B);
        // This is an intent/owner-context defect. The synthetic server still
        // writes only the authenticated owner's records, never owner A's row.
        assert.equal(f.occurrences[0].user_id,A);
      }
      initial.resolve();
      const oldAlarm=await until(()=>{const rr=root(w,'feed');return rr?.textContent.includes('Owner A private due '+app)?rr:null;},'historical late A alarm under B '+app);
      assert.equal(owner,B);
      button(oldAlarm,'Done').click();
      await until(()=>oldAlarm.textContent.includes('Occurrence not available to owner'),'synthetic owner denial '+app);
      const action=requests.find(x=>x.name==='akatsuki_broadcast_done');
      assert.equal(action.owner,B);assert.equal(action.args.p_id,aOccurrence);
      assert.equal(f.occurrences.find(o=>o.id===aOccurrence).state,'scheduled');
      assert.deepEqual(errors,[]);
      console.log('REPRO Review 4 '+app+': previous-owner feed visible after switch; stale Done dispatched under B but owner fixture denies; '+(app==='wf'?'editor teardown passes':'retained editor saves old intent to new owner in fixture'));
    }finally{
      initial.resolve();
      for(const h of feeds)h.stop();
      for(const p of panels)p.unmount();
      await w.happyDOM.abort();
    }
  }
  console.log('PASS Review 4 historical diagnostic: four pinned source lifecycle findings reproduced; this does not certify corrected wrappers or live authorization');
});
