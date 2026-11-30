-- A3C: disposable PostgreSQL only. Verify the actual four journal projections.
begin;
do $$
begin
  if not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='akatsuki_contract_activity' and c.reloptions @> array['security_invoker=true'])
    or has_table_privilege('anon','public.akatsuki_contract_activity','SELECT')
    or not has_table_privilege('authenticated','public.akatsuki_contract_activity','SELECT')
    or has_table_privilege('authenticated','public.akatsuki_contract_activity','INSERT,UPDATE,DELETE,TRUNCATE')
  then raise exception 'Unsafe activity view privileges'; end if;
  if exists(select 1 from information_schema.columns where table_schema='public' and table_name='akatsuki_contract_activity'
    and column_name in ('specification','specification_text','purpose','review_note','decision_note','declaration','raw_error','payload','credentials'))
  then raise exception 'Unredacted source fields exposed by projection'; end if;
end $$;
set local role authenticated;
set local timezone='Asia/Tokyo';
select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',true);
do $$
begin
  if (select count(*) from public.akatsuki_contract_activity where category='request')<>5
    or (select count(*) from public.akatsuki_contract_activity where category='request' and result='approved')<>1
    or (select count(*) from public.akatsuki_contract_activity where category='request' and result='requested')<>2
  then raise exception 'Pre-existing historical request events missing'; end if;
  if exists(select 1 from public.akatsuki_contract_activity where actor_id<>auth.uid() or user_id<>auth.uid())
  then raise exception 'Foreign historical activity visible'; end if;
  raise notice 'PASS A3C existing pre-migration journals visible without synthetic backfill';
end $$;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
select public.akatsuki_contract_register('app','{"app_key":"history-app","name":"History app"}');
select public.akatsuki_contract_register('service','{"service_key":"history-service","name":"History service"}');
do $$
declare
  request_id_a uuid:='aaaaaaaa-1111-4111-8111-111111111111';
  dep jsonb:='{"app_key":"history-app","service_key":"history-service","contract_key":"history-contract","min_version":"1.0.0","max_version":"2.0.0","required_operations":["content.read"],"optional_operations":[],"auth_mode":"user-jwt","importance":"required","offline_fallback":false,"active":true}';
  report jsonb:='{"app_key":"history-app","service_key":"history-service","contract_key":"history-contract","version":"1.0.0","outcome":"failure","sync_mode":"offline","error_code":"timeout","cursor_age_seconds":null}';
  observed timestamptz:=date_trunc('milliseconds',clock_timestamp())-interval '2 days';
  snapshot jsonb;
  projection jsonb;
  health_before jsonb;
  digest text;
begin
  if exists(select 1 from public.akatsuki_contract_activity)
  then raise exception 'Registration fabricated history or foreign records visible'; end if;
  perform public.akatsuki_contract_version_change_text('create','history-service','history-contract','1.0.0',null,'{"private_fixture":"not-in-timeline"}');
  select specification_sha256 into digest from public.akatsuki_contract_version_events where revision=0;
  perform public.akatsuki_contract_version_change_text('review','history-service','history-contract','1.0.0',0,
    '{"private_fixture": "not-in-timeline"}');
  perform public.akatsuki_contract_version_change_text('publish','history-service','history-contract','1.0.0',1,
    '{"private_fixture": "not-in-timeline"}');
  perform public.akatsuki_contract_request_change('submit',request_id_a,null,
    '{"app_key":"history-app","service_key":"history-service","contract_key":"history-contract","version":"1.0.0","requested_scopes":["content.read"],"purpose":"private-purpose-fixture"}');
  perform public.akatsuki_contract_request_change('review',request_id_a,0,'{"note":"private-review-fixture"}');
  perform public.akatsuki_contract_request_change('approve',request_id_a,1,'{"note":"private-decision-fixture"}');
  perform public.akatsuki_contract_dependency_change('create',null,dep);
  perform public.akatsuki_contract_health_report(null,report||jsonb_build_object('observed_at',
    to_char(observed at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
  perform public.akatsuki_contract_health_report(0,report||jsonb_build_object('observed_at',
    to_char((observed+interval '1 minute') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'outcome','success','error_code',null));
  perform public.akatsuki_contract_health_report(1,report||jsonb_build_object('observed_at',
    to_char((observed+interval '2 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'outcome','unavailable','error_code',null));
  select jsonb_agg(to_jsonb(e) order by e.event_at,e.event_key) into health_before from public.akatsuki_contract_activity e where category='health';
  perform public.akatsuki_contract_dependency_change('save',0,dep||'{"active":false,"min_version":"1.5.0"}');
  begin
    perform public.akatsuki_contract_health_report(2,report||jsonb_build_object('observed_at',
      to_char((observed+interval '3 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
    raise exception 'Inactive dependency accepted a new observation';
  exception when object_not_in_prerequisite_state then null; end;
  if health_before is distinct from (select jsonb_agg(to_jsonb(e) order by e.event_at,e.event_key) from public.akatsuki_contract_activity e where category='health')
    or not exists(select 1 from public.akatsuki_contract_health where version='1.0.0' and revision=2 and outcome='unavailable'
      and last_attempt_at=observed+interval '1 minute' and last_success_at=observed+interval '1 minute')
  then raise exception 'Dependency deactivation rewrote prior health evidence'; end if;
  raise notice 'PASS Review 3 dependency deactivation rejects further reporting and preserves the exact projected health journal and current attempt/success timestamps';
  perform public.akatsuki_contract_version_change_text('deprecate','history-service','history-contract','1.0.0',2,null);
  if (select count(*) from public.akatsuki_contract_activity)<>12
    or (select count(distinct event_key) from public.akatsuki_contract_activity)<>12
    or (select count(*) from public.akatsuki_contract_activity where category='version')<>4
    or (select count(*) from public.akatsuki_contract_activity where category='request')<>3
    or (select count(*) from public.akatsuki_contract_activity where category='dependency')<>2
    or (select count(*) from public.akatsuki_contract_activity where category='health')<>3
  then raise exception 'Missing or duplicated projected events'; end if;
  if exists(select 1 from public.akatsuki_contract_activity where user_id<>auth.uid() or actor_id<>auth.uid()
    or occurred_at_utc<>to_char(event_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
  then raise exception 'Actor or UTC projection mismatch'; end if;
  if not exists(select 1 from public.akatsuki_contract_activity where category='version' and action='publish' and result='published' and revision=2 and specification_sha256=digest)
    or not exists(select 1 from public.akatsuki_contract_activity where category='request' and action='submit' and result='requested' and revision=0 and request_id=request_id_a)
    or not exists(select 1 from public.akatsuki_contract_activity where category='request' and action='approve' and result='approved' and revision=2 and request_id=request_id_a)
    or not exists(select 1 from public.akatsuki_contract_activity where category='dependency' and revision=0 and result='active' and min_version='1.0.0' and max_version='2.0.0')
    or not exists(select 1 from public.akatsuki_contract_activity where category='dependency' and revision=1 and result='inactive' and min_version='1.5.0')
    or not exists(select 1 from public.akatsuki_contract_activity where category='health' and revision=0 and result='failure' and error_code='timeout'
      and observed_at_utc=to_char(observed at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') and event_at>observed)
    or not exists(select 1 from public.akatsuki_contract_activity where category='health' and revision=2 and result='unavailable' and error_code is null)
  then raise exception 'Historical event values replaced by current state'; end if;
  select jsonb_agg(to_jsonb(e) order by e.event_at desc,e.event_key) into snapshot from public.akatsuki_contract_activity e;
  if snapshot::text like '%private-purpose-fixture%' or snapshot::text like '%private-review-fixture%'
    or snapshot::text like '%private-decision-fixture%' or snapshot::text like '%not-in-timeline%'
  then raise exception 'Raw metadata copied into timeline'; end if;
  select jsonb_agg(to_jsonb(e) order by e.event_at desc,e.event_key) into projection from public.akatsuki_contract_activity e;
  if projection is distinct from snapshot then raise exception 'Activity read changed history'; end if;
  if (select count(*) from public.akatsuki_contract_activity where service_key='missing-service')<>0
    or (select count(*) from public.akatsuki_contract_activity where service_key='history-service' and category='health')<>3
  then raise exception 'Activity filters incorrect'; end if;
  raise notice 'PASS A3C exact historical results, digest/range, receipt vs observation UTC, four-source counts, filters and redaction';
end $$;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',true);
do $$
begin
  if exists(select 1 from public.akatsuki_contract_activity) then raise exception 'Foreign history visible'; end if;
  perform public.akatsuki_contract_register('app','{"app_key":"history-app","name":"Other app"}');
  perform public.akatsuki_contract_register('service','{"service_key":"history-service","name":"Other service"}');
  perform public.akatsuki_contract_version_change_text('create','history-service','history-contract','1.0.0',null,'{}');
  if (select count(*) from public.akatsuki_contract_activity)<>1
    or not exists(select 1 from public.akatsuki_contract_activity where event_key='version:history-service:history-contract:1.0.0:0' and user_id=auth.uid())
  then raise exception 'Same-key ownership isolation failed'; end if;
  raise notice 'PASS A3C same-key independent histories and cross-owner denial';
end $$;
select set_config('request.jwt.claim.sub','',true);
do $$
begin
  if exists(select 1 from public.akatsuki_contract_activity) then raise exception 'Missing identity history visible'; end if;
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $$
begin
  begin
    perform count(*) from public.akatsuki_contract_activity;
    raise exception 'Anonymous history visible';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS A3C anon and missing identity denied';
end $$;
reset role;
rollback;
