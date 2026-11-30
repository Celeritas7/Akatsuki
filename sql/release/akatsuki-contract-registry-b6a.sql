-- AKATSUKI B6A registry installation candidate — NOT APPROVED FOR HOSTED EXECUTION.
-- Target intention: General_apps (wylxvmkcrexwfpjpbhyy), public registry only.
-- Fresh installation only. Do not use on a partial/existing registry or without approved preflight.
-- Source baseline: 6063d32c1622ea36bd917c6e93036f48be4ac822
-- All original SQL bodies preserved; only explicit outer transaction boundaries consolidated.
-- No fixture SQL, migration ledger updates, service activation or application data migration.
begin;

-- BEGIN SOURCE supabase/migrations/20261115073011_contract_registry_foundation.sql (Git blob c0d8a123acd75b4350bac69265c66bac3aa74de1)
-- A1A: independent, metadata-only shared application contract registry.
-- Additive only: no existing Akatsuki tables, reminders, routes or functions altered.
-- This migration must be reviewed and applied to staging before production.
-- app/service keys are tenant-local; cross-project identities are NOT inferred
-- from coincidentally matching Supabase auth UUIDs.

create table public.akatsuki_contract_apps (
  user_id uuid not null default auth.uid(),
  app_key text not null check (app_key ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
  name text not null check (length(btrim(name)) between 1 and 120),
  repository_url text check (repository_url is null or (repository_url ~ '^https://' and length(repository_url) <= 500)),
  home_url text check (home_url is null or (home_url ~ '^https://' and length(home_url) <= 500)),
  legacy_app_id text, -- descriptive cross-reference only; not a foreign key or permission
  identity_realms jsonb not null default '[]'::jsonb check (jsonb_typeof(identity_realms) = 'array'),
  offline_capable boolean not null default false,
  lifecycle text not null default 'proposed' check (lifecycle in ('proposed','active','retired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, app_key)
);

create table public.akatsuki_contract_services (
  user_id uuid not null default auth.uid(),
  service_key text not null check (service_key ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
  name text not null check (length(btrim(name)) between 1 and 120),
  maintainer text,
  discovery_url text check (discovery_url is null or (discovery_url ~ '^https://' and length(discovery_url) <= 500)),
  endpoint_url text check (endpoint_url is null or (endpoint_url ~ '^https://' and length(endpoint_url) <= 500)),
  identity_realms jsonb not null default '[]'::jsonb check (jsonb_typeof(identity_realms) = 'array'),
  lifecycle text not null default 'proposed' check (lifecycle in ('proposed','active','retired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, service_key)
);

create table public.akatsuki_contract_versions (
  user_id uuid not null default auth.uid(),
  service_key text not null,
  contract_key text not null check (contract_key ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
  version text not null check (version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  specification jsonb not null check (jsonb_typeof(specification) = 'object'),
  specification_sha256 text check (specification_sha256 is null or specification_sha256 ~ '^[0-9a-f]{64}$'),
  lifecycle text not null default 'draft' check (lifecycle in ('draft','published','deprecated','retired')),
  published_at timestamptz,
  deprecated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, service_key, contract_key, version),
  foreign key (user_id, service_key)
    references public.akatsuki_contract_services (user_id, service_key)
    on update restrict on delete restrict,
  check (lifecycle = 'draft' or (published_at is not null and specification_sha256 is not null))
);

comment on table public.akatsuki_contract_apps is 'A1A: application identities and declared auth realms; registration does not grant permissions';
comment on table public.akatsuki_contract_services is 'A1A: independently hosted services; no proxy or credential material';
comment on table public.akatsuki_contract_versions is 'A1A: versioned service API metadata; publication workflow and immutability enforcement are A2';

-- Default-deny writes. A1B/A2 will introduce narrowly scoped, audited write
-- RPCs. Do not grant INSERT/UPDATE/DELETE to browser roles in this migration.
alter table public.akatsuki_contract_apps enable row level security;
alter table public.akatsuki_contract_services enable row level security;
alter table public.akatsuki_contract_versions enable row level security;

revoke all on public.akatsuki_contract_apps from public, anon, authenticated;
revoke all on public.akatsuki_contract_services from public, anon, authenticated;
revoke all on public.akatsuki_contract_versions from public, anon, authenticated;

create policy akatsuki_contract_apps_owner_read
  on public.akatsuki_contract_apps for select to authenticated
  using (user_id = (select auth.uid()));
create policy akatsuki_contract_services_owner_read
  on public.akatsuki_contract_services for select to authenticated
  using (user_id = (select auth.uid()));
create policy akatsuki_contract_versions_owner_read
  on public.akatsuki_contract_versions for select to authenticated
  using (user_id = (select auth.uid()));

grant select on public.akatsuki_contract_apps to authenticated;
grant select on public.akatsuki_contract_services to authenticated;
grant select on public.akatsuki_contract_versions to authenticated;
-- END SOURCE supabase/migrations/20261115073011_contract_registry_foundation.sql

-- BEGIN SOURCE supabase/migrations/20261115073735_contract_registry_registration.sql (Git blob c0be56af12e03b39e649eb43c489d1e53cb24804)
-- A1B: tightly scoped metadata registration. Requires A1A first.
-- Registration is a DECLARATION, never proof of app identity, a service grant,
-- or permission to access another Supabase project.
-- Existing entries are immutable until A2's audited review/edit workflow.

create function public.akatsuki_contract_register(p_kind text, p_metadata jsonb)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_key text;
  v_name text;
  v_realms jsonb;
  v_realm jsonb;
  v_unexpected text;
  v_created integer;
begin
  if v_owner is null then
    raise exception 'Authentication required' using errcode='28000';
  end if;
  if p_kind not in ('app','service') or p_kind is null then
    raise exception 'Expected app or service' using errcode='22023';
  end if;
  if p_metadata is null or jsonb_typeof(p_metadata) <> 'object'
     or octet_length(p_metadata::text) > 4000 then
    raise exception 'Invalid registration metadata' using errcode='22023';
  end if;

  select k into v_unexpected from jsonb_object_keys(p_metadata) as k
    where not (case when p_kind='app' then
      k = any(array['app_key','name','repository_url','home_url','identity_realms','offline_capable'])
      else k = any(array['service_key','name','maintainer','discovery_url','endpoint_url','identity_realms']) end)
    limit 1;
  if v_unexpected is not null then
    raise exception 'Unsupported registration field: %',v_unexpected using errcode='22023';
  end if;

  v_key := case when p_kind='app' then p_metadata->>'app_key' else p_metadata->>'service_key' end;
  v_name := btrim(p_metadata->>'name');
  if v_key is null or v_key !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
     or v_name is null or length(v_name) not between 1 and 120 then
    raise exception 'Invalid registration key or name' using errcode='22023';
  end if;

  v_realms := coalesce(p_metadata->'identity_realms','[]'::jsonb);
  if jsonb_typeof(v_realms) <> 'array' then
    raise exception 'identity_realms must be an array' using errcode='22023';
  end if;
  if jsonb_array_length(v_realms) > 16 then
    raise exception 'Too many identity realms' using errcode='22023';
  end if;
  for v_realm in select value from jsonb_array_elements(v_realms) loop
    if jsonb_typeof(v_realm) <> 'string' or length(v_realm #>> '{}') not between 1 and 100 then
      raise exception 'Invalid identity realm' using errcode='22023';
    end if;
  end loop;

  if p_kind = 'app' then
    if p_metadata ? 'offline_capable' and jsonb_typeof(p_metadata->'offline_capable') <> 'boolean' then
      raise exception 'offline_capable must be boolean' using errcode='22023';
    end if;
    insert into public.akatsuki_contract_apps
      (user_id,app_key,name,repository_url,home_url,identity_realms,offline_capable)
    values (v_owner,v_key,v_name,p_metadata->>'repository_url',p_metadata->>'home_url',v_realms,
            coalesce((p_metadata->>'offline_capable')::boolean,false))
    on conflict (user_id,app_key) do nothing;
  else
    insert into public.akatsuki_contract_services
      (user_id,service_key,name,maintainer,discovery_url,endpoint_url,identity_realms)
    values (v_owner,v_key,v_name,p_metadata->>'maintainer',
            p_metadata->>'discovery_url',p_metadata->>'endpoint_url',v_realms)
    on conflict (user_id,service_key) do nothing;
  end if;

  get diagnostics v_created = row_count;
  return jsonb_build_object('kind',p_kind,'key',v_key,
                            'status',case when v_created=1 then 'created' else 'already_registered' end);
end;
$$;

-- SECURITY DEFINER is necessary because browser roles intentionally have no
-- table writes. The function only inserts a proposed row for auth.uid(), has
-- a fixed search_path and rejects all unknown/privileged metadata fields.
revoke all on function public.akatsuki_contract_register(text,jsonb) from public, anon, authenticated;
grant execute on function public.akatsuki_contract_register(text,jsonb) to authenticated;
-- END SOURCE supabase/migrations/20261115073735_contract_registry_registration.sql

-- BEGIN SOURCE supabase/migrations/20261129152500_contract_registry_lifecycle.sql (Git blob 1b246ca06f22e5db2c8ff1fafcb3512233063d9e)
-- A2B only. Additive registry lifecycle migration; not applied to production.
-- original transaction boundary consolidated by B6A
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
-- original transaction boundary consolidated by B6A
-- END SOURCE supabase/migrations/20261129152500_contract_registry_lifecycle.sql

-- BEGIN SOURCE supabase/migrations/20261129153500_contract_registry_access_requests.sql (Git blob 997171004ec2810f412fe94bc94847e7f0a34fdc)
-- A2C: owner-scoped access request metadata only. Never grants service access.
-- original transaction boundary consolidated by B6A
create table public.akatsuki_contract_requests (
  user_id uuid not null,
  request_id uuid not null,
  app_key text not null,
  service_key text not null,
  contract_key text not null,
  version text not null,
  requested_scopes jsonb not null check (jsonb_typeof(requested_scopes)='array'),
  purpose text not null check (length(btrim(purpose)) between 1 and 1000),
  status text not null default 'requested' check (status in ('requested','reviewed','approved','rejected')),
  revision integer not null default 0 check (revision between 0 and 2),
  requested_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  reviewed_by uuid,
  review_note text,
  decided_at timestamptz,
  decided_by uuid,
  decision_note text,
  primary key(user_id,request_id),
  foreign key(user_id,app_key) references public.akatsuki_contract_apps(user_id,app_key) on update restrict on delete restrict,
  foreign key(user_id,service_key,contract_key,version)
    references public.akatsuki_contract_versions(user_id,service_key,contract_key,version) on update restrict on delete restrict,
  check (
    (status='requested' and revision=0 and reviewed_at is null and reviewed_by is null and review_note is null
      and decided_at is null and decided_by is null and decision_note is null) or
    (status='reviewed' and revision=1 and reviewed_at is not null and reviewed_by is not null and reviewed_by=user_id
      and review_note is not null and length(btrim(review_note)) between 1 and 1000
      and decided_at is null and decided_by is null and decision_note is null) or
    (status in ('approved','rejected') and revision=2 and reviewed_at is not null and reviewed_by is not null and reviewed_by=user_id
      and review_note is not null and length(btrim(review_note)) between 1 and 1000
      and decided_at is not null and decided_by is not null and decided_by=user_id
      and decision_note is not null and length(btrim(decision_note)) between 1 and 1000)
  )
);
-- At most one unresolved request for an app/contract version. A new request can
-- be submitted after the previous one is decided; no existing record is replaced.
create unique index akatsuki_contract_requests_one_open
  on public.akatsuki_contract_requests(user_id,app_key,service_key,contract_key,version)
  where status in ('requested','reviewed');

create table public.akatsuki_contract_request_events (
  user_id uuid not null,
  request_id uuid not null,
  revision integer not null check (revision between 0 and 2),
  action text not null check (action in ('submit','review','approve','reject')),
  status text not null check (status in ('requested','reviewed','approved','rejected')),
  actor_id uuid not null check (actor_id=user_id),
  occurred_at timestamptz not null,
  primary key(user_id,request_id,revision),
  foreign key(user_id,request_id) references public.akatsuki_contract_requests(user_id,request_id) on update restrict on delete restrict,
  check ((action='submit' and status='requested' and revision=0) or
    (action='review' and status='reviewed' and revision=1) or
    (action='approve' and status='approved' and revision=2) or
    (action='reject' and status='rejected' and revision=2))
);
alter table public.akatsuki_contract_requests enable row level security;
alter table public.akatsuki_contract_request_events enable row level security;
revoke all on public.akatsuki_contract_requests,public.akatsuki_contract_request_events from public,anon,authenticated;
grant select on public.akatsuki_contract_requests,public.akatsuki_contract_request_events to authenticated;
create policy akatsuki_contract_requests_owner_read on public.akatsuki_contract_requests
  for select to authenticated using (user_id=(select auth.uid()));
create policy akatsuki_contract_request_events_owner_read on public.akatsuki_contract_request_events
  for select to authenticated using (user_id=(select auth.uid()));

-- Authenticated owner may submit/review/decide metadata. No auth settings, JWT
-- claims, service grants, dependency rows, credentials or external calls are changed.
create function public.akatsuki_contract_request_change(
  p_action text,p_request_id uuid,p_expected_revision integer,p_payload jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid:=auth.uid();
  v_row public.akatsuki_contract_requests%rowtype;
  v_app text;
  v_service text;
  v_contract text;
  v_version text;
  v_lifecycle text;
  v_scopes jsonb;
  v_scope jsonb;
  v_note text;
  v_now timestamptz;
begin
  if v_owner is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_action is null or p_action not in ('submit','review','approve','reject') or p_request_id is null
    or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>16000
    or (p_action='submit' and p_expected_revision is not null)
    or (p_action<>'submit' and (p_expected_revision is null or p_expected_revision not between 0 and 2))
  then raise exception 'Invalid request action or payload' using errcode='22023'; end if;

  if p_action='submit' then
    if exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('app_key','service_key','contract_key','version','requested_scopes','purpose'))
      or jsonb_typeof(p_payload->'app_key') is distinct from 'string'
      or jsonb_typeof(p_payload->'service_key') is distinct from 'string'
      or jsonb_typeof(p_payload->'contract_key') is distinct from 'string'
      or jsonb_typeof(p_payload->'version') is distinct from 'string'
      or jsonb_typeof(p_payload->'purpose') is distinct from 'string'
      or jsonb_typeof(p_payload->'requested_scopes') is distinct from 'array'
    then raise exception 'Invalid submission fields' using errcode='22023'; end if;
    v_app:=p_payload->>'app_key';v_service:=p_payload->>'service_key';
    v_contract:=p_payload->>'contract_key';v_version:=p_payload->>'version';
    v_note:=btrim(p_payload->>'purpose');v_scopes:=p_payload->'requested_scopes';
    if v_app !~ '^[a-z0-9][a-z0-9_-]{1,63}$' or v_service !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
      or v_contract !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
      or v_version !~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'
      or length(v_note) not between 1 and 1000 or jsonb_array_length(v_scopes) not between 1 and 16
    then raise exception 'Invalid request metadata' using errcode='22023'; end if;
    for v_scope in select value from jsonb_array_elements(v_scopes) loop
      if jsonb_typeof(v_scope)<>'string' or length(v_scope#>>'{}')>100
        or (v_scope#>>'{}') !~ '^[a-z0-9][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)+$'
      then raise exception 'Use explicit resource.operation labels' using errcode='22023'; end if;
    end loop;
    if (select count(distinct value) from jsonb_array_elements(v_scopes))<>jsonb_array_length(v_scopes)
    then raise exception 'Duplicate scope labels' using errcode='22023'; end if;
    -- Serialize submissions for this owner, including the bounded directory count.
    perform pg_advisory_xact_lock(hashtextextended('akatsuki-contract-requests:'||v_owner::text,0));
    if exists(select 1 from public.akatsuki_contract_requests where user_id=v_owner and request_id=p_request_id)
    then raise exception 'Request ID already recorded; refresh to reconcile' using errcode='23505'; end if;
    if (select count(*) from public.akatsuki_contract_requests where user_id=v_owner)>=250
    then raise exception 'Request directory limit reached' using errcode='54000'; end if;
  else
    if exists(select 1 from jsonb_object_keys(p_payload) k where k<>'note')
      or jsonb_typeof(p_payload->'note') is distinct from 'string'
    then raise exception 'Expected review or decision note only' using errcode='22023'; end if;
    v_note:=btrim(p_payload->>'note');
    if length(v_note) not between 1 and 1000 then raise exception 'Note required' using errcode='22023'; end if;
    select * into v_row from public.akatsuki_contract_requests
      where user_id=v_owner and request_id=p_request_id for update;
    if not found then raise exception 'Request unavailable for this owner' using errcode='42501'; end if;
    if v_row.revision<>p_expected_revision then raise exception 'Request changed; refresh' using errcode='40001'; end if;
    if (p_action='review' and v_row.status<>'requested') or (p_action in ('approve','reject') and v_row.status<>'reviewed')
    then raise exception 'Invalid request transition' using errcode='55000'; end if;
    v_app:=v_row.app_key;v_service:=v_row.service_key;v_contract:=v_row.contract_key;v_version:=v_row.version;
  end if;

  -- New requests and approvals must still refer to a published, non-retired target.
  -- Review/rejection remain possible even if the service/version later changes.
  if p_action in ('submit','approve') then
    select lifecycle into v_lifecycle from public.akatsuki_contract_apps where user_id=v_owner and app_key=v_app for share;
    if not found then raise exception 'Application unavailable for this owner' using errcode='42501'; end if;
    if v_lifecycle='retired' then raise exception 'Application retired' using errcode='55000'; end if;
    select lifecycle into v_lifecycle from public.akatsuki_contract_services where user_id=v_owner and service_key=v_service for share;
    if not found then raise exception 'Service unavailable for this owner' using errcode='42501'; end if;
    if v_lifecycle='retired' then raise exception 'Service retired' using errcode='55000'; end if;
    select lifecycle into v_lifecycle from public.akatsuki_contract_versions
      where user_id=v_owner and service_key=v_service and contract_key=v_contract and version=v_version for share;
    if not found then raise exception 'Version unavailable for this owner' using errcode='42501'; end if;
    if v_lifecycle<>'published' then raise exception 'Only a currently published version is eligible' using errcode='55000'; end if;
  end if;

  v_now:=clock_timestamp();
  if p_action='submit' then
    insert into public.akatsuki_contract_requests(user_id,request_id,app_key,service_key,contract_key,version,requested_scopes,purpose,requested_at)
      values(v_owner,p_request_id,v_app,v_service,v_contract,v_version,v_scopes,v_note,v_now) returning * into v_row;
  elsif p_action='review' then
    update public.akatsuki_contract_requests set status='reviewed',revision=1,reviewed_at=v_now,reviewed_by=v_owner,review_note=v_note
      where user_id=v_owner and request_id=p_request_id returning * into v_row;
  else
    update public.akatsuki_contract_requests set status=case when p_action='approve' then 'approved' else 'rejected' end,
      revision=2,decided_at=v_now,decided_by=v_owner,decision_note=v_note
      where user_id=v_owner and request_id=p_request_id returning * into v_row;
  end if;
  insert into public.akatsuki_contract_request_events(user_id,request_id,revision,action,status,actor_id,occurred_at)
    values(v_owner,p_request_id,v_row.revision,p_action,v_row.status,v_owner,v_now);
  return jsonb_build_object('request_id',p_request_id,'action',p_action,'status',v_row.status,'revision',v_row.revision);
end;
$$;
revoke all on function public.akatsuki_contract_request_change(text,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.akatsuki_contract_request_change(text,uuid,integer,jsonb) to authenticated;

comment on table public.akatsuki_contract_requests is 'Registry decisions only; not service authorization or proof of an actual grant.';
-- original transaction boundary consolidated by B6A
-- END SOURCE supabase/migrations/20261129153500_contract_registry_access_requests.sql

-- BEGIN SOURCE supabase/migrations/20261129161000_contract_registry_specification_integrity.sql (Git blob 0153331797ae07e35e4486aa30255042c3efd23d)
-- R2B: lossless JSON text transport for registry specifications (PostgreSQL 16+).
-- Additive API correction; no stored specifications, revisions or digests rewritten.
-- original transaction boundary consolidated by B6A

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
-- original transaction boundary consolidated by B6A
-- END SOURCE supabase/migrations/20261129161000_contract_registry_specification_integrity.sql

-- BEGIN SOURCE supabase/migrations/20261129162800_contract_registry_request_validation.sql (Git blob 7a3c1d9490de92c0064664c73b930ef32dece5c8)
-- R2C: align new request purpose/note validation with JavaScript trim().
-- Preserve historical rows, including legacy whitespace-only metadata, and allow
-- normal transitions using valid new notes. No table, policy or history rewrite.
-- original transaction boundary consolidated by B6A
create or replace function public.akatsuki_contract_request_change(
  p_action text,p_request_id uuid,p_expected_revision integer,p_payload jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid:=auth.uid();
  v_row public.akatsuki_contract_requests%rowtype;
  v_app text;
  v_service text;
  v_contract text;
  v_version text;
  v_lifecycle text;
  v_scopes jsonb;
  v_scope jsonb;
  v_note text;
  -- ECMAScript String.prototype.trim() WhiteSpace + LineTerminator set.
  -- Deliberately explicit, rather than a locale-dependent POSIX class.
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_now timestamptz;
begin
  if v_owner is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_action is null or p_action not in ('submit','review','approve','reject') or p_request_id is null
    or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>16000
    or (p_action='submit' and p_expected_revision is not null)
    or (p_action<>'submit' and (p_expected_revision is null or p_expected_revision not between 0 and 2))
  then raise exception 'Invalid request action or payload' using errcode='22023'; end if;

  if p_action='submit' then
    if exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('app_key','service_key','contract_key','version','requested_scopes','purpose'))
      or jsonb_typeof(p_payload->'app_key') is distinct from 'string'
      or jsonb_typeof(p_payload->'service_key') is distinct from 'string'
      or jsonb_typeof(p_payload->'contract_key') is distinct from 'string'
      or jsonb_typeof(p_payload->'version') is distinct from 'string'
      or jsonb_typeof(p_payload->'purpose') is distinct from 'string'
      or jsonb_typeof(p_payload->'requested_scopes') is distinct from 'array'
    then raise exception 'Invalid submission fields' using errcode='22023'; end if;
    v_app:=p_payload->>'app_key';v_service:=p_payload->>'service_key';
    v_contract:=p_payload->>'contract_key';v_version:=p_payload->>'version';
    v_note:=btrim(p_payload->>'purpose',v_trim_chars);v_scopes:=p_payload->'requested_scopes';
    if length(v_note) not between 1 and 1000
    then raise exception 'Purpose must contain 1 to 1000 characters after trimming whitespace' using errcode='22023'; end if;
    if v_app !~ '^[a-z0-9][a-z0-9_-]{1,63}$' or v_service !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
      or v_contract !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
      or v_version !~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'
      or jsonb_array_length(v_scopes) not between 1 and 16
    then raise exception 'Invalid request metadata' using errcode='22023'; end if;
    for v_scope in select value from jsonb_array_elements(v_scopes) loop
      if jsonb_typeof(v_scope)<>'string' or length(v_scope#>>'{}')>100
        or (v_scope#>>'{}') !~ '^[a-z0-9][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)+$'
      then raise exception 'Use explicit resource.operation labels' using errcode='22023'; end if;
    end loop;
    if (select count(distinct value) from jsonb_array_elements(v_scopes))<>jsonb_array_length(v_scopes)
    then raise exception 'Duplicate scope labels' using errcode='22023'; end if;
    -- Serialize submissions for this owner, including the bounded directory count.
    perform pg_advisory_xact_lock(hashtextextended('akatsuki-contract-requests:'||v_owner::text,0));
    if exists(select 1 from public.akatsuki_contract_requests where user_id=v_owner and request_id=p_request_id)
    then raise exception 'Request ID already recorded; refresh to reconcile' using errcode='23505'; end if;
    if (select count(*) from public.akatsuki_contract_requests where user_id=v_owner)>=250
    then raise exception 'Request directory limit reached' using errcode='54000'; end if;
  else
    if exists(select 1 from jsonb_object_keys(p_payload) k where k<>'note')
      or jsonb_typeof(p_payload->'note') is distinct from 'string'
    then raise exception 'Expected review or decision note only' using errcode='22023'; end if;
    v_note:=btrim(p_payload->>'note',v_trim_chars);
    if length(v_note) not between 1 and 1000 then raise exception 'Review or decision note must contain 1 to 1000 characters after trimming whitespace' using errcode='22023'; end if;
    select * into v_row from public.akatsuki_contract_requests
      where user_id=v_owner and request_id=p_request_id for update;
    if not found then raise exception 'Request unavailable for this owner' using errcode='42501'; end if;
    if v_row.revision<>p_expected_revision then raise exception 'Request changed; refresh' using errcode='40001'; end if;
    if (p_action='review' and v_row.status<>'requested') or (p_action in ('approve','reject') and v_row.status<>'reviewed')
    then raise exception 'Invalid request transition' using errcode='55000'; end if;
    v_app:=v_row.app_key;v_service:=v_row.service_key;v_contract:=v_row.contract_key;v_version:=v_row.version;
  end if;

  -- New requests and approvals must still refer to a published, non-retired target.
  -- Review/rejection remain possible even if the service/version later changes.
  if p_action in ('submit','approve') then
    select lifecycle into v_lifecycle from public.akatsuki_contract_apps where user_id=v_owner and app_key=v_app for share;
    if not found then raise exception 'Application unavailable for this owner' using errcode='42501'; end if;
    if v_lifecycle='retired' then raise exception 'Application retired' using errcode='55000'; end if;
    select lifecycle into v_lifecycle from public.akatsuki_contract_services where user_id=v_owner and service_key=v_service for share;
    if not found then raise exception 'Service unavailable for this owner' using errcode='42501'; end if;
    if v_lifecycle='retired' then raise exception 'Service retired' using errcode='55000'; end if;
    select lifecycle into v_lifecycle from public.akatsuki_contract_versions
      where user_id=v_owner and service_key=v_service and contract_key=v_contract and version=v_version for share;
    if not found then raise exception 'Version unavailable for this owner' using errcode='42501'; end if;
    if v_lifecycle<>'published' then raise exception 'Only a currently published version is eligible' using errcode='55000'; end if;
  end if;

  v_now:=clock_timestamp();
  if p_action='submit' then
    insert into public.akatsuki_contract_requests(user_id,request_id,app_key,service_key,contract_key,version,requested_scopes,purpose,requested_at)
      values(v_owner,p_request_id,v_app,v_service,v_contract,v_version,v_scopes,v_note,v_now) returning * into v_row;
  elsif p_action='review' then
    update public.akatsuki_contract_requests set status='reviewed',revision=1,reviewed_at=v_now,reviewed_by=v_owner,review_note=v_note
      where user_id=v_owner and request_id=p_request_id returning * into v_row;
  else
    update public.akatsuki_contract_requests set status=case when p_action='approve' then 'approved' else 'rejected' end,
      revision=2,decided_at=v_now,decided_by=v_owner,decision_note=v_note
      where user_id=v_owner and request_id=p_request_id returning * into v_row;
  end if;
  insert into public.akatsuki_contract_request_events(user_id,request_id,revision,action,status,actor_id,occurred_at)
    values(v_owner,p_request_id,v_row.revision,p_action,v_row.status,v_owner,v_now);
  return jsonb_build_object('request_id',p_request_id,'action',p_action,'status',v_row.status,'revision',v_row.revision);
end;
$$;
revoke all on function public.akatsuki_contract_request_change(text,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.akatsuki_contract_request_change(text,uuid,integer,jsonb) to authenticated;

-- original transaction boundary consolidated by B6A
-- END SOURCE supabase/migrations/20261129162800_contract_registry_request_validation.sql

-- BEGIN SOURCE supabase/migrations/20261129165000_contract_registry_dependencies.sql (Git blob c3ff7b6bc5ae81e8bcd44410518f5531b7d9da28)
-- A3A: owner-scoped dependency declarations, not service authorization.
-- original transaction boundary consolidated by B6A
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
-- original transaction boundary consolidated by B6A
-- END SOURCE supabase/migrations/20261129165000_contract_registry_dependencies.sql

-- BEGIN SOURCE supabase/migrations/20261130104100_contract_registry_health.sql (Git blob 24d978bcc11c08182c07dfc132528c27bffb170a)
-- A3B: explicitly owner-reported integration observations. No service probes,
-- service permissions, foreign identity mapping, credentials or payloads.
-- original transaction boundary consolidated by B6A
create table public.akatsuki_contract_health (
  user_id uuid not null,
  app_key text not null,
  service_key text not null,
  contract_key text not null,
  version text not null,
  revision integer not null check (revision>=0),
  outcome text not null check (outcome in ('success','failure','unavailable')),
  sync_mode text not null check (sync_mode in ('online','offline','unknown')),
  error_code text check (error_code in ('network','authentication','permission','timeout','service','invalid-response','other')),
  cursor_age_seconds integer check (cursor_age_seconds between 0 and 31536000),
  observed_at timestamptz not null,
  reported_at timestamptz not null,
  reported_by uuid not null check (reported_by=user_id),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  primary key(user_id,app_key,service_key,contract_key,version),
  foreign key(user_id,app_key,service_key,contract_key)
    references public.akatsuki_contract_dependencies(user_id,app_key,service_key,contract_key) on update restrict on delete restrict,
  foreign key(user_id,service_key,contract_key,version)
    references public.akatsuki_contract_versions(user_id,service_key,contract_key,version) on update restrict on delete restrict,
  check (observed_at<=reported_at),
  check (last_attempt_at is null or last_attempt_at<=observed_at),
  check (last_success_at is null or (last_attempt_at is not null and last_success_at<=last_attempt_at)),
  check ((outcome='success' and last_attempt_at is not null and last_attempt_at=observed_at
    and last_success_at is not null and last_success_at=observed_at and error_code is null)
    or (outcome='failure' and last_attempt_at is not null and last_attempt_at=observed_at and error_code is not null)
    or (outcome='unavailable' and error_code is null and cursor_age_seconds is null))
);
create index akatsuki_contract_health_service on public.akatsuki_contract_health(user_id,service_key,contract_key,app_key,version);
alter table public.akatsuki_contract_health enable row level security;
revoke all on public.akatsuki_contract_health from public,anon,authenticated;
grant select on public.akatsuki_contract_health to authenticated;
create policy akatsuki_contract_health_owner_read on public.akatsuki_contract_health
  for select to authenticated using (user_id=(select auth.uid()));

-- The immutable sanitized observation journal supports later A3C presentation.
create table public.akatsuki_contract_health_events (
  user_id uuid not null,
  app_key text not null,
  service_key text not null,
  contract_key text not null,
  version text not null,
  revision integer not null check (revision>=0),
  outcome text not null check (outcome in ('success','failure','unavailable')),
  sync_mode text not null check (sync_mode in ('online','offline','unknown')),
  error_code text check (error_code in ('network','authentication','permission','timeout','service','invalid-response','other')),
  cursor_age_seconds integer check (cursor_age_seconds between 0 and 31536000),
  observed_at timestamptz not null,
  reported_at timestamptz not null,
  reported_by uuid not null check (reported_by=user_id),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  primary key(user_id,app_key,service_key,contract_key,version,revision),
  foreign key(user_id,app_key,service_key,contract_key,version)
    references public.akatsuki_contract_health(user_id,app_key,service_key,contract_key,version) on update restrict on delete restrict
);
alter table public.akatsuki_contract_health_events enable row level security;
revoke all on public.akatsuki_contract_health_events from public,anon,authenticated;
grant select on public.akatsuki_contract_health_events to authenticated;
create policy akatsuki_contract_health_events_owner_read on public.akatsuki_contract_health_events
  for select to authenticated using (user_id=(select auth.uid()));

create function public.akatsuki_contract_health_report(
  p_expected_revision integer,p_report jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid:=auth.uid();
  v_row public.akatsuki_contract_health%rowtype;
  v_app text;
  v_service text;
  v_contract text;
  v_version text;
  v_outcome text;
  v_mode text;
  v_error text;
  v_cursor integer;
  v_observed_text text;
  v_observed timestamptz;
  v_now timestamptz;
  v_lifecycle text;
  v_active boolean;
  v_exists boolean;
begin
  if v_owner is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_expected_revision is not null and (p_expected_revision<0 or p_expected_revision>=2147483647)
  then raise exception 'Invalid expected revision' using errcode='22023'; end if;
  if p_report is null or jsonb_typeof(p_report)<>'object' or octet_length(p_report::text)>2000
  then raise exception 'Invalid observation payload' using errcode='22023'; end if;
  if exists(select 1 from jsonb_object_keys(p_report) k where k not in
    ('app_key','service_key','contract_key','version','outcome','sync_mode','error_code','cursor_age_seconds','observed_at'))
    or exists(select 1 from unnest(array['app_key','service_key','contract_key','version','outcome','sync_mode','observed_at']) k
      where jsonb_typeof(p_report->k) is distinct from 'string')
    or coalesce(jsonb_typeof(p_report->'error_code'),'missing') not in ('null','string')
    or coalesce(jsonb_typeof(p_report->'cursor_age_seconds'),'missing') not in ('null','number')
  then raise exception 'Invalid observation fields' using errcode='22023'; end if;
  v_app:=p_report->>'app_key';v_service:=p_report->>'service_key';v_contract:=p_report->>'contract_key';
  v_version:=p_report->>'version';v_outcome:=p_report->>'outcome';v_mode:=p_report->>'sync_mode';
  v_error:=p_report->>'error_code';v_observed_text:=p_report->>'observed_at';
  if v_app !~ '^[a-z0-9][a-z0-9_-]{1,63}$' or v_service !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
    or v_contract !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
    or v_version !~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'
    or v_outcome not in ('success','failure','unavailable') or v_mode not in ('online','offline','unknown')
    or (v_outcome='failure' and (v_error is null or v_error not in ('network','authentication','permission','timeout','service','invalid-response','other')))
    or (v_outcome<>'failure' and v_error is not null)
    or (v_outcome='unavailable' and p_report->>'cursor_age_seconds' is not null)
    or v_observed_text !~ '^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$'
  then raise exception 'Invalid observation result, target or UTC time' using errcode='22023'; end if;
  if p_report->>'cursor_age_seconds' is not null then
    if (p_report->>'cursor_age_seconds') !~ '^(0|[1-9][0-9]{0,7})$'
      or (p_report->>'cursor_age_seconds')::numeric>31536000
    then raise exception 'Invalid cursor age in seconds' using errcode='22023'; end if;
    v_cursor:=(p_report->>'cursor_age_seconds')::integer;
  end if;
  begin
    v_observed:=v_observed_text::timestamptz;
  exception when data_exception then
    raise exception 'Invalid observation time' using errcode='22023';
  end;
  if to_char(v_observed at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')<>v_observed_text
  then raise exception 'Invalid observation calendar date' using errcode='22023'; end if;

  -- All observations are bounded and serialized per owner. Lock app, service,
  -- dependency, then exact version; no existing registry rows are modified.
  perform pg_advisory_xact_lock(hashtextextended('akatsuki-contract-health:'||v_owner::text,0));
  select lifecycle into v_lifecycle from public.akatsuki_contract_apps where user_id=v_owner and app_key=v_app for share;
  if not found then raise exception 'Application unavailable for this owner' using errcode='42501'; end if;
  if v_lifecycle='retired' then raise exception 'Application retired' using errcode='55000'; end if;
  select lifecycle into v_lifecycle from public.akatsuki_contract_services where user_id=v_owner and service_key=v_service for share;
  if not found then raise exception 'Service unavailable for this owner' using errcode='42501'; end if;
  if v_lifecycle='retired' then raise exception 'Service retired' using errcode='55000'; end if;
  select active into v_active from public.akatsuki_contract_dependencies
    where user_id=v_owner and app_key=v_app and service_key=v_service and contract_key=v_contract for share;
  if not found then raise exception 'Dependency unavailable for this owner' using errcode='42501'; end if;
  if not v_active then raise exception 'Dependency inactive' using errcode='55000'; end if;
  select lifecycle into v_lifecycle from public.akatsuki_contract_versions
    where user_id=v_owner and service_key=v_service and contract_key=v_contract and version=v_version for share;
  if not found then raise exception 'Version unavailable for this owner' using errcode='42501'; end if;
  if v_lifecycle not in ('published','deprecated') then raise exception 'Report requires published or deprecated version' using errcode='55000'; end if;
  v_now:=clock_timestamp();
  if v_observed>v_now then raise exception 'Observation cannot be in the future' using errcode='22023'; end if;

  select * into v_row from public.akatsuki_contract_health
    where user_id=v_owner and app_key=v_app and service_key=v_service and contract_key=v_contract and version=v_version for update;
  v_exists:=found;
  if v_exists then
    if p_expected_revision is distinct from v_row.revision then raise exception 'Observation changed; refresh' using errcode='40001'; end if;
    if v_observed<=v_row.observed_at then raise exception 'Observation must be newer than latest saved observation' using errcode='22023'; end if;
    update public.akatsuki_contract_health set revision=revision+1,outcome=v_outcome,sync_mode=v_mode,
      error_code=v_error,cursor_age_seconds=v_cursor,observed_at=v_observed,reported_at=v_now,reported_by=v_owner,
      last_attempt_at=case when v_outcome in ('success','failure') then v_observed else last_attempt_at end,
      last_success_at=case when v_outcome='success' then v_observed else last_success_at end
      where user_id=v_owner and app_key=v_app and service_key=v_service and contract_key=v_contract and version=v_version
      returning * into v_row;
  else
    if p_expected_revision is not null then raise exception 'Observation missing; refresh' using errcode='40001'; end if;
    if (select count(*) from public.akatsuki_contract_health where user_id=v_owner)>=250
    then raise exception 'Health directory limit reached' using errcode='54000'; end if;
    insert into public.akatsuki_contract_health(user_id,app_key,service_key,contract_key,version,revision,outcome,sync_mode,error_code,
      cursor_age_seconds,observed_at,reported_at,reported_by,last_attempt_at,last_success_at)
      values(v_owner,v_app,v_service,v_contract,v_version,0,v_outcome,v_mode,v_error,v_cursor,v_observed,v_now,v_owner,
        case when v_outcome in ('success','failure') then v_observed end,case when v_outcome='success' then v_observed end)
      returning * into v_row;
  end if;
  insert into public.akatsuki_contract_health_events(user_id,app_key,service_key,contract_key,version,revision,outcome,sync_mode,error_code,
    cursor_age_seconds,observed_at,reported_at,reported_by,last_attempt_at,last_success_at)
    values(v_row.user_id,v_row.app_key,v_row.service_key,v_row.contract_key,v_row.version,v_row.revision,v_row.outcome,v_row.sync_mode,
      v_row.error_code,v_row.cursor_age_seconds,v_row.observed_at,v_row.reported_at,v_row.reported_by,v_row.last_attempt_at,v_row.last_success_at);
  return jsonb_build_object('app_key',v_app,'service_key',v_service,'contract_key',v_contract,'version',v_version,'revision',v_row.revision,
    'outcome',v_row.outcome);
end;
$$;
revoke all on function public.akatsuki_contract_health_report(integer,jsonb) from public,anon,authenticated;
grant execute on function public.akatsuki_contract_health_report(integer,jsonb) to authenticated;
comment on table public.akatsuki_contract_health is 'Registry-owner observations only, per exact dependency/version. Not independently verified service health or permissions.';
comment on table public.akatsuki_contract_health_events is 'Append-only sanitized owner observation journal; no credentials or private service payloads.';
-- original transaction boundary consolidated by B6A
-- END SOURCE supabase/migrations/20261130104100_contract_registry_health.sql

-- BEGIN SOURCE supabase/migrations/20261130110000_contract_registry_activity.sql (Git blob ec2d4438e1c3dba60116479e7ec8411a7027fb47)
-- A3C: read-only, owner-RLS activity projection of the four existing journals.
-- No event duplication, backfill, historical rewrite or new mutation API.
-- original transaction boundary consolidated by B6A
create view public.akatsuki_contract_activity with (security_invoker=true) as
select e.user_id,e.actor_id,e.event_key collate "C" as event_key,e.category,
  e.app_key,e.service_key,e.contract_key,e.version,e.request_id,e.revision,e.action,e.result,
  e.event_at,to_char(e.event_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as occurred_at_utc,
  e.specification_sha256,e.min_version,e.max_version,
  to_char(e.observed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as observed_at_utc,
  e.sync_mode,e.error_code
from (
  select v.user_id,v.user_id as actor_id,
    'version:'||v.service_key||':'||v.contract_key||':'||v.version||':'||v.revision::text as event_key,
    'version'::text as category,null::text as app_key,v.service_key,v.contract_key,v.version,
    null::uuid as request_id,v.revision,v.action,v.lifecycle as result,v.occurred_at as event_at,
    v.specification_sha256,null::text as min_version,null::text as max_version,
    null::timestamptz as observed_at,null::text as sync_mode,null::text as error_code
  from public.akatsuki_contract_version_events v
  union all
  -- Identity fields are immutable in A2C. Read the event's historical status,
  -- not the request's current decision or its private purpose/review/decision notes.
  select q.user_id,q.actor_id,'request:'||q.request_id::text||':'||q.revision::text,
    'request',r.app_key,r.service_key,r.contract_key,r.version,q.request_id,q.revision,
    q.action,q.status,q.occurred_at,null,null,null,null,null,null
  from public.akatsuki_contract_request_events q
  join public.akatsuki_contract_requests r on r.user_id=q.user_id and r.request_id=q.request_id
  union all
  -- Use the recorded declaration revision, never the current dependency state.
  -- Only allowlisted scalar metadata is projected, not the declaration JSON.
  select d.user_id,d.user_id,
    'dependency:'||d.app_key||':'||d.service_key||':'||d.contract_key||':'||d.revision::text,
    'dependency',d.app_key,d.service_key,d.contract_key,null,null,d.revision,d.action,
    case when d.declaration->'active'='true'::jsonb then 'active'
         when d.declaration->'active'='false'::jsonb then 'inactive' else 'unknown' end,
    d.occurred_at,null,
    case when d.declaration->>'min_version' ~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'
      then d.declaration->>'min_version' end,
    case when d.declaration->>'max_version' ~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'
      then d.declaration->>'max_version' end,
    null,null,null
  from public.akatsuki_contract_dependency_events d
  union all
  -- Receipt time determines timeline position. Observation time is separate:
  -- a late report is not a new observation or proof of current service health.
  select h.user_id,h.reported_by,
    'health:'||h.app_key||':'||h.service_key||':'||h.contract_key||':'||h.version||':'||h.revision::text,
    'health',h.app_key,h.service_key,h.contract_key,h.version,null,h.revision,'report',h.outcome,
    h.reported_at,null,null,null,h.observed_at,h.sync_mode,h.error_code
  from public.akatsuki_contract_health_events h
) e;
revoke all on public.akatsuki_contract_activity from public,anon,authenticated;
grant select on public.akatsuki_contract_activity to authenticated;
comment on view public.akatsuki_contract_activity is
  'Owner-RLS read-only history of recorded version, request, dependency and health events. No raw specifications, notes, declarations or service payloads. Timeline time for health is receipt time.';
-- original transaction boundary consolidated by B6A
-- END SOURCE supabase/migrations/20261130110000_contract_registry_activity.sql

-- BEGIN SOURCE sql/akatsuki_contract_registry_sec2_f1.sql (Git blob f509d971978a06df6d5beac967b489876acab1a8)
-- SEC2-F1 release SQL candidate. Apply after all nine registry migrations.
-- No historical migration is modified; no table rows are rewritten.
-- Repository/CI only until separately authorized production installation.
-- original transaction boundary consolidated by B6A

-- A1B: tightly scoped metadata registration. Requires A1A first.
-- Registration is a DECLARATION, never proof of app identity, a service grant,
-- or permission to access another Supabase project.
-- Existing entries are immutable until A2's audited review/edit workflow.

create or replace function public.akatsuki_contract_register(p_kind text, p_metadata jsonb)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_key text;
  v_name text;
  v_realms jsonb;
  v_realm jsonb;
  v_unexpected text;
  v_created integer;
  v_url_field text;
  v_url text;
  v_authority text;
  v_port text;
  v_host text;
begin
  if v_owner is null then
    raise exception 'Authentication required' using errcode='28000';
  end if;
  if p_kind not in ('app','service') or p_kind is null then
    raise exception 'Expected app or service' using errcode='22023';
  end if;
  if p_metadata is null or jsonb_typeof(p_metadata) <> 'object'
     or octet_length(p_metadata::text) > 4000 then
    raise exception 'Invalid registration metadata' using errcode='22023';
  end if;

  select k into v_unexpected from jsonb_object_keys(p_metadata) as k
    where not (case when p_kind='app' then
      k = any(array['app_key','name','repository_url','home_url','identity_realms','offline_capable'])
      else k = any(array['service_key','name','maintainer','discovery_url','endpoint_url','identity_realms']) end)
    limit 1;
  if v_unexpected is not null then
    raise exception 'Unsupported registration field: %',v_unexpected using errcode='22023';
  end if;

  -- Validate URL metadata at the authoritative registration boundary, before
  -- INSERT or idempotent reconciliation. Never include the supplied URL in errors.
  foreach v_url_field in array (case when p_kind='app'
    then array['repository_url','home_url']
    else array['discovery_url','endpoint_url'] end) loop
    if not (p_metadata ? v_url_field) or jsonb_typeof(p_metadata->v_url_field)='null' then
      continue;
    end if;
    if jsonb_typeof(p_metadata->v_url_field) is distinct from 'string' then
      raise exception 'Invalid registration URL field: %',v_url_field using errcode='22023';
    end if;
    v_url:=p_metadata->>v_url_field;
    v_authority:=substring(v_url from '^https://([^/?#]+)');
    -- A literal authority is required. Disallow userinfo, encoded authority
    -- delimiters, whitespace, controls and backslashes. An @ in a path/query/
    -- fragment is not authority userinfo and is permitted.
    if length(v_url)>500 or v_url ~ '[[:space:][:cntrl:]]'
      or position(chr(92) in v_url)>0 or v_authority is null
      or v_authority !~ '^([[:alnum:]_.-]+|\[[0-9A-Fa-f:.]+\])(:[0-9]{1,5})?$' then
      raise exception 'Invalid registration URL field: %',v_url_field using errcode='22023';
    end if;
    v_port:=substring(v_authority from ':([0-9]{1,5})$');
    if v_port is not null and v_port::integer>65535 then
      raise exception 'Invalid registration URL field: %',v_url_field using errcode='22023';
    end if;
    if left(v_authority,1)='[' then
      v_host:=substring(v_authority from '^\[([0-9A-Fa-f:.]+)\]');
      begin
        if family(v_host::inet)<>6 then
          raise exception 'Invalid registration URL field: %',v_url_field using errcode='22023';
        end if;
      exception when invalid_text_representation then
        raise exception 'Invalid registration URL field: %',v_url_field using errcode='22023';
      end;
    end if;
  end loop;

  v_key := case when p_kind='app' then p_metadata->>'app_key' else p_metadata->>'service_key' end;
  v_name := btrim(p_metadata->>'name');
  if v_key is null or v_key !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
     or v_name is null or length(v_name) not between 1 and 120 then
    raise exception 'Invalid registration key or name' using errcode='22023';
  end if;

  v_realms := coalesce(p_metadata->'identity_realms','[]'::jsonb);
  if jsonb_typeof(v_realms) <> 'array' then
    raise exception 'identity_realms must be an array' using errcode='22023';
  end if;
  if jsonb_array_length(v_realms) > 16 then
    raise exception 'Too many identity realms' using errcode='22023';
  end if;
  for v_realm in select value from jsonb_array_elements(v_realms) loop
    if jsonb_typeof(v_realm) <> 'string' or length(v_realm #>> '{}') not between 1 and 100 then
      raise exception 'Invalid identity realm' using errcode='22023';
    end if;
  end loop;

  if p_kind = 'app' then
    if p_metadata ? 'offline_capable' and jsonb_typeof(p_metadata->'offline_capable') <> 'boolean' then
      raise exception 'offline_capable must be boolean' using errcode='22023';
    end if;
    insert into public.akatsuki_contract_apps
      (user_id,app_key,name,repository_url,home_url,identity_realms,offline_capable)
    values (v_owner,v_key,v_name,p_metadata->>'repository_url',p_metadata->>'home_url',v_realms,
            coalesce((p_metadata->>'offline_capable')::boolean,false))
    on conflict (user_id,app_key) do nothing;
  else
    insert into public.akatsuki_contract_services
      (user_id,service_key,name,maintainer,discovery_url,endpoint_url,identity_realms)
    values (v_owner,v_key,v_name,p_metadata->>'maintainer',
            p_metadata->>'discovery_url',p_metadata->>'endpoint_url',v_realms)
    on conflict (user_id,service_key) do nothing;
  end if;

  get diagnostics v_created = row_count;
  return jsonb_build_object('kind',p_kind,'key',v_key,
                            'status',case when v_created=1 then 'created' else 'already_registered' end);
end;
$$;

-- SECURITY DEFINER is necessary because browser roles intentionally have no
-- table writes. The function only inserts a proposed row for auth.uid(), has
-- a fixed search_path and rejects all unknown/privileged metadata fields.
revoke all on function public.akatsuki_contract_register(text,jsonb) from public, anon, authenticated;
grant execute on function public.akatsuki_contract_register(text,jsonb) to authenticated;

-- original transaction boundary consolidated by B6A
-- END SOURCE sql/akatsuki_contract_registry_sec2_f1.sql

commit;
