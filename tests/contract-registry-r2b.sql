-- Disposable PostgreSQL 17 acceptance only, after the R2B migration.
begin;
do $$
begin
  if has_function_privilege('authenticated','public.akatsuki_contract_version_change(text,text,text,text,integer,jsonb)','EXECUTE')
    or has_function_privilege('anon','public.akatsuki_contract_version_change(text,text,text,text,integer,jsonb)','EXECUTE')
    or has_function_privilege('anon','public.akatsuki_contract_version_change_text(text,text,text,text,integer,text)','EXECUTE')
    or not has_function_privilege('authenticated','public.akatsuki_contract_version_change_text(text,text,text,text,integer,text)','EXECUTE')
    or has_table_privilege('anon','public.akatsuki_contract_version_text','SELECT')
    or has_table_privilege('authenticated','public.akatsuki_contract_version_text','INSERT,UPDATE,DELETE,TRUNCATE')
    or not has_table_privilege('authenticated','public.akatsuki_contract_version_text','SELECT')
    or not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname='akatsuki_contract_version_text' and c.reloptions @> array['security_invoker=true'])
  then raise exception 'Unsafe R2B grants or invoker setting'; end if;
  if (select count(*) from r2b_fixture.legacy_snapshot)<>2 or
    exists(select row_data from r2b_fixture.legacy_snapshot except
      select to_jsonb(v) from public.akatsuki_contract_versions v where user_id='33333333-3333-4333-8333-333333333333')
  then raise exception 'Existing stored versions changed during migration'; end if;
  raise notice 'PASS R2B unchanged legacy rows and restricted read/write surface';
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.akatsuki_contract_register('service','{"service_key":"precision-service","name":"Precision fixture"}');
do $$
declare
  raw text:='{"nested":{"big":9007199254740993,"decimal":0.12345678901234567890123456789,"huge":1e400,"tiny":1e-400},"unicode":"日本語","list":[true,null,"9007199254740993"]}';
  invalid text;
  saved text;
  hash text;
  r jsonb;
begin
  if exists(select 1 from public.akatsuki_contract_version_text where service_key='legacy-service')
  then raise exception 'Foreign text view leaked'; end if;
  begin
    perform public.akatsuki_contract_version_change('create','precision-service','precision-contract','1.0.0',null,'{}'::jsonb);
    raise exception 'Old browser JSONB path still executable';
  exception when insufficient_privilege then null; end;
  foreach invalid in array array[
    '{"x":1,"x":2}', '{"outer":[{"a":1,"\u0061":2}]}',
    '{"x":1e200000}', '{"x":1e-20000}', '{"x":"\u0000"}',
    '{"x":"\uD800"}', '{"x":NaN}', '[]', '{"unclosed":',
    '{"x":"' || repeat('a',32768) || '"}', '{"n":1e40000}'
  ] loop
    begin
      perform public.akatsuki_contract_version_change_text('create','precision-service','precision-contract','1.0.0',null,invalid);
      raise exception 'Invalid or oversized specification accepted: %',left(invalid,100);
    exception when invalid_parameter_value then null; end;
  end loop;
  if exists(select 1 from public.akatsuki_contract_version_text) or exists(select 1 from public.akatsuki_contract_version_events)
  then raise exception 'Invalid input created records'; end if;

  r:=public.akatsuki_contract_version_change_text('create','precision-service','precision-contract','1.0.0',null,raw);
  if r->>'lifecycle'<>'draft' or (r->>'revision')::int<>0 then raise exception 'Text draft creation failed'; end if;
  select specification_text into saved from public.akatsuki_contract_version_text where contract_key='precision-contract';
  if saved is null or saved::jsonb<>raw::jsonb
     or saved::jsonb#>>'{nested,big}'<>'9007199254740993'
     or saved::jsonb#>>'{nested,decimal}'<>'0.12345678901234567890123456789'
     or (saved::jsonb#>>'{nested,huge}')::numeric<>1e400::numeric
     or (saved::jsonb#>>'{nested,tiny}')::numeric<>1e-400::numeric
  then raise exception 'Exact numeric roundtrip failed'; end if;
  hash:=encode(sha256(convert_to(saved,'UTF8')),'hex');
  begin
    perform public.akatsuki_contract_version_change_text('review','precision-service','precision-contract','1.0.0',0,
      replace(saved,'9007199254740993','9007199254740992'));
    raise exception 'Review accepted changed displayed text';
  exception when serialization_failure then null; end;
  perform public.akatsuki_contract_version_change_text('review','precision-service','precision-contract','1.0.0',0,saved);
  if not exists(select 1 from public.akatsuki_contract_version_text where revision=1 and reviewed_sha256=hash and specification_text=saved)
  then raise exception 'Review did not bind exact saved text'; end if;
  begin
    perform public.akatsuki_contract_version_change_text('save','precision-service','precision-contract','1.0.0',1,'{"a":{"a":1,"a":2}}');
    raise exception 'Invalid save accepted';
  exception when invalid_parameter_value then null; end;
  if not exists(select 1 from public.akatsuki_contract_version_text where revision=1 and reviewed_sha256=hash and specification_text=saved)
  then raise exception 'Rejected save modified reviewed draft'; end if;
  -- Save unchanged text from the exact editor; the revision advances and review
  -- is reset, without changing even the numeric lexical representation.
  perform public.akatsuki_contract_version_change_text('save','precision-service','precision-contract','1.0.0',1,saved);
  if not exists(select 1 from public.akatsuki_contract_version_text where revision=2 and reviewed_sha256 is null and specification_text=saved)
  then raise exception 'Text editing roundtrip changed saved content'; end if;
  perform public.akatsuki_contract_version_change_text('review','precision-service','precision-contract','1.0.0',2,saved);
  begin
    perform public.akatsuki_contract_version_change_text('publish','precision-service','precision-contract','1.0.0',3,null);
    raise exception 'Publication without exact text accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.akatsuki_contract_version_change_text('publish','precision-service','precision-contract','1.0.0',3,saved||' ');
    raise exception 'Publication accepted different displayed text';
  exception when serialization_failure then null; end;
  perform public.akatsuki_contract_version_change_text('publish','precision-service','precision-contract','1.0.0',3,saved);
  if not exists(select 1 from public.akatsuki_contract_version_text where revision=4 and lifecycle='published'
    and specification_text=saved and specification_sha256=hash and reviewed_sha256=hash)
  then raise exception 'Published text or digest mismatch'; end if;
  perform public.akatsuki_contract_version_change_text('deprecate','precision-service','precision-contract','1.0.0',4,null);
  if not exists(select 1 from public.akatsuki_contract_version_text where revision=5 and lifecycle='deprecated' and specification_text=saved and specification_sha256=hash)
    or (select count(*) from public.akatsuki_contract_version_events)<>6
    or exists(select 1 from public.akatsuki_contract_version_events where specification_sha256<>hash)
  then raise exception 'Deprecation/journal changed exact specification'; end if;
  raise notice 'PASS R2B duplicate-key/invalid-value rejection, exact nested numeric roundtrip, reviewed text binding and immutable digest';
end $$;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $$
begin
  if exists(select 1 from public.akatsuki_contract_version_text) then raise exception 'Cross-owner view leak'; end if;
  begin
    perform public.akatsuki_contract_version_change_text('review','precision-service','precision-contract','1.0.0',5,'{}');
    raise exception 'Foreign text action accepted';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','',true);
do $$
begin
  begin
    perform public.akatsuki_contract_version_change_text('create','precision-service','precision-contract','2.0.0',null,'{}');
    raise exception 'Missing identity allowed';
  exception when invalid_authorization_specification then null; end;
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $$
begin
  begin
    perform count(*) from public.akatsuki_contract_version_text;
    raise exception 'Anonymous text view readable';
  exception when insufficient_privilege then null; end;
  begin
    perform public.akatsuki_contract_version_change_text('create','precision-service','precision-contract','2.0.0',null,'{}');
    raise exception 'Anonymous text RPC callable';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS R2B cross-owner, missing-identity and anonymous denial';
end $$;
reset role;
rollback;
