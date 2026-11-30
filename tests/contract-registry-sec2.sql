-- SEC2: disposable CI PostgreSQL 17 only. All data is synthetic and rolled back.
-- A simulated JWT subject is not real Supabase Auth or a hosted permission test.
begin;

-- Assert the complete effective privilege surface, not just explicit ACL entries.
do $$
declare
  r record;
  p record;
  privilege text;
  rels text[]:=array[
    'apps','services','versions','version_events','requests','request_events',
    'dependencies','dependency_events','health','health_events','version_text','activity'];
  endpoints text[]:=array[
    'akatsuki_contract_register(text,jsonb)',
    'akatsuki_contract_version_change_text(text,text,text,text,integer,text)',
    'akatsuki_contract_request_change(text,uuid,integer,jsonb)',
    'akatsuki_contract_dependency_change(text,integer,jsonb)',
    'akatsuki_contract_health_report(integer,jsonb)'];
  internal text[]:=array[
    'akatsuki_contract_version_change(text,text,text,text,integer,jsonb)',
    'akatsuki_contract_version_immutable()'];
  signature text;
begin
  if exists(select 1 from pg_roles where rolname in ('anon','authenticated')
      and (rolsuper or rolbypassrls or rolcreaterole))
    or pg_has_role('anon','authenticated','MEMBER') then
    raise exception 'SEC2 fixture roles do not represent restricted browser roles';
  end if;
  if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and left(c.relname,18)='akatsuki_contract_'
        and c.relkind in ('r','p','v','m','f')) <> cardinality(rels) then
    raise exception 'SEC2 registry relation inventory changed; review new surfaces';
  end if;
  foreach signature in array rels loop
    select c.oid,c.relname,c.relkind,c.relrowsecurity,c.reloptions into strict r
      from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname='akatsuki_contract_'||signature;
    if signature in ('version_text','activity') then
      if r.relkind <> 'v' or not coalesce(r.reloptions @> array['security_invoker=true'],false) then
        raise exception 'SEC2 unsafe view %',r.relname;
      end if;
    else
      if r.relkind <> 'r' or not r.relrowsecurity then
        raise exception 'SEC2 RLS missing on %',r.relname;
      end if;
    end if;
    if not has_table_privilege('authenticated',r.oid,'SELECT')
      or has_table_privilege('authenticated',r.oid,'SELECT WITH GRANT OPTION') then
      raise exception 'SEC2 incorrect owner read grant on %',r.relname;
    end if;
    foreach privilege in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] loop
      if has_table_privilege('anon',r.oid,privilege)
        or (privilege <> 'SELECT' and has_table_privilege('authenticated',r.oid,privilege)) then
        raise exception 'SEC2 unexpected effective privilege % on %',privilege,r.relname;
      end if;
    end loop;
    foreach privilege in array array['SELECT','INSERT','UPDATE','REFERENCES'] loop
      if has_any_column_privilege('anon',r.oid,privilege)
        or (privilege <> 'SELECT' and has_any_column_privilege('authenticated',r.oid,privilege))
        or has_any_column_privilege('authenticated',r.oid,privilege||' WITH GRANT OPTION') then
        raise exception 'SEC2 unexpected effective column privilege % on %',privilege,r.relname;
      end if;
    end loop;
  end loop;
  if (select count(*) from pg_proc f join pg_namespace n on n.oid=f.pronamespace
      where n.nspname='public' and left(f.proname,18)='akatsuki_contract_')
       <> cardinality(endpoints)+cardinality(internal) then
    raise exception 'SEC2 registry RPC inventory changed; review new overloads';
  end if;
  foreach signature in array endpoints||internal loop
    select f.oid,f.prosecdef,f.proconfig into strict p from pg_proc f
      where f.oid=to_regprocedure('public.'||signature);
    if has_function_privilege('anon',p.oid,'EXECUTE')
      or has_function_privilege('authenticated',p.oid,'EXECUTE WITH GRANT OPTION')
      or has_function_privilege('authenticated',p.oid,'EXECUTE') is distinct from (signature=any(endpoints)) then
      raise exception 'SEC2 incorrect effective RPC grant %',signature;
    end if;
    if (signature=any(endpoints) and not p.prosecdef)
      or not exists(select 1 from unnest(coalesce(p.proconfig,array[]::text[])) c(setting)
        where split_part(setting,'=',1)='search_path'
          and replace(split_part(setting,'=',2),'"','')='') then
      raise exception 'SEC2 incorrect RPC security mode or search path %',signature;
    end if;
  end loop;
  raise notice 'PASS SEC2: 10 RLS tables, 2 invoker views, 5 public RPCs and 2 inaccessible internal functions; effective table/column/execute/grant privileges';
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','c2000000-0000-4000-8000-000000000001',true);
do $$
declare
  owner_a uuid:='c2000000-0000-4000-8000-000000000001';
  owner_b uuid:='c2000000-0000-4000-8000-000000000002';
  request_a uuid:='c2000000-1111-4000-8000-000000000001';
  request_b uuid:='c2000000-1111-4000-8000-000000000002';
  who uuid;
  rid uuid;
  suffix text;
  tbl text;
  n bigint;
  foreign_n bigint;
  snapshot jsonb:='{}';
  rows jsonb;
  statement text;
  dep jsonb:='{"app_key":"sec2-app","service_key":"sec2-service","contract_key":"sec2-contract","min_version":"1.0.0","max_version":"2.0.0","required_operations":["content.read"],"optional_operations":[],"auth_mode":"user-jwt","importance":"required","offline_fallback":false,"active":true}';
  report jsonb:='{"app_key":"sec2-app","service_key":"sec2-service","contract_key":"sec2-contract","version":"1.0.0","outcome":"success","sync_mode":"online","error_code":null,"cursor_age_seconds":null}';
  target jsonb:='{"app_key":"sec2-app","service_key":"sec2-service","contract_key":"sec2-contract","version":"1.0.0","requested_scopes":["content.read"],"purpose":"SEC2 isolated metadata only"}';
  rels text[]:=array['apps','services','versions','version_events','requests','request_events','dependencies','dependency_events','health','health_events','version_text','activity'];
begin
  report:=report||jsonb_build_object('observed_at',to_char(
    (date_trunc('milliseconds',clock_timestamp())-interval '1 minute') at time zone 'UTC',
    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  foreach who in array array[owner_a,owner_b] loop
    perform set_config('request.jwt.claim.sub',who::text,true);
    rid:=case when who=owner_a then request_a else request_b end;
    if who=owner_b then
      -- B has no registry yet, although A has populated every surface.
      foreach suffix in array rels loop
        execute format('select count(*) from public.%I','akatsuki_contract_'||suffix) into n;
        if n<>0 then raise exception 'SEC2 foreign data visible before B registration: %',suffix; end if;
      end loop;
      begin
        perform public.akatsuki_contract_version_change_text('deprecate','sec2-service','sec2-contract','1.0.0',2,null);
        raise exception 'SEC2 foreign version changed';
      exception when insufficient_privilege then null; end;
      begin
        perform public.akatsuki_contract_request_change('review',request_a,0,'{"note":"foreign"}');
        raise exception 'SEC2 foreign request changed';
      exception when insufficient_privilege then null; end;
      begin
        perform public.akatsuki_contract_dependency_change('save',0,dep);
        raise exception 'SEC2 foreign dependency changed';
      exception when insufficient_privilege then null; end;
      begin
        perform public.akatsuki_contract_health_report(0,report);
        raise exception 'SEC2 foreign health changed';
      exception when insufficient_privilege then null; end;
    end if;
    perform public.akatsuki_contract_register('app','{"app_key":"sec2-app","name":"Isolated app"}');
    perform public.akatsuki_contract_register('service','{"service_key":"sec2-service","name":"Isolated service"}');
    perform public.akatsuki_contract_version_change_text('create','sec2-service','sec2-contract','1.0.0',null,'{}');
    perform public.akatsuki_contract_version_change_text('review','sec2-service','sec2-contract','1.0.0',0,'{}');
    perform public.akatsuki_contract_version_change_text('publish','sec2-service','sec2-contract','1.0.0',1,'{}');
    perform public.akatsuki_contract_request_change('submit',rid,null,target);
    perform public.akatsuki_contract_request_change('review',rid,0,'{"note":"isolated"}');
    perform public.akatsuki_contract_request_change('approve',rid,1,'{"note":"metadata only"}');
    perform public.akatsuki_contract_dependency_change('create',null,dep);
    perform public.akatsuki_contract_health_report(null,report);
    foreach suffix in array rels loop
      tbl:='akatsuki_contract_'||suffix;
      execute format('select count(*),count(*) filter (where user_id is distinct from auth.uid()) from public.%I',tbl)
        into n,foreign_n;
      if n<>(case suffix when 'version_events' then 3 when 'request_events' then 3 when 'activity' then 8 else 1 end)
        or foreign_n<>0 then
        raise exception 'SEC2 incorrect scoped rows on %: count %, foreign %',tbl,n,foreign_n;
      end if;
      if who=owner_a then
        execute format('select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.%I t',tbl) into rows;
        snapshot:=snapshot||jsonb_build_object(suffix,rows);
      end if;
    end loop;
  end loop;
  -- With B now owning the same logical keys, A's request ID remains inaccessible.
  begin
    perform public.akatsuki_contract_request_change('review',request_a,0,'{"note":"foreign same-key"}');
    raise exception 'SEC2 foreign request accessed after same-key registration';
  exception when insufficient_privilege then null; end;
  -- Reject attempted privilege/credential/identity injection at typed RPC boundaries.
  foreach statement in array array[
    $q$select public.akatsuki_contract_register('app','{"app_key":"sec2-forged","name":"Forged","user_id":"c2000000-0000-4000-8000-000000000001"}')$q$,
    $q$select public.akatsuki_contract_register('service','{"service_key":"sec2-forged","name":"Forged","service_role":"not-a-real-secret"}')$q$,
    $q$select public.akatsuki_contract_request_change('approve','c2000000-1111-4000-8000-000000000002',2,'{"note":"attempt","credential":"dummy"}')$q$,
    format('select public.akatsuki_contract_dependency_change(%L,0,%L::jsonb)','save',dep||'{"credential":"dummy"}'),
    format('select public.akatsuki_contract_health_report(0,%L::jsonb)',report||'{"reported_by":"c2000000-0000-4000-8000-000000000001"}')
  ] loop
    begin
      execute statement;
      raise exception 'SEC2 privileged metadata accepted';
    exception when sqlstate '22023' then null; end;
  end loop;
  if exists(select 1 from public.akatsuki_contract_apps where app_key='sec2-forged')
     or exists(select 1 from public.akatsuki_contract_services where service_key='sec2-forged') then
    raise exception 'SEC2 rejected registration created state';
  end if;
  perform set_config('request.jwt.claim.sub',owner_a::text,true);
  foreach suffix in array rels loop
    execute format('select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.%I t','akatsuki_contract_'||suffix) into rows;
    if rows is distinct from snapshot->suffix then raise exception 'SEC2 owner A state changed: %',suffix; end if;
  end loop;
  raise notice 'PASS SEC2: two independently populated same-key owners, all 12 read surfaces, foreign mutations denied, metadata injection denied, A snapshot unchanged';
end $$;

-- Direct SQL access as a restricted role, not merely catalog inspection.
do $$
begin
  begin
    update public.akatsuki_contract_apps set name='Direct write' where false;
    raise exception 'SEC2 direct UPDATE unexpectedly executable';
  exception when insufficient_privilege then null; end;
  begin
    perform public.akatsuki_contract_version_change('create','sec2-service','hidden-route','1.0.0',null,'{}');
    raise exception 'SEC2 internal lifecycle RPC executable';
  exception when insufficient_privilege then null; end;
end $$;

-- An authenticated DB role with no identity must see no rows and every write
-- RPC must reject before parsing metadata. Anon with a fixture subject is
-- denied by privileges even if the subject would otherwise own rows.
select set_config('request.jwt.claim.sub','',true);
do $$
declare suffix text; n bigint; statement text;
begin
  foreach suffix in array array['apps','services','versions','version_events','requests','request_events','dependencies','dependency_events','health','health_events','version_text','activity'] loop
    execute format('select count(*) from public.%I','akatsuki_contract_'||suffix) into n;
    if n<>0 then raise exception 'SEC2 missing identity read %',suffix; end if;
  end loop;
  foreach statement in array array[
    'select public.akatsuki_contract_register(null,null)',
    'select public.akatsuki_contract_version_change_text(null,null,null,null,null,null)',
    'select public.akatsuki_contract_request_change(null,null,null,null)',
    'select public.akatsuki_contract_dependency_change(null,null,null)',
    'select public.akatsuki_contract_health_report(null,null)'
  ] loop
    begin
      execute statement;
      raise exception 'SEC2 missing identity RPC succeeded';
    exception when sqlstate '28000' then null; end;
  end loop;
  raise notice 'PASS SEC2: missing subject denies all 12 reads and 5 RPCs';
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','c2000000-0000-4000-8000-000000000001',true);
do $$
declare suffix text; statement text;
begin
  foreach suffix in array array['apps','services','versions','version_events','requests','request_events','dependencies','dependency_events','health','health_events','version_text','activity'] loop
    begin
      execute format('select count(*) from public.%I','akatsuki_contract_'||suffix);
      raise exception 'SEC2 anonymous read %',suffix;
    exception when insufficient_privilege then null; end;
  end loop;
  foreach statement in array array[
    'select public.akatsuki_contract_register(null,null)',
    'select public.akatsuki_contract_version_change_text(null,null,null,null,null,null)',
    'select public.akatsuki_contract_request_change(null,null,null,null)',
    'select public.akatsuki_contract_dependency_change(null,null,null)',
    'select public.akatsuki_contract_health_report(null,null)'
  ] loop
    begin
      execute statement;
      raise exception 'SEC2 anonymous RPC executable';
    exception when insufficient_privilege then null; end;
  end loop;
  raise notice 'PASS SEC2: anonymous effective read and RPC denial even with fixture subject';
end $$;
reset role;
rollback;
