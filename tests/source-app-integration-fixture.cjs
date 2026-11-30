// Synthetic reminder backend for T1/T3/T4 only. Not a database or Auth emulator.
function backend(startTime=Date.now()){
  let seq=0,now=startTime,loseNext=false,failRead=false;
  const tasks=[],occurrences=[],requests=new Map(),events=[],calls=[];
  const native=Object.freeze({priceAlert:Object.freeze({enabled:true,threshold:2000}),recurringTemplate:Object.freeze({frequency:'monthly',day_value:7,amount:4000}),expenseCount:2,purchaseCount:1});
  const iso=ms=>new Date(ms).toISOString();
  const fail=message=>({data:null,error:{message}});
  const ok=data=>({data:structuredClone(data),error:null});
  const active=o=>['scheduled','paused'].includes(o.state);
  const rowsFor=(owner,table)=>{
    if(table==='akatsuki_task_status')return tasks.filter(t=>t.user_id===owner).map(t=>{
      const own=occurrences.filter(o=>o.user_id===owner&&o.task_id===t.id);
      const current=own.find(active)||own.at(-1),last=own.filter(o=>!active(o)).at(-1);
      return {...t,display_title:current?.title||t.title,occurrence_id:current?.id??null,status:!current?'registered':current.state==='scheduled'?(Date.parse(current.snoozed_until)>now?'snoozed':Date.parse(current.show_at)<=now?'pending':'scheduled'):current.state,
        next_show_at:current?.show_at??null,last_result:last?.state??null};
    });
    if(table==='akatsuki_broadcasts')return occurrences.filter(o=>o.user_id===owner);
    if(['akatsuki_task_conditions','akatsuki_places','akatsuki_areas'].includes(table))return [];
    throw Error('Unexpected read '+table);
  };
  function client(owner,device){
    return {
      from(table){
        const filters=[],matches=()=>rowsFor(owner,table).filter(r=>filters.every(f=>f(r)));
        const q={select(){return q},eq(k,v){filters.push(r=>r[k]===v);return q},in(k,v){filters.push(r=>v.includes(r[k]));return q},
          is(k,v){filters.push(r=>r[k]===v);return q},not(){return q},order(){return q},limit(){return q},
          async maybeSingle(){calls.push({owner,device,table,mode:'single'});if(failRead&&table==='akatsuki_task_status')return fail('Fixture read failed');
            const rows=matches();return rows.length>1?fail('Non-unique result'):ok(rows[0]||null);},
          then(resolve,reject){calls.push({owner,device,table,mode:'list'});return Promise.resolve(ok(matches())).then(resolve,reject);}
        };return q;
      },
      async rpc(name,args={}){
        calls.push({owner,device,name,args:structuredClone(args)});
        if(name==='akatsuki_app_task_save'){
          const key=owner+'|'+args.p_source_app+'|'+args.p_source_task_id;
          const retryKey=owner+'|'+args.p_request_id;
          const found=tasks.find(t=>t.key===key);
          const retry=requests.get(retryKey);
          if(retry)return retry.key===key?ok(retry.id):fail('Request belongs to another task');
          const existing=found&&occurrences.find(o=>o.task_id===found.id&&active(o));
          if((existing?.id??null)!==args.p_expected_id)return fail('This task changed in another app. Reopen it before saving.');
          if(!['chatak','cost','wf','rm'].includes(args.p_source_app)||!args.p_source_task_id||!args.p_request_id||args.p_repeat_days!==0)return fail('Unexpected fixture task');
          const task=found||{key,id:'task-'+(++seq),user_id:owner,source_app:args.p_source_app,source_task_id:args.p_source_task_id};
          if(!found)tasks.push(task);
          Object.assign(task,{title:args.p_title,task_type:args.p_task_type,source_url:args.p_source_url});
          const row=existing||{id:'occurrence-'+(++seq),task_id:task.id,user_id:owner};
          if(!existing)occurrences.push(row);
          Object.assign(row,{title:args.p_title,body:args.p_body,state:'scheduled',category:args.p_category,due_at:args.p_due_at,show_at:args.p_due_at,repeat_days:args.p_repeat_days,timezone:args.p_timezone});
          requests.set(retryKey,{key,id:row.id});
          if(loseNext){loseNext=false;return fail('Fixture acknowledgement lost');}
          return ok(row.id);
        }
        if(name==='akatsuki_broadcast_feed')return ok(occurrences.filter(o=>o.user_id===owner&&o.state==='scheduled'&&Date.parse(o.show_at)<=now+6*3600000));
        const row=occurrences.find(o=>o.user_id===owner&&o.id===args.p_id);
        if(!row)return fail('Occurrence not available to owner');
        if(name==='akatsuki_broadcast_shown'){events.push({name,id:row.id,app:args.p_app});return ok(null);}
        if(name==='akatsuki_broadcast_snooze_default'){
          if(!active(row)||row.show_at!==args.p_expected_show_at)return fail('Stale snooze');
          row.show_at=iso(now+3600000);row.snoozed_until=row.show_at;row.snoozes=(row.snoozes||0)+1;
          events.push({name,id:row.id,app:args.p_app});return ok(null);
        }
        if(name==='akatsuki_broadcast_done'){
          if(!active(row))return fail('Already closed');
          row.state='done';row.done_at=iso(now);row.done_by=args.p_app;
          events.push({name,id:row.id,app:args.p_app});return ok(null);
        }
        throw Error('Unexpected mutation '+name);
      }
    };
  }
  return {client,rowsFor,tasks,occurrences,events,calls,native,get now(){return now},advance(ms){now+=ms},loseAck(){loseNext=true},failStatus(value){failRead=value}};
}
module.exports=backend;
