-- A2C: owner-scoped access request metadata only. Never grants service access.
begin;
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
commit;
