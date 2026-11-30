/* Synthetic N7A wire contract fixture. No network or real location data. */
function fixture(owner='account-a') {
  const plain=x=>JSON.parse(JSON.stringify(x)),revision=n=>n.toString(16).padStart(32,'0');
  const since='2026-11-30T01:23:45.123456+00:00';
  const stamp='2026-11-30T01:25:45.123456+00:00';
  const source={user_id:owner,device:'fixture-phone',since,until:null,last_seen_at:stamp,lat:35.1,lng:139.2,radius_m:70,acc_m:20,anchor_id:null,place_id:null,end_reason:null,merged_into:null,source_app:'akatsuki',seq:1,updated_seq:2};
  const near={...source,device:'near-visit',until:stamp,lat:35.1001,seq:3,updated_seq:4};
  const far={...source,device:'far-visit',until:stamp,lat:37,seq:5,updated_seq:6};
  const visits=[source,near,far],classes={values:['home','office','transit','cafe','out']};
  const places=[
    {user_id:owner,id:'saved',label:'Saved Cafe',class:'cafe',aliases:['Old Cafe'],ord:42,lat:36.2,lng:140.3,radius_m:90,added_by:'rm',seq:7,created_at:since,updated_at:stamp,retired_at:null},
    {user_id:owner,id:'retired',label:'Retired Cafe',class:'cafe',aliases:['Past Cafe'],ord:43,lat:null,lng:null,radius_m:null,added_by:'rm',seq:8,created_at:since,updated_at:stamp,retired_at:stamp}
  ];
  let version=1,clock=20,active=true,mode='normal',readHook=null,writeHook=null;
  const receipts=new Map(),reads=[],writes=[];
  function display(){return active?{device:source.device,since:source.since,last_seen_at:source.last_seen_at,anchor_id:source.anchor_id,anchor_label:null,place_id:source.place_id,place_label:places.find(p=>p.id===source.place_id)?.label||null,class:places.find(p=>p.id===source.place_id)?.class||null}:null;}
  function snapshot(target){
    const v=visits.find(v=>v.device===target.device&&v.since===target.since);
    const p=v?places.find(p=>p.id===target.place_id)||null:null;
    const availability=!v?'missing':v.until!==null||v.merged_into!==null?'closed':'open';
    const affected=availability==='open'?[v,...visits.filter(x=>x!==v&&x.device==='near-visit'&&x.place_id===null)].sort((a,b)=>a.device.localeCompare(b.device)):[];
    return plain({protocol:'place.visit.v1',owner,target,availability,visit:v||null,place:p,classes:v?classes:null,affected,revision:revision(version)});
  }
  function apply(p){
    const before=snapshot(p.p_target),env={protocol:'place.visit.v1',owner,target:p.p_target,expected_revision:p.p_expected_revision,change:p.p_change,request_id:p.p_request_id};
    if(receipts.has(p.p_request_id))return {...receipts.get(p.p_request_id),replayed:true,current:before};
    if(p.p_expected_revision!==before.revision)return {...env,status:'conflict',replayed:false,current:before};
    if(mode==='reject'){
      const result={...env,status:'rejected',replayed:false,rejected_revision:before.revision,rejection_code:'name_collision',current:before};
      receipts.set(p.p_request_id,result);return result;
    }
    const op=p.p_change.op,v=visits.find(x=>x.device===p.p_target.device&&x.since===p.p_target.since);
    let place=places.find(x=>x.id===p.p_target.place_id);
    if(op==='create'){
      place={user_id:owner,id:p.p_target.place_id,label:p.p_change.label,class:p.p_change.class,aliases:[],ord:100,lat:v.lat,lng:v.lng,radius_m:100,added_by:'akatsuki',seq:++clock,created_at:stamp,updated_at:stamp,retired_at:null};places.push(place);
    }else if(op!=='assign'){
      if(['pin','move','restore_pin','restore_move'].includes(op)){place.lat=v.lat;place.lng=v.lng;place.radius_m??=100;}
      if(op.startsWith('restore'))place.retired_at=null;
      place.seq=++clock;place.updated_at=stamp;
    }
    const labelled=before.affected.map(old=>{
      const x=visits.find(x=>x.device===old.device&&x.since===old.since);x.place_id=place.id;x.updated_seq=++clock;
      return {device:x.device,since:x.since,seq:x.seq,updated_seq:x.updated_seq};
    });
    ++version;
    const current=snapshot(p.p_target),result={...env,status:'saved',replayed:false,current,applied_revision:current.revision,labelled};
    receipts.set(p.p_request_id,plain(result));return result;
  }
  const rpc=async(name,args)=>{
    const p=plain(args);
    if(name==='ga_place_visit_read'){reads.push(p);if(mode==='unavailable')return {data:null,error:{code:'42501'}};return {data:readHook?await readHook(p,snapshot):snapshot(p.p_target),error:null};}
    if(name!=='ga_place_visit_write')throw Error('Unexpected mutation '+name);
    writes.push(p);
    if(writeHook)return writeHook(p,apply);
    const result=apply(p);
    if(mode==='lost'){mode='normal';return {data:null,error:{code:'NETWORK_LOST'}};}
    return {data:result,error:null};
  };
  return {owner,since,source,near,far,visits,places,classes,reads,writes,receipts,snapshot,display,rpc,
    mode:m=>{mode=m},advance:()=>++version,close(){source.until=stamp;active=false;++version;},setActive:x=>{active=x},
    readHook:fn=>readHook=fn,writeHook:fn=>writeHook=fn,plain};
}
module.exports=fixture;
