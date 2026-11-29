/* A1C: read-only presentation adapter. Never registers or deploys contracts. */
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
      async contracts(client, serviceKey, owner) {
        if (!client || !serviceKey) return { status: 'ready', contracts: [] };
        try { return { status: 'ready', contracts: await factory(client, owner ? {owner} : undefined).listContracts(serviceKey) }; }
        catch (error) { return { ...classify(error), contracts: [] }; }
      }
    };
  }
  const tabs = Object.freeze(['apps','services','library']);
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
      const spec=JSON.stringify(row.specification??{},null,2);
      return {...row,publishedLabel:time(row.published_at),deprecatedLabel:time(row.deprecated_at),
        digestLabel:row.specification_sha256||'Not recorded',
        specificationLabel:spec.length>64000?spec.slice(0,64000)+'\n… Preview truncated at 64,000 characters.':spec};
    });
  }
  const api = { adapter, classify, tabs, applicationRows, serviceRows, versionRows };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.AkatsukiContractsView = api;
})();
