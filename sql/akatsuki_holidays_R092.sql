-- R092: public national holidays shared across apps. No personal/company data.
-- Proposed migration only; applying to production requires separate approval.
begin;
create table if not exists public.akatsuki_holiday_sets (
  country_code text not null check (country_code = 'JP'),
  year integer not null check (year between 2020 and 2200),
  source text not null check (source = 'Japan Cabinet Office'),
  source_url text not null check (source_url = 'https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv'),
  fetched_at timestamptz not null,
  holidays jsonb not null check (jsonb_typeof(holidays) = 'array' and jsonb_array_length(holidays) between 1 and 500),
  primary key (country_code, year)
);
alter table public.akatsuki_holiday_sets enable row level security;
revoke all on public.akatsuki_holiday_sets from public, anon, authenticated;
grant select on public.akatsuki_holiday_sets to authenticated;
grant select, insert, update on public.akatsuki_holiday_sets to service_role;
drop policy if exists holiday_sets_read on public.akatsuki_holiday_sets;
create policy holiday_sets_read on public.akatsuki_holiday_sets for select to authenticated using (true);
comment on table public.akatsuki_holiday_sets is 'Public national holiday snapshots only. Service refresh writes; signed-in apps read. Never store company or personal leave here.';
commit;
