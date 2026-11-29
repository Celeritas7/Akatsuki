-- A2B only. Additive registry lifecycle migration; not applied to production.
begin;
alter table public.akatsuki_contract_versions
  add column revision integer not null default 0 check (revision >= 0),
  add column reviewed_at timestamptz,
  add column reviewed_sha256 text,
  add constraint akatsuki_contract_review_pair check (
    (reviewed_at is null and reviewed_sha256 is null) or
    (reviewed_at is not null and reviewed_sha256 is not null and reviewed_sha256 ~ '^[0-9a-f]{64}$')
  );

-- Minimal append-only browser-visible journal; no specification payloads or grants.
create table public.akatsuki_contract_version_events (
  user_id uuid not null, service_key text not null, contract_key text not null, version text not null,
  revision integer not null check (revision >= 0),
  action text not null check (action in ('create','save','review','publish','deprecate')),
  lifecycle text not null check (lifecycle in ('draft','published','deprecated')),
  specification_sha256 text not null check (specification_sha256 ~ '^[0-9a-f]{64}$'),
  occurred_at timestamptz not null default clock_timestamp(),
  primary key (user_id,service_key,contract_key,version,revision),
  foreign key (user_id,service_key,contract_key,version)
    references public.akatsuki_contract_versions(user_id,service_key,contract_key,version)
    on update restrict on delete restrict
);
alter table public.akatsuki_contract_version_events enable row level security;
revoke all on public.akatsuki_contract_version_events from public, anon, authenticated;
grant select on public.akatsuki_contract_version_events to authenticated;
create policy akatsuki_contract_version_events_owner_read on public.akatsuki_contract_version_events
  for select to authenticated using (user_id=(select auth.uid()));

-- Protect published content even from ordinary privileged DML, not just browser RPC.
create function public.akatsuki_contract_version_immutable()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if old.lifecycle in ('published','deprecated','retired') then
    if tg_op='DELETE' then
      raise exception 'Published version cannot be deleted' using errcode='55000';
    end if;
    if old.lifecycle='published' and new.lifecycle='deprecated'
      and new.deprecated_at is not null and old.deprecated_at is null
      and new.revision=old.revision+1
      and (to_jsonb(new)-array['lifecycle','deprecated_at','revision','updated_at'])
          = (to_jsonb(old)-array['lifecycle','deprecated_at','revision','updated_at']) then
      return new;
    end if;
    raise exception 'Published version is immutable' using errcode='55000';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.akatsuki_contract_version_immutable() from public, anon, authenticated;
create trigger akatsuki_contract_version_immutable before update or delete on public.akatsuki_contract_versions
for each row execute function public.akatsuki_contract_version_immutable();

-- No direct browser DML. Owner is derived from auth.uid(). Service lock serializes
-- version creation; revision CAS prevents stale review, save, publication or retry.
create function public.akatsuki_contract_version_change(
  p_action text, p_service_key text, p_contract_key text, p_version text,
  p_expected_revision integer, p_specification jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_service_lifecycle text;
  v_row public.akatsuki_contract_versions%rowtype;
  v_digest text;
  v_now timestamptz;
begin
  if v_owner is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_action is null or p_action not in ('create','save','review','publish','deprecate')
     or p_service_key is null or p_service_key !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
     or p_contract_key is null or p_contract_key !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
     or p_version is null or p_version !~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'
  then raise exception 'Invalid lifecycle action or identity' using errcode='22023'; end if;
  if p_action in ('create','save') then
    if p_specification is null or jsonb_typeof(p_specification)<>'object'
       or octet_length(p_specification::text)>32768
    then raise exception 'Expected specification object of at most 32768 bytes' using errcode='22023'; end if;
  elsif p_specification is not null then
    raise exception 'Only draft creation/save may contain specification' using errcode='22023';
  end if;
  if (p_action='create' and p_expected_revision is not null)
     or (p_action<>'create' and (p_expected_revision is null or p_expected_revision<0))
  then raise exception 'Invalid expected revision' using errcode='22023'; end if;

  select lifecycle into v_service_lifecycle from public.akatsuki_contract_services
    where user_id=v_owner and service_key=p_service_key for update;
  if not found then raise exception 'Registered service unavailable for this owner' using errcode='42501'; end if;
  if v_service_lifecycle='retired' and p_action<>'deprecate'
  then raise exception 'Retired service cannot create or advance drafts' using errcode='55000'; end if;

  if p_action='create' then
    if exists(select 1 from public.akatsuki_contract_versions where user_id=v_owner
      and service_key=p_service_key and contract_key=p_contract_key and version=p_version)
    then raise exception 'Version already exists' using errcode='23505'; end if;
    if (select count(*) from public.akatsuki_contract_versions where user_id=v_owner and service_key=p_service_key)>=250
    then raise exception 'Version directory limit reached' using errcode='54000'; end if;
    insert into public.akatsuki_contract_versions(user_id,service_key,contract_key,version,specification)
      values(v_owner,p_service_key,p_contract_key,p_version,p_specification) returning * into v_row;
  else
    select * into v_row from public.akatsuki_contract_versions
      where user_id=v_owner and service_key=p_service_key and contract_key=p_contract_key and version=p_version for update;
    if not found then raise exception 'Version unavailable for this owner' using errcode='42501'; end if;
    if v_row.revision<>p_expected_revision
    then raise exception 'Version changed; refresh before retrying' using errcode='40001'; end if;
    v_now:=clock_timestamp();
    if p_action='deprecate' then
      if v_row.lifecycle<>'published' or v_row.deprecated_at is not null
      then raise exception 'Only a published version can be deprecated' using errcode='55000'; end if;
      update public.akatsuki_contract_versions set lifecycle='deprecated',deprecated_at=v_now,updated_at=v_now,revision=revision+1
        where user_id=v_owner and service_key=p_service_key and contract_key=p_contract_key and version=p_version returning * into v_row;
    else
      if v_row.lifecycle<>'draft'
      then raise exception 'Only a draft can be edited, reviewed or published' using errcode='55000'; end if;
      v_digest:=encode(sha256(convert_to(v_row.specification::text,'UTF8')),'hex');
      if p_action='save' then
        update public.akatsuki_contract_versions set specification=p_specification,specification_sha256=null,
          reviewed_at=null,reviewed_sha256=null,updated_at=v_now,revision=revision+1
          where user_id=v_owner and service_key=p_service_key and contract_key=p_contract_key and version=p_version returning * into v_row;
      elsif p_action='review' then
        if v_row.reviewed_at is not null
        then raise exception 'Draft already reviewed' using errcode='55000'; end if;
        update public.akatsuki_contract_versions set reviewed_at=v_now,reviewed_sha256=v_digest,updated_at=v_now,revision=revision+1
          where user_id=v_owner and service_key=p_service_key and contract_key=p_contract_key and version=p_version returning * into v_row;
      else
        if v_row.reviewed_at is null or v_row.reviewed_sha256 is distinct from v_digest
        then raise exception 'Review current saved draft before publication' using errcode='55000'; end if;
        update public.akatsuki_contract_versions set lifecycle='published',specification_sha256=v_digest,
          published_at=v_now,updated_at=v_now,revision=revision+1
          where user_id=v_owner and service_key=p_service_key and contract_key=p_contract_key and version=p_version returning * into v_row;
      end if;
    end if;
  end if;
  v_digest:=encode(sha256(convert_to(v_row.specification::text,'UTF8')),'hex');
  insert into public.akatsuki_contract_version_events(user_id,service_key,contract_key,version,revision,action,lifecycle,specification_sha256)
    values(v_owner,p_service_key,p_contract_key,p_version,v_row.revision,p_action,v_row.lifecycle,v_digest);
  return jsonb_build_object('action',p_action,'service_key',v_row.service_key,'contract_key',v_row.contract_key,
    'version',v_row.version,'revision',v_row.revision,'lifecycle',v_row.lifecycle);
end;
$$;
revoke all on function public.akatsuki_contract_version_change(text,text,text,text,integer,jsonb) from public, anon, authenticated;
grant execute on function public.akatsuki_contract_version_change(text,text,text,text,integer,jsonb) to authenticated;
commit;
