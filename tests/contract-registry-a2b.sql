-- Disposable synthetic fixture only. Entire test rolls back.
begin;
do $$
begin
  if has_function_privilege('anon','public.akatsuki_contract_version_change_text(text,text,text,text,integer,text)','EXECUTE')
    or not has_function_privilege('authenticated','public.akatsuki_contract_version_change_text(text,text,text,text,integer,text)','EXECUTE')
    or has_table_privilege('authenticated','public.akatsuki_contract_versions','INSERT,UPDATE,DELETE')
    or has_table_privilege('authenticated','public.akatsuki_contract_version_events','INSERT,UPDATE,DELETE')
    or has_table_privilege('anon','public.akatsuki_contract_version_events','SELECT')
  then raise exception 'Unsafe grants'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.akatsuki_contract_register('service','{"service_key":"pilot-service","name":"Pilot Service"}');
do $$
declare r jsonb; d text; p timestamptz;
begin
  begin
    perform public.akatsuki_contract_version_change_text('create','pilot-service','sample-v1','01.0.0',null,'{}');
    raise exception 'Noncanonical version accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.akatsuki_contract_version_change_text('create','pilot-service','sample-v1','1.0.0',null,'[]');
    raise exception 'Array spec accepted';
  exception when invalid_parameter_value then null; end;
  r:=public.akatsuki_contract_version_change_text('create','pilot-service','sample-v1','1.0.0',null,'{"resources":["one"]}');
  if r->>'lifecycle'<>'draft' or (r->>'revision')::int<>0 then raise exception 'Create failed'; end if;
  begin
    perform public.akatsuki_contract_version_change_text('create','pilot-service','sample-v1','1.0.0',null,'{"different":true}');
    raise exception 'Duplicate accepted';
  exception when unique_violation then null; end;
  if exists(select 1 from public.akatsuki_contract_versions where lifecycle in ('published','deprecated')) then raise exception 'Draft discoverable'; end if;
  begin
    perform public.akatsuki_contract_version_change_text('publish','pilot-service','sample-v1','1.0.0',0,'{"resources": ["one"]}');
    raise exception 'Unreviewed draft published';
  exception when object_not_in_prerequisite_state then null; end;
  r:=public.akatsuki_contract_version_change_text('review','pilot-service','sample-v1','1.0.0',0,'{"resources": ["one"]}');
  if (r->>'revision')::int<>1 then raise exception 'Review failed'; end if;
  begin
    perform public.akatsuki_contract_version_change_text('save','pilot-service','sample-v1','1.0.0',0,'{}');
    raise exception 'Stale save accepted';
  exception when serialization_failure then null; end;
  r:=public.akatsuki_contract_version_change_text('save','pilot-service','sample-v1','1.0.0',1,'{"resources":["two"]}');
  if (r->>'revision')::int<>2 or exists(select 1 from public.akatsuki_contract_versions where reviewed_at is not null or reviewed_sha256 is not null)
  then raise exception 'Save did not invalidate review'; end if;
  begin
    perform public.akatsuki_contract_version_change_text('publish','pilot-service','sample-v1','1.0.0',2,'{"resources": ["two"]}');
    raise exception 'Edited draft published without fresh review';
  exception when object_not_in_prerequisite_state then null; end;
  perform public.akatsuki_contract_version_change_text('review','pilot-service','sample-v1','1.0.0',2,'{"resources": ["two"]}');
  r:=public.akatsuki_contract_version_change_text('publish','pilot-service','sample-v1','1.0.0',3,'{"resources": ["two"]}');
  if r->>'lifecycle'<>'published' or (r->>'revision')::int<>4 then raise exception 'Publish failed'; end if;
  select specification_sha256,published_at into d,p from public.akatsuki_contract_versions where version='1.0.0';
  if d is null or d<>encode(sha256(convert_to('{"resources": ["two"]}','UTF8')),'hex') or p is null then raise exception 'Publication hash mismatch'; end if;
  begin
    perform public.akatsuki_contract_version_change_text('save','pilot-service','sample-v1','1.0.0',4,'{}');
    raise exception 'Published content rewritten';
  exception when object_not_in_prerequisite_state then null; end;
  begin
    update public.akatsuki_contract_versions set specification='{}';
    raise exception 'Direct version DML allowed';
  exception when insufficient_privilege then null; end;
  perform public.akatsuki_contract_version_change_text('create','pilot-service','sample-v1','2.0.0',null,'{}');
  r:=public.akatsuki_contract_version_change_text('deprecate','pilot-service','sample-v1','1.0.0',4,null);
  if r->>'lifecycle'<>'deprecated' or (r->>'revision')::int<>5 then raise exception 'Deprecation failed'; end if;
  if not exists(select 1 from public.akatsuki_contract_versions where version='1.0.0' and specification_sha256=d and published_at=p and deprecated_at is not null and specification='{"resources":["two"]}')
  then raise exception 'Deprecation changed publication'; end if;
  if (select count(*) from public.akatsuki_contract_version_events)<>7
    or (select count(*) from public.akatsuki_contract_version_events where action='publish' and specification_sha256=d)<>1
  then raise exception 'Lifecycle journal missing or inconsistent'; end if;
  begin
    delete from public.akatsuki_contract_version_events;
    raise exception 'Journal mutation allowed';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS lifecycle, re-review, revision conflicts, immutability, versioning and journal';
end $$;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $$
begin
  if exists(select 1 from public.akatsuki_contract_versions) or exists(select 1 from public.akatsuki_contract_version_events)
  then raise exception 'Cross-owner read leak'; end if;
  begin
    perform public.akatsuki_contract_version_change_text('deprecate','pilot-service','sample-v1','1.0.0',5,null);
    raise exception 'Cross-owner write allowed';
  exception when insufficient_privilege then null; end;
  perform public.akatsuki_contract_register('service','{"service_key":"pilot-service","name":"Other service"}');
  begin
    perform public.akatsuki_contract_version_change_text('save','pilot-service','sample-v1','2.0.0',0,'{}');
    raise exception 'Same-key foreign owner write allowed';
  exception when insufficient_privilege then null; end;
  perform public.akatsuki_contract_version_change_text('create','pilot-service','sample-v1','1.0.0',null,'{}');
  if (select count(*) from public.akatsuki_contract_versions)<>1 then raise exception 'Own same-key version inaccessible'; end if;
  raise notice 'PASS two-owner isolation and same-key independence';
end $$;
select set_config('request.jwt.claim.sub','',true);
do $$
begin
  begin
    perform public.akatsuki_contract_version_change_text('create','pilot-service','sample-v1','3.0.0',null,'{}');
    raise exception 'Missing identity accepted';
  exception when invalid_authorization_specification then null; end;
end $$;
reset role;
do $$
begin
  begin
    update public.akatsuki_contract_versions set specification='{}' where lifecycle='deprecated';
    raise exception 'Privileged normal DML rewrote published content';
  exception when object_not_in_prerequisite_state then null; end;
  begin
    delete from public.akatsuki_contract_versions where lifecycle='deprecated';
    raise exception 'Published content deleted';
  exception when object_not_in_prerequisite_state then null; end;
  raise notice 'PASS immutable version trigger and unauthenticated denial';
end $$;
rollback;
