/* N7B — explicit owner-bound place/visit review and exact outcome recovery.
 * No location detector calls, legacy writer fallback, or automatic writes. */
(function(){
  'use strict';
  const PROTOCOL='place.visit.v1',PREFIX='akatsuki:place-visit:v1:';
  const OPS=['create','assign','pin','move','restore','restore_pin','restore_move'];
  const CLASSES=['home','office','transit','cafe','out'];
  const REJECTIONS=new Set(['visit_missing','visit_closed','invalid_change','place_missing','place_exists','place_retired','place_live','coordinate_review','place_far','name_collision','class_unavailable']);
  const obj=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
  const has=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);
  const clone=x=>JSON.parse(JSON.stringify(x));
  const canon=x=>Array.isArray(x)?'['+x.map(canon).join(',')+']':obj(x)?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canon(x[k])).join(',')+'}':JSON.stringify(x);
  const same=(a,b)=>canon(a)===canon(b);
  const exactKeys=(x,keys)=>obj(x)&&Object.keys(x).length===keys.length&&keys.every(k=>has(x,k));
  const rev=x=>typeof x==='string'&&/^[0-9a-f]{32}$/.test(x);
  const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
  const idText=x=>typeof x==='string'&&x.trim().length>0&&x.trim().length<=160&&!/[\u0000-\u001f\u007f]/.test(x);
  const seq=x=>Number.isSafeInteger(x)&&x>0;
  const coord=(x,n)=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=n;
  // Preserve microseconds and the original wire target. Date.parse alone
  // silently collapses distinct visits within the same millisecond.
  function instant(x){
    if(typeof x!=='string')return null;
    const m=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(x);
    if(!m)return null;
    const ms=Date.parse(m[1]+m[3]);
    if(!Number.isFinite(ms))return null;
    return JSON.stringify([ms,(m[2]||'').padEnd(6,'0')]);
  }
  const sameTime=(a,b)=>instant(a)!==null&&instant(a)===instant(b);
  const visitKey=v=>JSON.stringify([v.device,instant(v.since)]);
  function sameVisit(a,b){return !!a&&!!b&&a.device===b.device&&sameTime(a.since,b.since);}
  function validTarget(t){
    return exactKeys(t,['device','since','place_id'])&&idText(t.device)&&instant(t.since)!==null&&idText(t.place_id);
  }
  function targetOf(v,placeId){
    const t={device:v?.device,since:v?.since,place_id:placeId};
    if(!validTarget(t))throw Error('Visit identity needs review');
    return t;
  }
  function visit(v,owner){
    if(!obj(v)||v.user_id!==owner||!idText(v.device)||instant(v.since)===null||instant(v.last_seen_at)===null||
      !(v.until===null||instant(v.until)!==null)||!(v.merged_into===null||seq(v.merged_into))||
      !(v.place_id===null||typeof v.place_id==='string')||!seq(v.seq)||!seq(v.updated_seq)||
      !coord(v.lat,90)||!coord(v.lng,180)||!Number.isSafeInteger(v.radius_m))throw Error('Unconfirmed visit identity or coordinates');
    return v;
  }
  function snapshot(s,owner,t){
    if(!obj(s)||s.protocol!==PROTOCOL||s.owner!==owner||!same(s.target,t)||!rev(s.revision)||
      !['open','closed','missing'].includes(s.availability)||!has(s,'visit')||!has(s,'place')||!has(s,'classes')||
      !Array.isArray(s.affected)||s.affected.length>1024)throw Error('Unconfirmed place/visit snapshot');
    if(s.availability==='missing'){
      if(s.visit!==null||s.place!==null||s.classes!==null||s.affected.length)throw Error('Invalid missing visit snapshot');
      return s;
    }
    const v=visit(s.visit,owner);
    if(!sameVisit(v,t))throw Error('Visit snapshot identity mismatch');
    if(s.place!==null){
      const p=s.place;
      if(!obj(p)||p.user_id!==owner||p.id!==t.place_id||typeof p.label!=='string'||typeof p.class!=='string'||
       !Array.isArray(p.aliases)||!p.aliases.every(x=>typeof x==='string')||!seq(p.seq)||
       !['lat','lng','radius_m','retired_at'].every(k=>has(p,k))||
       !(p.retired_at===null||instant(p.retired_at)!==null))throw Error('Unconfirmed place identity');
    }
    if(s.availability==='open'){
      if(v.until!==null||v.merged_into!==null||!s.affected.length)throw Error('Invalid open visit snapshot');
      const keys=new Set();
      for(const x of s.affected){
        visit(x,owner);const k=visitKey(x);
        if(keys.has(k)||x.merged_into!==null||(!sameVisit(x,t)&&x.place_id!==null))throw Error('Unconfirmed affected visit set');
        keys.add(k);
        if(sameVisit(x,t)&&!same(x,v))throw Error('Conflicting reviewed visit rows');
      }
      if(!keys.has(visitKey(v)))throw Error('Reviewed visit absent from affected set');
    }else if(s.affected.length)throw Error('Invalid closed visit snapshot');
    return s;
  }
  function changeValid(c){
    if(!obj(c)||!OPS.includes(c.op))return false;
    if(c.op!=='create')return exactKeys(c,['op']);
    return exactKeys(c,['op','label','class'])&&idText(c.label)&&c.label===c.label.trim()&&CLASSES.includes(c.class);
  }
  // R023-compatible stable IDs where possible, with an explicit unique
  // non-Latin fallback. Never adopt or restore an existing ID implicitly.
  function newPlaceId(label,makeUuid){
    if(!idText(label))throw Error('Enter a place name of 1–160 characters');
    const from='ŌōŪūĀāĒēĪīÔôÛûÂâÊêÎîÖöÜüÄäÉéÈèÀàÇç',to='OoUuAaEeIiOoUuAaEeIiOoUuAaEeEeAaCc';
    const slug=Array.from(label,c=>{const i=from.indexOf(c);return i<0?c:to[i]||'';}).join('').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
    if(slug)return slug;
    const id=makeUuid();if(!uuid(id))throw Error('Could not create a stable place ID');
    return 'place-'+id;
  }
  function distance(p,v){
    const r=x=>x*Math.PI/180,a=r(v.lat-p.lat),b=r(v.lng-p.lng);
    return 6371000*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,Math.sin(a/2)**2+Math.cos(r(p.lat))*Math.cos(r(v.lat))*Math.sin(b/2)**2))));
  }
  function options(s,draft){
    if(s.availability!=='open')return [];
    const p=s.place;
    if(draft){
      if(p!==null||!Array.isArray(s.classes?.values)||!s.classes.values.includes(draft.class))return [];
      return [{op:'create',label:'Confirm create and label visits'}];
    }
    if(!p||((p.lat===null)!==(p.lng===null))||(p.radius_m!==null&&(!Number.isSafeInteger(p.radius_m)||p.radius_m<=0)))return [];
    const retired=p.retired_at!==null,unplaced=p.lat===null;
    if(unplaced)return [{op:retired?'restore_pin':'pin',label:retired?'Confirm restore and pin here':'Confirm pin here'}];
    if(!coord(p.lat,90)||!coord(p.lng,180))return [];
    const near=distance(p,s.visit)<=(p.radius_m??100),out=[];
    if(near)out.push({op:retired?'restore':'assign',label:retired?'Confirm restore and assign':'Confirm assign without moving'});
    out.push({op:retired?'restore_move':'move',label:retired?'Confirm restore and move here':'Confirm move place here'});
    return out;
  }
  function checkLabelled(entry,r){
    if(!Array.isArray(r.labelled)||r.labelled.length!==entry.review.affected.length)throw Error('Unconfirmed labelled visit set');
    const expected=new Map(entry.review.affected.map(v=>[visitKey(v),v])),seen=new Set();
    for(const l of r.labelled){
      if(!exactKeys(l,['device','since','seq','updated_seq']))throw Error('Invalid labelled visit receipt');
      const k=visitKey(l),v=expected.get(k);
      if(!v||seen.has(k)||v.seq!==l.seq||!seq(l.updated_seq)||v.updated_seq===l.updated_seq)throw Error('Labelled visit receipt mismatch');
      seen.add(k);
    }
  }
  function checkResult(owner,entry,r){
    const p=entry.params;
    if(!obj(r)||r.protocol!==PROTOCOL||r.owner!==owner||!same(r.target,p.p_target)||r.request_id!==entry.id||
      r.expected_revision!==p.p_expected_revision||!same(r.change,p.p_change)||typeof r.replayed!=='boolean')throw Error('Unconfirmed place/visit outcome');
    snapshot(r.current,owner,p.p_target);
    if(r.status==='saved'){
      if(!rev(r.applied_revision)||r.applied_revision===p.p_expected_revision)throw Error('Invalid saved revision');
      checkLabelled(entry,r);
      if(!r.replayed){
        const s=r.current,old=entry.review,c=p.p_change,pl=s.place;
        const label=r.labelled.find(v=>sameVisit(v,p.p_target));
        if(!pl||!label||s.revision!==r.applied_revision||s.availability!=='open'||s.affected.length!==1||
          !same(s.visit,{...old.visit,place_id:p.p_target.place_id,updated_seq:label.updated_seq})||
          !same(s.classes,old.classes)||pl.retired_at!==null)throw Error('Saved visit does not match reviewed mutation');
        if(c.op==='create'){
          if(old.place!==null||pl.label!==c.label||pl.class!==c.class||pl.added_by!=='akatsuki'||
            !same(pl.aliases,[])||pl.ord!==100||pl.lat!==old.visit.lat||pl.lng!==old.visit.lng||pl.radius_m!==100)throw Error('Unconfirmed created place');
        }else{
          const before=old.place;
          if(!before)throw Error('Missing reviewed place');
          const move=['pin','move','restore_pin','restore_move'].includes(c.op);
          const restore=['restore','restore_pin','restore_move'].includes(c.op);
          const expected={...before,lat:move?old.visit.lat:before.lat,lng:move?old.visit.lng:before.lng,
            radius_m:move?(before.radius_m??100):before.radius_m,retired_at:restore?null:before.retired_at};
          if(move||restore){expected.seq=pl.seq;expected.updated_at=pl.updated_at;if(pl.seq===before.seq)throw Error('Unconfirmed place revision');}
          if(!same(expected,pl))throw Error('Saved place changed unreviewed fields');
        }
      }
    }else if(r.status==='rejected'){
      if(!REJECTIONS.has(r.rejection_code)||r.rejected_revision!==p.p_expected_revision||
        (!r.replayed&&!same(r.current,entry.review)))throw Error('Unconfirmed rejected location outcome');
    }else if(r.status==='conflict'){
      if(r.replayed||r.current.revision===p.p_expected_revision)throw Error('Unconfirmed location conflict');
    }else throw Error('Unconfirmed location outcome');
    return r;
  }
  function open({owner,current,client,storage=localStorage,makeUuid=()=>crypto.randomUUID()}){
    if(!owner||typeof current!=='function'||typeof client!=='function')throw Error('Location account unavailable');
    const prefix=PREFIX+JSON.stringify([owner])+':',key=id=>prefix+id,reviews=new WeakMap(),busy=new Set();
    const guard=()=>{if(!current())throw Error('Location account changed');};
    function record(entry,id){
      if(!obj(entry)||entry.version!==1||entry.owner!==owner||!uuid(id)||entry.id!==id||
        !['pending','conflict','rejected'].includes(entry.state)||!exactKeys(entry.params,['p_target','p_expected_revision','p_change','p_request_id'])||
        entry.params.p_request_id!==id||!validTarget(entry.params.p_target)||!changeValid(entry.params.p_change)||
        !rev(entry.params.p_expected_revision))throw Error('Location journal needs recovery; original data kept');
      snapshot(entry.review,owner,entry.params.p_target);
      if(entry.review.availability!=='open'||entry.review.revision!==entry.params.p_expected_revision)throw Error('Invalid retained location review');
      if(entry.state!=='pending'){
        checkResult(owner,entry,entry.response);
        if(entry.response.status!==entry.state)throw Error('Invalid retained location status');
      }
      return entry;
    }
    function readRecord(id){
      const raw=storage.getItem(key(id));
      return raw===null?null:{raw,entry:record(JSON.parse(raw),id)};
    }
    function list(){
      guard();const ids=[];
      for(let i=0;i<storage.length;i++){const k=storage.key(i);if(k&&k.startsWith(prefix))ids.push(k.slice(prefix.length));}
      return ids.map(readRecord).filter(Boolean).map(x=>clone(x.entry));
    }
    function assertNoPending(t){
      if(list().some(e=>sameVisit(e.params.p_target,t)||e.params.p_target.place_id===t.place_id))throw Error('Resolve the retained request for this visit or place first');
    }
    async function rpc(name,args){
      guard();
      const result=await client().rpc(name,clone(args));
      guard();
      if(!result||result.error)throw Error('Location request not confirmed'+(result?.error?.code?' ('+result.error.code+')':'')+'.');
      return result.data;
    }
    async function review(v,placeId,draft=null){
      guard();const t=targetOf(v,placeId);assertNoPending(t);
      if(draft&&!changeValid({op:'create',...draft}))throw Error('Enter a valid place name and class');
      const s=snapshot(await rpc('ga_place_visit_read',{p_target:t}),owner,t);
      if(s.availability!=='open')throw Error('This visit is '+s.availability+'; refresh the current visit');
      // The original displayed identity is bound, and a changed assignment
      // cannot be silently adopted from the read as a different visit.
      if(has(v,'place_id')&&v.place_id!==s.visit.place_id)throw Error('Visit assignment changed; refresh and select again');
      const opts=options(s,draft);
      if(!opts.length)throw Error(draft&&s.place?'Place ID already exists; select that live or retired place explicitly':'Place or class needs reconciliation before a change');
      const result={snapshot:clone(s),draft:draft?clone(draft):null,options:clone(opts)};
      reviews.set(result,clone(result));return result;
    }
    async function send(id){
      guard();const saved=readRecord(id);
      if(!saved||saved.entry.state!=='pending')throw Error('No uncertain request to retry');
      if(busy.has(id))throw Error('This request is already being checked');
      busy.add(id);
      try{
        const r=checkResult(owner,saved.entry,await rpc('ga_place_visit_write',saved.entry.params));
        guard();
        // Do not clobber a concurrent tab's terminal state or resurrect a
        // confirmed entry. Same UUID replay is safe at the server.
        if(storage.getItem(key(id))===saved.raw){
          if(r.status==='saved'){
            storage.removeItem(key(id));
            if(storage.getItem(key(id))!==null)throw Error('Confirmed receipt could not be cleared; retry exact request');
          }else{
            const raw=JSON.stringify({...saved.entry,state:r.status,response:r});
            storage.setItem(key(id),raw);
            if(storage.getItem(key(id))!==raw)throw Error('Outcome could not be durably retained');
          }
        }
        return clone(r);
      }finally{busy.delete(id);}
    }
    async function submit(reviewed,op){
      guard();const r=reviews.get(reviewed);
      if(!r||!same(r,reviewed)||!r.options.some(x=>x.op===op))throw Error('Review this exact location change again');
      assertNoPending(r.snapshot.target);
      const id=makeUuid();if(!uuid(id)||storage.getItem(key(id))!==null)throw Error('Could not allocate unique location request');
      const change=op==='create'?{op,...r.draft}:{op};
      const entry={version:1,owner,id,state:'pending',review:r.snapshot,params:{
        p_target:r.snapshot.target,p_expected_revision:r.snapshot.revision,p_change:change,p_request_id:id}};
      const raw=JSON.stringify(entry);
      // Persistence must succeed before any network mutation, including
      // quota errors. No tokens or session objects are stored.
      storage.setItem(key(id),raw);
      if(storage.getItem(key(id))!==raw)throw Error('Location request could not be durably retained');
      reviews.delete(reviewed);return send(id);
    }
    function acknowledge(id){
      guard();const saved=readRecord(id);
      if(!saved||saved.entry.state==='pending'||busy.has(id))throw Error('Unconfirmed location request must be kept');
      if(storage.getItem(key(id))===saved.raw)storage.removeItem(key(id));
    }
    return {list,review,submit,retry:send,acknowledge,newPlaceId:label=>newPlaceId(label,makeUuid)};
  }
  window.AkatsukiPlaceVisit={open,sameVisit,sameTime,same};
})();
