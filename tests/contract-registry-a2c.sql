-- Disposable PostgreSQL acceptance only. Synthetic identities; rolls back all data.
begin;
do $$
begin
  if has_function_privilege('anon','public.akatsuki_contract_request_change(text,uuid,integer,jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.akatsuki_contract_request_change(text,uuid,integer,jsonb)','EXECUTE')
     or has_table_privilege('anon','public.akatsuki_contract_requests','SELECT')
     or has_table_privilege('anon','public.akatsuki_contract_request_events','SELECT')
     or has_table_privilege('authenticated','public.akatsuki_contract_requests','INSERT,UPDATE,DELETE,TRUNCATE')
     or has_table_privilege('authenticated','public.akatsuki_contract_request_events','INSERT,UPDATE,DELETE,TRUNCATE')
  then raise exception 'Unsafe request grants'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.akatsuki_contract_register('app','{"app_key":"pilot-app","name":"Pilot App"}');
select public.akatsuki_contract_register('service','{"service_key":"pilot-service","name":"Pilot Service"}');
select public.akatsuki_contract_version_change_text('create','pilot-service','sample-v1','1.0.0',null,'{"resources":["content"]}');
do $$
declare
  id uuid:='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  id2 uuid:='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  payload jsonb:='{"app_key":"pilot-app","service_key":"pilot-service","contract_key":"sample-v1","version":"1.0.0","requested_scopes":["content.read","progress.read_own"],"purpose":"Practice"}';
  r jsonb;
  registry_before jsonb;
  registry_after jsonb;
begin
  begin
    perform public.akatsuki_contract_request_change('submit',id,null,payload);
    raise exception 'Draft target accepted';
  exception when object_not_in_prerequisite_state then null; end;
  perform public.akatsuki_contract_version_change_text('review','pilot-service','sample-v1','1.0.0',0,'{"resources": ["content"]}');
  perform public.akatsuki_contract_version_change_text('publish','pilot-service','sample-v1','1.0.0',1,'{"resources": ["content"]}');
  registry_before:=jsonb_build_object(
    'apps',(select jsonb_agg(to_jsonb(a) order by a.app_key) from public.akatsuki_contract_apps a),
    'services',(select jsonb_agg(to_jsonb(s) order by s.service_key) from public.akatsuki_contract_services s),
    'versions',(select jsonb_agg(to_jsonb(v) order by v.service_key,v.contract_key,v.version) from public.akatsuki_contract_versions v));
  begin
    perform public.akatsuki_contract_request_change('submit',id,null,payload||'{"user_id":"other","status":"approved"}');
    raise exception 'Privileged payload accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.akatsuki_contract_request_change('submit',id,null,payload||'{"requested_scopes":["*"]}');
    raise exception 'Wildcard accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.akatsuki_contract_request_change('submit',id,null,payload||'{"requested_scopes":["content.read","content.read"]}');
    raise exception 'Duplicate scope accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.akatsuki_contract_request_change('submit',id,null,payload||'{"app_key":"missing-app"}');
    raise exception 'Unregistered app accepted';
  exception when insufficient_privilege then null; end;
  r:=public.akatsuki_contract_request_change('submit',id,null,payload);
  if r->>'status'<>'requested' or (r->>'revision')::int<>0 then raise exception 'Submission failed'; end if;
  begin
    perform public.akatsuki_contract_request_change('submit',id,null,payload);
    raise exception 'Replay accepted';
  exception when unique_violation then null; end;
  begin
    perform public.akatsuki_contract_request_change('submit',id2,null,payload);
    raise exception 'Duplicate open target accepted';
  exception when unique_violation then null; end;
  begin
    perform public.akatsuki_contract_request_change('approve',id,0,'{"note":"premature"}');
    raise exception 'Unreviewed request approved';
  exception when object_not_in_prerequisite_state then null; end;
  begin
    perform public.akatsuki_contract_request_change('review',id,0,'{"note":" " }');
    raise exception 'Empty review accepted';
  exception when invalid_parameter_value then null; end;
  r:=public.akatsuki_contract_request_change('review',id,0,'{"note":"Reviewed requested metadata"}');
  if r->>'status'<>'reviewed' or (r->>'revision')::int<>1 then raise exception 'Review failed'; end if;
  begin
    perform public.akatsuki_contract_request_change('approve',id,0,'{"note":"stale"}');
    raise exception 'Stale decision accepted';
  exception when serialization_failure then null; end;
  r:=public.akatsuki_contract_request_change('approve',id,1,'{"note":"Registry approval only"}');
  if r->>'status'<>'approved' or (r->>'revision')::int<>2 then raise exception 'Approval failed'; end if;
  registry_after:=jsonb_build_object(
    'apps',(select jsonb_agg(to_jsonb(a) order by a.app_key) from public.akatsuki_contract_apps a),
    'services',(select jsonb_agg(to_jsonb(s) order by s.service_key) from public.akatsuki_contract_services s),
    'versions',(select jsonb_agg(to_jsonb(v) order by v.service_key,v.contract_key,v.version) from public.akatsuki_contract_versions v));
  if registry_before is distinct from registry_after then raise exception 'Request decision changed app/service/version metadata'; end if;
  if not exists(select 1 from public.akatsuki_contract_requests where request_id=id and requested_scopes=payload->'requested_scopes'
    and purpose='Practice' and reviewed_by=auth.uid() and decided_by=auth.uid() and decision_note='Registry approval only' and reviewed_at is not null and decided_at is not null)
  then raise exception 'Decision record incomplete'; end if;
  begin
    perform public.akatsuki_contract_request_change('reject',id,2,'{"note":"overwrite"}');
    raise exception 'Terminal decision overwritten';
  exception when object_not_in_prerequisite_state then null; end;
  perform public.akatsuki_contract_request_change('submit',id2,null,payload);
  perform public.akatsuki_contract_request_change('review',id2,0,'{"note":"Second review"}');
  perform public.akatsuki_contract_version_change_text('deprecate','pilot-service','sample-v1','1.0.0',2,null);
  registry_before:=jsonb_build_object(
    'apps',(select jsonb_agg(to_jsonb(a) order by a.app_key) from public.akatsuki_contract_apps a),
    'services',(select jsonb_agg(to_jsonb(s) order by s.service_key) from public.akatsuki_contract_services s),
    'versions',(select jsonb_agg(to_jsonb(v) order by v.service_key,v.contract_key,v.version) from public.akatsuki_contract_versions v));
  begin
    perform public.akatsuki_contract_request_change('approve',id2,1,'{"note":"Deprecated target"}');
    raise exception 'Deprecated target approved';
  exception when object_not_in_prerequisite_state then null; end;
  r:=public.akatsuki_contract_request_change('reject',id2,1,'{"note":"Version deprecated"}');
  if r->>'status'<>'rejected' then raise exception 'Rejection failed'; end if;
  registry_after:=jsonb_build_object(
    'apps',(select jsonb_agg(to_jsonb(a) order by a.app_key) from public.akatsuki_contract_apps a),
    'services',(select jsonb_agg(to_jsonb(s) order by s.service_key) from public.akatsuki_contract_services s),
    'versions',(select jsonb_agg(to_jsonb(v) order by v.service_key,v.contract_key,v.version) from public.akatsuki_contract_versions v));
  if registry_before is distinct from registry_after then raise exception 'Rejected request changed app/service/version metadata'; end if;
  if not exists(select 1 from public.akatsuki_contract_requests where request_id=id and status='approved' and revision=2) then raise exception 'Historical decision was rewritten by deprecation'; end if;
  raise notice 'PASS Review 2 registry metadata unchanged by approval/rejection; historical decision retained';
  if (select count(*) from public.akatsuki_contract_request_events)<>6
    or (select count(*) from public.akatsuki_contract_request_events where action='approve' and actor_id=auth.uid())<>1
  then raise exception 'Journal not atomic'; end if;
  begin
    update public.akatsuki_contract_requests set status='approved';
    raise exception 'Direct DML allowed';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.akatsuki_contract_request_events;
    raise exception 'Journal DML allowed';
  exception when insufficient_privilege then null; end;
  if (select count(*) from public.akatsuki_contract_apps where lifecycle='proposed')<>1
    or (select count(*) from public.akatsuki_contract_services where lifecycle='proposed')<>1
  then raise exception 'Registry decision changed app/service lifecycle'; end if;
  raise notice 'PASS validation, replay, duplicate open target, review, CAS, approval, rejection, deprecated target denial and journal';
end $$;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $$
begin
  if exists(select 1 from public.akatsuki_contract_requests) or exists(select 1 from public.akatsuki_contract_request_events)
  then raise exception 'Foreign request leaked'; end if;
  begin
    perform public.akatsuki_contract_request_change('review','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,'{"note":"foreign"}');
    raise exception 'Foreign request updated';
  exception when insufficient_privilege then null; end;
  begin
    perform public.akatsuki_contract_request_change('submit','cccccccc-cccc-4ccc-8ccc-cccccccccccc',null,
      '{"app_key":"pilot-app","service_key":"pilot-service","contract_key":"sample-v1","version":"1.0.0","requested_scopes":["content.read"],"purpose":"Other"}');
    raise exception 'Foreign target accepted';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS cross-owner reads, writes and foreign target denial';
end $$;
select set_config('request.jwt.claim.sub','',true);
do $$
begin
  begin
    perform public.akatsuki_contract_request_change('review','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,'{"note":"missing identity"}');
    raise exception 'Missing identity allowed';
  exception when invalid_authorization_specification then null; end;
  raise notice 'PASS missing identity denial';
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $$
begin
  begin
    perform public.akatsuki_contract_request_change('review','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,'{"note":"anonymous"}');
    raise exception 'Anon RPC invocation allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform count(*) from public.akatsuki_contract_request_events;
    raise exception 'Anon journal read allowed';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS Review 2 actual anonymous RPC and journal read denied even with synthetic owner claim';
end $$;
reset role;
rollback;
