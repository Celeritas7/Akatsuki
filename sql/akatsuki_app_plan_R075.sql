-- R075 · App tree on the Hub tab.
-- Akatsuki is the root; every app hangs off it. This file adds two things and changes nothing else:
--   A · akatsuki_app_plan: the status, priority and build order you set for each app, and which
--       Weekly Focus app item it pairs with. Owner-only (RLS), no anon access.
--   B · akatsuki_wf_app_progress: a read-only view over Weekly Focus's app list, so the Hub can show
--       open/done tasks, last activity and the Five without reading Weekly Focus tables directly
--       (founding rule: other apps' data is read through an akatsuki_* view, security_invoker).
-- Weekly Focus is not written. A priority set in the Hub stays in akatsuki_app_plan.
-- Run once in the Supabase SQL Editor (project General_apps). Safe to re-run.

-- ═══ A · the plan you set ═══════════════════════════════════════════════════
create table if not exists public.akatsuki_app_plan (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  app_key    text not null check (app_key ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  name       text not null check (char_length(btrim(name)) between 1 and 80),
  status     text check (status in ('ongoing','paused','idea','done')),      -- null = not set yet
  priority   text check (priority in ('high','medium','low')),               -- null = not set in the Hub
  rank       integer check (rank between 1 and 999),                         -- build order, 1 first
  wf_item_id text check (wf_item_id is null or char_length(wf_item_id) <= 80),-- '' = paired with nothing on purpose
  updated_at timestamptz not null default now(),
  primary key (user_id, app_key)
);
comment on table public.akatsuki_app_plan is
  'R075 — per-app status, priority, build order and Weekly Focus pairing for the Hub app tree. Owner rows only. Never written back to Weekly Focus.';

-- One Weekly Focus item pairs with at most one app.
create unique index if not exists akatsuki_app_plan_wf_item
  on public.akatsuki_app_plan (user_id, wf_item_id) where wf_item_id is not null and wf_item_id <> '';

create or replace function public.akatsuki_app_plan_touch() returns trigger
language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists akatsuki_app_plan_touch on public.akatsuki_app_plan;
create trigger akatsuki_app_plan_touch before update on public.akatsuki_app_plan
  for each row execute function public.akatsuki_app_plan_touch();

alter table public.akatsuki_app_plan enable row level security;
drop policy if exists akatsuki_app_plan_select on public.akatsuki_app_plan;
drop policy if exists akatsuki_app_plan_insert on public.akatsuki_app_plan;
drop policy if exists akatsuki_app_plan_update on public.akatsuki_app_plan;
drop policy if exists akatsuki_app_plan_delete on public.akatsuki_app_plan;
create policy akatsuki_app_plan_select on public.akatsuki_app_plan for select to authenticated using (user_id = auth.uid());
create policy akatsuki_app_plan_insert on public.akatsuki_app_plan for insert to authenticated with check (user_id = auth.uid());
create policy akatsuki_app_plan_update on public.akatsuki_app_plan for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy akatsuki_app_plan_delete on public.akatsuki_app_plan for delete to authenticated using (user_id = auth.uid());
revoke all on public.akatsuki_app_plan from public, anon;
grant select, insert, update, delete on public.akatsuki_app_plan to authenticated;

-- ═══ B · Weekly Focus progress, read-only ═══════════════════════════════════
-- One row per app item in Weekly Focus's app list (board my_week).
-- open/done count tasks that are not deleted and have a title. last_activity is the newest task
-- edit (subtasks[].u, ms epoch), deleted tasks included. five_rank is the place in the Five (1–5).
-- security_invoker: Weekly Focus's own RLS decides what each reader sees.
create or replace view public.akatsuki_wf_app_progress with (security_invoker = on) as
select i.user_id,
       a.value->>'id'                                   as item_id,
       a.value->>'name'                                 as name,
       nullif(a.value->>'group','')                     as app_group,
       a.ord::integer                                   as list_order,
       coalesce(e.payload->>'active','') = 'true'       as active,
       case when e.payload->>'pri' in ('H','M','L') then e.payload->>'pri' end as wf_priority,
       five.pos                                         as five_rank,
       coalesce(t.open_tasks, 0)                        as open_tasks,
       coalesce(t.done_tasks, 0)                        as done_tasks,
       t.last_activity
  from public.weekly_focus_inventory i
  cross join lateral jsonb_array_elements(case when jsonb_typeof(i.apps) = 'array' then i.apps else '[]'::jsonb end)
       with ordinality as a(value, ord)
  left join public.weekly_focus_entries e
    on e.user_id = i.user_id and e.board_id = i.board_id and e.item_key = a.value->>'id'
  left join public.weekly_focus_entries b
    on b.user_id = i.user_id and b.board_id = i.board_id and b.item_key = '__board'
  left join lateral (
    select x.ord::integer as pos
      from jsonb_array_elements_text(case when jsonb_typeof(b.payload->'targetOrder') = 'array' then b.payload->'targetOrder' else '[]'::jsonb end)
           with ordinality as x(id, ord)
     where x.id = a.value->>'id'
     limit 1) five on true
  left join lateral (
    select count(*) filter (where s.live and not s.done) as open_tasks,
           count(*) filter (where s.live and s.done)     as done_tasks,
           to_timestamp(max(s.u) / 1000.0)               as last_activity
      from (select coalesce(st->>'del', 'false') <> 'true' and btrim(coalesce(st->>'t', '')) <> '' as live,
                   coalesce(st->>'done', 'false') = 'true'                                         as done,
                   case when st->>'u' ~ '^[0-9]{1,15}$' then (st->>'u')::bigint end                as u
              from jsonb_array_elements(case when jsonb_typeof(e.payload->'subtasks') = 'array' then e.payload->'subtasks' else '[]'::jsonb end) st) s
  ) t on true
 where i.board_id = 'my_week'
   and nullif(a.value->>'id', '') is not null;
comment on view public.akatsuki_wf_app_progress is
  'R075 — read-only: Weekly Focus app list with open/done tasks, last activity and Five rank, for the Hub app tree. Weekly Focus owns the data.';
revoke all on public.akatsuki_wf_app_progress from public, anon;
grant select on public.akatsuki_wf_app_progress to authenticated;

notify pgrst, 'reload schema';

-- Check after running (expect your apps, newest activity first):
--   select name, active, five_rank, open_tasks, done_tasks, last_activity
--     from akatsuki_wf_app_progress order by last_activity desc nulls last limit 10;
-- Roll back (removes only what this file added):
--   drop view if exists public.akatsuki_wf_app_progress;
--   drop table if exists public.akatsuki_app_plan;
--   drop function if exists public.akatsuki_app_plan_touch();
