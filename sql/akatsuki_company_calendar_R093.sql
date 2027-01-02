-- R093. Owner-private schedule overlays; production application requires separate approval.
-- No modification of R092 or any existing relation, role, policy, or function.
begin;
create function public.akatsuki_company_entries_valid(entries jsonb, calendar_year integer)
returns boolean language plpgsql immutable strict security invoker set search_path = pg_catalog as $$
declare
  item jsonb;
  kind text;
  first_day date;
  last_day date;
  day_value date;
  occupied date[] := array[]::date[];
begin
  if jsonb_typeof(entries) <> 'array' then return false; end if;
  if jsonb_array_length(entries)>366 or calendar_year not between 2020 and 2200 then return false; end if;
  for item in select value from jsonb_array_elements(entries) loop
    if jsonb_typeof(item)<>'object' then return false; end if;
    kind := item->>'kind';
    if kind is null or kind not in ('holiday','working','transfer','shutdown')
      or coalesce(jsonb_typeof(item->'date'),'') <> 'string'
      or coalesce(jsonb_typeof(item->'label'),'') <> 'string'
      or length(btrim(item->>'label'))=0 or length(item->>'label')>160
      or (item->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
    first_day := (item->>'date')::date;
    if extract(year from first_day)<>calendar_year then return false; end if;
    if kind in ('transfer','shutdown') then
      if (item - array['kind','date','end','label']) <> '{}'::jsonb
        or coalesce(jsonb_typeof(item->'end'),'') <> 'string'
        or (item->>'end') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
      last_day := (item->>'end')::date;
      if extract(year from last_day)<>calendar_year or
        (kind='transfer' and first_day=last_day) or (kind='shutdown' and first_day>last_day)
        then return false; end if;
    else
      if (item - array['kind','date','label']) <> '{}'::jsonb then return false; end if;
      last_day := first_day;
    end if;
    if first_day=any(occupied) then return false; end if;
    occupied := array_append(occupied,first_day);
    if kind='transfer' then
      if last_day=any(occupied) then return false; end if;
      occupied := array_append(occupied,last_day);
    elsif kind='shutdown' then
      day_value := first_day+1;
      while day_value<=last_day loop
        if day_value=any(occupied) then return false; end if;
        occupied := array_append(occupied,day_value);
        day_value := day_value+1;
      end loop;
    end if;
  end loop;
  return true;
exception when datetime_field_overflow or invalid_datetime_format then return false;
end;
$$;
revoke all on function public.akatsuki_company_entries_valid(jsonb,integer) from public,anon,authenticated;
grant execute on function public.akatsuki_company_entries_valid(jsonb,integer) to authenticated,service_role;
create table public.akatsuki_company_calendars (
  owner_id uuid not null references auth.users(id) on delete cascade,
  year integer not null check (year between 2020 and 2200),
  revision integer not null check (revision>=1),
  entries jsonb not null check (public.akatsuki_company_entries_valid(entries,year)),
  primary key (owner_id,year)
);
alter table public.akatsuki_company_calendars enable row level security;
revoke all on public.akatsuki_company_calendars from public,anon,authenticated;
grant select,insert on public.akatsuki_company_calendars to authenticated;
grant update (revision,entries) on public.akatsuki_company_calendars to authenticated;
create policy company_calendar_read on public.akatsuki_company_calendars for select to authenticated using ((select auth.uid())=owner_id);
create policy company_calendar_insert on public.akatsuki_company_calendars for insert to authenticated with check ((select auth.uid())=owner_id and revision=1);
create policy company_calendar_update on public.akatsuki_company_calendars for update to authenticated using ((select auth.uid())=owner_id) with check ((select auth.uid())=owner_id);
comment on table public.akatsuki_company_calendars is 'Private owner/year company schedule overrides only. Compare-and-swap revision via client; never store personal leave or overwrite official holiday sets.';
commit;
