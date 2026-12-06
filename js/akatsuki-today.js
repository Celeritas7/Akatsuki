/* UI-2: owner-scoped, read-only summary of the existing reminder contract. */
(function (root) {
  'use strict';
  const groups = [
    ['pending', 'Due now'], ['scheduled', 'Upcoming'], ['snoozed', 'Snoozed'],
    ['waiting_for_conditions', 'Waiting for conditions'], ['waiting_for_arrival', 'Waiting for arrival'],
    ['paused', 'Paused']
  ];
  const states = groups.map(([status]) => status);
  const daily = view => ['channel', 'board', 'standing'].includes(view);
  const visible = (snapshot, owner) => owner && snapshot?.owner === owner ? snapshot : null;
  const dayBounds = now => {
    const a = new Date(now); a.setHours(0,0,0,0);
    const b = new Date(a); b.setDate(b.getDate()+1);
    return [a.toISOString(), b.toISOString()];
  };
  // next_show_at can reference a *previous* occurrence of an active arrival rule.
  // Only timed active statuses describe a current clock time; conditions and
  // paused tasks must not promise an alarm at an old or ineligible time.
  const timed = new Set(['pending','scheduled','snoozed']);
  function sortTime(row) {
    const n=timed.has(row.status)&&row.next_show_at?Date.parse(row.next_show_at):NaN;
    return Number.isFinite(n)?n:Infinity;
  }
  function describeTime(row,fmt) {
    if(row.status==='waiting_for_arrival')return 'On eligible arrival · No fixed time';
    if(row.status==='waiting_for_conditions')return 'Waiting for matching time or place';
    if(row.status==='paused')return 'Paused · Not actively scheduled';
    const n=sortTime(row);
    const label=({pending:'Due since',scheduled:'Scheduled for',snoozed:'Snoozed until'})[row.status];
    return label&&Number.isFinite(n)?label+' '+fmt.format(new Date(n)):'Time unavailable';
  }
  function summarize(rows, completed, now) {
    const fmt = new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric',hour:'2-digit',minute:'2-digit'});
    const result = groups.map(([key,label]) => {
      const all = rows.filter(r=>r.status===key).sort((a,b)=>
        sortTime(a)-sortTime(b) || String(a.id).localeCompare(String(b.id)));
      return {key,label,count:all.length,more:all.length>5,empty:!all.length,items:all.slice(0,5).map(r=>({
        id:r.id,title:r.display_title,source:r.source_app,
        when:describeTime(r,fmt)
      }))};
    });
    return {groups:result,completed,updated:new Date(now).toISOString()};
  }
  async function load(client,owner,now=new Date(),{signal}={}) {
    if(!client || !owner) throw Error('Sign in to view reminders.');
    const [start,end]=dayBounds(now);
    const queries=[
      client.from('akatsuki_task_status').select('id,user_id,display_title,source_app,status,next_show_at',{count:'exact'})
        .eq('user_id',owner).in('status',states).order('id').limit(500),
      client.from('akatsuki_broadcasts').select('id',{count:'exact',head:true})
        .eq('user_id',owner).eq('state','done').gte('done_at',start).lt('done_at',end)
    ];
    const [active,done]=await Promise.all(queries.map(query=>
      signal&&typeof query.abortSignal==='function'?query.abortSignal(signal):query));
    if(active.error || done.error) throw Error('Reminder data unavailable. Refresh to try again.');
    if(!Array.isArray(active.data) || !Number.isInteger(active.count) || active.count!==active.data.length || active.data.length>500 ||
      !Number.isInteger(done.count) || done.count<0) throw Error('Complete reminder summary unavailable. Open Reminders to see your tasks.');
    if(active.data.some(r=>r.user_id!==owner||!states.includes(r.status)) ||
      new Set(active.data.map(r=>r.id)).size!==active.data.length) throw Error('Reminder summary could not be verified.');
    return {owner,...summarize(active.data,done.count,now)};
  }
  const api={load,summarize,dayBounds,daily,visible};
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
  else root.AkatsukiToday=api;
})(typeof window!=='undefined'?window:globalThis);
