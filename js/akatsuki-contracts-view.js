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
    return {status:'error',message:'Registration was not confirmed. Refresh the directory before retrying; the same key cannot overwrite an existing entry.'};
  }
  const versionKey=/^[a-z0-9][a-z0-9_-]{1,63}$/;
  const versionNumber=/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
  function versionChange(service,editor) {
    const action=editor?.action,key=String(editor?.key??'').trim(),version=String(editor?.version??'').trim();
    if (typeof service!=='string' || !versionKey.test(service) || !versionKey.test(key)) throw new Error('Contract key must have 2–64 lowercase letters, digits, underscores or hyphens.');
    if (!versionNumber.test(version)) throw new Error('Use a canonical numeric version such as 1.0.0 (no leading zeros).');
    if (!['create','save','review','publish','deprecate'].includes(action)) throw new Error('Invalid lifecycle action.');
    const revision=action==='create'?null:editor.revision;
    if (action!=='create' && (!Number.isInteger(revision)||revision<0||revision>=2147483647))
      throw new Error('Invalid saved revision. Refresh versions.');
    let specification=null;
    if (action==='create'||action==='save') {
      try { specification=JSON.parse(editor.spec); } catch { throw new Error('Enter valid JSON for the specification.'); }
      if (!specification || typeof specification!=='object'||Array.isArray(specification))
        throw new Error('Specification must be a JSON object.');
      if (new TextEncoder().encode(JSON.stringify(specification)).length>32768)
        throw new Error('Specification is too large (maximum 32 KiB).');
    }
    return {action,service_key:service,contract_key:key,version,expected_revision:revision,specification};
  }
  function lifecycleFailure(error) {
    const code=String(error?.code||'');
    if (['PGRST202','PGRST204','PGRST205','42703','42883','42P01'].includes(code))
      return {status:'unavailable',message:'Contract lifecycle is not deployed in this database yet. Published discovery remains separate.'};
    if (['42501','28000','PGRST301','PGRST302','PGRST303'].includes(code))
      return {status:'error',message:'Contract lifecycle access denied. Check your session and permissions.'};
    if (code==='23505') return {status:'error',message:'This version already exists. No existing version was overwritten.'};
    if (code==='40001') return {status:'error',message:'The saved version changed. Cancel and refresh versions before retrying.'};
    if (code==='55000') return {status:'error',message:'Lifecycle transition rejected. Refresh and check the saved review and version state.'};
    if (code==='22023') return {status:'error',message:'Version or specification rejected. Check the numeric version and JSON object size.'};
    if (code==='54000'||code==='AK_INCOMPLETE') return {status:'error',message:'Complete version directory unavailable (250-version limit per service).'};
    if (code==='AK_SCOPE') return {status:'error',message:'Version results could not be verified for this account and service.'};
    return {status:'error',message:'Lifecycle action was not confirmed. Refresh versions to check the saved state before retrying.'};
  }
  function allowedVersionAction(action,row,retired=false) {
    if (!row || !versionKey.test(row.contract_key) || !versionNumber.test(row.version)) return false;
    if (action==='deprecate') return row.lifecycle==='published'&&!row.deprecated_at;
    if (retired || row.lifecycle!=='draft') return false;
    if (action==='save') return true;
    if (action==='review') return !row.reviewed_at && !row.reviewed_sha256;
    return action==='publish'&&!!row.reviewed_at&&/^[0-9a-f]{64}$/.test(row.reviewed_sha256||'');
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
        try { return { status: 'ready', contracts: await factory(client, owner ? {owner} : undefined).listContracts(serviceKey) }; }
        catch (error) { return { ...classify(error), contracts: [] }; }
      }
    };
  }
  const tabs = Object.freeze(['apps','services','library','manage']);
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
  const api = { adapter, classify, tabs, applicationRows, serviceRows, versionRows, registrationMetadata, registrationFailure, versionChange, allowedVersionAction, lifecycleFailure };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.AkatsukiContractsView = api;
})();
