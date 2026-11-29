-- A3A: owner-scoped dependency declarations, not service authorization.
begin;
create table public.akatsuki_contract_dependencies (
  user_id uuid not null,
  app_key text not null,
  service_key text not null,
  contract_key text not null check (contract_key ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
  min_version text not null check (min_version ~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'),
  max_version text not null check (max_version ~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'),
  required_operations jsonb not null check (jsonb_typeof(required_operations)='array'),
  optional_operations jsonb not null check (jsonb_typeof(optional_operations)='array'),
  auth_mode text not null check (auth_mode ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  importance text not null check (importance in ('required','optional')),
  offline_fallback boolean not null,
  active boolean not null default true,
  revision integer not null default 0 check (revision>=0),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(user_id,app_key,service_key,contract_key),
  foreign key(user_id,app_key) references public.akatsuki_contract_apps(user_id,app_key) on update restrict on delete restrict,
  foreign key(user_id,service_key) references public.akatsuki_contract_services(user_id,service_key) on update restrict on delete restrict
);
create index akatsuki_contract_dependencies_service on public.akatsuki_contract_dependencies(user_id,service_key,contract_key,app_key);
alter table public.akatsuki_contract_dependencies enable row level security;
revoke all on public.akatsuki_contract_dependencies from public,anon,authenticated;
grant select on public.akatsuki_contract_dependencies to authenticated;
create policy akatsuki_contract_dependencies_owner_read on public.akatsuki_contract_dependencies
  for select to authenticated using (user_id=(select auth.uid()));

-- A bounded revision journal; presentation across registry types belongs to A3C.
create table public.akatsuki_contract_dependency_events (
  user_id uuid not null,
  app_key text not null,
  service_key text not null,
  contract_key text not null,
  revision integer not null check (revision>=0),
  action text not null check (action in ('create','save')),
  declaration jsonb not null check (jsonb_typeof(declaration)='object'),
  occurred_at timestamptz not null,
  primary key(user_id,app_key,service_key,contract_key,revision),
  foreign key(user_id,app_key,service_key,contract_key)
    references public.akatsuki_contract_dependencies(user_id,app_key,service_key,contract_key) on update restrict on delete restrict
);
alter table public.akatsuki_contract_dependency_events enable row level security;
revoke all on public.akatsuki_contract_dependency_events from public,anon,authenticated;
grant select on public.akatsuki_contract_dependency_events to authenticated;
create policy akatsuki_contract_dependency_events_owner_read on public.akatsuki_contract_dependency_events
  for select to authenticated using (user_id=(select auth.uid()));

create function public.akatsuki_contract_dependency_change(
  p_action text,p_expected_revision integer,p_metadata jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid:=auth.uid();
  v_row public.akatsuki_contract_dependencies%rowtype;
  v_app text;
  v_service text;
  v_contract text;
  v_min text;
  v_max text;
  v_auth text;
  v_importance text;
  v_required jsonb;
  v_optional jsonb;
  v_op jsonb;
  v_active boolean;
  v_offline boolean;
  v_app_lifecycle text;
  v_service_lifecycle text;
  v_now timestamptz;
begin
  if v_owner is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_action is null or p_action not in ('create','save')
    or (p_action='create' and p_expected_revision is not null)
    or (p_action='save' and (p_expected_revision is null or p_expected_revision<0 or p_expected_revision>=2147483647))
    or p_metadata is null or jsonb_typeof(p_metadata)<>'object' or octet_length(p_metadata::text)>12000
  then raise exception 'Invalid dependency action or metadata' using errcode='22023'; end if;
  if exists(select 1 from jsonb_object_keys(p_metadata) k where k not in
      ('app_key','service_key','contract_key','min_version','max_version','required_operations','optional_operations','auth_mode','importance','offline_fallback','active'))
    or exists(select 1 from unnest(array['app_key','service_key','contract_key','min_version','max_version','auth_mode','importance']) k
      where jsonb_typeof(p_metadata->k) is distinct from 'string')
    or jsonb_typeof(p_metadata->'required_operations') is distinct from 'array'
    or jsonb_typeof(p_metadata->'optional_operations') is distinct from 'array'
    or jsonb_typeof(p_metadata->'offline_fallback') is distinct from 'boolean'
    or jsonb_typeof(p_metadata->'active') is distinct from 'boolean'
  then raise exception 'Invalid dependency fields' using errcode='22023'; end if;
  v_app:=p_metadata->>'app_key';v_service:=p_metadata->>'service_key';v_contract:=p_metadata->>'contract_key';
  v_min:=p_metadata->>'min_version';v_max:=p_metadata->>'max_version';
  v_auth:=p_metadata->>'auth_mode';v_importance:=p_metadata->>'importance';
  v_required:=p_metadata->'required_operations';v_optional:=p_metadata->'optional_operations';
  v_active:=(p_metadata->>'active')::boolean;v_offline:=(p_metadata->>'offline_fallback')::boolean;
  if v_app !~ '^[a-z0-9][a-z0-9_-]{1,63}$' or v_service !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
    or v_contract !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
    or v_min !~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'
    or v_max !~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'
    or v_auth !~ '^[a-z0-9][a-z0-9_-]{0,63}$' or v_importance not in ('required','optional')
    or jsonb_array_length(v_required) not between 1 and 16
    or jsonb_array_length(v_optional)>16
    or (p_action='create' and not v_active)
  then raise exception 'Invalid dependency declaration' using errcode='22023'; end if;
  if string_to_array(v_min,'.')::integer[]>=string_to_array(v_max,'.')::integer[]
  then raise exception 'Minimum version must precede exclusive maximum' using errcode='22023'; end if;
  for v_op in select value from jsonb_array_elements(v_required||v_optional) loop
    if jsonb_typeof(v_op)<>'string' or length(v_op#>>'{}')>100
      or (v_op#>>'{}') !~ '^[a-z0-9][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)+$'
    then raise exception 'Invalid explicit operation label' using errcode='22023'; end if;
  end loop;
  if (select count(distinct value) from jsonb_array_elements(v_required||v_optional))
       <>jsonb_array_length(v_required||v_optional)
  then raise exception 'Operations must be distinct across both lists' using errcode='22023'; end if;

  -- Serialize directory writes per owner. The lock order is app, service,
  -- dependency; no updates to app/service/version/request rows.
  perform pg_advisory_xact_lock(hashtextextended('akatsuki-contract-dependencies:'||v_owner::text,0));
  select lifecycle into v_app_lifecycle from public.akatsuki_contract_apps
    where user_id=v_owner and app_key=v_app for share;
  if not found then raise exception 'Application unavailable for this owner' using errcode='42501'; end if;
  select lifecycle into v_service_lifecycle from public.akatsuki_contract_services
    where user_id=v_owner and service_key=v_service for share;
  if not found then raise exception 'Service unavailable for this owner' using errcode='42501'; end if;
  if v_active and (v_app_lifecycle='retired' or v_service_lifecycle='retired')
  then raise exception 'Retired application or service' using errcode='55000'; end if;
  v_now:=clock_timestamp();
  if p_action='create' then
    if exists(select 1 from public.akatsuki_contract_dependencies where user_id=v_owner
      and app_key=v_app and service_key=v_service and contract_key=v_contract)
    then raise exception 'Dependency already exists' using errcode='23505'; end if;
    if (select count(*) from public.akatsuki_contract_dependencies where user_id=v_owner)>=250
    then raise exception 'Dependency directory limit reached' using errcode='54000'; end if;
    insert into public.akatsuki_contract_dependencies(user_id,app_key,service_key,contract_key,
      min_version,max_version,required_operations,optional_operations,auth_mode,importance,offline_fallback,active,created_at,updated_at)
      values(v_owner,v_app,v_service,v_contract,v_min,v_max,v_required,v_optional,v_auth,v_importance,v_offline,v_active,v_now,v_now)
      returning * into v_row;
  else
    select * into v_row from public.akatsuki_contract_dependencies where user_id=v_owner
      and app_key=v_app and service_key=v_service and contract_key=v_contract for update;
    if not found then raise exception 'Dependency unavailable for this owner' using errcode='42501'; end if;
    if v_row.revision<>p_expected_revision then raise exception 'Dependency changed; refresh' using errcode='40001'; end if;
    update public.akatsuki_contract_dependencies set min_version=v_min,max_version=v_max,
      required_operations=v_required,optional_operations=v_optional,auth_mode=v_auth,importance=v_importance,
      offline_fallback=v_offline,active=v_active,revision=revision+1,updated_at=v_now
      where user_id=v_owner and app_key=v_app and service_key=v_service and contract_key=v_contract returning * into v_row;
  end if;
  insert into public.akatsuki_contract_dependency_events(user_id,app_key,service_key,contract_key,revision,action,declaration,occurred_at)
    values(v_owner,v_app,v_service,v_contract,v_row.revision,p_action,p_metadata,v_now);
  return jsonb_build_object('action',p_action,'app_key',v_app,'service_key',v_service,'contract_key',v_contract,'revision',v_row.revision);
end;
$$;
revoke all on function public.akatsuki_contract_dependency_change(text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.akatsuki_contract_dependency_change(text,integer,jsonb) to authenticated;
comment on table public.akatsuki_contract_dependencies is 'Declared compatibility requirements only. Neither an authorization grant nor live service health.';
commit;
