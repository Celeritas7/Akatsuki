-- A3C: read-only, owner-RLS activity projection of the four existing journals.
-- No event duplication, backfill, historical rewrite or new mutation API.
begin;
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
commit;
