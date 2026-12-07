-- Disposable fixtures only. Verify all six intentional conflict sites and no
-- mutation to ANY owner-scoped registry table or event on rejected operations.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','e1e1e1e1-e1e1-41e1-81e1-e1e1e1e1e1e1',true);
select public.akatsuki_contract_register('app','{"app_key":"e1-app","name":"E1 fixture"}');
select public.akatsuki_contract_register('service','{"service_key":"e1-service","name":"E1 fixture"}');
select public.akatsuki_contract_version_change_text('create','e1-service','e1-contract','1.0.0',null,'{}');
select public.akatsuki_contract_version_change_text('review','e1-service','e1-contract','1.0.0',0,'{}');
select public.akatsuki_contract_version_change_text('publish','e1-service','e1-contract','1.0.0',1,'{}');
select public.akatsuki_contract_version_change_text('create','e1-service','e1-contract','1.1.0',null,'{}');
select public.akatsuki_contract_version_change_text('review','e1-service','e1-contract','1.1.0',0,'{}');
select public.akatsuki_contract_version_change_text('publish','e1-service','e1-contract','1.1.0',1,'{}');
select public.akatsuki_contract_version_change_text('create','e1-service','e1-contract','2.0.0',null,'{}');
select public.akatsuki_contract_version_change_text('save','e1-service','e1-contract','2.0.0',0,'{"saved":true}');
do $$
declare
  id uuid:='e1e1e1e1-e1e1-41e1-81e1-e1e1e1e1e1e2';
  dep jsonb:='{"app_key":"e1-app","service_key":"e1-service","contract_key":"e1-contract","min_version":"1.0.0","max_version":"3.0.0","required_operations":["content.read"],"optional_operations":[],"auth_mode":"user-jwt","importance":"required","offline_fallback":true,"active":true}';
  report jsonb:='{"app_key":"e1-app","service_key":"e1-service","contract_key":"e1-contract","version":"1.0.0","outcome":"success","sync_mode":"online","error_code":null,"cursor_age_seconds":0}';
  later text;
  t text;
  snapshot jsonb:='{}';
  after_rows jsonb;
  before_rows jsonb;
  calls text[];
  messages text[]:=array[
    'Version changed; refresh before retrying',
    'Saved specification or revision changed; refresh before retrying',
    'Request changed; refresh','Dependency changed; refresh',
    'Observation changed; refresh','Observation missing; refresh'];
  tables text[]:=array['apps','services','versions','version_events','requests','request_events','dependencies','dependency_events','health','health_events'];
  i integer;
begin
  perform public.akatsuki_contract_request_change('submit',id,null,'{"app_key":"e1-app","service_key":"e1-service","contract_key":"e1-contract","version":"1.0.0","requested_scopes":["content.read"],"purpose":"Synthetic"}');
  perform public.akatsuki_contract_request_change('review',id,0,'{"note":"Synthetic review"}');
  perform public.akatsuki_contract_dependency_change('create',null,dep);
  perform public.akatsuki_contract_dependency_change('save',0,dep);
  report:=report||jsonb_build_object('observed_at',to_char((clock_timestamp()-interval '10 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  later:=to_char((clock_timestamp()-interval '5 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  perform public.akatsuki_contract_health_report(null,report);
  perform public.akatsuki_contract_health_report(0,report||jsonb_build_object('observed_at',later));
  foreach t in array tables loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text),''[]''::jsonb) from public.%I x','akatsuki_contract_'||t) into before_rows;
    snapshot:=snapshot||jsonb_build_object(t,before_rows);
  end loop;
  calls:=array[
    'select public.akatsuki_contract_version_change_text(''save'',''e1-service'',''e1-contract'',''2.0.0'',0,''{}'')',
    'select public.akatsuki_contract_version_change_text(''review'',''e1-service'',''e1-contract'',''2.0.0'',1,''{}'')',
    format('select public.akatsuki_contract_request_change(''approve'',%L::uuid,0,''{"note":"Stale"}'')',id),
    format('select public.akatsuki_contract_dependency_change(''save'',0,%L::jsonb)',dep),
    format('select public.akatsuki_contract_health_report(0,%L::jsonb)',report),
    format('select public.akatsuki_contract_health_report(0,%L::jsonb)',report||'{"version":"1.1.0"}'::jsonb)
  ];
  for i in 1..array_length(calls,1) loop
    begin
      execute calls[i];
      raise exception 'E1 stale operation % was accepted',i;
    exception when sqlstate 'PT409' then
      if sqlerrm<>messages[i] then raise exception 'E1 wrong conflict branch %: %',i,sqlerrm; end if;
    end;
    foreach t in array tables loop
      execute format('select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text),''[]''::jsonb) from public.%I x','akatsuki_contract_'||t) into after_rows;
      if after_rows is distinct from snapshot->t then raise exception 'E1 stale operation % mutated %',i,t; end if;
    end loop;
  end loop;
  -- A fresh revision still succeeds, including exact stored specification text.
  perform public.akatsuki_contract_version_change_text('review','e1-service','e1-contract','2.0.0',1,'{"saved": true}');
  if not exists(select 1 from public.akatsuki_contract_versions where contract_key='e1-contract' and version='2.0.0' and revision=2 and reviewed_at is not null)
  then raise exception 'E1 correct revision failed'; end if;
  raise notice 'PASS B6C-E1 all six conflict sites, exact messages, unchanged registry and history, refreshed revision';
end $$;
reset role;
rollback;
