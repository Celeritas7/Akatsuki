// Synthetic, read-only data-contract tests. These do not claim hosted acceptance.
const test=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const reminders=require('../js/akatsuki-reminders.js');

const OWNER='owner-a',OTHER='owner-b';
const NOW=new Date(2026,11,7,12,0,0);
const at=(day,hour=12)=>new Date(2026,11,day,hour,0,0).toISOString();
const filters=(status='scheduled',changes={})=>({...reminders.defaultFilters(status,NOW),...changes});
const read=(f,options={})=>reminders.load(f.client,OWNER,filters(),{now:NOW,...options});
function task(id,changes={}){
  return {id,user_id:OWNER,source_app:'wf',source_task_id:JSON.stringify(['weekly-board','2026-W50',id]),
    source_url:'https://example.test/weekly-focus/#'+id,display_title:'Reminder '+id,status:'scheduled',
    occurrence_id:'occurrence-'+id,next_show_at:at(8),...changes};
}
function occurrence(t,changes={}){
  return {id:t.occurrence_id,user_id:t.user_id,task_id:t.id,title:t.display_title,body:null,
    category:'general',repeat_days:0,due_at:t.next_show_at,show_at:t.next_show_at,
    state:t.status==='paused'?'paused':'scheduled',...changes};
}
function done(id,t,changes={}){
  return occurrence(t,{id,state:'done',done_at:at(7),task:{id:t.id,user_id:t.user_id,
    source_app:t.source_app,source_task_id:t.source_task_id,source_url:t.source_url},...changes});
}

function field(row,column){return column.split('.').reduce((value,key)=>value?.[key],row);}
const escaped=value=>value.replace(/[\\^$.*+?()[\]{}|]/g,'\\$&');
function likeRegex(pattern){
  // PostgREST maps asterisks to percent signs before PostgreSQL LIKE parsing.
  pattern=pattern.replace(/\*/g,'%');let expression='';
  for(let i=0;i<pattern.length;i++){
    const c=pattern[i];
    if(c==='\\'&&i+1<pattern.length)expression+=escaped(pattern[++i]);
    else expression+=c==='%'?'[\\s\\S]*':c==='_'?'[\\s\\S]':escaped(c);
  }
  return new RegExp('^'+expression+'$','iu');
}
function fixture({tasks=[],occurrences=[],response}={}){
  const tables={akatsuki_task_status:tasks,akatsuki_broadcasts:occurrences},calls=[],writes=[];
  const mutation=(kind)=>{writes.push(kind);throw Error('Unexpected write: '+kind);};
  const client={
    rpc(){return mutation('rpc');},
    from(table){
      assert.ok(Object.hasOwn(tables,table),'Unexpected table '+table);
      const request={table,columns:null,options:null,filters:[],orders:[],limit:null,range:null,signal:null};
      const q={
        select(columns,options){request.columns=columns;request.options=options;return q;},
        eq(column,value){request.filters.push({op:'eq',column,value});return q;},
        in(column,value){request.filters.push({op:'in',column,value});return q;},
        gte(column,value){request.filters.push({op:'gte',column,value});return q;},
        lt(column,value){request.filters.push({op:'lt',column,value});return q;},
        ilike(column,value){request.filters.push({op:'ilike',column,value});return q;},
        filter(column,op,value){request.filters.push({op,column,value});return q;},
        order(column,options={}){request.orders.push({column,ascending:options.ascending!==false});return q;},
        limit(value){request.limit=value;return q;},
        range(from,to){request.range=[from,to];return q;},
        abortSignal(value){request.signal=value;return q;},
        insert(){return mutation('insert');},update(){return mutation('update');},
        delete(){return mutation('delete');},upsert(){return mutation('upsert');},
        then(resolve,reject){
          return Promise.resolve().then(async()=>{
            calls.push(request);
            let rows=tables[table].filter(row=>request.filters.every(({op,column,value})=>{
              const actual=field(row,column);
              if(op==='eq')return actual===value;
              if(op==='in')return value.includes(actual);
              if(op==='gte')return Date.parse(actual)>=Date.parse(value);
              if(op==='lt')return Date.parse(actual)<Date.parse(value);
              if(op==='ilike')return typeof actual==='string'&&likeRegex(value).test(actual);
              if(op==='imatch')return typeof actual==='string'&&new RegExp(value,'iu').test(actual);
              throw Error('Unexpected filter '+op);
            }));
            rows.sort((a,b)=>{
              for(const {column,ascending} of request.orders){
                const av=column.endsWith('_at')?Date.parse(field(a,column)):field(a,column);
                const bv=column.endsWith('_at')?Date.parse(field(b,column)):field(b,column);
                const order=av<bv?-1:av>bv?1:0;if(order)return ascending?order:-order;
              }
              return 0;
            });
            const count=rows.length;
            if(request.range)rows=rows.slice(request.range[0],request.range[1]+1);
            if(request.limit!==null)rows=rows.slice(0,request.limit);
            const result={data:structuredClone(rows),count,error:null};
            return response?await response(request,result,calls.length)||result:result;
          }).then(resolve,reject);
        }
      };return q;
    }
  };
  return {client,calls,writes};
}
function assertReadScope(f,signal){
  assert.deepEqual(f.writes,[]);
  for(const request of f.calls){
    assert.deepEqual(request.options,{count:'exact'});
    assert.ok(request.filters.some(x=>x.op==='eq'&&x.column==='user_id'&&x.value===OWNER));
    if(signal)assert.equal(request.signal,signal);
  }
}

test('filters expose the established statuses and categories with local completed-date defaults',()=>{
  assert.deepEqual(reminders.statuses.map(s=>s.key),['pending','scheduled','snoozed','paused','waiting_for_conditions','waiting_for_arrival','completed']);
  assert.deepEqual(reminders.categories.map(c=>c.key),['general','shopping','cleaning','files','daily','expenses']);
  assert.deepEqual(filters('completed'),{status:'completed',search:'',source:'',category:'',from:'2026-11-08',to:'2026-12-07',page:0});
  assert.equal(reminders.defaultFilters('completed',NOW,true).from,'2026-12-07');
  assert.equal(reminders.defaultFilters('completed',NOW,true).to,'2026-12-07');
  assert.equal(filters().from,'');assert.equal(filters().to,'');
  for(const status of ['paused','waiting_for_conditions','waiting_for_arrival'])assert.equal(reminders.hasDate(status),false);
  for(const status of ['pending','scheduled','snoozed','completed'])assert.equal(reminders.hasDate(status),true);
  assert.equal(reminders.key(filters('paused',{from:'invalid',to:'invalid',search:'  title  ',page:'2'})),
    reminders.key(filters('paused',{search:'title',page:2})));
});

test('completed history uses actual occurrence rows and preserves recurrence and source-task identity',async()=>{
  const t=task('recurring',{source_app:'wf'}),sourceId=t.source_task_id;
  const f=fixture({tasks:[t],occurrences:[occurrence(t),done('done-1',t,{done_at:at(7,9),repeat_days:7,done_by:'akatsuki'}),
    done('done-2',t,{done_at:at(7,10),repeat_days:7,done_by:'cost'}),done('yesterday',t,{done_at:at(6)}),
    done('other-owner',task('foreign',{user_id:OTHER})),done('skipped',t,{state:'skipped'})]});
  const today=reminders.defaultFilters('completed',NOW,true);
  const result=await reminders.load(f.client,OWNER,today,{now:NOW});
  assert.equal(result.owner,OWNER);assert.equal(result.key,reminders.key(today));assert.equal(result.updated,NOW.toISOString());
  assert.equal(result.total,2);assert.deepEqual(result.rows.map(r=>r.id),['done-2','done-1']);
  assert.ok(result.rows.every(r=>r.taskId===t.id&&r.sourceTaskId===sourceId&&r.sourceName==='Weekly Focus'));
  assert.ok(result.rows.every(r=>r.repeatLabel==='Repeats weekly'&&r.when.startsWith('Completed ')));
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].table,'akatsuki_broadcasts');
  assert.match(f.calls[0].columns,/task:akatsuki_tasks!inner\(/);assert.doesNotMatch(f.calls[0].columns,/done_by/);
  assert.ok(f.calls[0].filters.some(x=>x.column==='task.user_id'&&x.value===OWNER));assertReadScope(f);
});

test('completed pagination is bounded, counted and stable even for equal completion timestamps',async()=>{
  const t=task('history'),history=Array.from({length:51},(_,i)=>done('done-'+String(i).padStart(3,'0'),t));
  const f=fixture({occurrences:history}),pages=[];
  for(let page=0;page<3;page++)pages.push(await reminders.load(f.client,OWNER,filters('completed',{page}),{now:NOW}));
  assert.deepEqual(pages.map(p=>p.rows.length),[25,25,1]);assert.ok(pages.every(p=>p.total===51&&p.pageSize===25));
  assert.deepEqual(f.calls.map(r=>r.range),[[0,24],[25,49],[50,74]]);
  assert.ok(f.calls.every(r=>JSON.stringify(r.orders)===JSON.stringify([{column:'done_at',ascending:false},{column:'id',ascending:false}])));
  assert.deepEqual(pages.flatMap(p=>p.rows.map(r=>r.id)),history.map(r=>r.id).reverse());assertReadScope(f);
});

test('completed application, category, title and inclusive local date filters run on the server',async()=>{
  const t=task('matches'),other=task('cost',{source_app:'cost'}),title='Review Budget';
  const f=fixture({occurrences:[done('match',t,{title,category:'expenses',done_at:at(7,23)}),
    done('too-early',t,{title,category:'expenses',done_at:at(6,23)}),done('next-day',t,{title,category:'expenses',done_at:at(8,0)}),
    done('wrong-source',other,{title,category:'expenses'}),done('wrong-category',t,{title,category:'daily'}),
    done('wrong-title',t,{title:'Grocery list',category:'expenses'})]});
  const result=await reminders.load(f.client,OWNER,filters('completed',{source:'wf',category:'expenses',search:' budget ',from:'2026-12-07',to:'2026-12-07'}));
  assert.deepEqual(result.rows.map(r=>r.id),['match']);assert.equal(result.total,1);
  assert.ok(f.calls[0].filters.some(x=>x.column==='task.source_app'&&x.value==='wf'));
  assert.ok(f.calls[0].filters.some(x=>x.column==='category'&&x.value==='expenses'));
  assert.ok(f.calls[0].filters.some(x=>x.op==='gte'&&x.column==='done_at'&&x.value===at(7,0)));
  assert.ok(f.calls[0].filters.some(x=>x.op==='lt'&&x.column==='done_at'&&x.value===at(8,0)));assertReadScope(f);
});

test('active category pagination verifies the whole bounded scope in batches of forty',async()=>{
  const tasks=Array.from({length:81},(_,i)=>task('task-'+String(i).padStart(3,'0'),{next_show_at:at(8+(i%2))}));
  const occurrences=tasks.map((t,i)=>occurrence(t,{category:i%2?'shopping':'general'}));
  const f=fixture({tasks,occurrences}),controller=new AbortController();
  const result=await reminders.load(f.client,OWNER,filters('scheduled',{category:'shopping',page:1}),{signal:controller.signal,now:NOW});
  assert.equal(result.total,40);assert.equal(result.rows.length,15);assert.ok(result.rows.every(r=>r.category==='shopping'));
  assert.equal(f.calls[0].limit,500);assert.equal(f.calls[0].range,null);
  assert.deepEqual(f.calls.slice(1).map(r=>r.filters.find(x=>x.op==='in').value.length),[40,40,1]);
  assert.ok(f.calls.slice(1).every(r=>r.limit===40));assert.equal(f.calls.length,4);
  assert.deepEqual(result.sources,[{key:'wf',label:'Weekly Focus'}]);assertReadScope(f,controller.signal);
});

test('active dates, originating application and title narrow scope before metadata and category filtering',async()=>{
  const tasks=[task('match',{display_title:'Tax payment',next_show_at:at(7,23)}),
    task('too-early',{display_title:'Tax payment',next_show_at:at(6,23)}),task('next-day',{display_title:'Tax payment',next_show_at:at(8,0)}),
    task('wrong-source',{display_title:'Tax payment',source_app:'cost',next_show_at:at(7)}),
    task('wrong-title',{display_title:'Shopping',next_show_at:at(7)})];
  const f=fixture({tasks,occurrences:tasks.map(t=>occurrence(t,{category:'expenses'}))});
  const result=await reminders.load(f.client,OWNER,filters('scheduled',{source:'wf',search:' TAX ',category:'expenses',from:'2026-12-07',to:'2026-12-07'}));
  assert.deepEqual(result.rows.map(r=>r.taskId),['match']);assert.equal(result.total,1);
  assert.deepEqual(f.calls[1].filters.find(x=>x.op==='in').value,['occurrence-match']);
  assert.ok(f.calls[0].filters.some(x=>x.column==='display_title'&&x.op==='ilike'));
  assert.ok(f.calls[0].filters.some(x=>x.column==='next_show_at'&&x.op==='gte'));assertReadScope(f);
});

test('waiting for arrival ignores a previous completed occurrence and never queries its metadata',async()=>{
  const t=task('arrival',{status:'waiting_for_arrival',next_show_at:at(1),occurrence_id:'old-history'});
  const f=fixture({tasks:[t],occurrences:[done('old-history',t,{category:'shopping',body:'old message'})]});
  const result=await reminders.load(f.client,OWNER,filters('waiting_for_arrival',{from:'invalid',to:'invalid'}));
  assert.equal(f.calls.length,1);assert.equal(result.total,1);
  assert.equal(result.rows[0].id,t.id);assert.equal(result.rows[0].category,'general');assert.equal(result.rows[0].body,'');
  assert.match(result.rows[0].when,/No fixed time/);assert.equal(result.rows[0].repeatLabel,'Arrival reminder');
  assert.ok(f.calls[0].filters.every(x=>!['gte','lt'].includes(x.op)));assertReadScope(f);
});

test('paused and condition-waiting views ignore old dates and retain their explicit status',async()=>{
  for(const status of ['paused','waiting_for_conditions']){
    const t=task(status,{status,next_show_at:at(1)}),f=fixture({tasks:[t],occurrences:[occurrence(t,{category:'cleaning',repeat_days:1})]});
    const result=await reminders.load(f.client,OWNER,filters(status,{from:'2099-01-01',to:'2099-01-02'}));
    assert.equal(result.rows[0].status,status);assert.equal(result.rows[0].categoryName,'Cleaning');
    assert.equal(result.rows[0].repeatLabel,'Repeats daily');
    assert.ok(f.calls[0].filters.every(x=>!['gte','lt'].includes(x.op)));assertReadScope(f);
  }
});

test('Due, Upcoming and Snoozed use current occurrence times and preserve body text without HTML rendering',async()=>{
  for(const [status,label] of [['pending','Due since'],['scheduled','Scheduled for'],['snoozed','Snoozed until']]){
    const t=task(status,{status}),body='<img src=x onerror=alert(1)>',f=fixture({tasks:[t],occurrences:[occurrence(t,{body,repeat_days:3})]});
    const result=await reminders.load(f.client,OWNER,filters(status));
    assert.ok(result.rows[0].when.startsWith(label));assert.equal(result.rows[0].body,body);
    assert.equal(result.rows[0].id,t.occurrence_id);assert.equal(result.rows[0].taskId,t.id);
    assert.equal(result.rows[0].repeatLabel,'Repeats every 3 days');assertReadScope(f);
  }
});

test('literal search handles percent, underscore, slash, asterisk and regex punctuation without wildcard expansion',async()=>{
  for(const search of ['50%','task_name','folder\\item','a*b','[a](b).*+?^$|{2}']){
    const a=task('literal',{display_title:'Prefix '+search+' suffix'}),b=task('broad',{display_title:'Prefix 50 taskXname folderitem axb aaab suffix'});
    const f=fixture({tasks:[a,b],occurrences:[occurrence(a),occurrence(b),done('completed-literal',a),done('completed-broad',b)]});
    const active=await reminders.load(f.client,OWNER,filters('scheduled',{search}));
    const completed=await reminders.load(f.client,OWNER,filters('completed',{search}));
    assert.deepEqual(active.rows.map(r=>r.taskId),['literal'],search);
    assert.deepEqual(completed.rows.map(r=>r.id),['completed-literal'],search);assertReadScope(f);
  }
});

test('readable application names preserve unknown raw labels, including prototype-like names',async()=>{
  assert.equal(reminders.appName('wf'),'Weekly Focus');assert.equal(reminders.appName('unknown-source'),'unknown-source');
  assert.equal(reminders.appName('rm'),'Roadmap Advanced');
  for(const source of ['constructor','toString','__proto__'])assert.equal(reminders.appName(source),source);
  const tasks=['wf','unknown-source','constructor'].map((source,i)=>task('source-'+i,{source_app:source}));
  const f=fixture({tasks,occurrences:tasks.map(t=>occurrence(t))}),result=await read(f);
  assert.deepEqual(new Set(result.rows.map(r=>r.sourceName)),new Set(['Weekly Focus','unknown-source','constructor']));
  assert.equal(result.sources.length,3);assertReadScope(f);
});

test('source links only expose http(s) URLs without credentials and preserve source-task keys',async()=>{
  const urls=['javascript:alert(1)','https://user:secret@example.test/path','https://example.test/\\path','/relative',
    'data:text/html,test','https://example.test/path name','https://example.test/path?q=a%20b#target','http://example.test/'];
  const tasks=urls.map((source_url,i)=>task('url-'+i,{source_url}));
  const f=fixture({tasks,occurrences:tasks.map(t=>occurrence(t))}),result=await read(f);
  const byTask=new Map(result.rows.map(r=>[r.taskId,r]));
  for(let i=0;i<6;i++)assert.equal(byTask.get('url-'+i).sourceUrl,'');
  assert.equal(byTask.get('url-6').sourceUrl,urls[6]);assert.equal(byTask.get('url-7').sourceUrl,urls[7]);
  for(const t of tasks)assert.equal(byTask.get(t.id).sourceTaskId,t.source_task_id);assertReadScope(f);
});

test('invalid identity or filters fail before issuing any read',async()=>{
  const f=fixture();
  for(const owner of ['',null,undefined])await assert.rejects(reminders.load(f.client,owner,filters()),/Sign in/);
  for(const change of [{status:'cancelled'},{category:'not-a-category'},{search:'x'.repeat(121)},{source:'x'.repeat(121)},
    {page:-1},{page:0.5},{page:Number.MAX_SAFE_INTEGER},{from:'2026-02-30'},{to:'2026-13-01'},
    {from:'2026-12-08',to:'2026-12-07'}])await assert.rejects(reminders.load(f.client,OWNER,filters('scheduled',change)));
  assert.equal(f.calls.length,0);assertReadScope(f);
});

test('active overflow and truncated counts never produce partial totals or metadata fan-out',async()=>{
  const tasks=Array.from({length:501},(_,i)=>task('large-'+i)),f=fixture({tasks});
  await assert.rejects(read(f),/More than 500.*Narrow/);assert.equal(f.calls.length,1);
  const t=task('one'),truncated=fixture({tasks:[t],response:(q,result)=>({...result,count:2})});
  await assert.rejects(read(truncated),/could not be verified/);assert.equal(truncated.calls.length,1);assertReadScope(f);assertReadScope(truncated);
});

test('malformed, duplicate or foreign active status responses fail closed before metadata lookup',async()=>{
  const t=task('valid');
  const corruptions=[result=>{result.count=null;},result=>{result.data=null;},
    result=>{result.data[0].user_id=OTHER;},result=>{result.data[0].source_task_id='';},
    result=>{result.data[0].status='paused';},result=>{result.data[0].occurrence_id=null;},
    result=>{result.data[0].next_show_at='invalid';},result=>{result.data.push({...result.data[0]});result.count=2;}];
  for(const corrupt of corruptions){
    const f=fixture({tasks:[t],response:(q,result)=>{corrupt(result);}});
    await assert.rejects(read(f),/could not be verified/);assert.equal(f.calls.length,1);assertReadScope(f);
  }
});

test('active metadata must preserve the owner, task, current title, state and current show time',async()=>{
  const t=task('linked');
  const changes=[{user_id:OTHER},{task_id:'another-task'},{id:'unrequested'},
    {title:'Changed elsewhere'},{state:'done'},{show_at:at(9)},{due_at:null},{category:'unknown'},{repeat_days:null}];
  for(const change of changes){
    const f=fixture({tasks:[t],occurrences:[occurrence(t)],response:(q,result)=>{
      if(q.table==='akatsuki_broadcasts')Object.assign(result.data[0],change);
    }});
    await assert.rejects(read(f),/could not be verified|changed while loading/);assertReadScope(f);
  }
  const missing=fixture({tasks:[t]});await assert.rejects(read(missing),/changed while loading/);assertReadScope(missing);
  const duplicate=fixture({tasks:[t],occurrences:[occurrence(t)],response:(q,result)=>{
    if(q.table==='akatsuki_broadcasts'){result.data.push({...result.data[0]});result.count=2;}
  }});
  await assert.rejects(read(duplicate),/could not be verified/);assertReadScope(duplicate);
});

test('completed rows require verified count, owner, embedded owner and matching source-task identity',async()=>{
  const t=task('completed');
  const corruptions=[r=>{r.count=null;},r=>{r.count=2;},r=>{r.data[0].user_id=OTHER;},
    r=>{r.data[0].task.user_id=OTHER;},r=>{r.data[0].task.id='wrong';},r=>{r.data[0].task=null;},
    r=>{r.data[0].task=[r.data[0].task];},r=>{r.data[0].task.source_app='';},r=>{r.data[0].state='scheduled';},
    r=>{r.data[0].done_at=null;},r=>{r.data.push({...r.data[0]});r.count=2;}];
  for(const corrupt of corruptions){
    const f=fixture({occurrences:[done('closed',t)],response:(q,result)=>{corrupt(result);}});
    await assert.rejects(reminders.load(f.client,OWNER,filters('completed')),/could not be verified/);assertReadScope(f);
  }
});

test('cancelled reads cannot issue metadata requests after a retired status response',async()=>{
  const t=task('cancelled'),controller=new AbortController();
  const f=fixture({tasks:[t],occurrences:[occurrence(t)],response:()=>{controller.abort();}});
  await assert.rejects(read(f,{signal:controller.signal}),/cancelled/);assert.equal(f.calls.length,1);assertReadScope(f,controller.signal);
  const already=new AbortController();already.abort();const empty=fixture();
  await assert.rejects(read(empty,{signal:already.signal}),/cancelled/);assert.equal(empty.calls.length,0);
});

test('cancelled metadata responses stop subsequent batches even when transport ignored cancellation',async()=>{
  const tasks=Array.from({length:81},(_,i)=>task('cancel-batch-'+i)),controller=new AbortController();
  const f=fixture({tasks,occurrences:tasks.map(t=>occurrence(t)),response:(q,result,number)=>{if(number===2)controller.abort();}});
  await assert.rejects(read(f,{signal:controller.signal}),/cancelled/);assert.equal(f.calls.length,2);assertReadScope(f,controller.signal);
});

test('database errors stay errors, and out-of-range history pages provide a specific recoverable code',async()=>{
  const f=fixture({response:()=>({data:null,count:null,error:{message:'database unavailable'}})});
  await assert.rejects(read(f),/unavailable/);assertReadScope(f);
  const history=fixture({response:()=>({data:null,count:null,status:416,error:{code:'PGRST103',message:'Requested range not satisfiable'}})});
  await assert.rejects(reminders.load(history.client,OWNER,filters('completed',{page:2})),error=>error.code==='REMINDER_PAGE_OUT_OF_RANGE');
  assert.equal(history.calls.length,1);assertReadScope(history);
});

test('verified empty views and valid pages beyond a reduced count remain empty without writes',async()=>{
  for(const status of ['scheduled','completed','waiting_for_arrival']){
    const f=fixture(),result=await reminders.load(f.client,OWNER,filters(status));
    assert.equal(result.total,0);assert.deepEqual(result.rows,[]);assert.equal(f.calls.length,1);assertReadScope(f);
  }
  const t=task('remaining'),f=fixture({occurrences:[done('remaining',t)]});
  const result=await reminders.load(f.client,OWNER,filters('completed',{page:1}));
  assert.equal(result.total,1);assert.equal(result.page,1);assert.deepEqual(result.rows,[]);assertReadScope(f);
});

test('date bounds use local calendar midnights across daylight-saving transitions',()=>{
  const script=`const reminders=require(${JSON.stringify(require.resolve('../js/akatsuki-reminders.js'))});
    const bounds=[];const q={select(){return this},eq(){return this},gte(k,v){bounds.push(v);return this},lt(k,v){bounds.push(v);return this},
      order(){return this},range(){return this},then(ok){ok({data:[],count:0,error:null})}};
    reminders.load({from(){return q}},'owner',{status:'completed',from:'2026-03-08',to:'2026-03-08'})
      .then(()=>process.stdout.write(JSON.stringify(bounds))).catch(e=>{console.error(e);process.exitCode=1});`;
  const child=spawnSync(process.execPath,['-e',script],{env:{...process.env,TZ:'America/New_York'},encoding:'utf8'});
  assert.equal(child.status,0,child.stderr);
  assert.deepEqual(JSON.parse(child.stdout),['2026-03-08T05:00:00.000Z','2026-03-09T04:00:00.000Z']);
});
