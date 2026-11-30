/* A1B: metadata registration/discovery. Pass the authenticated Akatsuki-project Supabase client.
   This is not service authorization, contract approval, or a vocabulary API client. */
(function () {
  function Registry(client, options = {}) {
    if (!client || typeof client.rpc !== 'function' || typeof client.from !== 'function')
      throw new Error('Authenticated Supabase client required');

    // The workspace supplies its authenticated owner explicitly. Existing SDK callers
    // remain compatible; database RLS is authoritative for every read.
    const owner = options.owner;
    const columns = {
      akatsuki_contract_apps: 'user_id,app_key,name,lifecycle,offline_capable,identity_realms,repository_url,home_url,legacy_app_id,updated_at',
      akatsuki_contract_services: 'user_id,service_key,name,lifecycle,maintainer,identity_realms,discovery_url,endpoint_url,updated_at',
      akatsuki_contract_versions: 'user_id,service_key,contract_key,version,lifecycle,specification,specification_sha256,published_at,deprecated_at'
    };
    const versionMetadata='user_id,service_key,contract_key,version,lifecycle,specification_sha256,published_at,deprecated_at';
    const versionTextColumns=versionMetadata+',specification_text';
    const versionTable='akatsuki_contract_versions',versionTextView='akatsuki_contract_version_text';
    const validService=key=>typeof key==='string'&&/^[a-z0-9][a-z0-9_-]{1,63}$/.test(key);
    const validVersionIdentity=(row,key)=>row.service_key===key&&typeof row.contract_key==='string'&&typeof row.version==='string';
    const discoverable=(row,key)=>validVersionIdentity(row,key)&&['published','deprecated'].includes(row.lifecycle);
    const publishedQuery=key=>q=>q.eq('service_key',key).in('lifecycle',['published','deprecated']).order('contract_key').order('version');
    async function query(table, configure, validate = () => true, selectedColumns = columns[table]) {
      const q = owner ? client.from(table).select(selectedColumns, {count:'exact'}).eq('user_id',owner)
        : client.from(table).select('*');
      const request = configure(q);
      const {data,error,count} = await (owner ? request.limit(250) : request);
      if (error) throw error;
      if (owner && (!Array.isArray(data) || !Number.isInteger(count) || count !== data.length || data.length > 250))
        throw {code:'AK_INCOMPLETE'};
      if (owner && data.some(row => row.user_id !== owner || !validate(row)))
        throw {code:'AK_SCOPE'};
      return data;
    }

    async function register(kind, metadata) {
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
        throw new Error('Registration metadata must be an object');
      const {data,error} = await client.rpc('akatsuki_contract_register', {
        p_kind:kind,p_metadata:metadata
      });
      if (error) throw error;
      return data;
    }

    return Object.freeze({
      registerApp: metadata => register('app',metadata),
      registerService: metadata => register('service',metadata),
      listApps: () => query('akatsuki_contract_apps',q => q.order('app_key')),
      listServices: () => query('akatsuki_contract_services',q => q.order('service_key')),
      // A3C: one ordered, bounded history read; exact count distinguishes a
      // complete recent slice from a truncated/failed response.
      listActivity: async (serviceKey='',category='') => {
        if(!owner||(serviceKey!==''&&!validService(serviceKey))||
          !['','version','request','dependency','health'].includes(category))throw {code:'AK_SCOPE'};
        let q=client.from('akatsuki_contract_activity').select(
          'user_id,actor_id,event_key,category,app_key,service_key,contract_key,version,request_id,revision,action,result,occurred_at_utc,specification_sha256,min_version,max_version,observed_at_utc,sync_mode,error_code',
          {count:'exact'}).eq('user_id',owner);
        if(serviceKey)q=q.eq('service_key',serviceKey);
        if(category)q=q.eq('category',category);
        const {data,error,count}=await q.order('event_at',{ascending:false}).order('event_key',{ascending:true}).limit(100);
        if(error)throw error;
        if(!Array.isArray(data)||!Number.isSafeInteger(count)||count<0||data.length!==Math.min(count,100))throw {code:'AK_INCOMPLETE'};
        if(data.some(row=>!row||row.user_id!==owner||row.actor_id!==owner||
          (serviceKey&&row.service_key!==serviceKey)||(category&&row.category!==category)))throw {code:'AK_SCOPE'};
        return {events:data,total:count};
      },
      // A3B observations are owned reports, not downstream service health probes.
      listHealth: serviceKey => {
        if(!owner||!validService(serviceKey))throw new Error('Owner and valid service key required');
        return query('akatsuki_contract_health',q=>q.eq('service_key',serviceKey).order('contract_key').order('app_key').order('version'),
          row=>validVersionIdentity(row,serviceKey)&&typeof row.app_key==='string'&&
            Number.isInteger(row.revision)&&row.revision>=0&&row.reported_by===owner,
          'user_id,app_key,service_key,contract_key,version,revision,outcome,sync_mode,error_code,cursor_age_seconds,observed_at,reported_at,reported_by,last_attempt_at,last_success_at');
      },
      reportHealth: async change => {
        if(!owner)throw new Error('Owner required');
        const {data,error}=await client.rpc('akatsuki_contract_health_report',{
          p_expected_revision:change.expected_revision,p_report:change.report
        });
        if(error)throw error;
        return data;
      },
      // Dependency declarations never grant access. Only the owner can write via RPC.
      listDependencies: serviceKey => {
        if(!owner||!validService(serviceKey))throw new Error('Owner and valid service key required');
        return query('akatsuki_contract_dependencies',q=>q.eq('service_key',serviceKey).order('contract_key').order('app_key'),
          row=>row.service_key===serviceKey&&typeof row.app_key==='string'&&typeof row.contract_key==='string'&&
            Number.isInteger(row.revision)&&row.revision>=0&&typeof row.active==='boolean',
          'user_id,app_key,service_key,contract_key,min_version,max_version,required_operations,optional_operations,auth_mode,importance,offline_fallback,active,revision,created_at,updated_at');
      },
      changeDependency: async change => {
        if(!owner)throw new Error('Owner required');
        const {data,error}=await client.rpc('akatsuki_contract_dependency_change',{
          p_action:change.action,p_expected_revision:change.expected_revision,p_metadata:change.metadata
        });
        if(error)throw error;
        return data;
      },
      // Access request records are metadata only. They never authorize service calls.
      listRequests: () => {
        if (!owner) throw new Error('Owner required');
        return query('akatsuki_contract_requests',q=>q.order('requested_at',{ascending:false}).order('request_id'),
          row=>typeof row.request_id==='string' && /^[0-9a-f-]{36}$/.test(row.request_id) &&
            ['app_key','service_key','contract_key','version','purpose'].every(k=>typeof row[k]==='string') &&
            Array.isArray(row.requested_scopes) && row.requested_scopes.every(x=>typeof x==='string') &&
            Object.hasOwn({requested:0,reviewed:1,approved:2,rejected:2},row.status) &&
            row.revision==={requested:0,reviewed:1,approved:2,rejected:2}[row.status] &&
            (row.status==='requested'||row.reviewed_by===owner) &&
            (!['approved','rejected'].includes(row.status)||row.decided_by===owner),
          'user_id,request_id,app_key,service_key,contract_key,version,requested_scopes,purpose,status,revision,requested_at,reviewed_at,reviewed_by,review_note,decided_at,decided_by,decision_note');
      },
      changeRequest: async change => {
        if (!owner) throw new Error('Owner required');
        const {data,error}=await client.rpc('akatsuki_contract_request_change',{
          p_action:change.action,p_request_id:change.request_id,p_expected_revision:change.expected_revision,p_payload:change.payload
        });
        if(error)throw error;
        return data;
      },
      // R2B: browser management and library use canonical text. The A1B
      // legacy listContracts helper remains available to existing consumers.
      listManagedContracts: serviceKey => {
        if(!owner||!validService(serviceKey))throw new Error('Owner and valid service key required');
        return query(versionTextView,q=>q.eq('service_key',serviceKey).order('contract_key').order('version'),
          row=>validVersionIdentity(row,serviceKey)&&['draft','published','deprecated','retired'].includes(row.lifecycle)&&
            Number.isInteger(row.revision)&&row.revision>=0&&typeof row.specification_text==='string',
          versionTextColumns+',revision,reviewed_at,reviewed_sha256');
      },
      listExactContracts: serviceKey => {
        if(!owner||!validService(serviceKey))throw new Error('Owner and valid service key required');
        return query(versionTextView,publishedQuery(serviceKey),
          row=>discoverable(row,serviceKey)&&typeof row.specification_text==='string',versionTextColumns);
      },
      listContractMetadata: serviceKey => {
        if(!owner||!validService(serviceKey))throw new Error('Owner and valid service key required');
        return query(versionTable,publishedQuery(serviceKey),row=>discoverable(row,serviceKey),versionMetadata);
      },
      changeVersion: async change => {
        if (!owner) throw new Error('Owner required');
        const {data,error}=await client.rpc('akatsuki_contract_version_change_text',{
          p_action:change.action,p_service_key:change.service_key,p_contract_key:change.contract_key,
          p_version:change.version,p_expected_revision:change.expected_revision,p_specification_text:change.specification_text
        });
        if(error)throw error;
        return data;
      },
      // Only published/deprecated versions are discoverable by consumers.
      listContracts: serviceKey => {
        if (typeof serviceKey !== 'string' || !/^[a-z0-9][a-z0-9_-]{1,63}$/.test(serviceKey))
          throw new Error('Valid service key required');
        return query('akatsuki_contract_versions',q => q.eq('service_key',serviceKey)
          .in('lifecycle',['published','deprecated']).order('contract_key').order('version'),
          row => row.service_key===serviceKey && ['published','deprecated'].includes(row.lifecycle));
      }
    });
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = Registry;
  else window.AkatsukiContractRegistry = Registry;
})();
