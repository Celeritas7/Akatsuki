-- ============================================================================
-- Akatsuki R077 · shop prompts — "Shopped here? Add it to Cost".  Idempotent.  Runs after R075.
-- (R076 is reserved for the Burmese adapter.)  Run once in the Supabase SQL Editor (project General_apps).
--
--   When the phone has stayed at one place for the minimum stay (default 5 minutes), the hub sends ONE
--   phone notification for that stay: "Shopped here? Add it to Cost".  Tapping it opens Cost with the stay
--   (device + since) in the address, so Cost can offer the shop and branch for it.
--
--   No new location source.  It reads the stays OwnTracks (akatsuki_ping) and the in-browser detector
--   (akatsuki_visit_open/seen/close) already write to akatsuki_visits.  akatsuki_stop_settings.dwell_s is
--   NOT changed: a stay still opens after dwell_s (240 s); the prompt waits for its own minimum stay.
--
--   How it fires — the per-minute cron path, not a trigger on akatsuki_visits:
--     OwnTracks sends few fixes while the phone stands still, so at the 5-minute mark there is often no
--     visit write at all for a trigger to run on.  A stay that opened at 4:10 would wait for the NEXT fix
--     (often the 15-minute ping) before a trigger saw "5 minutes".  pg_cron runs akatsuki_shop_prompt_sweep()
--     every minute and measures an OPEN stay against the clock (now − since), so it fires within a minute of
--     the stay reaching the minimum, fixes or not.  The sweep never runs inside a visit write, so it cannot
--     block or slow one; each stay is still evaluated inside its own exception block (R062's WARNING
--     pattern), so one bad stay never stops the others.
--
--   Fires once per stay when ALL hold:
--     the stay is open (until is null, not merged) · it began within the last 2 hours (a backlog flush
--     never prompts for an old stay) · now − since ≥ minimum stay · its place class is not excluded
--     (default home, office, transit; a stay with no saved place DOES prompt — most shops are not saved
--     places) · now is outside quiet hours · no prompt exists yet for this stay, or for another device's
--     overlapping stay at the same place (two devices on one stay fire once).
--
--   The prompt is an akatsuki_broadcasts row, category 'cost.shop_prompt':
--     · push only: it is left out of the all-apps overlay feed and out of the hub's reminder lists
--       (akatsuki_task_status); the 📣 panel's Archive and Activity skip it as well.
--     · expires by itself after 3 hours (state → cancelled); rows are deleted after 30 days.
--     · link_url carries the Cost address + the stay's device and since.  It only accepts the Cost
--       address below (allow-list check), never free text.
--     · no coordinates: the row stores device, since, the place label and the link.  Nothing other apps
--       read gains coordinates.
--
--   Turn it off: hub ⚙️ Settings → Shop prompts → off, or
--     update akatsuki_shop_prompt_settings set enabled = false;          -- stops new prompts
--     select cron.unschedule('akatsuki-shop-prompt');                    -- stops the sweep entirely
-- ============================================================================


-- ╔══════════════════════════════════════════════════════════════════════════╗
-- ║  COST ADDRESS — FILL IN / CHECK BEFORE RUNNING                           ║
-- ║  The one place the Cost address lives.  https, ends with '/'.            ║
-- ║  Prefilled from Cost's registry card (home_url).  Change the string only.║
-- ╚══════════════════════════════════════════════════════════════════════════╝
create or replace function public.akatsuki_cost_app_url()
returns text language sql immutable parallel safe set search_path = '' as $$
  select 'https://celeritas7.github.io/Cost_management/'::text
$$;

do $$
begin
  if public.akatsuki_cost_app_url() !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/([A-Za-z0-9._~-]+/)*$' then
    raise exception 'R077: akatsuki_cost_app_url() must be an https address ending in / (got %)', public.akatsuki_cost_app_url();
  end if;
end $$;


-- ═══ A · settings: one row per person ══════════════════════════════════════
create table if not exists public.akatsuki_shop_prompt_settings (
  user_id          uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  enabled          boolean not null default true,
  min_stay_s       integer not null default 300 check (min_stay_s between 60 and 7200),
  quiet_start      time,                                  -- local time; null = no quiet hours
  quiet_end        time,                                  -- may be earlier than quiet_start (overnight)
  timezone         text not null default 'Asia/Tokyo',
  excluded_classes text[] not null default '{home,office,transit}'
                   check (cardinality(excluded_classes) <= 20 and array_to_string(excluded_classes, ',') ~ '^([a-z][a-z0-9_]{0,29}(,|$))*$'),
  updated_at       timestamptz not null default now(),
  constraint akatsuki_shop_prompt_quiet_pair check ((quiet_start is null) = (quiet_end is null)),
  constraint akatsuki_shop_prompt_quiet_span check (quiet_start is null or quiet_start <> quiet_end)
);
comment on table public.akatsuki_shop_prompt_settings is
  'R077 — shop prompt settings: on/off, minimum stay, quiet hours, place classes that never prompt. Owner reads; writes through akatsuki_shop_prompt_settings_set.';
alter table public.akatsuki_shop_prompt_settings enable row level security;
drop policy if exists akatsuki_shop_prompt_settings_read on public.akatsuki_shop_prompt_settings;
create policy akatsuki_shop_prompt_settings_read on public.akatsuki_shop_prompt_settings
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.akatsuki_shop_prompt_settings from public, anon, authenticated;
grant select on public.akatsuki_shop_prompt_settings to authenticated;

-- Everyone who has location turned on gets the default row (on, 5 minutes, no quiet hours).
insert into public.akatsuki_shop_prompt_settings (user_id)
select s.user_id from public.akatsuki_stop_settings s
 where exists (select 1 from auth.users u where u.id = s.user_id)
on conflict (user_id) do nothing;

-- Save from the hub's Settings.  Quiet hours as 'HH:MM' (both, or both empty).
create or replace function public.akatsuki_shop_prompt_settings_set(
  p_enabled boolean, p_min_minutes integer, p_quiet_start text default null, p_quiet_end text default null,
  p_excluded_classes text[] default '{home,office,transit}', p_timezone text default null)
returns public.akatsuki_shop_prompt_settings
language plpgsql security definer set search_path = public as $$
declare v_start time; v_end time; v_classes text[]; v_known text[]; v_bad text; v_tz text; r akatsuki_shop_prompt_settings;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_enabled is null then raise exception 'Choose on or off' using errcode = '22023'; end if;
  if p_min_minutes is null or p_min_minutes not between 1 and 120 then
    raise exception 'Minimum stay must be 1–120 minutes' using errcode = '22023'; end if;
  if (nullif(btrim(coalesce(p_quiet_start, '')), '') is null) <> (nullif(btrim(coalesce(p_quiet_end, '')), '') is null) then
    raise exception 'Set both quiet-hour times, or neither' using errcode = '22023'; end if;
  if nullif(btrim(coalesce(p_quiet_start, '')), '') is not null then
    if btrim(p_quiet_start) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or btrim(p_quiet_end) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'Quiet hours use HH:MM' using errcode = '22023'; end if;
    v_start := btrim(p_quiet_start)::time; v_end := btrim(p_quiet_end)::time;
    if v_start = v_end then raise exception 'Quiet hours need different start and end times' using errcode = '22023'; end if;
  end if;
  select array(select v from jsonb_array_elements_text(schema->'values') v) into v_known
    from akatsuki_vocab where user_id = auth.uid() and ns = 'enum' and id = 'place_class';
  if v_known is null or cardinality(v_known) = 0 then v_known := array['home','office','transit','cafe','out']; end if;
  select array(select distinct c from unnest(coalesce(p_excluded_classes, '{}')) c where c is not null order by 1) into v_classes;
  select c into v_bad from unnest(v_classes) c where not (c = any(v_known)) limit 1;
  if v_bad is not null then raise exception 'Unknown place class: %', v_bad using errcode = '22023'; end if;
  v_tz := coalesce(nullif(btrim(coalesce(p_timezone, '')), ''),
                   (select timezone from akatsuki_shop_prompt_settings where user_id = auth.uid()), 'Asia/Tokyo');
  if not exists (select 1 from pg_timezone_names where name = v_tz) then raise exception 'Invalid timezone' using errcode = '22023'; end if;
  insert into akatsuki_shop_prompt_settings (user_id, enabled, min_stay_s, quiet_start, quiet_end, timezone, excluded_classes, updated_at)
  values (auth.uid(), p_enabled, p_min_minutes * 60, v_start, v_end, v_tz, v_classes, now())
  on conflict (user_id) do update set enabled = excluded.enabled, min_stay_s = excluded.min_stay_s,
    quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end, timezone = excluded.timezone,
    excluded_classes = excluded.excluded_classes, updated_at = now()
  returning * into r;
  return r;
end $$;
revoke all on function public.akatsuki_shop_prompt_settings_set(boolean, integer, text, text, text[], text) from public, anon;
grant execute on function public.akatsuki_shop_prompt_settings_set(boolean, integer, text, text, text[], text) to authenticated;


-- ═══ B · the link: Cost address + stay, allow-listed ═══════════════════════
-- Percent-encode one query value (RFC 3986 unreserved characters stay as they are).
create or replace function public.akatsuki_shop_prompt_enc(p text)
returns text language plpgsql immutable strict parallel safe set search_path = '' as $$
declare b bytea := convert_to(p, 'UTF8'); o text := ''; c int;
begin
  for i in 0 .. length(b) - 1 loop
    c := get_byte(b, i);
    if c between 48 and 57 or c between 65 and 90 or c between 97 and 122 or c in (45, 46, 95, 126) then o := o || chr(c);
    else o := o || '%' || upper(lpad(to_hex(c), 2, '0')); end if;
  end loop;
  return o;
end $$;

-- <Cost address>?ak=shop_prompt&device=<device>&since=<since, UTC, microseconds>
create or replace function public.akatsuki_shop_prompt_link(p_device text, p_since timestamptz)
returns text language sql immutable strict parallel safe set search_path = '' as $$
  select public.akatsuki_cost_app_url() || '?ak=shop_prompt&device=' || public.akatsuki_shop_prompt_enc(p_device)
      || '&since=' || public.akatsuki_shop_prompt_enc(to_char(p_since at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
$$;

-- The allow-list: exactly the Cost address, then exactly the shape above.  Anything else is refused.
create or replace function public.akatsuki_shop_prompt_link_ok(p text)
returns boolean language sql immutable parallel safe set search_path = '' as $$
  select coalesce(length(p) <= 600
     and starts_with(p, public.akatsuki_cost_app_url())
     and substr(p, length(public.akatsuki_cost_app_url()) + 1)
         ~ '^\?ak=shop_prompt&device=[A-Za-z0-9._~%-]{1,240}&since=[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}%3A[0-9]{2}%3A[0-9]{2}\.[0-9]{6}Z$',
     false)
$$;
revoke all on function public.akatsuki_shop_prompt_enc(text), public.akatsuki_shop_prompt_link(text, timestamptz),
  public.akatsuki_shop_prompt_link_ok(text), public.akatsuki_cost_app_url() from public, anon;


-- ═══ C · broadcasts: the new category and its columns ══════════════════════
alter table public.akatsuki_broadcasts
  add column if not exists link_url    text,          -- shop prompts only: the Cost link (allow-listed)
  add column if not exists expires_at  timestamptz,   -- shop prompts only: push is useless after this
  add column if not exists stay_device text,          -- shop prompts only: the stay's device …
  add column if not exists stay_since  timestamptz;   -- … and since (no coordinates)

-- Widen the category check (R064's list + cost.shop_prompt).  Drop whichever check holds the list.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.akatsuki_broadcasts'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%category%' and pg_get_constraintdef(oid) like '%general%'
  loop
    execute format('alter table public.akatsuki_broadcasts drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.akatsuki_broadcasts add constraint akatsuki_broadcasts_category_check
  check (category in ('general','shopping','cleaning','files','daily','expenses','cost.shop_prompt'));

alter table public.akatsuki_broadcasts drop constraint if exists akatsuki_broadcasts_link_url_allowed;
alter table public.akatsuki_broadcasts add constraint akatsuki_broadcasts_link_url_allowed
  check (link_url is null or public.akatsuki_shop_prompt_link_ok(link_url));
alter table public.akatsuki_broadcasts drop constraint if exists akatsuki_broadcasts_shop_prompt_shape;
alter table public.akatsuki_broadcasts add constraint akatsuki_broadcasts_shop_prompt_shape
  check (case when category = 'cost.shop_prompt'
              then link_url is not null and expires_at is not null and stay_device is not null and stay_since is not null
              else link_url is null and stay_device is null and stay_since is null end);

-- Once per stay, enforced by the database.
create unique index if not exists akatsuki_broadcasts_shop_prompt_stay
  on public.akatsuki_broadcasts (user_id, stay_device, stay_since) where category = 'cost.shop_prompt';
create index if not exists akatsuki_broadcasts_shop_prompt_open
  on public.akatsuki_broadcasts (expires_at) where category = 'cost.shop_prompt' and state in ('scheduled', 'paused');


-- ═══ D · push only: out of the overlay feed and the reminder lists ═════════
-- R071's feed, unchanged except: shop prompts never cover the screen.
create or replace function public.akatsuki_broadcast_feed() returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb;
begin
 if auth.uid() is null then return '[]'::jsonb; end if;
 perform akatsuki_conditions_sweep(auth.uid());
 select coalesce(jsonb_agg(to_jsonb(b)||jsonb_build_object('condition_valid_until',akatsuki_condition_valid_until(b.id))),'[]'::jsonb) into result
 from (select x.* from akatsuki_broadcasts x where x.user_id=auth.uid() and x.state='scheduled' and x.show_at<=now()+interval '6 hours'
  and x.category<>'cost.shop_prompt'
  and (akatsuki_broadcast_eligible(x.id) or not exists(select 1 from akatsuki_task_conditions c where c.task_id=x.task_id)) order by x.show_at limit 50) b;
 return result;
end $$;
revoke all on function public.akatsuki_broadcast_feed() from public,anon;
grant execute on function public.akatsuki_broadcast_feed() to authenticated;

-- R072's view, unchanged except the last line: the shared shop-prompt task is not a reminder.
create or replace view public.akatsuki_task_status with(security_invoker=true) as
 select t.*,coalesce(b.title,r.title,t.title) as display_title,
 case when b.state='paused' then 'paused'
      when b.state='scheduled' and b.snoozed_until>now() then 'snoozed'
      when b.state='scheduled' and b.show_at<=now() and not coalesce(public.akatsuki_broadcast_eligible(b.id),false) then 'waiting_for_conditions'
      when b.state='scheduled' and b.show_at<=now() then 'pending'
      when b.state='scheduled' then 'scheduled'
      when r.state='active' then 'waiting_for_arrival'
      when b.state is not null then b.state
      when r.state='cancelled' then 'cancelled'
      when r.state='fired' then 'triggered'
      else 'registered' end as status,
 b.id as occurrence_id,b.show_at as next_show_at,
 latest.state as last_result,latest.done_at as last_completed_at,
 greatest(t.updated_at,b.updated_at,r.updated_at,latest.updated_at) as status_updated_at
 from public.akatsuki_tasks t
 left join lateral(select * from public.akatsuki_broadcasts x where x.user_id=t.user_id and x.task_id=t.id
   order by (x.state in ('scheduled','paused')) desc,x.updated_at desc,x.created_at desc,x.id limit 1) b on true
 left join lateral(select * from public.akatsuki_broadcast_rules x where x.user_id=t.user_id and x.task_id=t.id
   order by (x.state='active') desc,x.updated_at desc limit 1) r on true
 left join lateral(select * from public.akatsuki_broadcasts x where x.user_id=t.user_id and x.task_id=t.id and x.state in ('done','skipped','cancelled')
   order by x.updated_at desc,x.id limit 1) latest on true
 where t.task_type is distinct from 'cost.shop_prompt';
revoke all on public.akatsuki_task_status from anon,authenticated;
grant select on public.akatsuki_task_status to authenticated;


-- ═══ E · the evaluator ═════════════════════════════════════════════════════
create or replace function public.akatsuki_shop_prompt_quiet(p_start time, p_end time, p_tz text, p_at timestamptz)
returns boolean language sql stable parallel safe set search_path = '' as $$
  select case when p_start is null or p_end is null then false
              when p_start < p_end then (p_at at time zone p_tz)::time >= p_start and (p_at at time zone p_tz)::time < p_end
              else (p_at at time zone p_tz)::time >= p_start or (p_at at time zone p_tz)::time < p_end end
$$;

-- One stay → at most one prompt.  Returns the new broadcast id, or null when it does not fire.
create or replace function public.akatsuki_shop_prompt_fire(p_user uuid, p_device text, p_since timestamptz, p_at timestamptz default now())
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v akatsuki_visits; v_label text; v_class text; s akatsuki_shop_prompt_settings;
  v_min integer; v_task uuid; v_id uuid;
begin
  select * into v from akatsuki_visits where user_id = p_user and device = p_device and since = p_since;
  if not found or v.until is not null or v.merged_into is not null then return null; end if;
  if v.since < p_at - interval '2 hours' or v.since > p_at then return null; end if;      -- backlog, or a future clock
  select * into s from akatsuki_shop_prompt_settings where user_id = p_user;
  if not coalesce(s.enabled, true) then return null; end if;
  v_min := coalesce(s.min_stay_s, 300);
  if p_at - v.since < make_interval(secs => v_min) then return null; end if;
  select p.label, p.class into v_label, v_class from akatsuki_places p where p.user_id = p_user and p.id = v.place_id;
  if v_class is not null and v_class = any(coalesce(s.excluded_classes, '{home,office,transit}'::text[])) then return null; end if;
  if akatsuki_shop_prompt_quiet(s.quiet_start, s.quiet_end, coalesce(s.timezone, 'Asia/Tokyo'), p_at) then return null; end if;

  -- One evaluation per person at a time: two devices (or two overlapping cron runs) cannot both fire.
  perform pg_advisory_xact_lock(hashtextextended('akatsuki_shop_prompt:' || p_user::text, 0));
  if exists (select 1 from akatsuki_broadcasts b where b.user_id = p_user and b.category = 'cost.shop_prompt'
               and b.stay_device = v.device and b.stay_since = v.since) then return null; end if;
  -- The same stay seen by another device: overlapping in time, same place or within 100 m (the hub-merge rule).
  if exists (select 1 from akatsuki_broadcasts b
               join akatsuki_visits o on o.user_id = b.user_id and o.device = b.stay_device and o.since = b.stay_since
              where b.user_id = p_user and b.category = 'cost.shop_prompt' and b.stay_device <> v.device
                and b.created_at >= p_at - interval '1 day'
                and o.since <= p_at and coalesce(o.until, 'infinity'::timestamptz) >= v.since
                and ((o.place_id is not null and o.place_id = v.place_id)
                     or akatsuki_distance_m(o.lat, o.lng, v.lat, v.lng) <= 100)) then return null; end if;

  -- All prompts share one task identity per person (the hub's task model needs one; lists hide it).
  insert into akatsuki_tasks (user_id, source_app, source_task_id, task_type, title)
  values (p_user, 'akatsuki', 'shop-prompt', 'cost.shop_prompt', 'Shop prompts (Cost)')
  on conflict (user_id, source_app, source_task_id) do nothing;
  select id into v_task from akatsuki_tasks where user_id = p_user and source_app = 'akatsuki' and source_task_id = 'shop-prompt';

  insert into akatsuki_broadcasts (user_id, task_id, title, body, due_at, created_by, category,
                                   link_url, expires_at, stay_device, stay_since)
  values (p_user, v_task, 'Shopped here? Add it to Cost',
          coalesce(nullif(btrim(v_label), ''), 'You''ve been here ' || (v_min / 60) || case when v_min / 60 = 1 then ' minute' else ' minutes' end),
          p_at, 'akatsuki', 'cost.shop_prompt',
          akatsuki_shop_prompt_link(v.device, v.since), p_at + interval '3 hours', v.device, v.since)
  returning id into v_id;
  return v_id;
end $$;

-- pg_cron, every minute.  Fires due prompts, expires old ones.  Never raises for one bad stay.
create or replace function public.akatsuki_shop_prompt_sweep(p_at timestamptz default now())
returns integer language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  for r in select v.user_id, v.device, v.since from akatsuki_visits v
            where v.until is null and v.merged_into is null
              and v.since >= p_at - interval '2 hours' and v.since <= p_at - interval '1 minute'
            order by v.since
  loop
    begin
      if akatsuki_shop_prompt_fire(r.user_id, r.device, r.since, p_at) is not null then n := n + 1; end if;
    exception when others then
      raise warning 'akatsuki_shop_prompt_sweep: % (%) for % %', sqlerrm, sqlstate, r.device, r.since;   -- next stay goes on
    end;
  end loop;
  begin
    update akatsuki_broadcasts set state = 'cancelled', updated_at = p_at
     where category = 'cost.shop_prompt' and state in ('scheduled', 'paused') and expires_at <= p_at;
    delete from akatsuki_broadcasts where category = 'cost.shop_prompt' and created_at < p_at - interval '30 days';
  exception when others then
    raise warning 'akatsuki_shop_prompt_sweep expiry: % (%)', sqlerrm, sqlstate;
  end;
  return n;
end $$;
revoke all on function public.akatsuki_shop_prompt_quiet(time, time, text, timestamptz),
  public.akatsuki_shop_prompt_fire(uuid, text, timestamptz, timestamptz),
  public.akatsuki_shop_prompt_sweep(timestamptz) from public, anon, authenticated;

select cron.schedule('akatsuki-shop-prompt', '* * * * *', 'select public.akatsuki_shop_prompt_sweep()');


-- ═══ F · contracts: routes, vocab, Cost's accepts, Astrocyte's card ════════
do $$
declare u uuid := 'e91a5f37-e63a-4fd0-8488-4d7a51d56822';
begin
  if not exists (select 1 from auth.users where id = u) then
    raise notice 'R077: owner % not found; routes and cards skipped', u; return;
  end if;

  insert into akatsuki_vocab (user_id, ns, id, schema, meta) values
  (u, 'kind', 'visit.shop_prompt',
   '{"required":["ak","device","since"],"optional":[]}',
   '{"emitted_by":"hub (R077 · akatsuki_shop_prompt_sweep)","accepted_by":"cost",
     "carrier":"phone notification → link_url = <Cost address>?ak=shop_prompt&device=<device>&since=<since>",
     "ak":"literal shop_prompt","device":"akatsuki_visits.device, percent-encoded (e.g. ot%3Apixel)",
     "since":"akatsuki_visits.since, UTC with microseconds, percent-encoded — match it exactly",
     "cost_does":"look the stay up in akatsuki_visits_recent (device, since) — no coordinates — and offer shop + branch for it",
     "privacy":"no coordinates in the link, the broadcast row or the push"}')
  on conflict (user_id, ns, id) do update set schema = excluded.schema, meta = excluded.meta;

  insert into akatsuki_routes (user_id, from_app, to_app, kind, access, state, note) values
  (u, 'hub', 'cost', 'visit.shop_prompt', 'direct', 'proposed',
   'R077 — a stay of 5+ min (not home/office/transit) → phone notification "Shopped here? Add it to Cost"; tapping opens Cost with ?ak=shop_prompt&device=&since=. Live when Cost reads the two values and opens that stay.'),
  (u, 'hub', 'astrocyte', 'visits', 'view', 'proposed',
   'R077 — akatsuki_visits_recent (since, until, place label/class, device; NO coordinates). Live on Astrocyte''s first real read.')
  on conflict (user_id, from_app, to_app, kind) do update set access = excluded.access, note = excluded.note;

  -- Append, never overwrite.
  update akatsuki_apps
     set accepts = array(select distinct x from unnest(accepts || '{visit.shop_prompt}'::text[]) x order by 1), updated_at = now()
   where user_id = u and id = 'cost' and not ('visit.shop_prompt' = any(accepts));

  -- Every app signs a contract: Astrocyte's card, only if it is missing.
  insert into akatsuki_apps (user_id, id, name, role, pattern, address_shape, clock_field, clock_trust,
                             emits, accepts, deletes, private_fields, session, reach, payload_map, owned_paths, flags)
  values (u, 'astrocyte', 'Astrocyte', 'app', 'stream', null, null, 'unknown',
          '{}', '{visits}', null, '{}', 'unknown',
          'Vite + React PWA · celeritas7.github.io/astrocyte (vite base /astrocyte/) · phase 1 runs on mock data, no Supabase client yet · reads stays only through view akatsuki_visits_recent',
          '{"visits (view)":"akatsuki_visits_recent — device, since, until, dur, end_reason, place_id, place_label, class, source_app, seq"}', '{}',
          '{"R077 — card filed by the hub so Astrocyte has signed its contract. Incomplete until Astrocyte''s session fills clock, session, reach, emits and private fields.","R077 — stays without coordinates only (akatsuki_visits_recent). akatsuki_visit_points is Setu-only."}')
  on conflict (user_id, id) do nothing;
end $$;

notify pgrst, 'reload schema';


-- ═══ G · check after running (selects only) ════════════════════════════════
select user_id, enabled, min_stay_s / 60 as min_minutes, quiet_start, quiet_end, timezone, excluded_classes
  from public.akatsuki_shop_prompt_settings order by updated_at desc;
select from_app, to_app, kind, access, state, note
  from public.akatsuki_routes where (from_app, to_app, kind) in (('hub','cost','visit.shop_prompt'), ('hub','astrocyte','visits'));
select id, name, role, accepts, session, flags from public.akatsuki_apps where id = 'astrocyte';
select public.akatsuki_cost_app_url() as cost_address,
       public.akatsuki_shop_prompt_link('ot:pixel', '2026-12-23 05:12:00+00') as example_link,
       (select schedule from cron.job where jobname = 'akatsuki-shop-prompt') as sweep_schedule;
