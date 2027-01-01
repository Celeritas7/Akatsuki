-- ═══════════════════════════════════════════════════════════════════════════
-- Akatsuki R087 · one habit checklist for every app
-- Run once in Supabase → SQL Editor. Safe to run again: it never brings back a habit you removed.
--
-- Where habits come from:
--   1. akatsuki_habits        the hub's own list. You add to it on habits.html; an app adds to it with
--                             rpc akatsuki_habit_put() once it has built its habits.
--   2. astrocyte_items        Astrocyte's habits, read live. Nothing is copied or written there.
-- habits.html reads one view, akatsuki_habit_checklist, and prints it. Ticks are made on paper, not stored.
-- The same habit is listed once: when an app builds one that is already here, the app's version takes its place.
-- ═══════════════════════════════════════════════════════════════════════════
begin;

create table if not exists public.akatsuki_habits (
  user_id    uuid        not null references auth.users(id) on delete cascade,
  app        text        not null check (app ~ '^[a-z][a-z0-9_-]{0,39}$'),
  source_id  text        not null check (length(source_id) between 1 and 200),
  title      text        not null check (length(btrim(title)) between 1 and 200),
  cadence    text        not null default 'daily' check (cadence in ('daily','weekly','note')),   -- note = printed as a reminder, no box
  slot       text        not null default 'any'   check (slot in ('morning','day','evening','any')),
  added_by   text        not null default 'you'   check (added_by in ('you','app')),
  active     boolean     not null default true,    -- the app's switch
  hidden     boolean     not null default false,   -- yours: "Remove" on habits.html. An app can never undo it.
  sort       integer     not null default 1000,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, app, source_id)
);
alter table public.akatsuki_habits enable row level security;
drop policy if exists akatsuki_habits_own on public.akatsuki_habits;
create policy akatsuki_habits_own on public.akatsuki_habits for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.akatsuki_habits from public, anon, authenticated;
grant select on public.akatsuki_habits to authenticated;    -- writes go through the functions below

create or replace function public.akatsuki_habit_norm(p text) returns text
language sql immutable parallel safe set search_path = '' as
$$ select btrim(regexp_replace(lower(p), '[[:space:][:punct:]’‘“”]+', ' ', 'g')) $$;

-- ── the one list every reader uses ──────────────────────────────────────────
create or replace view public.akatsuki_habit_checklist with (security_invoker = true) as
with live as (
  select i.user_id, i.id, btrim(i.data->>'name') as title, i.data->>'kind' as kind, i.updated_at
    from public.astrocyte_items i
   where i.kind = 'habit' and not i.deleted and length(btrim(i.data->>'name')) between 1 and 2000
     and btrim(i.data->>'name') not in ('My first habit','New habit to build','New habit to break')   -- never named
)
select h.user_id, h.app, h.source_id, h.title, h.cadence, h.slot, h.added_by, false as breaking, h.sort, h.created_at
  from public.akatsuki_habits h
 where h.active and not h.hidden
   and not (h.app = 'astrocyte' and h.added_by = 'app')      -- only a preference for a live Astrocyte habit
   and not exists (select 1 from live l where l.user_id = h.user_id
                    and public.akatsuki_habit_norm(l.title) = public.akatsuki_habit_norm(h.title))
union all
select l.user_id, 'astrocyte', l.id, l.title, coalesce(t.cadence, 'daily'), coalesce(p.slot, t.slot, 'any'), 'app',
       l.kind = 'breaking', coalesce(t.sort, 1000), l.updated_at
  from live l
  left join public.akatsuki_habits p on p.user_id = l.user_id and p.app = 'astrocyte' and p.source_id = l.id
  left join lateral (select x.slot, x.cadence, x.sort from public.akatsuki_habits x
                      where x.user_id = l.user_id and x.added_by = 'you'
                        and public.akatsuki_habit_norm(x.title) = public.akatsuki_habit_norm(l.title)
                      order by x.sort limit 1) t on true
 where not coalesce(p.hidden, false);
revoke all on public.akatsuki_habit_checklist from public, anon, authenticated;
grant select on public.akatsuki_habit_checklist to authenticated;

-- ── you: add one or many. Returns how many were new. ────────────────────────
create or replace function public.akatsuki_habits_add(p_app text, p_titles text[], p_cadence text default 'daily', p_slot text default 'any')
returns integer language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); t text; n integer := 0;
begin
  if u is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if coalesce(cardinality(p_titles), 0) = 0 or cardinality(p_titles) > 100 then raise exception 'Add 1 to 100 habits at a time' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('akatsuki_habits:' || u, 0));
  foreach t in array p_titles loop
    t := btrim(t);
    if coalesce(t, '') = '' then continue; end if;
    if length(t) > 200 then raise exception 'A habit can be up to 200 characters' using errcode = '22023'; end if;
    if exists (select 1 from public.akatsuki_habit_checklist c
                where c.user_id = u and public.akatsuki_habit_norm(c.title) = public.akatsuki_habit_norm(t)) then continue; end if;
    -- Added again after "Remove": the same row comes back.
    update public.akatsuki_habits h set hidden = false, title = t, cadence = p_cadence, slot = p_slot, updated_at = now()
     where h.user_id = u and h.app = p_app and h.added_by = 'you' and h.hidden
       and public.akatsuki_habit_norm(h.title) = public.akatsuki_habit_norm(t);
    if not found then
      insert into public.akatsuki_habits (user_id, app, source_id, title, cadence, slot)
      values (u, p_app, 'hub-' || gen_random_uuid(), t, p_cadence, p_slot);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ── you: change or remove one line. An app's own habit keeps the app's title; you choose its time of day. ──
create or replace function public.akatsuki_habit_edit(p_app text, p_source_id text, p_title text, p_cadence text, p_slot text, p_hidden boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); live_title text;
begin
  if u is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  update public.akatsuki_habits h
     set slot = p_slot, hidden = coalesce(p_hidden, false), updated_at = now(),
         title   = case when h.added_by = 'you' then btrim(p_title) else h.title end,
         cadence = case when h.added_by = 'you' then p_cadence else h.cadence end
   where h.user_id = u and h.app = p_app and h.source_id = p_source_id;
  if found then return; end if;
  if p_app = 'astrocyte' then
    select left(btrim(i.data->>'name'), 200) into live_title from public.astrocyte_items i
     where i.user_id = u and i.kind = 'habit' and i.id = p_source_id and not i.deleted;
    if live_title <> '' then
      insert into public.akatsuki_habits (user_id, app, source_id, title, slot, added_by, hidden)
      values (u, 'astrocyte', p_source_id, live_title, p_slot, 'app', coalesce(p_hidden, false));
      return;
    end if;
  end if;
  raise exception 'That habit is no longer in the list' using errcode = 'P0002';
end $$;

-- ── apps: call once per habit, whenever it is made, renamed or switched off (p_active false). ──
create or replace function public.akatsuki_habit_put(p_app text, p_source_id text, p_title text, p_cadence text default 'daily', p_slot text default 'any', p_active boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_app = 'astrocyte' then raise exception 'Astrocyte habits are read live; nothing to send' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('akatsuki_habits:' || u, 0));
  -- First time: a line you typed for this app with the same words becomes the app's own (your time of day and place stay).
  if not exists (select 1 from public.akatsuki_habits h where h.user_id = u and h.app = p_app and h.source_id = p_source_id) then
    update public.akatsuki_habits h set source_id = p_source_id, added_by = 'app'
     where (h.user_id, h.app, h.source_id) = (
       select x.user_id, x.app, x.source_id from public.akatsuki_habits x
        where x.user_id = u and x.app = p_app and x.added_by = 'you'
          and public.akatsuki_habit_norm(x.title) = public.akatsuki_habit_norm(p_title)
        order by x.hidden, x.sort limit 1);
  end if;
  insert into public.akatsuki_habits (user_id, app, source_id, title, cadence, slot, added_by, active)
  values (u, p_app, p_source_id, btrim(p_title), p_cadence, p_slot, 'app', coalesce(p_active, true))
  on conflict (user_id, app, source_id) do update
    set title = excluded.title, cadence = excluded.cadence, active = excluded.active, updated_at = now();
end $$;

revoke all on function public.akatsuki_habit_norm(text), public.akatsuki_habits_add(text, text[], text, text),
  public.akatsuki_habit_edit(text, text, text, text, text, boolean), public.akatsuki_habit_put(text, text, text, text, text, boolean) from public, anon;
grant execute on function public.akatsuki_habit_norm(text), public.akatsuki_habits_add(text, text[], text, text),
  public.akatsuki_habit_edit(text, text, text, text, text, boolean), public.akatsuki_habit_put(text, text, text, text, text, boolean) to authenticated;

-- ── your first 25, and the contract entries ─────────────────────────────────
do $$
declare u uuid := 'e91a5f37-e63a-4fd0-8488-4d7a51d56822';
begin
  if not exists (select 1 from auth.users where id = u) then raise notice 'R087: owner not found; list and routes skipped'; return; end if;
  insert into public.akatsuki_habits (user_id, app, source_id, title, cadence, slot, sort)
  select u, app, 'list25-' || lpad(n::text, 2, '0'), title, cadence, slot, n * 10 from (values
    ( 1,'sukkiri',   'daily', 'morning','Make your bed'),
    ( 2,'wf',        'daily', 'morning','Write 3 intentions for the day before touching your phone'),
    ( 3,'astrocyte', 'daily', 'morning','Guard the first 30 minutes of your morning'),
    ( 4,'astrocyte', 'daily', 'morning','Stretch for 5 minutes when you wake up'),
    ( 5,'astrocyte', 'daily', 'morning','Drink water before coffee'),
    ( 6,'astrocyte', 'daily', 'morning','Read 10 pages before opening an app'),
    ( 7,'astrocyte', 'daily', 'morning','Step outside before your day starts'),
    ( 8,'wf',        'daily', 'day',    'Do the hardest thing on your list first'),
    ( 9,'wf',        'daily', 'day',    'Finish one thing before starting another'),
    (10,'astrocyte', 'daily', 'day',    'Do something physical every day, even a 10-minute walk'),
    (11,'food',      'daily', 'day',    'Eat food that doesn''t leave you feeling heavy afterward'),
    (12,'astrocyte', 'daily', 'day',    'Eat one meal sitting down with no screen'),
    (13,'screentoll','daily', 'day',    'Swap mental junk for creators who teach, inspire and challenge you'),
    (14,'astrocyte', 'daily', 'day',    'Text one person you''ve been meaning to reach out to'),
    (15,'astrocyte', 'daily', 'evening','Celebrate one small win every day'),
    (16,'wf',        'daily', 'evening','Before bed, write down 3 things you actually got done today'),
    (17,'astrocyte', 'daily', 'evening','Leave your phone in another room when you sleep'),
    (18,'astrocyte', 'daily', 'evening','Sleep before midnight'),
    (19,'wf',        'weekly','any',    'Check in on yourself once a week'),
    (20,'astrocyte', 'weekly','any',    'Spend one night a week fully offline'),
    (21,'astrocyte', 'weekly','any',    'Say no to one thing a week that you only agreed to out of guilt'),
    (22,'astrocyte', 'note',  'any',    'Stop waiting to feel ready'),
    (23,'astrocyte', 'note',  'any',    'Stop explaining your goals to people who didn''t ask'),
    (24,'astrocyte', 'note',  'any',    'Change your environment, change your life'),
    (25,'screentoll','note',  'any',    'Your feed is part of your environment, so protect it')
  ) v(n, app, cadence, slot, title)
  on conflict (user_id, app, source_id) do nothing;

  insert into public.akatsuki_vocab (user_id, ns, id, schema, meta) values (u, 'kind', 'habit.put',
    '{"required":["app","source_id","title"],"optional":["cadence","slot","active"]}',
    '{"accepted_by":"hub (R087)","carrier":"rpc akatsuki_habit_put(p_app, p_source_id, p_title, p_cadence, p_slot, p_active)",
      "cadence":"daily | weekly | note","slot":"morning | day | evening | any","reader":"view akatsuki_habit_checklist","ticks":"on paper; not stored"}')
  on conflict (user_id, ns, id) do update set schema = excluded.schema, meta = excluded.meta;
  insert into public.akatsuki_routes (user_id, from_app, to_app, kind, access, state, note)
  select u, a, 'hub', 'habit.put', x, 'proposed', m from (values
    ('astrocyte','view','R087 — the hub reads astrocyte_items (kind habit, names only) live. Astrocyte sends nothing.'),
    ('wf','direct','R087 — rpc akatsuki_habit_put when a planning habit is made, renamed or switched off.'),
    ('sukkiri','direct','R087 — rpc akatsuki_habit_put for daily chores such as Make your bed.'),
    ('food','direct','R087 — rpc akatsuki_habit_put.'),
    ('screentoll','direct','R087 — rpc akatsuki_habit_put. ScreenToll has no hub card yet.')) r(a, x, m)
  on conflict (user_id, from_app, to_app, kind) do update set access = excluded.access, note = excluded.note;
end $$;
commit;
notify pgrst, 'reload schema';

-- Check (select only): one row per app. The first run gives 25 lines in total, plus your named Astrocyte habits.
select app, count(*) as lines, count(*) filter (where cadence = 'daily') as daily, count(*) filter (where cadence = 'weekly') as weekly,
       count(*) filter (where cadence = 'note') as reminders
  from public.akatsuki_habit_checklist group by app order by app;
