/* UX2: read-only reminder browsing over existing task identities and occurrences. */
(function(root){
  'use strict';
  const statuses=[
    {key:'pending',label:'Due'},{key:'scheduled',label:'Upcoming'},{key:'snoozed',label:'Snoozed'},
    {key:'paused',label:'Paused'},{key:'waiting_for_conditions',label:'Waiting for conditions'},
    {key:'waiting_for_arrival',label:'Waiting for arrival'},{key:'completed',label:'Completed'}
  ];
  const categories=[{key:'general',label:'General'},{key:'shopping',label:'Shopping'},
    {key:'cleaning',label:'Cleaning'},{key:'files',label:'File tasks'},
    {key:'daily',label:'Daily repetition'},{key:'expenses',label:'Expense review'}];
  const names={akatsuki:'Akatsuki',wf:'Weekly Focus',rm:'Roadmap Advanced',chatak:'Chatak',cost:'Cost',
    cal:'Calendar',sukkiri:'Sukkiri',travel:'Travel Plan',weather:'Weather'};
  const appName=raw=>Object.hasOwn(names,raw)?names[raw]:String(raw||'Unknown application');
  const timed=new Set(['pending','scheduled','snoozed']);
  const hasDate=status=>timed.has(status)||status==='completed';
  const PAGE_SIZE=25,ACTIVE_LIMIT=500,BATCH_SIZE=40;
  const unavailable='Reminder list unavailable. Refresh to try again.';
  const unverifiable='Reminder list could not be verified. Refresh to try again.';
  const changed='A reminder changed while loading. Refresh to try again.';
  const text=v=>typeof v==='string'?v:'';
  const localDate=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  function defaultFilters(status='scheduled',now=new Date(),todayOnly=false){
    const f={status,search:'',source:'',category:'',from:'',to:'',page:0};
    if(status==='completed'){
      const end=new Date(now),start=new Date(now);start.setDate(start.getDate()-(todayOnly?0:29));
      f.from=localDate(start);f.to=localDate(end);
    }
    return f;
  }
  function normalized(filters={}){
    const status=text(filters.status)||'scheduled';
    return {status,search:text(filters.search).trim(),source:text(filters.source).trim(),category:text(filters.category),
      from:hasDate(status)?text(filters.from):'',to:hasDate(status)?text(filters.to):'',page:Number(filters.page??0)};
  }
  // Safe to call while a filter control is being edited. Validation belongs to
  // load(), before any query, so an invalid date never breaks rendering.
  const key=filters=>JSON.stringify(normalized(filters));
  function dateBoundary(value,next=false){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error('Choose a valid date.');
    const [y,m,d]=value.split('-').map(Number),date=new Date(0);
    date.setFullYear(y,m-1,d);date.setHours(0,0,0,0);
    if(y<1||date.getFullYear()!==y||date.getMonth()!==m-1||date.getDate()!==d)throw Error('Choose a valid date.');
    if(next)date.setDate(date.getDate()+1);
    return date;
  }
  function checked(filters){
    const f=normalized(filters);
    if(!statuses.some(s=>s.key===f.status))throw Error('Choose a reminder status.');
    if(f.category&&!categories.some(c=>c.key===f.category))throw Error('Choose a reminder category.');
    if(f.search.length>120)throw Error('Search must be 120 characters or fewer.');
    if(f.source.length>120)throw Error('Choose a valid originating application.');
    if(!Number.isSafeInteger(f.page)||f.page<0||!Number.isSafeInteger((f.page+1)*PAGE_SIZE))throw Error('Choose a valid reminder page.');
    const start=f.from?dateBoundary(f.from):null,end=f.to?dateBoundary(f.to,true):null;
    if(start&&end&&start>=end)throw Error('The end date must be on or after the start date.');
    return {f,start,end};
  }
  const validId=value=>typeof value==='string'&&value.length>0&&value.length<=500;
  const validDate=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));
  function safeUrl(value){
    if(typeof value!=='string'||value.length>2048||/[\s\\]/.test(value))return '';
    try {const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}
    catch{return '';}
  }
  function identity(row,owner){
    if(!row||Array.isArray(row)||row.user_id!==owner||!validId(row.id)||
      typeof row.source_app!=='string'||!row.source_app.trim()||row.source_app.length>120||
      typeof row.source_task_id!=='string'||!row.source_task_id.trim()||row.source_task_id.length>500)throw Error(unverifiable);
  }
  function countResult(result){
    if(!result||!Array.isArray(result.data)||!Number.isSafeInteger(result.count)||result.count<0)throw Error(unverifiable);
  }
  function unique(rows){if(new Set(rows.map(r=>r?.id)).size!==rows.length)throw Error(unverifiable);}
  const literalPattern=value=>'%'+value.replace(/[\\%_]/g,'\\$&')+'%';
  const literalRegex=value=>value.replace(/[\\^$.*+?()[\]{}|]/g,'\\$&');
  const inDates=(value,start,end)=>validDate(value)&&(!start||Date.parse(value)>=start.getTime())&&(!end||Date.parse(value)<end.getTime());
  const matchesSearch=(value,search)=>!search||value.toLocaleLowerCase().includes(search.toLocaleLowerCase());
  function applyFilters(query,f,start,end,titleColumn,dateColumn,sourceColumn){
    if(f.source)query=query.eq(sourceColumn,f.source);
    // PostgREST treats * as a percent wildcard even inside ILIKE patterns.
    // A fully escaped regex keeps a literal asterisk searchable without
    // accepting user-supplied regex operators or broadening the match.
    if(f.search)query=f.search.includes('*')?query.filter(titleColumn,'imatch',literalRegex(f.search)):
      query.ilike(titleColumn,literalPattern(f.search));
    if(start)query=query.gte(dateColumn,start.toISOString());
    if(end)query=query.lt(dateColumn,end.toISOString());
    return query;
  }
  async function read(query,signal){
    if(signal?.aborted)throw Error('Reminder read cancelled.');
    if(signal&&typeof query.abortSignal==='function')query=query.abortSignal(signal);
    const result=await query;
    if(signal?.aborted)throw Error('Reminder read cancelled.');
    if(result?.error){
      if(result.error.code==='PGRST103'||result.status===416)
        throw Object.assign(Error('This reminder page changed. Return to the first page or refresh.'),{code:'REMINDER_PAGE_OUT_OF_RANGE'});
      throw Error(unavailable);
    }
    return result;
  }
  const categoryName=value=>categories.find(c=>c.key===value)?.label;
  function metadata(row){
    if(!row||!validId(row.id)||!validId(row.task_id)||typeof row.title!=='string'||!row.title.trim()||
      (row.body!=null&&typeof row.body!=='string')||!categoryName(row.category)||
      !Number.isInteger(row.repeat_days)||row.repeat_days<0||row.repeat_days>3650)throw Error(unverifiable);
  }
  function sourceChoices(rows,selected){
    const values=new Set(rows.map(r=>r.source));if(selected)values.add(selected);
    return [...values].map(value=>({key:value,label:appName(value)})).sort((a,b)=>a.label.localeCompare(b.label)||a.key.localeCompare(b.key));
  }
  function present(task,occurrence,status,fmt){
    const category=status==='waiting_for_arrival'?'general':occurrence.category;
    const when=status==='completed'?'Completed '+fmt.format(new Date(occurrence.done_at)):
      status==='waiting_for_arrival'?'On eligible arrival · No fixed time':
      status==='waiting_for_conditions'?'Waiting for matching time or place':
      status==='paused'?'Paused · Not actively scheduled':
      ({pending:'Due since ',scheduled:'Scheduled for ',snoozed:'Snoozed until '})[status]+fmt.format(new Date(occurrence.show_at));
    return {id:status==='waiting_for_arrival'?task.id:occurrence.id,taskId:task.id,
      title:status==='completed'?occurrence.title:task.display_title,body:occurrence?.body||'',
      source:task.source_app,sourceName:appName(task.source_app),category,categoryName:categoryName(category),
      status,statusLabel:statuses.find(s=>s.key===status).label,when,
      repeatLabel:status==='waiting_for_arrival'?'Arrival reminder':occurrence.repeat_days===0?'Once':
        occurrence.repeat_days===1?'Repeats daily':occurrence.repeat_days===7?'Repeats weekly':'Repeats every '+occurrence.repeat_days+' days',
      sourceTaskId:task.source_task_id,sourceUrl:safeUrl(task.source_url),
      showAt:occurrence?.show_at||null,dueAt:occurrence?.due_at||null,repeatDays:occurrence?.repeat_days??null};
  }
  async function completed(client,owner,f,start,end,signal,fmt){
    let query=client.from('akatsuki_broadcasts')
      .select('id,user_id,task_id,title,body,category,repeat_days,done_at,state,task:akatsuki_tasks!inner(id,user_id,source_app,source_task_id,source_url)',{count:'exact'})
      .eq('user_id',owner).eq('state','done').eq('task.user_id',owner);
    query=applyFilters(query,f,start,end,'title','done_at','task.source_app');
    if(f.category)query=query.eq('category',f.category);
    const offset=f.page*PAGE_SIZE;
    const result=await read(query.order('done_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+PAGE_SIZE-1),signal);
    countResult(result);unique(result.data);
    if(result.data.length!==Math.min(PAGE_SIZE,Math.max(0,result.count-offset)))throw Error(unverifiable);
    let prior=null;
    const rows=result.data.map(row=>{
      metadata(row);identity(row.task,owner);
      if(row.user_id!==owner||row.state!=='done'||row.task.id!==row.task_id||
        (f.source&&row.task.source_app!==f.source)||(f.category&&row.category!==f.category)||
        !matchesSearch(row.title,f.search)||!inDates(row.done_at,start,end))throw Error(unverifiable);
      if(prior&&(Date.parse(prior.done_at)<Date.parse(row.done_at)||
        (Date.parse(prior.done_at)===Date.parse(row.done_at)&&prior.id<row.id)))throw Error(unverifiable);
      prior=row;return present(row.task,row,'completed',fmt);
    });
    return {rows,total:result.count,sources:sourceChoices(rows,f.source)};
  }
  async function active(client,owner,f,start,end,signal,fmt){
    let query=client.from('akatsuki_task_status')
      .select('id,user_id,source_app,source_task_id,source_url,display_title,status,occurrence_id,next_show_at',{count:'exact'})
      .eq('user_id',owner).eq('status',f.status);
    query=applyFilters(query,f,start,end,'display_title','next_show_at','source_app');
    const result=await read(query.order('id').limit(ACTIVE_LIMIT),signal);
    countResult(result);unique(result.data);
    if(result.count>ACTIVE_LIMIT||result.data.length>ACTIVE_LIMIT)
      throw Error('More than 500 reminders match this view. Narrow the application, title or date filters to continue.');
    if(result.count!==result.data.length)throw Error(unverifiable);
    for(const task of result.data){
      identity(task,owner);
      if(task.status!==f.status||typeof task.display_title!=='string'||!task.display_title.trim()||
        (f.source&&task.source_app!==f.source)||!matchesSearch(task.display_title,f.search)||
        (timed.has(f.status)&&!inDates(task.next_show_at,start,end))||
        (f.status!=='waiting_for_arrival'&&!validId(task.occurrence_id)))throw Error(unverifiable);
    }
    const occurrences=new Map();
    if(f.status!=='waiting_for_arrival'){
      const ids=result.data.map(row=>row.occurrence_id);
      if(new Set(ids).size!==ids.length)throw Error(unverifiable);
      // Bound each URL and keep metadata lookups owner qualified. Sequential
      // batches also avoid replacing one broad request with a parallel burst.
      for(let i=0;i<ids.length;i+=BATCH_SIZE){
        const batch=ids.slice(i,i+BATCH_SIZE);
        const found=await read(client.from('akatsuki_broadcasts')
          .select('id,user_id,task_id,title,body,category,repeat_days,due_at,show_at,state',{count:'exact'})
          .eq('user_id',owner).in('id',batch).order('id').limit(BATCH_SIZE),signal);
        countResult(found);unique(found.data);
        if(found.count!==batch.length||found.data.length!==batch.length)throw Error(changed);
        for(const row of found.data){
          metadata(row);
          if(row.user_id!==owner||!batch.includes(row.id)||occurrences.has(row.id))throw Error(unverifiable);
          occurrences.set(row.id,row);
        }
      }
    }
    const all=result.data.slice().sort((a,b)=>timed.has(f.status)?
      Date.parse(a.next_show_at)-Date.parse(b.next_show_at)||a.id.localeCompare(b.id):
      a.display_title.localeCompare(b.display_title)||a.id.localeCompare(b.id)).map(task=>{
      const row=occurrences.get(task.occurrence_id);
      if(f.status!=='waiting_for_arrival'&&(!row||row.task_id!==task.id||row.title!==task.display_title||
        row.state!==(f.status==='paused'?'paused':'scheduled')||!validDate(row.due_at)||!validDate(row.show_at)||
        Date.parse(row.show_at)!==Date.parse(task.next_show_at)))throw Error(changed);
      return present(task,row,f.status,fmt);
    });
    const filtered=f.category?all.filter(row=>row.category===f.category):all;
    return {rows:filtered.slice(f.page*PAGE_SIZE,(f.page+1)*PAGE_SIZE),total:filtered.length,sources:sourceChoices(all,f.source)};
  }
  async function load(client,owner,filters,{signal,now=new Date()}={}){
    if(!client||typeof owner!=='string'||!owner)throw Error('Sign in to view reminders.');
    const {f,start,end}=checked(filters);
    const fmt=new Intl.DateTimeFormat(undefined,{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
    const result=await (f.status==='completed'?completed:active)(client,owner,f,start,end,signal,fmt);
    return {owner,key:key(f),...result,page:f.page,pageSize:PAGE_SIZE,updated:new Date(now).toISOString()};
  }
  const api={statuses,categories,appName,hasDate,defaultFilters,key,load};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.AkatsukiReminders=api;
})(typeof window!=='undefined'?window:globalThis);
