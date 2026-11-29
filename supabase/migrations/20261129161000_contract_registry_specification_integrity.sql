-- R2B: lossless JSON text transport for registry specifications (PostgreSQL 16+).
-- Additive API correction; no stored specifications, revisions or digests rewritten.
begin;

-- Read the database's exact jsonb text, never a JS-deserialized number.
-- security_invoker preserves the existing owner SELECT RLS.
create view public.akatsuki_contract_version_text with (security_invoker=true) as
  select user_id,service_key,contract_key,version,lifecycle,
    specification::text as specification_text,specification_sha256,
    published_at,deprecated_at,revision,reviewed_at,reviewed_sha256
  from public.akatsuki_contract_versions;
revoke all on public.akatsuki_contract_version_text from public,anon,authenticated;
grant select on public.akatsuki_contract_version_text to authenticated;

-- Preserve the proven lifecycle core, but close the lossy browser JSONB input
-- route. Only the text wrapper may invoke it on behalf of browser callers.
revoke all on function public.akatsuki_contract_version_change(text,text,text,text,integer,jsonb)
  from public,anon,authenticated;

create function public.akatsuki_contract_version_change_text(
  p_action text,p_service_key text,p_contract_key text,p_version text,
  p_expected_revision integer,p_specification_text text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid:=auth.uid();
  v_spec jsonb;
  v_saved_text text;
  v_revision integer;
begin
  if v_owner is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_action is null or p_action not in ('create','save','review','publish','deprecate')
     or p_service_key is null or p_service_key !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
     or p_contract_key is null or p_contract_key !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
     or p_version is null or p_version !~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'
     or (p_action='create' and p_expected_revision is not null)
     or (p_action<>'create' and (p_expected_revision is null or p_expected_revision<0))
  then raise exception 'Invalid lifecycle action or identity' using errcode='22023'; end if;

  if p_action in ('create','save') then
    -- Check the raw text BEFORE jsonb conversion. SQL/JSON unique-key
    -- validation applies recursively, including escaped-equivalent keys.
    if p_specification_text is null or octet_length(p_specification_text)>32768
    then raise exception 'Specification text must be at most 32768 bytes' using errcode='22023'; end if;
    begin
      if not (p_specification_text is json object with unique keys)
      then raise exception 'Specification must be a JSON object with unique keys at every depth' using errcode='22023'; end if;
      v_spec:=p_specification_text::jsonb;
    exception when data_exception then
      raise exception 'Invalid JSON object, duplicate key, or unsupported numeric/Unicode value' using errcode='22023';
    end;
    if octet_length(v_spec::text)>32768
    then raise exception 'Saved specification exceeds 32768 bytes' using errcode='22023'; end if;
  elsif p_action in ('review','publish') then
    if p_specification_text is null or octet_length(p_specification_text)>32768
    then raise exception 'Review requires the complete saved specification text (max 32768 bytes)' using errcode='22023'; end if;

    -- Acquire locks in the existing lifecycle order: service, then version.
    -- Compare the exact displayed canonical text and revision under those locks.
    perform 1 from public.akatsuki_contract_services
      where user_id=v_owner and service_key=p_service_key for update;
    if not found then raise exception 'Registered service unavailable for this owner' using errcode='42501'; end if;
    select specification::text,revision into v_saved_text,v_revision
      from public.akatsuki_contract_versions
      where user_id=v_owner and service_key=p_service_key and contract_key=p_contract_key and version=p_version
      for update;
    if not found then raise exception 'Version unavailable for this owner' using errcode='42501'; end if;
    if v_revision<>p_expected_revision or v_saved_text is distinct from p_specification_text
    then raise exception 'Saved specification or revision changed; refresh before retrying' using errcode='40001'; end if;
    -- The existing core verifies lifecycle, saved review digest and CAS.
    -- No original specification text is passed through a JavaScript object.
  elsif p_specification_text is not null then
    raise exception 'Deprecation does not accept specification input' using errcode='22023';
  end if;

  return public.akatsuki_contract_version_change(
    p_action,p_service_key,p_contract_key,p_version,p_expected_revision,v_spec);
end;
$$;
revoke all on function public.akatsuki_contract_version_change_text(text,text,text,text,integer,text)
  from public,anon,authenticated;
grant execute on function public.akatsuki_contract_version_change_text(text,text,text,text,integer,text)
  to authenticated;
comment on view public.akatsuki_contract_version_text is 'Owner-scoped exact jsonb text; digest refers to stored canonical jsonb text, not original source formatting.';
commit;
