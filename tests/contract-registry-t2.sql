-- T2 disposable PostgreSQL fixture only. No real service grant or deployment.
-- The shared spec is passed by the CI command, never fetched from a network.
begin;
select set_config('t2.pilot_spec', :'pilot_spec', true);
set local role authenticated;
select set_config('request.jwt.claim.sub','99999999-9999-4999-8999-999999999999',true);
select public.akatsuki_contract_register('app','{"app_key":"solitro-pilot","name":"Isolated Solitro server consumer"}');
select public.akatsuki_contract_register('service','{"service_key":"solitro","name":"Solitro repository-only service"}');
do $$
declare
  raw text:=current_setting('t2.pilot_spec');
  saved text;
  digest text;
  target jsonb:='{"app_key":"solitro-pilot","service_key":"solitro","contract_key":"solitro-stations-v1","version":"1.0.0","requested_scopes":["stations.read"],"purpose":"Isolated station lookup pilot only"}';
  dep jsonb:='{"app_key":"solitro-pilot","service_key":"solitro","contract_key":"solitro-stations-v1","min_version":"1.0.0","max_version":"2.0.0","required_operations":["stations.read"],"optional_operations":[],"auth_mode":"scoped-server-credential","importance":"required","offline_fallback":false,"active":true}';
  request_id_a uuid:='99999999-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  before_version jsonb;
  before_dep jsonb;
begin
  if raw::jsonb->>'contract_status'<>'repository-only-not-deployed'
    or raw::jsonb->'operations'<>'["stations.read"]'::jsonb
    or raw::jsonb->'auth_modes'<>'["scoped-server-credential"]'::jsonb
    or raw::jsonb#>>'{route,service_scope}'<>'stations:read'
    or raw::jsonb->>'registry_approval'<>'metadata-only'
  then raise exception 'Wrong pilot specification'; end if;
  perform public.akatsuki_contract_dependency_change('create',null,dep);
  perform public.akatsuki_contract_version_change_text('create','solitro','solitro-stations-v1','1.0.0',null,raw);
  begin
    perform public.akatsuki_contract_request_change('submit',request_id_a,null,target);
    raise exception 'Draft pilot target accepted';
  exception when object_not_in_prerequisite_state then null; end;
  select specification_text into strict saved from public.akatsuki_contract_version_text
    where service_key='solitro' and contract_key='solitro-stations-v1' and version='1.0.0';
  if saved::jsonb<>raw::jsonb then raise exception 'Pilot metadata changed'; end if;
  perform public.akatsuki_contract_version_change_text('review','solitro','solitro-stations-v1','1.0.0',0,saved);
  perform public.akatsuki_contract_version_change_text('publish','solitro','solitro-stations-v1','1.0.0',1,saved);
  digest:=encode(sha256(convert_to(saved,'UTF8')),'hex');
  select to_jsonb(v) into strict before_version from public.akatsuki_contract_versions v
    where service_key='solitro' and contract_key='solitro-stations-v1' and version='1.0.0';
  select to_jsonb(d) into strict before_dep from public.akatsuki_contract_dependencies d where app_key='solitro-pilot';
  perform public.akatsuki_contract_request_change('submit',request_id_a,null,target);
  perform public.akatsuki_contract_request_change('review',request_id_a,0,'{"note":"Review isolated contract only"}');
  perform public.akatsuki_contract_request_change('approve',request_id_a,1,'{"note":"Metadata only; no Solitro credential issued"}');
  if not exists(select 1 from public.akatsuki_contract_requests where request_id=request_id_a and status='approved' and revision=2
      and requested_scopes=array['stations.read']::text[])
    or before_version is distinct from (select to_jsonb(v) from public.akatsuki_contract_versions v where service_key='solitro' and contract_key='solitro-stations-v1' and version='1.0.0')
    or before_dep is distinct from (select to_jsonb(d) from public.akatsuki_contract_dependencies d where app_key='solitro-pilot')
    or not exists(select 1 from public.akatsuki_contract_version_text where service_key='solitro' and contract_key='solitro-stations-v1' and version='1.0.0'
      and lifecycle='published' and specification_text=saved and specification_sha256=digest)
  then raise exception 'Pilot registry lifecycle or metadata preservation failed'; end if;
  if (select count(*) from public.akatsuki_contract_activity where service_key='solitro' and category='version')<>3
    or (select count(*) from public.akatsuki_contract_activity where service_key='solitro' and category='request')<>3
    or (select count(*) from public.akatsuki_contract_activity where service_key='solitro' and category='dependency')<>1
    or exists(select 1 from public.akatsuki_contract_health where service_key='solitro')
    or exists(select 1 from public.akatsuki_contract_activity where service_key='solitro' and category='health')
  then raise exception 'Pilot activity incomplete or synthetic health advertised'; end if;
  raise notice 'PASS T2 registry: real isolated metadata lifecycle, exact digest, station-only request, preserved dependency and activity, no invented health report';
end $$;
select set_config('request.jwt.claim.sub','88888888-9999-4999-8999-999999999999',true);
do $$
begin
  if exists(select 1 from public.akatsuki_contract_apps where app_key='solitro-pilot')
    or exists(select 1 from public.akatsuki_contract_version_text where service_key='solitro')
    or exists(select 1 from public.akatsuki_contract_requests where service_key='solitro')
    or exists(select 1 from public.akatsuki_contract_dependencies where service_key='solitro')
    or exists(select 1 from public.akatsuki_contract_activity where service_key='solitro')
  then raise exception 'Other owner read pilot registry'; end if;
  begin
    perform public.akatsuki_contract_request_change('approve','99999999-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,'{"note":"Foreign approval"}');
    raise exception 'Other owner approved pilot request';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS T2 registry: other-owner isolation';
end $$;
reset role;
rollback;
