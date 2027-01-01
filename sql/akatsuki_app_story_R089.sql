-- ═══════════════════════════════════════════════════════════════════════════
-- Akatsuki R089 · app stories: permanent, versioned memory of why each app exists
-- Run once in Supabase → SQL Editor. Safe to run again. It contains no story text (this repository is public).
--
--   · A version is only ever added. Updating, deleting and truncating are refused for every role.
--   · A new version = the whole previous version, unchanged, + a dated heading + the addition. The database builds it.
--   · Saving needs the exact text that was previewed. If anything changed since the preview, nothing is saved.
--   · Only the signed-in owner can read or add (row level security).
--   · The nightly copy (akatsuki_backup, 30 days) now also holds stories, app purposes and the habit list.
-- ═══════════════════════════════════════════════════════════════════════════
begin;

create table if not exists public.akatsuki_app_story (
  user_id    uuid        not null references auth.users(id) on delete restrict,
  app_key    text        not null check (app_key ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  version    integer     not null check (version >= 1),
  added      text        not null check (added ~ '[^[:space:]]' and char_length(added) <= 20000),   -- exactly what was added
  body       text        not null,                                                                  -- the whole story at this version
  created_at timestamptz not null default now(),
  primary key (user_id, app_key, version)
);
comment on table public.akatsuki_app_story is
  'R089 — why each app exists, in the owner''s words. Add-only: one row per version, never edited or deleted. Read akatsuki_app_story_current before building an app.';

create or replace function public.akatsuki_app_story_locked() returns trigger
language plpgsql set search_path = '' as $$
begin raise exception 'Story versions are permanent: they cannot be changed or deleted. Add a new version instead.' using errcode = '42501'; end $$;
drop trigger if exists akatsuki_app_story_no_change on public.akatsuki_app_story;
create trigger akatsuki_app_story_no_change before update or delete on public.akatsuki_app_story
  for each row execute function public.akatsuki_app_story_locked();
drop trigger if exists akatsuki_app_story_no_truncate on public.akatsuki_app_story;
create trigger akatsuki_app_story_no_truncate before truncate on public.akatsuki_app_story
  for each statement execute function public.akatsuki_app_story_locked();

alter table public.akatsuki_app_story enable row level security;
drop policy if exists akatsuki_app_story_own on public.akatsuki_app_story;
create policy akatsuki_app_story_own on public.akatsuki_app_story for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.akatsuki_app_story from public, anon, authenticated, service_role;
grant select on public.akatsuki_app_story to authenticated;      -- adding goes through akatsuki_story_add

create or replace view public.akatsuki_app_story_current with (security_invoker = true) as
  select distinct on (user_id, app_key) user_id, app_key, version, body, created_at
    from public.akatsuki_app_story order by user_id, app_key, version desc;
revoke all on public.akatsuki_app_story_current from public, anon, authenticated, service_role;
grant select on public.akatsuki_app_story_current to authenticated;

-- What a save would produce. Writes nothing.
create or replace function public.akatsuki_story_preview(p_app text, p_added text)
returns table (next_version integer, current_body text, added text, result text)
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid(); cur public.akatsuki_app_story;
begin
  if u is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if coalesce(p_added, '') !~ '[^[:space:]]' then raise exception 'Write something to add first' using errcode = '22023'; end if;
  if char_length(p_added) > 20000 then raise exception 'One addition can be up to 20,000 characters' using errcode = '22023'; end if;
  select * into cur from public.akatsuki_app_story s where s.user_id = u and s.app_key = p_app order by s.version desc limit 1;
  return query select coalesce(cur.version, 0) + 1, cur.body, p_added,
    case when cur.version is null then p_added
         else cur.body || E'\n\n── Added ' || to_char(now() at time zone 'Asia/Tokyo', 'YYYY-MM-DD') || ' (version ' || cur.version + 1 || E') ──\n\n' || p_added end;
end $$;

-- Save exactly what was previewed and approved.
create or replace function public.akatsuki_story_add(p_app text, p_added text, p_version integer, p_approved_result text)
returns integer language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); p record;
begin
  if u is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('akatsuki_story:' || u || ':' || p_app, 0));
  select * into p from public.akatsuki_story_preview(p_app, p_added);
  if p.next_version is distinct from p_version or p.result is distinct from p_approved_result then
    raise exception 'The story changed since your preview. Nothing was saved. Preview it again' using errcode = '40001';
  end if;
  insert into public.akatsuki_app_story (user_id, app_key, version, added, body) values (u, p_app, p.next_version, p_added, p.result);
  return p.next_version;
end $$;
revoke all on function public.akatsuki_story_preview(text, text), public.akatsuki_story_add(text, text, integer, text), public.akatsuki_app_story_locked() from public, anon;
grant execute on function public.akatsuki_story_preview(text, text), public.akatsuki_story_add(text, text, integer, text) to authenticated;

-- Nightly copy: add three tables to the existing job's list and leave the rest of the job as it is.
do $$
declare def text := pg_get_functiondef('public.akatsuki_backup_run()'::regprocedure); anchor text := $a$'akatsuki_visits']$a$;
begin
  if position('akatsuki_app_story' in def) > 0 then return; end if;
  if position(anchor in def) = 0 then raise exception 'R089: the nightly copy job looks different than expected. Nothing was changed; tell the hub session.'; end if;
  execute replace(def, anchor, $a$'akatsuki_visits','akatsuki_app_story','akatsuki_app_plan','akatsuki_habits']$a$);
end $$;
commit;
notify pgrst, 'reload schema';

-- Check (select only): expect true, true, 2, true.
select (select relrowsecurity from pg_class where oid = 'public.akatsuki_app_story'::regclass) as only_your_account,
       not has_table_privilege('anon', 'public.akatsuki_app_story', 'select') as closed_to_visitors,
       (select count(*) from pg_trigger where tgrelid = 'public.akatsuki_app_story'::regclass and not tgisinternal and tgenabled <> 'D') as permanent_locks,
       position('akatsuki_app_story' in pg_get_functiondef('public.akatsuki_backup_run()'::regprocedure)) > 0 as in_nightly_copy;
