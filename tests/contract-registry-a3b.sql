-- A3B: disposable PostgreSQL only. All observations are synthetic.
begin;
do $$
begin
  if has_function_privilege('anon','public.akatsuki_contract_health_report(integer,jsonb)','EXECUTE')
    or not has_function_privilege('authenticated','public.akatsuki_contract_health_report(integer,jsonb)','EXECUTE')
    or has_table_privilege('anon','public.akatsuki_contract_health','SELECT')
    or has_table_privilege('anon','public.akatsuki_contract_health_events','SELECT')
    or has_table_privilege('authenticated','public.akatsuki_contract_health','INSERT,UPDATE,DELETE,TRUNCATE')
    or has_table_privilege('authenticated','public.akatsuki_contract_health_events','INSERT,UPDATE,DELETE,TRUNCATE')
  then raise exception 'Unsafe health grants'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','88888888-8888-4888-8888-888888888888',true);
select public.akatsuki_contract_register('app','{"app_key":"health-app","name":"Health app"}');
select public.akatsuki_contract_register('service','{"service_key":"health-service","name":"Health service"}');
select public.akatsuki_contract_version_change_text('create','health-service','health-contract','1.0.0',null,'{}');
select public.akatsuki_contract_version_change_text('review','health-service','health-contract','1.0.0',0,'{}');
select public.akatsuki_contract_version_change_text('publish','health-service','health-contract','1.0.0',1,'{}');
select public.akatsuki_contract_version_change_text('create','health-service','health-contract','1.1.0',null,'{}');
select public.akatsuki_contract_version_change_text('review','health-service','health-contract','1.1.0',0,'{}');
select public.akatsuki_contract_version_change_text('publish','health-service','health-contract','1.1.0',1,'{}');
select public.akatsuki_contract_version_change_text('deprecate','health-service','health-contract','1.1.0',2,null);
select public.akatsuki_contract_version_change_text('create','health-service','health-contract','2.0.0',null,'{}');
do $$
declare
  dep jsonb:='{"app_key":"health-app","service_key":"health-service","contract_key":"health-contract","min_version":"1.0.0","max_version":"2.0.0","required_operations":["content.read"],"optional_operations":[],"auth_mode":"user-jwt","importance":"required","offline_fallback":true,"active":true}';
  m jsonb:='{"app_key":"health-app","service_key":"health-service","contract_key":"health-contract","version":"1.0.0","outcome":"success","sync_mode":"online","error_code":null,"cursor_age_seconds":0}';
  t timestamptz:=date_trunc('milliseconds',clock_timestamp())-interval '30 minutes';
  first_text text;
  second_text text;
  third_text text;
  fourth_text text;
  bad jsonb;
  r jsonb;
  saved jsonb;
  before_registry jsonb;
  after_registry jsonb;
begin
  first_text:=to_char(t at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  second_text:=to_char((t+interval '1 minute') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  third_text:=to_char((t+interval '2 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  fourth_text:=to_char((t+interval '3 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  m:=m||jsonb_build_object('observed_at',first_text);
  begin
    perform public.akatsuki_contract_health_report(null,m);
    raise exception 'Undeclared dependency accepted';
  exception when insufficient_privilege then null; end;
  perform public.akatsuki_contract_dependency_change('create',null,dep);
  before_registry:=jsonb_build_object(
    'apps',(select jsonb_agg(to_jsonb(a)) from public.akatsuki_contract_apps a),
    'services',(select jsonb_agg(to_jsonb(s)) from public.akatsuki_contract_services s),
    'versions',(select jsonb_agg(to_jsonb(v) order by v.version) from public.akatsuki_contract_versions v),
    'dependencies',(select jsonb_agg(to_jsonb(d)) from public.akatsuki_contract_dependencies d),
    'requests',(select jsonb_agg(to_jsonb(q)) from public.akatsuki_contract_requests q));
  foreach bad in array array[
    m||'{"reported_by":"other"}',m||'{"last_success_at":"2020-01-01"}',m||'{"raw_error":"secret"}',
    m||'{"error_code":"network"}',m||'{"outcome":"failure"}',m||'{"outcome":"healthy"}',
    m||'{"sync_mode":"automatic"}',m||'{"cursor_age_seconds":-1}',m||'{"cursor_age_seconds":1.5}',
    m||'{"cursor_age_seconds":31536001}',m||'{"cursor_age_seconds":"1"}',m||'{"outcome":"unavailable"}',
    m||'{"observed_at":"2026-02-30T00:00:00.000Z"}',m||'{"observed_at":"2999-01-01T00:00:00.000Z"}',
    m||'{"observed_at":"2026-11-30T00:00:00+09:00"}',m-'error_code'
  ] loop
    begin
      perform public.akatsuki_contract_health_report(null,bad);
      raise exception 'Invalid observation accepted';
    exception when invalid_parameter_value then null; end;
  end loop;
  begin
    perform public.akatsuki_contract_health_report(null,m||'{"version":"2.0.0"}');
    raise exception 'Draft version accepted';
  exception when object_not_in_prerequisite_state then null; end;
  if exists(select 1 from public.akatsuki_contract_health) or exists(select 1 from public.akatsuki_contract_health_events)
  then raise exception 'Invalid observation wrote data'; end if;
  r:=public.akatsuki_contract_health_report(null,m);
  if r->>'outcome'<>'success' or (r->>'revision')::int<>0
    or not exists(select 1 from public.akatsuki_contract_health where version='1.0.0'
      and last_attempt_at=t and last_success_at=t and observed_at=t and reported_at>=observed_at and reported_by=auth.uid())
  then raise exception 'First successful attempt failed'; end if;
  r:=public.akatsuki_contract_health_report(0,m||jsonb_build_object('outcome','failure','error_code','timeout','sync_mode','offline','observed_at',second_text,'cursor_age_seconds',25));
  if (r->>'revision')::int<>1 or not exists(select 1 from public.akatsuki_contract_health where version='1.0.0'
    and last_attempt_at=t+interval '1 minute' and last_success_at=t and error_code='timeout' and cursor_age_seconds=25)
  then raise exception 'Failure overwrote previous success or attempt'; end if;
  r:=public.akatsuki_contract_health_report(1,m||jsonb_build_object('outcome','unavailable','sync_mode','unknown','observed_at',third_text,'cursor_age_seconds',null));
  if (r->>'revision')::int<>2 or not exists(select 1 from public.akatsuki_contract_health where version='1.0.0'
    and last_attempt_at=t+interval '1 minute' and last_success_at=t and observed_at=t+interval '2 minutes' and error_code is null and cursor_age_seconds is null)
  then raise exception 'Unavailable observation invented attempt or lost success'; end if;
  select to_jsonb(h) into strict saved from public.akatsuki_contract_health h where version='1.0.0';
  begin
    perform public.akatsuki_contract_health_report(1,m||jsonb_build_object('observed_at',fourth_text));
    raise exception 'Stale revision accepted';
  exception when serialization_failure then null; end;
  begin
    perform public.akatsuki_contract_health_report(2,m||jsonb_build_object('observed_at',second_text));
    raise exception 'Older observation accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.akatsuki_contract_health_report(2,m||jsonb_build_object('observed_at',third_text));
    raise exception 'Equal observation time accepted';
  exception when invalid_parameter_value then null; end;
  if saved is distinct from (select to_jsonb(h) from public.akatsuki_contract_health h where version='1.0.0')
    or (select count(*) from public.akatsuki_contract_health_events)<>3
  then raise exception 'Rejected observation changed row or journal'; end if;
  -- Deprecated versions can have real observations, but times never transfer between versions.
  perform public.akatsuki_contract_health_report(null,m||jsonb_build_object('version','1.1.0','outcome','failure','error_code','network'));
  if not exists(select 1 from public.akatsuki_contract_health where version='1.1.0' and outcome='failure'
    and last_success_at is null and last_attempt_at=t and revision=0)
    or (select count(*) from public.akatsuki_contract_health_events)<>4
  then raise exception 'Version-specific evidence failed'; end if;
  begin
    update public.akatsuki_contract_health set outcome='success';
    raise exception 'Direct health write accepted';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.akatsuki_contract_health_events;
    raise exception 'Direct journal write accepted';
  exception when insufficient_privilege then null; end;
  after_registry:=jsonb_build_object(
    'apps',(select jsonb_agg(to_jsonb(a)) from public.akatsuki_contract_apps a),
    'services',(select jsonb_agg(to_jsonb(s)) from public.akatsuki_contract_services s),
    'versions',(select jsonb_agg(to_jsonb(v) order by v.version) from public.akatsuki_contract_versions v),
    'dependencies',(select jsonb_agg(to_jsonb(d)) from public.akatsuki_contract_dependencies d),
    'requests',(select jsonb_agg(to_jsonb(q)) from public.akatsuki_contract_requests q));
  if before_registry is distinct from after_registry then raise exception 'Observation changed other registry metadata'; end if;
  perform public.akatsuki_contract_dependency_change('save',0,dep||'{"active":false}');
  begin
    perform public.akatsuki_contract_health_report(2,m||jsonb_build_object('observed_at',fourth_text));
    raise exception 'Inactive dependency observation accepted';
  exception when object_not_in_prerequisite_state then null; end;
  if saved is distinct from (select to_jsonb(h) from public.akatsuki_contract_health h where version='1.0.0')
  then raise exception 'Historical evidence not preserved'; end if;
  raise notice 'PASS A3B strict sanitized report, target lifecycle, distinct attempt/success clocks, version isolation, replay rejection, atomic journal and unchanged registry';
end $$;
select set_config('request.jwt.claim.sub','99999999-9999-4999-8999-999999999999',true);
do $$
begin
  if exists(select 1 from public.akatsuki_contract_health) or exists(select 1 from public.akatsuki_contract_health_events)
  then raise exception 'Foreign health evidence leaked'; end if;
  begin
    perform public.akatsuki_contract_health_report(null,jsonb_build_object('app_key','health-app','service_key','health-service',
      'contract_key','health-contract','version','1.0.0','outcome','success','sync_mode','online','error_code',null,'cursor_age_seconds',null,
      'observed_at',to_char((clock_timestamp()-interval '1 minute') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
    raise exception 'Foreign report accepted';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS A3B owner-only health reads and writes';
end $$;
select set_config('request.jwt.claim.sub','',true);
do $$
begin
  begin
    perform public.akatsuki_contract_health_report(null,'{}');
    raise exception 'Missing identity accepted';
  exception when invalid_authorization_specification then null; end;
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','88888888-8888-4888-8888-888888888888',true);
do $$
begin
  begin
    perform public.akatsuki_contract_health_report(null,'{}');
    raise exception 'Anon report accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform count(*) from public.akatsuki_contract_health;
    raise exception 'Anon health read accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform count(*) from public.akatsuki_contract_health_events;
    raise exception 'Anon journal read accepted';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS A3B anonymous and missing identity denial';
end $$;
reset role;
rollback;
