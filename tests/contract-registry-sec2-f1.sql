-- SEC2-F1: isolated direct RPC acceptance, all transactions roll back.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','c2010000-0000-4000-8000-000000000001',true);
do $$
declare
  field text;
  kind text;
  key_field text;
  bad jsonb;
  valid_url text;
  metadata jsonb;
  result jsonb;
  bad_count integer:=0;
  valid_count integer:=0;
  serial integer:=0;
  row_count_before integer;
  row_count_after integer;
begin
  foreach field in array array['repository_url','home_url','discovery_url','endpoint_url'] loop
    kind:=case when field in ('repository_url','home_url') then 'app' else 'service' end;
    key_field:=case when kind='app' then 'app_key' else 'service_key' end;
    select (select count(*) from public.akatsuki_contract_apps)+(select count(*) from public.akatsuki_contract_services) into row_count_before;
    foreach bad in array array[
      to_jsonb('https://dummy-user:dummy-pass@example.invalid/repo'::text),
      to_jsonb('https://dummy-user@example.invalid'::text),
      to_jsonb('https://@example.invalid'::text),
      to_jsonb('https://dummy%40example.invalid'::text),
      to_jsonb('https://dummy%3Apass%40example.invalid'::text),
      to_jsonb('https:///dummy-user@example.invalid'::text),
      to_jsonb('https://example.invalid\@other.invalid'::text),
      to_jsonb('https://example.invalid/a b'::text),
      to_jsonb('https://example.invalid/'||chr(9)||'p'),
      to_jsonb('https://example.invalid/'||chr(10)||'p'),
      to_jsonb('https://'::text),
      to_jsonb('https://:443'::text),
      to_jsonb('https://example.invalid:65536/'::text),
      to_jsonb('https://[:::]/'::text),
      to_jsonb('http://example.invalid/'::text),
      to_jsonb('https://example.invalid/'||repeat('a',500)),
      to_jsonb(''::text),
      '42'::jsonb,'true'::jsonb,'{}'::jsonb,'[]'::jsonb
    ] loop
      metadata:=jsonb_build_object(key_field,'sec2-f1-rejected','name','Fixture',field,bad);
      begin
        perform public.akatsuki_contract_register(kind,metadata);
        raise exception 'SEC2-F1 invalid URL accepted for %',field;
      exception when invalid_parameter_value then
        if sqlerrm <> 'Invalid registration URL field: '||field then
          raise exception 'SEC2-F1 invalid URL error did not use safe field-only text';
        end if;
        bad_count:=bad_count+1;
      end;
    end loop;
    select (select count(*) from public.akatsuki_contract_apps)+(select count(*) from public.akatsuki_contract_services) into row_count_after;
    if row_count_after<>row_count_before then
      raise exception 'SEC2-F1 rejected URL created a row';
    end if;
    foreach valid_url in array array[
      'https://example.invalid',
      'https://example.invalid:8443/repo',
      'https://example.invalid/path/@handle?q=a%40b#section',
      'https://[2001:db8::1]:443/path',
      'https://xn--bcher-kva.example/path',
      null
    ] loop
      serial:=serial+1;
      metadata:=jsonb_build_object(key_field,'sec2-f1-valid-'||serial,'name','Fixture',field,valid_url);
      result:=public.akatsuki_contract_register(kind,metadata);
      if result->>'status'<>'created' then raise exception 'SEC2-F1 legitimate URL rejected'; end if;
      if kind='app' then
        if not exists(select 1 from public.akatsuki_contract_apps a where app_key=metadata->>key_field and to_jsonb(a)->>field is not distinct from valid_url) then
          raise exception 'SEC2-F1 app URL altered';
        end if;
      else
        if not exists(select 1 from public.akatsuki_contract_services s where service_key=metadata->>key_field and to_jsonb(s)->>field is not distinct from valid_url) then
          raise exception 'SEC2-F1 service URL altered';
        end if;
      end if;
      result:=public.akatsuki_contract_register(kind,metadata);
      if result->>'status'<>'already_registered' then raise exception 'SEC2-F1 idempotent retry changed'; end if;
      begin
        perform public.akatsuki_contract_register(kind,metadata||jsonb_build_object(field,'https://dummy-user@example.invalid'));
        raise exception 'SEC2-F1 unsafe URL accepted during duplicate registration';
      exception when invalid_parameter_value then null; end;
      valid_count:=valid_count+1;
    end loop;
  end loop;
  if bad_count<>84 or valid_count<>24 then raise exception 'SEC2-F1 unexpected coverage'; end if;
  raise notice 'PASS SEC2-F1: % rejected URL cases, % valid cases, exact storage, safe errors, idempotent retry and unchanged state on denial',bad_count,valid_count;
end $$;
reset role;
rollback;
