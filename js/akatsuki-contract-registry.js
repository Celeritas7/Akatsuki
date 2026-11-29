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
      // Separate owner-only management read. Keep the discovery API unchanged.
      listManagedContracts: serviceKey => {
        if (!owner || typeof serviceKey!=='string' || !/^[a-z0-9][a-z0-9_-]{1,63}$/.test(serviceKey))
          throw new Error('Owner and valid service key required');
        return query('akatsuki_contract_versions',q=>q.eq('service_key',serviceKey).order('contract_key').order('version'),
          row=>row.service_key===serviceKey && ['draft','published','deprecated','retired'].includes(row.lifecycle) &&
            typeof row.contract_key==='string' && typeof row.version==='string' &&
            Number.isInteger(row.revision) && row.revision>=0 &&
            row.specification && typeof row.specification==='object' && !Array.isArray(row.specification),
          columns.akatsuki_contract_versions+',revision,reviewed_at,reviewed_sha256');
      },
      changeVersion: async change => {
        if (!owner) throw new Error('Owner required');
        const {data,error}=await client.rpc('akatsuki_contract_version_change',{
          p_action:change.action,p_service_key:change.service_key,p_contract_key:change.contract_key,
          p_version:change.version,p_expected_revision:change.expected_revision,p_specification:change.specification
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
