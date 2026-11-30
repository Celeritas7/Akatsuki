-- A3B: explicitly owner-reported integration observations. No service probes,
-- service permissions, foreign identity mapping, credentials or payloads.
begin;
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
commit;
