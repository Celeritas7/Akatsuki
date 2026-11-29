const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const today=require('../js/akatsuki-today.js');
const owner='account-a', now=new Date(2026,10,29,12);
const row=(id,status)=>({id,status,user_id:owner,display_title:'Task '+id,source_app:'cost',next_show_at:'2026-11-29T13:00:00Z'});
function client(data,extra={}) {
  const calls=[];
  return {calls,from(table){
    const res=table==='akatsuki_task_status'?{data,count:data.length,...extra.active}:{data:null,count:3,...extra.done};
    const q={then(resolve,reject){return Promise.resolve(res).then(resolve,reject)}};
    for(const method of ['select','eq','in','order','limit','gte','lt'])q[method]=(...args)=>{calls.push([table,method,...args]);return q};
    return q;
  }};
}
test('real status categories remain distinct; completion is occurrence count',async()=>{
  const data=['pending','scheduled','snoozed','waiting_for_conditions','waiting_for_arrival','paused'].map((s,i)=>row(String(i),s));
  const c=client(data), result=await today.load(c,owner,now);
  assert.equal(result.completed,3);assert.deepEqual(result.groups.map(g=>g.count),[1,1,1,1,1,1]);
  assert.equal(result.groups[0].items[0].source,'cost');
  assert.equal(c.calls.filter(x=>x[1]==='eq'&&x[2]==='user_id'&&x[3]===owner).length,2);
  assert(c.calls.some(x=>x[1]==='gte'&&x[2]==='done_at'&&x[3]===today.dayBounds(now)[0]));
  assert(c.calls.some(x=>x[1]==='lt'&&x[2]==='done_at'&&x[3]===today.dayBounds(now)[1]));
});
test('empty results are verified; missing counts, errors and truncated reads fail closed',async()=>{
  assert.equal((await today.load(client([]),owner,now)).groups[0].count,0);
  await assert.rejects(today.load(client([],{active:{error:{message:'offline'}}}),owner),/unavailable/);
  await assert.rejects(today.load(client([],{active:{count:null}}),owner),/unavailable/);
  await assert.rejects(today.load(client([row('1','pending')],{active:{count:501}}),owner),/unavailable/);
  await assert.rejects(today.load(client([],{done:{error:{message:'denied'}}}),owner),/unavailable/);
  await assert.rejects(today.load(client([]),null),/Sign in/);
});
test('cross-account and duplicate records rejected; foreign snapshot never rendered',async()=>{
  await assert.rejects(today.load(client([{...row('1','pending'),user_id:'account-b'}]),owner),/verified/);
  await assert.rejects(today.load(client([row('1','pending'),row('1','scheduled')]),owner),/verified/);
  assert.equal(today.visible({owner},'account-b'),null);
  assert.equal(today.visible({owner},null),null);
  assert.deepEqual(today.visible({owner},owner),{owner});
});
test('display is bounded without silently losing counts',()=>{
  const groups=today.summarize(Array.from({length:7},(_,i)=>row(String(i),'pending')),0,now).groups;
  assert.equal(groups[0].count,7);assert.equal(groups[0].items.length,5);assert.equal(groups[0].more,true);
});
const html=fs.readFileSync('index.html','utf8');
const script=html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
test('app logic parses and navigation preserves all existing sections',()=>{
  new vm.Script(script);
  assert.match(script,/view: 'today'/);
  assert.match(html,/aria-label="Daily sections"/);
  assert.match(html,/id="contracts-registry"/);
  for(const v of ['Channel','Board','Standing','Hub','Today','Reminders','Contracts'])assert(html.includes(v));
  const bottom=html.match(/<nav aria-label="Sections"[\s\S]*?<\/nav>/)[0];
  assert.equal((bottom.match(/class="aka-bottom-btn"/g)||[]).length,5);
  assert.match(script,/composeClaim: S.compose && isDaily/);
  assert.match(script,/goContracts:\(\)=>this\.selectView\('contracts'\)/);
  assert.match(script,/if\(view==='contracts'\) this\.loadContracts\(\)/);
  assert.match(fs.readFileSync('sw.js','utf8'),/akatsuki-today\.js/);
});
test('component drops late responses after account replacement',async()=>{
  let finish;
  const window={AkatsukiToday:{load:()=>new Promise(r=>{finish=r}),visible:today.visible}};
  const ctx={DCLogic:class{setState(p,cb){this.state={...this.state,...p};if(cb)cb()}},window,navigator:{onLine:true},clearTimeout,setTimeout};
  const Component=new vm.Script(script+'\nComponent').runInNewContext(ctx);
  const app=new Component();app.sb={};app.state.session={user:{id:owner}};app._todayOwner=owner;
  const pending=app.loadToday();app.state.session={user:{id:'account-b'}};app.resetToday(null);finish({owner,completed:99});await pending;
  assert.equal(app.state.today,null);
});
