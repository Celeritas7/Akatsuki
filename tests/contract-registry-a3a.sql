-- A3A: isolated synthetic dependency registration/ownership/atomicity.
begin;
do $$
begin
  if has_function_privilege('anon','public.akatsuki_contract_dependency_change(text,integer,jsonb)','EXECUTE')
    or not has_function_privilege('authenticated','public.akatsuki_contract_dependency_change(text,integer,jsonb)','EXECUTE')
    or has_table_privilege('anon','public.akatsuki_contract_dependencies','SELECT')
    or has_table_privilege('anon','public.akatsuki_contract_dependency_events','SELECT')
    or has_table_privilege('authenticated','public.akatsuki_contract_dependencies','INSERT,UPDATE,DELETE,TRUNCATE')
    or has_table_privilege('authenticated','public.akatsuki_contract_dependency_events','INSERT,UPDATE,DELETE,TRUNCATE')
  then raise exception 'Unsafe dependency privileges'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','66666666-6666-4666-8666-666666666666',true);
select public.akatsuki_contract_register('app','{"app_key":"a3a-app","name":"Dependency app"}');
select public.akatsuki_contract_register('service','{"service_key":"a3a-service","name":"Dependency service"}');
do $$
declare
  m jsonb:='{"app_key":"a3a-app","service_key":"a3a-service","contract_key":"lex-v1","min_version":"1.2.0","max_version":"2.0.0","required_operations":["content.read"],"optional_operations":["progress.read_own"],"auth_mode":"user-jwt","importance":"required","offline_fallback":true,"active":true}';
  bad jsonb;
  r jsonb;
  saved jsonb;
  before_registry jsonb;
  after_registry jsonb;
begin
  before_registry:=jsonb_build_object(
    'apps',(select jsonb_agg(to_jsonb(a)) from public.akatsuki_contract_apps a),
    'services',(select jsonb_agg(to_jsonb(s)) from public.akatsuki_contract_services s),
    'versions',(select jsonb_agg(to_jsonb(v)) from public.akatsuki_contract_versions v),
    'requests',(select jsonb_agg(to_jsonb(q)) from public.akatsuki_contract_requests q));
  foreach bad in array array[
    m||'{"user_id":"foreign"}',m||'{"grant":true}',m||'{"min_version":"01.2.0"}',
    m||'{"min_version":"2.0.0"}',m||'{"min_version":"1.10.0","max_version":"1.2.0"}',
    m||'{"required_operations":[]}',m||'{"required_operations":["content.*"]}',
    m||'{"required_operations":[3]}',m||'{"optional_operations":["content.read"]}',
    m||'{"required_operations":["content.read","content.read"]}',m||'{"auth_mode":" "}',
    m||'{"importance":"admin"}',m||'{"offline_fallback":"yes"}',m||'{"active":false}',
    m-'required_operations'
  ] loop
    begin
      perform public.akatsuki_contract_dependency_change('create',null,bad);
      raise exception 'Invalid declaration accepted';
    exception when invalid_parameter_value then null; end;
  end loop;
  begin
    perform public.akatsuki_contract_dependency_change('create',null,m||'{"app_key":"other-app"}');
    raise exception 'Unregistered application accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.akatsuki_contract_dependency_change('create',null,m||'{"service_key":"other-service"}');
    raise exception 'Unregistered service accepted';
  exception when insufficient_privilege then null; end;
  if exists(select 1 from public.akatsuki_contract_dependencies) or exists(select 1 from public.akatsuki_contract_dependency_events)
  then raise exception 'Rejected inputs mutated registry'; end if;

  -- May declare a future contract; compatibility will be unknown until evidence exists.
  r:=public.akatsuki_contract_dependency_change('create',null,m);
  if r->>'action'<>'create' or (r->>'revision')::int<>0 then raise exception 'Create failed'; end if;
  begin
    perform public.akatsuki_contract_dependency_change('create',null,m);
    raise exception 'Duplicate declaration accepted';
  exception when unique_violation then null; end;
  r:=public.akatsuki_contract_dependency_change('save',0,m||'{"min_version":"1.10.0","active":false,"importance":"optional"}');
  if (r->>'revision')::int<>1 then raise exception 'Save failed'; end if;
  select to_jsonb(d) into strict saved from public.akatsuki_contract_dependencies d;
  if saved->>'min_version'<>'1.10.0' or saved->>'active'<>'false' or saved->>'importance'<>'optional'
  then raise exception 'Declaration not preserved'; end if;
  begin
    perform public.akatsuki_contract_dependency_change('save',0,m);
    raise exception 'Stale edit accepted';
  exception when serialization_failure then null; end;
  if saved is distinct from (select to_jsonb(d) from public.akatsuki_contract_dependencies d)
    or (select count(*) from public.akatsuki_contract_dependency_events)<>2
    or not exists(select 1 from public.akatsuki_contract_dependency_events where revision=0 and declaration=m)
    or not exists(select 1 from public.akatsuki_contract_dependency_events where revision=1 and declaration->>'active'='false')
  then raise exception 'Revision or atomic journal failure'; end if;
  begin
    update public.akatsuki_contract_dependencies set active=true;
    raise exception 'Direct declaration write allowed';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.akatsuki_contract_dependency_events;
    raise exception 'Direct journal write allowed';
  exception when insufficient_privilege then null; end;
  after_registry:=jsonb_build_object(
    'apps',(select jsonb_agg(to_jsonb(a)) from public.akatsuki_contract_apps a),
    'services',(select jsonb_agg(to_jsonb(s)) from public.akatsuki_contract_services s),
    'versions',(select jsonb_agg(to_jsonb(v)) from public.akatsuki_contract_versions v),
    'requests',(select jsonb_agg(to_jsonb(q)) from public.akatsuki_contract_requests q));
  if before_registry is distinct from after_registry then raise exception 'Dependency altered unrelated registry'; end if;
  raise notice 'PASS A3A valid declarations, numeric range, strict allowlist, duplicate/stale denial, disable and atomic journal';
end $$;
select set_config('request.jwt.claim.sub','77777777-7777-4777-8777-777777777777',true);
do $$
declare m jsonb:='{"app_key":"a3a-app","service_key":"a3a-service","contract_key":"lex-v1","min_version":"1.0.0","max_version":"2.0.0","required_operations":["content.read"],"optional_operations":[],"auth_mode":"user-jwt","importance":"required","offline_fallback":false,"active":true}';
begin
  if exists(select 1 from public.akatsuki_contract_dependencies) or exists(select 1 from public.akatsuki_contract_dependency_events)
  then raise exception 'Foreign records visible'; end if;
  begin
    perform public.akatsuki_contract_dependency_change('save',1,m);
    raise exception 'Foreign mutation allowed';
  exception when insufficient_privilege then null; end;
  perform public.akatsuki_contract_register('app','{"app_key":"a3a-app","name":"Other app"}');
  perform public.akatsuki_contract_register('service','{"service_key":"a3a-service","name":"Other service"}');
  perform public.akatsuki_contract_dependency_change('create',null,m);
  if (select count(*) from public.akatsuki_contract_dependencies)<>1 or (select count(*) from public.akatsuki_contract_dependency_events)<>1
  then raise exception 'Same-key ownership isolation failed'; end if;
  raise notice 'PASS A3A owner-scoped same-key independence and cross-owner denial';
end $$;
select set_config('request.jwt.claim.sub','',true);
do $$
begin
  begin
    perform public.akatsuki_contract_dependency_change('create',null,'{}');
    raise exception 'Missing identity accepted';
  exception when invalid_authorization_specification then null; end;
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','66666666-6666-4666-8666-666666666666',true);
do $$
begin
  begin
    perform public.akatsuki_contract_dependency_change('create',null,'{}');
    raise exception 'Anonymous RPC accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform count(*) from public.akatsuki_contract_dependencies;
    raise exception 'Anonymous records readable';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS A3A anonymous denial and missing identity';
end $$;
reset role;
rollback;
