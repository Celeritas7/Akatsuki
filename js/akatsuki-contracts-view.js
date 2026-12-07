/* A2A: registry presentation and proposed metadata registration; no deployment or service grants. */
(function () {
  function classify(error) {
    const message = String(error && error.message || 'Unknown registry error');
    const code = String(error && error.code || '');
    if (code === '42P01' || code === 'PGRST205' || /relation .*akatsuki_contract_|could not find the table .*akatsuki_contract_/i.test(message))
      return { status: 'unavailable', message: 'Contracts registry is not deployed in this database yet. Existing Hub features remain available.' };
    if (code === '42501' || code === 'PGRST301')
      return { status: 'error', message: 'Registry access denied. Check your session and RLS permissions.' };
    if (code === 'AK_INCOMPLETE') return {status:'error',message:'Complete registry results are unavailable (limit: 250 records per directory or service).'};
    if (code === 'AK_SCOPE') return {status:'error',message:'Registry response could not be verified for this account and service.'};
    return { status: 'error', message: 'Registry could not be loaded. Check your connection and refresh.' };
  }
  // Match A1A/A1B's registration contract. Build a strict allowlist rather than
  // forwarding the form object, owner IDs, lifecycle or privilege fields.
  function registrationMetadata(kind,draft) {
    if (!['app','service'].includes(kind) || !draft || typeof draft!=='object') throw new Error('Choose an application or service.');
    const field = key => String(draft[key] ?? '').trim();
    const key=field('key'),name=field('name');
    if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(key)) throw new Error('Stable key must have 2–64 lowercase letters, digits, underscores or hyphens, starting with a letter or digit.');
    if (!name || [...name].length>120) throw new Error('Enter a display name of 1–120 characters.');
    const identity_realms=field('realms').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    if (identity_realms.length>16 || identity_realms.some(x=>[...x].length>100))
      throw new Error('Use at most 16 identity realm labels, each at most 100 characters.');
    const metadata={ [kind==='app'?'app_key':'service_key']:key,name,identity_realms };
    for (const [fieldName,label] of (kind==='app'
      ? [['repository_url','Repository URL'],['home_url','Home URL']]
      : [['discovery_url','Discovery URL'],['endpoint_url','Endpoint URL']])) {
      const value=field(fieldName);
      if (!value) continue;
      let url; try { url=new URL(value); } catch {}
      if (!url || !value.startsWith('https://') || url.protocol!=='https:' || !url.hostname ||
          url.username || url.password || [...value].length>500 || /[\s\\]/.test(value))
        throw new Error(label+' must be an absolute HTTPS URL without credentials (up to 500 characters).');
      metadata[fieldName]=value;
    }
    if (kind==='app') metadata.offline_capable=draft.offline_capable===true;
    else if (field('maintainer')) {
      const maintainer=field('maintainer');
      if ([...maintainer].length>200) throw new Error('Maintainer must be at most 200 characters.');
      metadata.maintainer=maintainer;
    }
    // Reserve room for PostgreSQL jsonb's extra serialization whitespace.
    if (new TextEncoder().encode(JSON.stringify(metadata)).length>3900)
      throw new Error('Registration metadata is too large. Shorten the declarations and URLs.');
    return metadata;
  }
  function registrationFailure(error) {
    const code=String(error?.code||'');
    if (['PGRST202','PGRST205','42883','42P01'].includes(code))
      return {status:'error',message:'Registration is unavailable: the registry registration RPC or schema is not deployed. No deployment is performed here.'};
    if (['42501','28000','PGRST301','PGRST302','PGRST303'].includes(code))
      return {status:'error',message:'Registration access denied. Check your signed-in session and permissions.'};
    if (['22023','23514','22001'].includes(code))
      return {status:'error',message:'Registration metadata was rejected. Check the key, name, URLs and declared identity realms.'};
    return {status:'error',reconcile:true,message:'Registration was not confirmed. Refresh the directory before retrying; the same key cannot overwrite an existing entry.'};
  }
  const versionKey=/^[a-z0-9][a-z0-9_-]{1,63}$/;
  const versionNumber=/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
  // JSON.parse is used ONLY for a syntax/root-object check. Never send its
  // resulting values to the database or stringify them for review/display.
  // PostgreSQL validates duplicate keys and numeric/Unicode representability.
  function specificationText(raw) {
    if(typeof raw!=='string')throw new Error('Exact specification text unavailable. Refresh versions.');
    if(new TextEncoder().encode(raw).length>32768)throw new Error('Specification is too large (maximum 32 KiB).');
    let parsed;
    try{parsed=JSON.parse(raw);}catch{throw new Error('Enter valid JSON for the specification.');}
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('Specification must be a JSON object.');
    return raw;
  }
  function versionChange(service,editor) {
    const action=editor?.action,key=String(editor?.key??'').trim(),version=String(editor?.version??'').trim();
    if (typeof service!=='string' || !versionKey.test(service) || !versionKey.test(key)) throw new Error('Contract key must have 2–64 lowercase letters, digits, underscores or hyphens.');
    if (!versionNumber.test(version)) throw new Error('Use a canonical numeric version such as 1.0.0 (no leading zeros).');
    if (!['create','save','review','publish','deprecate'].includes(action)) throw new Error('Invalid lifecycle action.');
    const revision=action==='create'?null:editor.revision;
    if (action!=='create' && (!Number.isInteger(revision)||revision<0||revision>=2147483647))
      throw new Error('Invalid saved revision. Refresh versions.');
    const specification_text=action==='deprecate'?null:specificationText(editor.spec);
    return {action,service_key:service,contract_key:key,version,expected_revision:revision,specification_text};
  }
  function lifecycleFailure(error) {
    const code=String(error?.code||'');
    if (['PGRST202','PGRST204','PGRST205','42703','42883','42P01'].includes(code))
      return {status:'unavailable',message:'Contract lifecycle is not deployed in this database yet. Published discovery remains separate.'};
    if (['42501','28000','PGRST301','PGRST302','PGRST303'].includes(code))
      return {status:'error',message:'Contract lifecycle access denied. Check your session and permissions.'};
    if (code==='23505') return {status:'error',reconcile:true,message:'This version already exists. No existing version was overwritten.'};
    if ((code==='PT409'||code==='40001')) return {status:'error',reconcile:true,message:'The saved version changed. Cancel and refresh versions before retrying.'};
    if (code==='55000') return {status:'error',message:'Lifecycle transition rejected. Refresh and check the saved review and version state.'};
    if (['22023','22P02','22003','22P05'].includes(code)) return {status:'error',message:'Version or specification rejected. Use a valid JSON object with unique keys at every depth, supported numeric and Unicode values, and at most 32 KiB of input and saved text.'};
    if (code==='54000'||code==='AK_INCOMPLETE') return {status:'error',message:'Complete version directory unavailable (250-version limit per service).'};
    if (code==='AK_SCOPE') return {status:'error',message:'Version results could not be verified for this account and service.'};
    return {status:'error',reconcile:true,message:'Lifecycle action was not confirmed. Refresh versions to check the saved state before retrying.'};
  }
  function allowedVersionAction(action,row,retired=false) {
    if (!row || !versionKey.test(row.contract_key) || !versionNumber.test(row.version)) return false;
    if (action==='deprecate') return row.lifecycle==='published'&&!row.deprecated_at;
    if (retired || row.lifecycle!=='draft'||typeof row.specification_text!=='string') return false;
    if (action==='save') return true;
    // An older oversized draft can be shortened, but cannot be reviewed or published.
    try{specificationText(row.specification_text);}catch{return false;}
    if (action==='review') return !row.reviewed_at && !row.reviewed_sha256;
    return action==='publish'&&!!row.reviewed_at&&/^[0-9a-f]{64}$/.test(row.reviewed_sha256||'');
  }
  const requestUuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const scopeLabel=/^[a-z0-9][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)+$/;
  const requestTarget=row=>row.contract_key+'@'+row.version;
  function requestChange(editor) {
    const action=editor?.action,id=editor?.id;
    if(!['submit','review','approve','reject'].includes(action)||typeof id!=='string'||!requestUuid.test(id))
      throw new Error('Invalid request action. Refresh requests.');
    const input=action==='submit'?editor.purpose:editor.note;
    const note=typeof input==='string'?input.trim():'';
    if(!note||[...note].length>1000)throw new Error(action==='submit'?'Enter a purpose (1–1000 characters after trimming whitespace).':'Enter a review or decision note (1–1000 characters after trimming whitespace).');
    if(action!=='submit'){
      const expected=action==='review'?0:1;
      if(editor.revision!==expected)throw new Error('Invalid saved request revision. Refresh requests.');
      return {action,request_id:id,expected_revision:expected,payload:{note}};
    }
    const app=editor.app,service=editor.service,target=String(editor.target??'').split('@');
    if(typeof app!=='string'||typeof service!=='string'||!versionKey.test(app)||!versionKey.test(service)||
      target.length!==2||!versionKey.test(target[0])||!versionNumber.test(target[1]))
      throw new Error('Choose a registered application, service and exact published contract version.');
    const scopes=String(editor.scopes??'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    if(scopes.length<1||scopes.length>16||scopes.some(s=>s.length>100||!scopeLabel.test(s)))
      throw new Error('Enter 1–16 explicit resource.operation labels, one per line (no wildcards, max 100 characters each).');
    if(new Set(scopes).size!==scopes.length)throw new Error('Remove duplicate scope labels.');
    return {action,request_id:id,expected_revision:null,payload:{app_key:app,service_key:service,
      contract_key:target[0],version:target[1],requested_scopes:scopes,purpose:note}};
  }
  function requestFailure(error) {
    const code=String(error?.code||'');
    if(['PGRST202','PGRST204','PGRST205','42703','42883','42P01'].includes(code))
      return {status:'unavailable',message:'Access request workflow is not deployed in this database yet. Other registry sections remain separate.'};
    if(['42501','28000','PGRST301','PGRST302','PGRST303'].includes(code))
      return {status:'error',message:'Request access denied. Check your session and owned application/service/version.'};
    if(code==='23505')return {status:'error',reconcile:true,message:'This request ID or unresolved application/version request already exists. Refresh requests; no record was replaced.'};
    if((code==='PT409'||code==='40001'))return {status:'error',reconcile:true,message:'The saved request changed. Cancel and refresh requests before retrying.'};
    if(code==='55000')return {status:'error',message:'Request transition rejected. Check the saved review and published, non-retired target. A deprecated target can still be rejected.'};
    if(code==='22023'||code==='22P02')return {status:'error',message:'Request metadata rejected. Check the selected version and scope labels. Purpose and review or decision notes must contain 1–1000 characters after trimming whitespace.'};
    if(code==='54000'||code==='AK_INCOMPLETE')return {status:'error',message:'Complete request or version directory unavailable (250-record limit).'};
    if(code==='AK_SCOPE')return {status:'error',message:'Request results could not be verified for this account.'};
    return {status:'error',reconcile:true,message:'Request action was not confirmed. Refresh requests to reconcile the saved state before retrying.'};
  }
  const allowedRequestAction=(action,row)=>!!row&&(
    (action==='review'&&row.status==='requested'&&row.revision===0)||
    (['approve','reject'].includes(action)&&row.status==='reviewed'&&row.revision===1));
  const authMode=/^[a-z0-9][a-z0-9_-]{0,63}$/;
  function compareVersions(a,b) {
    if(typeof a!=='string'||typeof b!=='string'||!versionNumber.test(a)||!versionNumber.test(b))throw Error('Use canonical numeric versions.');
    const left=a.split('.').map(Number),right=b.split('.').map(Number);
    for(let i=0;i<3;i++){if(left[i]!==right[i])return left[i]<right[i]?-1:1;}
    return 0;
  }
  const operationList=value=>typeof value==='string'?value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean):null;
  function validOperations(values,min=0,max=16) {
    return Array.isArray(values)&&values.length>=min&&values.length<=max&&
      values.every(x=>typeof x==='string'&&x.length<=100&&scopeLabel.test(x))&&new Set(values).size===values.length;
  }
  function dependencyChange(editor) {
    const action=editor?.action,revision=action==='create'?null:editor?.revision;
    if(!['create','save'].includes(action)||(action==='save'&&(!Number.isInteger(revision)||revision<0||revision>=2147483647)))
      throw Error('Invalid dependency action or saved revision. Refresh dependencies.');
    const fields=['app_key','service_key','contract_key','min_version','max_version','auth_mode','importance'];
    const m=Object.fromEntries(fields.map(k=>[k,typeof editor[k]==='string'?editor[k].trim():'']));
    if(![m.app_key,m.service_key,m.contract_key].every(x=>versionKey.test(x)))throw Error('Choose a registered application and service, and enter a valid contract key.');
    if(compareVersions(m.min_version,m.max_version)>=0)throw Error('Minimum version must be lower than the exclusive maximum.');
    if(!authMode.test(m.auth_mode))throw Error('Enter an explicit authentication mode label (e.g. user-jwt).');
    if(!['required','optional'].includes(m.importance))throw Error('Choose required or optional dependency.');
    m.required_operations=operationList(editor.required_operations);m.optional_operations=operationList(editor.optional_operations);
    if(!validOperations(m.required_operations,1)||!validOperations(m.optional_operations)||
      new Set([...m.required_operations,...m.optional_operations]).size!==m.required_operations.length+m.optional_operations.length)
      throw Error('Use 1–16 distinct required and 0–16 optional resource.operation labels, with no overlap or wildcards.');
    if(typeof editor.offline_fallback!=='boolean'||typeof editor.active!=='boolean'||(action==='create'&&!editor.active))throw Error('Invalid dependency options.');
    m.offline_fallback=editor.offline_fallback;m.active=editor.active;
    return {action,expected_revision:revision,metadata:m};
  }
  function dependencyEditor(row,service) {
    if(!row)return {action:'create',revision:null,app_key:'',service_key:service,contract_key:'',min_version:'1.0.0',max_version:'2.0.0',
      auth_mode:'',importance:'required',required_operations:'',optional_operations:'',offline_fallback:false,active:true};
    return {...row,action:'save',required_operations:row.required_operations.join('\n'),optional_operations:row.optional_operations.join('\n')};
  }
  function validDependency(row,service) {
    try{
      if(row.service_key!==service||!Number.isInteger(row.revision)||row.revision<0||row.revision>=2147483647||
        !validOperations(row.required_operations,1)||!validOperations(row.optional_operations))return false;
      const m=dependencyChange(dependencyEditor(row,service)).metadata;
      return ['app_key','service_key','contract_key','min_version','max_version','auth_mode','importance','offline_fallback','active'].every(k=>row[k]===m[k]);
    }catch{return false;}
  }
  function dependencyFailure(error) {
    const code=String(error?.code||'');
    if(['PGRST202','PGRST204','PGRST205','42P01','42703','42883'].includes(code))return {status:'unavailable',message:'Dependency registry is not deployed in this database yet.'};
    if(['42501','28000','PGRST301','PGRST302','PGRST303'].includes(code))return {status:'error',message:'Dependency access denied for this account.'};
    if(code==='23505'||(code==='PT409'||code==='40001'))return {status:'error',reconcile:true,message:'Dependency already exists or changed. Cancel and refresh before retrying.'};
    if(['22023','22P02','23514'].includes(code))return {status:'error',message:'Dependency metadata rejected. Check version range, operations and authentication mode.'};
    if(code==='55000')return {status:'error',message:'A retired application or service cannot have an active dependency.'};
    if(code==='54000'||code==='AK_INCOMPLETE')return {status:'error',message:'Complete dependency directory unavailable (250-record limit).'};
    if(code==='AK_SCOPE')return {status:'error',message:'Dependency results could not be verified for this account and service.'};
    return {status:'error',reconcile:true,message:'Dependency action was not confirmed. Cancel and refresh to reconcile saved state.'};
  }
  // Only explicit string declarations are inspected. Numeric or unrelated JSON
  // values are never used or reserialized. Canonical text comes from R2B.
  function versionEvidence(row) {
    if(typeof row.specification_text!=='string'||!/^[0-9a-f]{64}$/.test(row.specification_sha256||''))return null;
    try {
      const spec=JSON.parse(row.specification_text);
      if(!spec||typeof spec!=='object'||Array.isArray(spec)||
        !validOperations(spec.operations,0,250)||!Array.isArray(spec.auth_modes)||!spec.auth_modes.length||spec.auth_modes.length>32||
        spec.auth_modes.some(x=>typeof x!=='string'||!authMode.test(x))||new Set(spec.auth_modes).size!==spec.auth_modes.length)return null;
      return {operations:new Set(spec.operations),authModes:new Set(spec.auth_modes)};
    }catch{return null;}
  }
  function compareCandidate(dep,row,evidence=versionEvidence(row)) {
    if(row.service_key!==dep.service_key||row.contract_key!==dep.contract_key)return {status:'unknown',reason:'Different contract'};
    if(row.lifecycle!=='published')return {status:'incompatible',reason:'Deprecated or no longer published; not recommended for a new selection'};
    if(!versionNumber.test(row.version))return {status:'unknown',reason:'Unsupported version notation'};
    if(compareVersions(row.version,dep.min_version)<0||compareVersions(row.version,dep.max_version)>=0)
      return {status:'incompatible',reason:'Outside declared version range'};
    if(!evidence)return {status:'unknown',reason:'Missing or invalid operations/auth_modes evidence'};
    if(!evidence.authModes.has(dep.auth_mode))return {status:'incompatible',reason:'Declared authentication mode unavailable'};
    const missing=dep.required_operations.filter(x=>!evidence.operations.has(x));
    if(missing.length)return {status:'incompatible',reason:'Missing required: '+missing.join(', ')};
    const optional=dep.optional_operations.filter(x=>!evidence.operations.has(x));
    return optional.length?{status:'degraded',reason:'Missing optional: '+optional.join(', ')}:{status:'compatible',reason:'Declared range, required/optional operations and auth mode match'};
  }
  // Snapshot-local evidence: copy the fields used by comparison and keep the
  // parsed sets private. Never reuse evidence by version number across reads.
  function prepareVersions(versions,complete) {
    const byContract=new Map(),byTarget=new Map();
    if(complete)for(const source of versions){
      const row=Object.freeze({service_key:source.service_key,contract_key:source.contract_key,
        version:source.version,lifecycle:source.lifecycle});
      const entry=Object.freeze({row,evidence:versionEvidence(source)});
      const key=row.service_key+'@'+row.contract_key;
      if(!byContract.has(key))byContract.set(key,[]);
      byContract.get(key).push(entry);
      byTarget.set(row.service_key+'@'+requestTarget(row),entry);
    }
    return {forDependency:dep=>byContract.get(dep.service_key+'@'+dep.contract_key)||[],
      target:(service,target)=>byTarget.get(service+'@'+target)};
  }
  function assessPrepared(dep,entries,complete,app,service,includeChecks=false) {
    const checks=[];
    const unavailable=(status,reason)=>({status,reason,candidate:'',checkCount:0,checks});
    if(!dep.active)return unavailable('inactive','Dependency disabled; declaration retained');
    if(!app||!service)return unavailable('unknown','Application or service evidence unavailable');
    if(app.lifecycle==='retired'||service.lifecycle==='retired')return unavailable('incompatible','Application or service retired');
    if(!complete)return unavailable('unknown','Complete exact contract evidence unavailable');
    if(!entries.length)return unavailable('unknown','No published/deprecated version evidence for this contract');
    let compatible=null,degraded=null,unknown=false;
    for(const {row,evidence} of entries){
      const check={version:row.version,...compareCandidate(dep,row,evidence)};
      if(includeChecks)checks.push(check);
      if(check.status==='unknown')unknown=true;
      if(!versionNumber.test(check.version))continue;
      if(check.status==='compatible'&&(!compatible||compareVersions(check.version,compatible.version)>0))compatible=check;
      if(check.status==='degraded'&&(!degraded||compareVersions(check.version,degraded.version)>0))degraded=check;
    }
    const best=compatible||degraded;
    const summary=best?{...best,candidate:best.version}:unknown?
      {status:'unknown',reason:'No verified matching candidate; some evidence is incomplete',candidate:''}:
      {status:'incompatible',reason:'No currently published candidate meets the declared requirements',candidate:''};
    return {...summary,checkCount:entries.length,checks};
  }
  function dependencyAssessment(dep,versions,complete,app,service) {
    return assessPrepared(dep,prepareVersions(versions,complete).forDependency(dep),complete,app,service,true);
  }
  const dependencyIdentity=dep=>dep.app_key+'@'+dep.contract_key;
  function impactPrepared(rows,entry,apps,service) {
    if(!entry)return [];
    const {row,evidence}=entry;
    return rows.filter(d=>d.active&&d.contract_key===row.contract_key&&d.service_key===row.service_key).map(d=>{
      const app=apps.get(d.app_key);
      const assessed=!app||!service?{status:'unknown',reason:'Application or service evidence unavailable'}:
        app.lifecycle==='retired'||service.lifecycle==='retired'?{status:'incompatible',reason:'Application or service retired'}:compareCandidate(d,row,evidence);
      return {app_key:d.app_key,importance:d.importance,...assessed,label:(app?.name||d.app_key)+' ('+d.app_key+') · '+d.importance+' · '+assessed.status+' — '+assessed.reason};
    });
  }
  function createDependencySnapshot(rows,versions,complete,apps,service) {
    // These copies are private to one accepted service/account read. Searching,
    // opening details, and unrelated renders do not reparse or reevaluate all rows.
    const saved=rows.map(d=>Object.freeze({...d,required_operations:Object.freeze([...d.required_operations]),
      optional_operations:Object.freeze([...d.optional_operations])}));
    const appMap=new Map(apps.map(a=>[a.app_key,Object.freeze({name:a.name,lifecycle:a.lifecycle})]));
    const targetService=service?Object.freeze({service_key:service.service_key,lifecycle:service.lifecycle}):null;
    const prepared=prepareVersions(versions,complete);
    const byIdentity=new Map(saved.map(d=>[dependencyIdentity(d),d]));
    const summaries=saved.map(dep=>{
      const app=appMap.get(dep.app_key);
      const {checks,...assessment}=assessPrepared(dep,prepared.forDependency(dep),complete,app,targetService);
      return Object.freeze({...dep,...assessment,appLabel:app?.name||dep.app_key,
        rangeLabel:dep.min_version+' inclusive → '+dep.max_version+' exclusive',
        requiredLabel:dep.required_operations.join(', '),optionalLabel:dep.optional_operations.join(', ')||'None',
        fallbackLabel:dep.offline_fallback?'Declared (not verified)':'Not declared',
        candidateLabel:assessment.candidate||'None established'});
    });
    return Object.freeze({
      rows:(query='')=>find(summaries,query,['app_key','service_key','contract_key','auth_mode','importance']),
      details:key=>{
        const dep=byIdentity.get(key);
        if(!dep)return [];
        return assessPrepared(dep,prepared.forDependency(dep),complete,appMap.get(dep.app_key),targetService,true)
          .checks.map(x=>({...x,label:'v'+x.version+' · '+x.status+' — '+x.reason}));
      },
      impact:target=>impactPrepared(saved,targetService&&target?prepared.target(targetService.service_key,target):null,appMap,targetService)
    });
  }
  function dependencyRows(rows,versions,complete,apps,service,query='') {
    return createDependencySnapshot(rows,versions,complete,apps,service).rows(query);
  }
  function dependencyImpact(rows,versions,target,complete,apps,service) {
    if(!complete||!target||!service)return [];
    const entry=prepareVersions(versions,complete).target(service.service_key,target);
    return impactPrepared(rows,entry,new Map(apps.map(a=>[a.app_key,a])),service);
  }
  const healthOutcomes=['success','failure','unavailable'];
  const healthModes=['online','offline','unknown'];
  const healthErrors=['network','authentication','permission','timeout','service','invalid-response','other'];
  const healthFreshMs=24*60*60*1000;
  const healthDependencyKey=row=>row.app_key+'@'+row.contract_key;
  const healthTargetKey=row=>healthDependencyKey(row)+'@'+row.version;
  const healthTime=value=>typeof value==='string'&&value.length>0?Date.parse(value):NaN;
  const healthDateText=value=>typeof value==='string'&&/^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$/.test(value)&&Number.isFinite(healthTime(value))&&new Date(value).toISOString()===value;
  function healthEligible(dep,app,service) {
    return !!(dep?.active&&app&&service&&app.app_key===dep.app_key&&service.service_key===dep.service_key&&
      ['active','proposed'].includes(app.lifecycle)&&['active','proposed'].includes(service.lifecycle));
  }
  function healthEditor(service) {
    return {service_key:service,dependency:'',version:'',outcome:'',sync_mode:'unknown',error_code:'',cursor_age_seconds:'',observed_at:''};
  }
  function healthChange(editor,dependencies,versions,rows,apps,service,now=Date.now()) {
    const d=dependencies.find(x=>healthDependencyKey(x)===editor?.dependency&&x.service_key===service?.service_key);
    const app=d&&apps.find(a=>a.app_key===d.app_key);
    const v=d&&versions.find(x=>x.service_key===d.service_key&&x.contract_key===d.contract_key&&x.version===editor.version);
    if(!healthEligible(d,app,service)||!v||!['published','deprecated'].includes(v.lifecycle)||!versionNumber.test(v.version)||
      ![d.app_key,d.service_key,d.contract_key].every(x=>versionKey.test(x)))
      throw Error('Choose an active dependency and an exact published or deprecated version.');
    const outcome=editor.outcome,mode=editor.sync_mode;
    if(!healthOutcomes.includes(outcome)||!healthModes.includes(mode))throw Error('Select an actual observed result and sync mode.');
    const error=outcome==='failure'?editor.error_code:null;
    if(outcome==='failure'&&!healthErrors.includes(error))throw Error('Choose a sanitized error category for the failed attempt.');
    const raw=outcome==='unavailable'?'':editor.cursor_age_seconds;
    if(typeof raw!=='string'||(raw!==''&&(!/^(0|[1-9][0-9]{0,7})$/.test(raw)||Number(raw)>31536000)))throw Error('Cursor age must be blank or whole seconds from 0 to 31536000.');
    const observed=editor.observed_at;
    if(!healthDateText(observed)||!Number.isFinite(now)||healthTime(observed)>now)throw Error('Enter a valid observation time in UTC ISO format, not in the future.');
    const report={app_key:d.app_key,service_key:d.service_key,contract_key:d.contract_key,version:v.version,
      outcome,sync_mode:mode,error_code:error,cursor_age_seconds:raw===''?null:Number(raw),observed_at:observed};
    const previous=rows.find(x=>x.service_key===d.service_key&&healthTargetKey(x)===healthTargetKey(report));
    if(previous&&healthTime(observed)<=healthTime(previous.observed_at))throw Error('Observation must be newer than the latest saved observation for this version.');
    if(previous&&(!Number.isInteger(previous.revision)||previous.revision<0||previous.revision>=2147483647))throw Error('Invalid saved observation revision. Refresh health.');
    return {expected_revision:previous?previous.revision:null,report};
  }
  function validHealthRow(row,service,owner) {
    if(!row||row.user_id!==owner||row.reported_by!==owner||row.service_key!==service||!['app_key','service_key','contract_key'].every(k=>typeof row[k]==='string'&&versionKey.test(row[k]))||
      typeof row.version!=='string'||!versionNumber.test(row.version)||!Number.isInteger(row.revision)||row.revision<0||
      !healthOutcomes.includes(row.outcome)||!healthModes.includes(row.sync_mode)||
      !(row.error_code===null||healthErrors.includes(row.error_code))||
      !(row.cursor_age_seconds===null||(Number.isInteger(row.cursor_age_seconds)&&row.cursor_age_seconds>=0&&row.cursor_age_seconds<=31536000)))return false;
    const observed=healthTime(row.observed_at),reported=healthTime(row.reported_at),attempt=healthTime(row.last_attempt_at),success=healthTime(row.last_success_at);
    if(!Number.isFinite(observed)||!Number.isFinite(reported)||observed>reported||
      !(row.last_attempt_at===null||(Number.isFinite(attempt)&&attempt<=observed))||
      !(row.last_success_at===null||(Number.isFinite(success)&&Number.isFinite(attempt)&&success<=attempt)))return false;
    if(row.outcome==='success')return attempt===observed&&success===observed&&row.error_code===null;
    if(row.outcome==='failure')return attempt===observed&&healthErrors.includes(row.error_code);
    return row.error_code===null&&row.cursor_age_seconds===null;
  }
  function healthFailure(error) {
    const code=String(error?.code||'');
    if(['PGRST202','PGRST204','PGRST205','42P01','42703','42883'].includes(code))return {status:'unavailable',message:'Integration health registry is not deployed in this database yet.'};
    if(['42501','28000','PGRST301','PGRST302','PGRST303'].includes(code))return {status:'error',message:'Health observation access denied for this account.'};
    if((code==='PT409'||code==='40001')||code==='23505')return {status:'error',reconcile:true,message:'Saved observation changed. Cancel and refresh health before retrying.'};
    if(['22023','22007','22008','22P02','23514'].includes(code))return {status:'error',message:'Observation rejected. Check result, UTC time, cursor age and error category. New observations must be later than the saved report and not in the future.'};
    if(code==='55000')return {status:'error',message:'Health report target is inactive, retired or not published/deprecated. Cancel and refresh.'};
    if(code==='54000'||code==='AK_INCOMPLETE')return {status:'error',message:'Complete health directory unavailable (250-record limit).'};
    if(code==='AK_SCOPE')return {status:'error',message:'Health results could not be verified for this account and service.'};
    return {status:'error',reconcile:true,message:'Health report was not confirmed. Cancel and refresh to reconcile saved state.'};
  }
  function healthAssessment(row,eligible,version,now=Date.now()) {
    if(eligible===null)return {status:'unknown',reason:'Application or service evidence unavailable'};
    if(!eligible)return {status:'inactive',reason:'Dependency inactive or application/service retired'};
    if(!row)return {status:'unknown',reason:'No observation reported for this dependency'};
    if(!version||!['published','deprecated'].includes(version.lifecycle))return {status:'unknown',reason:'Exact version evidence unavailable; historical observation only'};
    const observed=healthTime(row.observed_at),received=healthTime(row.reported_at);
    if(!Number.isFinite(now)||!Number.isFinite(observed)||!Number.isFinite(received)||observed>received||received>now)
      return {status:'unknown',reason:'Observation time or device clock cannot be established'};
    if(now-observed>=healthFreshMs)return {status:'stale',reason:'Observation is at least 24 hours old; current result unknown'};
    if(row.outcome==='success')return {status:'reported success',reason:'Owner reported a successful attempt; not independently verified'};
    if(row.outcome==='failure')return {status:'reported failure',reason:'Owner reported a failed attempt; not independently verified'};
    if(row.outcome==='unavailable')return {status:'unavailable',reason:'Owner reported observation unavailable; no attempt inferred'};
    return {status:'unknown',reason:'Unrecognized observation result'};
  }
  function healthRows(dependencies,reports,versions,apps,service,query='',now=Date.now()) {
    const rows=[];
    for(const dep of dependencies) {
      const app=apps.find(a=>a.app_key===dep.app_key),eligible=app&&service?healthEligible(dep,app,service):null;
      const saved=reports.filter(r=>r.service_key===dep.service_key&&healthDependencyKey(r)===healthDependencyKey(dep));
      for(const r of saved.length?saved:[null]){
        const v=r&&versions.find(x=>x.service_key===r.service_key&&x.contract_key===r.contract_key&&x.version===r.version);
        const assessment=healthAssessment(r,eligible,v,now);
        rows.push({app_key:dep.app_key,service_key:dep.service_key,contract_key:dep.contract_key,version:r?.version||'',
          appLabel:app?.name||dep.app_key,versionLabel:r?'v'+r.version+(v?' · '+v.lifecycle:' · not discoverable'):'No observed version',
          ...assessment,hasReport:!!r,outcomeLabel:r?.outcome||'Not reported',modeLabel:r?.sync_mode||'Not reported',
          errorLabel:r?(r.error_code||'None reported'):'Not reported',
          cursorLabel:r?.cursor_age_seconds==null?'Not reported':r.cursor_age_seconds+' seconds at observation',
          observedLabel:time(r?.observed_at),receivedLabel:time(r?.reported_at),
          attemptLabel:time(r?.last_attempt_at),successLabel:time(r?.last_success_at),reporterLabel:r?'Registry owner (manual observation)':'Not reported'});
      }
    }
    return find(rows,query,['app_key','service_key','contract_key','version','status','outcomeLabel']);
  }

  const activityCategories=['version','request','dependency','health'];
  const activityCategoryLabels={version:'Contract version',request:'Access request',dependency:'Dependency',health:'Health observation'};
  // UTC text includes PostgreSQL's six fractional digits. Preserve those
  // digits for both event ordering and the displayed time (no JS rounding).
  const activityTimestamp=value=>typeof value==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$/.test(value)&&
    Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,23)===value.slice(0,23);
  function validActivityEvent(row,owner,service,category) {
    if(!row||row.user_id!==owner||row.actor_id!==owner||!activityCategories.includes(row.category)||
      (service&&row.service_key!==service)||(category&&row.category!==category)||
      ![row.service_key,row.contract_key].every(x=>typeof x==='string'&&versionKey.test(x))||
      !Number.isInteger(row.revision)||row.revision<0||row.revision>2147483647||!activityTimestamp(row.occurred_at_utc))return false;
    const kind=row.category,app=row.app_key,ver=row.version,rev=row.revision;
    const appOk=typeof app==='string'&&versionKey.test(app),versionOk=typeof ver==='string'&&versionNumber.test(ver);
    const noHealth=row.observed_at_utc===null&&row.sync_mode===null&&row.error_code===null;
    const noRange=row.min_version===null&&row.max_version===null;
    const noDigest=row.specification_sha256===null;
    if(kind==='version'){
      const lifecycle={create:'draft',save:'draft',review:'draft',publish:'published',deprecate:'deprecated'};
      return app===null&&versionOk&&row.request_id===null&&noRange&&noHealth&&
        typeof row.specification_sha256==='string'&&/^[0-9a-f]{64}$/.test(row.specification_sha256)&&
        Object.hasOwn(lifecycle,row.action)&&row.result===lifecycle[row.action]&&(row.action==='create'?rev===0:rev>0)&&
        row.event_key===['version',row.service_key,row.contract_key,ver,rev].join(':');
    }
    if(kind==='request'){
      const actions={submit:['requested',0],review:['reviewed',1],approve:['approved',2],reject:['rejected',2]};
      const expected=Object.hasOwn(actions,row.action)?actions[row.action]:null;
      return appOk&&versionOk&&typeof row.request_id==='string'&&requestUuid.test(row.request_id)&&noRange&&noHealth&&noDigest&&
        !!expected&&row.result===expected[0]&&rev===expected[1]&&row.event_key===['request',row.request_id,rev].join(':');
    }
    if(kind==='dependency'){
      return appOk&&ver===null&&row.request_id===null&&noDigest&&noHealth&&
        ['create','save'].includes(row.action)&&(row.action==='create'?rev===0&&row.result==='active':rev>0)&&
        ['active','inactive'].includes(row.result)&&typeof row.min_version==='string'&&typeof row.max_version==='string'&&
        versionNumber.test(row.min_version)&&versionNumber.test(row.max_version)&&compareVersions(row.min_version,row.max_version)<0&&
        row.event_key===['dependency',app,row.service_key,row.contract_key,rev].join(':');
    }
    return appOk&&versionOk&&row.request_id===null&&noDigest&&noRange&&row.action==='report'&&
      healthOutcomes.includes(row.result)&&activityTimestamp(row.observed_at_utc)&&row.observed_at_utc<=row.occurred_at_utc&&
      healthModes.includes(row.sync_mode)&&(row.result==='failure'?healthErrors.includes(row.error_code):row.error_code===null)&&
      row.event_key===['health',app,row.service_key,row.contract_key,ver,rev].join(':');
  }
  function activityFailure(error) {
    const code=String(error?.code||'');
    if(['PGRST204','PGRST205','42P01','42703'].includes(code))return {status:'unavailable',message:'Activity history is not deployed in this database yet.'};
    if(['42501','28000','PGRST301','PGRST302','PGRST303'].includes(code))return {status:'error',message:'Activity history access denied for this account.'};
    if(code==='AK_INCOMPLETE')return {status:'error',message:'Activity history response was incomplete. Refresh to retry.'};
    if(code==='AK_SCOPE')return {status:'error',message:'Activity events could not be verified for this account, filters or ordering.'};
    return {status:'error',message:'Activity history could not be loaded. Refresh to retry.'};
  }
  function activityRows(events,query='') {
    // Explicit projection; never present unrecognized fields returned by an API.
    return find(events,query,['category','action','result','app_key','service_key','contract_key','version','request_id']).map(e=>{
      const kind=e.category;
      const title=kind==='version'?({create:'Draft created',save:'Draft saved',review:'Saved draft reviewed',publish:'Version published',deprecate:'Version deprecated'}[e.action]):
        kind==='request'?({submit:'Access request submitted',review:'Request reviewed',approve:'Registry approval recorded',reject:'Registry rejection recorded'}[e.action]):
        kind==='dependency'?(e.action==='create'?'Dependency declared':'Dependency declaration updated'):
        ({success:'Successful attempt reported',failure:'Failed attempt reported',unavailable:'Observation unavailable reported'}[e.result]);
      return {event_key:e.event_key,title,categoryLabel:activityCategoryLabels[kind],resultLabel:e.result,
        identityLabel:(e.app_key?e.app_key+' → ':'')+e.service_key+' · '+e.contract_key+(e.version?' · v'+e.version:''),
        revision:e.revision,occurredLabel:e.occurred_at_utc,actorLabel:'Registry owner',
        showDigest:kind==='version',digestLabel:e.specification_sha256,
        showRequest:kind==='request',requestLabel:e.request_id,
        showRange:kind==='dependency',rangeLabel:kind==='dependency'?e.min_version+' inclusive → '+e.max_version+' exclusive':'',
        showHealth:kind==='health',observedLabel:e.observed_at_utc,modeLabel:e.sync_mode,errorLabel:e.error_code||'None recorded',
        contextLabel:kind==='request'?'Historical registry decision only; no service access grant.':
          kind==='health'?'Historical owner observation; not independently verified current health.':
          kind==='dependency'?'Historical declaration revision; not current compatibility.':'Historical lifecycle event and digest.'};
    });
  }

  function adapter(factory) {
    if (typeof factory !== 'function') throw new Error('Registry factory required');
    return {
      async load(client, owner) {
        if (!client) return { status: 'signed-out', apps: [], services: [], contracts: [] };
        try {
          const registry = factory(client, owner ? {owner} : undefined);
          const [apps, services] = await Promise.all([registry.listApps(), registry.listServices()]);
          return { status: 'ready', apps, services, contracts: [] };
        } catch (error) { return { ...classify(error), apps: [], services: [], contracts: [] }; }
      },
      async register(client, kind, metadata, owner) {
        if (!client || !owner || !['app','service'].includes(kind))
          return {status:'error',message:'Sign in before registering metadata.'};
        try {
          const registry=factory(client,{owner});
          const key=metadata[kind==='app'?'app_key':'service_key'];
          const result=await (kind==='app'?registry.registerApp(metadata):registry.registerService(metadata));
          if (!result || result.kind!==kind || result.key!==key || !['created','already_registered'].includes(result.status))
            return registrationFailure(null);
          return {status:result.status,key,message:result.status==='created'
            ? 'Registered '+key+' as proposed metadata. No service access was granted.'
            : 'Key '+key+' is already registered. The existing entry was not changed.'};
        } catch (error) { return registrationFailure(error); }
      },
      async activity(client,service,category,owner) {
        if(!client||!owner)return {...activityFailure({code:'28000'}),events:[],total:0};
        try {
          const result=await factory(client,{owner}).listActivity(service,category);
          const events=result?.events,total=result?.total;
          if(!Array.isArray(events)||!Number.isSafeInteger(total)||total<0||events.length!==Math.min(total,100))throw {code:'AK_INCOMPLETE'};
          if(events.some(e=>!validActivityEvent(e,owner,service,category))||new Set(events.map(e=>e.event_key)).size!==events.length)
            throw {code:'AK_SCOPE'};
          for(let i=1;i<events.length;i++){
            const previous=events[i-1],next=events[i];
            if(previous.occurred_at_utc<next.occurred_at_utc||
              (previous.occurred_at_utc===next.occurred_at_utc&&previous.event_key>=next.event_key))throw {code:'AK_SCOPE'};
          }
          return {status:'ready',events,total};
        }catch(error){return {...activityFailure(error),events:[],total:0};}
      },
      async health(client,service,owner) {
        if(!client||!service||!owner)return {...healthFailure({code:'28000'}),dependencies:[],reports:[],versions:[]};
        try {
          const api=factory(client,{owner});
          const [dependencies,reports,versions]=await Promise.all([api.listDependencies(service),api.listHealth(service),api.listContractMetadata(service)]);
          if(dependencies.some(d=>!validDependency(d,service))||reports.some(r=>!validHealthRow(r,service,owner)||
            !dependencies.some(d=>healthDependencyKey(d)===healthDependencyKey(r))))throw {code:'AK_SCOPE'};
          return {status:'ready',dependencies,reports,versions};
        }catch(error){return {...healthFailure(error),dependencies:[],reports:[],versions:[]};}
      },
      async reportHealth(client,change,owner) {
        if(!client||!owner)return healthFailure({code:'28000'});
        try {
          const data=await factory(client,{owner}).reportHealth(change),report=change.report;
          const revision=change.expected_revision===null?0:change.expected_revision+1;
          if(!data||data.revision!==revision||['app_key','service_key','contract_key','version','outcome'].some(k=>data[k]!==report[k]))
            return healthFailure(null);
          return {status:'ready',message:'Owner observation saved. This is not an independent service health check.'};
        }catch(error){return healthFailure(error);}
      },
      async dependencies(client,service,owner) {
        if(!client||!service||!owner)return {...dependencyFailure({code:'28000'}),dependencies:[],versions:[],complete:false};
        try {
          const api=factory(client,{owner}),dependencies=await api.listDependencies(service);
          if(dependencies.some(d=>!validDependency(d,service)))throw {code:'AK_SCOPE'};
          // Missing version evidence is distinct from an empty, complete directory.
          try{return {status:'ready',dependencies,versions:await api.listExactContracts(service),complete:true};}
          catch{return {status:'ready',dependencies,versions:[],complete:false,message:'Exact contract evidence unavailable; compatibility is unknown.'};}
        }catch(error){return {...dependencyFailure(error),dependencies:[],versions:[],complete:false};}
      },
      async changeDependency(client,change,owner) {
        if(!client||!owner)return dependencyFailure({code:'28000'});
        try {
          const data=await factory(client,{owner}).changeDependency(change);
          const revision=change.action==='create'?0:change.expected_revision+1,m=change.metadata;
          if(!data||data.action!==change.action||data.revision!==revision||['app_key','service_key','contract_key'].some(k=>data[k]!==m[k]))
            return dependencyFailure(null);
          return {status:'ready',message:'Dependency declaration saved. Compatibility is metadata only; no service access was granted.'};
        }catch(error){return dependencyFailure(error);}
      },
      async requests(client,owner) {
        if(!client||!owner)return {...requestFailure({code:'28000'}),requests:[]};
        try{return {status:'ready',requests:await factory(client,{owner}).listRequests()};}
        catch(error){return {...requestFailure(error),requests:[]};}
      },
      async requestVersions(client,service,owner) {
        if(!client||!owner||!service)return {...requestFailure({code:'28000'}),versions:[]};
        try {
          const rows=await factory(client,{owner}).listContractMetadata(service);
          return {status:'ready',versions:rows.filter(row=>row.lifecycle==='published'&&versionKey.test(row.contract_key)&&versionNumber.test(row.version))};
        }catch(error){return {...requestFailure(error),versions:[]};}
      },
      async approvalTarget(client,saved,owner) {
        if(!client||!saved||!owner)return {status:'unknown',message:'Target eligibility unavailable. Cancel and retry the check.'};
        try {
          const rows=await factory(client,{owner}).listContractMetadata(saved.service_key);
          const target=rows.find(v=>v.contract_key===saved.contract_key&&v.version===saved.version);
          return target?.lifecycle==='published'?{status:'eligible',message:'Target is currently published. The server will check eligibility again.'}:
            {status:'ineligible',message:'Target is no longer published. Approval is unavailable; cancel and reject instead.'};
        }catch{return {status:'unknown',message:'Target eligibility could not be verified. Cancel and retry the check.'};}
      },
      async changeRequest(client,change,owner) {
        if(!client||!owner)return requestFailure({code:'28000'});
        try {
          const data=await factory(client,{owner}).changeRequest(change);
          const status={submit:'requested',review:'reviewed',approve:'approved',reject:'rejected'}[change.action];
          const revision=change.action==='submit'?0:change.expected_revision+1;
          if(!data||data.request_id!==change.request_id||data.action!==change.action||data.status!==status||data.revision!==revision)
            return requestFailure(null);
          const messages={submit:'Access request submitted as registry metadata.',review:'Owner review recorded.',approve:'Registry approval recorded. No service access was granted.',reject:'Registry rejection recorded. Service permissions were not changed.'};
          return {status:'ready',message:messages[change.action]};
        }catch(error){return requestFailure(error);}
      },
      async managedContracts(client,serviceKey,owner) {
        if(!client||!owner||!serviceKey)return {status:'error',message:'Choose a registered service while signed in.',contracts:[]};
        try { return {status:'ready',contracts:await factory(client,{owner}).listManagedContracts(serviceKey)}; }
        catch(error){return {...lifecycleFailure(error),contracts:[]};}
      },
      async changeVersion(client,change,owner) {
        if(!client||!owner)return lifecycleFailure({code:'28000'});
        try {
          const data=await factory(client,{owner}).changeVersion(change);
          const expected=change.action==='create'?0:change.expected_revision+1;
          const lifecycle=change.action==='publish'?'published':change.action==='deprecate'?'deprecated':'draft';
          if(!data||data.action!==change.action||data.service_key!==change.service_key||
            data.contract_key!==change.contract_key||data.version!==change.version||
            data.revision!==expected||data.lifecycle!==lifecycle)return lifecycleFailure(null);
          const labels={create:'Draft created.',save:'Draft saved. Review is required again.',review:'Saved draft reviewed by the registry owner.',publish:'Version published. No service access was granted.',deprecate:'Version deprecated; published content is preserved.'};
          return {status:'ready',message:labels[change.action]};
        } catch(error){return lifecycleFailure(error);}
      },
      async contracts(client, serviceKey, owner) {
        if (!client || !serviceKey) return { status: 'ready', contracts: [] };
        try {
          // Preserve the original A1C adapter contract for an authenticated
          // client without an explicit owner option; RLS still governs reads.
          // This legacy route may return JS-rounded JSON, so withhold the
          // specification rather than display it as exact.
          if(!owner){
            const rows=await factory(client).listContracts(serviceKey);
            return {status:'ready',contracts:rows.map(({specification,...row})=>({...row,specification_text:null}))};
          }
          const registry=factory(client,{owner});
          try{return {status:'ready',contracts:await registry.listExactContracts(serviceKey)};}
          catch(error){
            // Pre-R2B databases still support the A1B published directory. Do
            // not show the lossy object representation or claim it is exact.
            if(!['42P01','PGRST205','42703','PGRST204'].includes(String(error?.code||'')))throw error;
            return {status:'ready',contracts:(await registry.listContractMetadata(serviceKey)).map(row=>({...row,specification_text:null}))};
          }
        }catch(error){return {...classify(error),contracts:[]};}
      }
    };
  }
  const tabs = Object.freeze(['apps','services','library','manage','requests','dependencies','health','activity']);
  const find = (rows,query,fields) => {
    const term = String(query || '').trim().toLocaleLowerCase();
    return rows.filter(row => !term || fields.some(key => String(row[key] ?? '').toLocaleLowerCase().includes(term)));
  };
  const realms = value => Array.isArray(value) && value.length
    ? value.map(item => typeof item === 'string' ? item : JSON.stringify(item)).join(' · ') : 'Not declared';
  const time = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : 'Not recorded';
  function applicationRows(rows,query) {
    return find(rows,query,['name','app_key','lifecycle']).map(row=>({...row,
      offlineLabel:row.offline_capable ? 'Offline capability declared' : 'Offline capability not declared',
      realmsLabel:realms(row.identity_realms),updatedLabel:time(row.updated_at),
      repositoryLabel:row.repository_url||'Not declared',homeLabel:row.home_url||'Not declared',
      legacyLabel:row.legacy_app_id||'Not linked'
    }));
  }
  function serviceRows(rows,query) {
    return find(rows,query,['name','service_key','lifecycle','maintainer']).map(row=>({...row,
      realmsLabel:realms(row.identity_realms),maintainerLabel:row.maintainer||'Not declared',
      discoveryLabel:row.discovery_url||'Not declared',endpointLabel:row.endpoint_url||'Not declared',
      updatedLabel:time(row.updated_at)
    }));
  }
  function versionRows(rows,query) {
    return find(rows,query,['contract_key','version','lifecycle']).map(row=>{
      const spec=typeof row.specification_text==='string'?row.specification_text:null;
      return {...row,publishedLabel:time(row.published_at),deprecatedLabel:time(row.deprecated_at),
        digestLabel:row.specification_sha256||'Not recorded',
        specificationLabel:spec===null?'Exact specification text unavailable. Install the separately approved R2B migration; no approximate values are displayed.':
          spec.length>64000?spec.slice(0,64000)+'\n… Preview truncated at 64,000 characters.':spec};
    });
  }
  function requestRows(rows,query) {
    return find(rows,query,['app_key','service_key','contract_key','version','status','purpose']).map(row=>({...row,
      scopesLabel:row.requested_scopes.join(' · '),requestedLabel:time(row.requested_at),reviewedLabel:time(row.reviewed_at),decidedLabel:time(row.decided_at),
      reviewLabel:row.review_note||'Not recorded',decisionLabel:row.decision_note||'Not recorded',
      reviewerLabel:row.reviewed_by?'Registry owner':'Not recorded',deciderLabel:row.decided_by?'Registry owner':'Not recorded'
    }));
  }
  const api = { adapter, classify, tabs, applicationRows, serviceRows, versionRows, registrationMetadata, registrationFailure, versionChange, allowedVersionAction, lifecycleFailure, requestChange, requestFailure, requestTarget, requestRows, allowedRequestAction, compareVersions, dependencyChange, dependencyEditor, dependencyFailure, dependencyAssessment, dependencyRows, dependencyImpact, createDependencySnapshot, dependencyIdentity, compareCandidate, healthDependencyKey, healthEligible, healthEditor, healthChange, healthFailure, healthAssessment, healthRows, activityRows, activityFailure };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.AkatsukiContractsView = api;
})();
