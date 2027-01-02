-- Disposable fixture only; never run on General_apps.
\set ON_ERROR_STOP on
insert into auth.users(id) values ('10000000-0000-4000-8000-000000000001'),('20000000-0000-4000-8000-000000000002');
insert into public.akatsuki_holiday_sets(country_code,year,source,source_url,fetched_at,holidays)
values ('JP',2027,'Japan Cabinet Office','https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv',now(),'[{"date":"2027-01-11","name":"Coming of Age Day"}]');
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
insert into public.akatsuki_company_calendars(owner_id,year,revision,entries) values
('10000000-0000-4000-8000-000000000001',2027,1,'[{"kind":"transfer","date":"2027-01-11","end":"2027-01-04","label":"Company swap"}]');
do $$
declare n integer;
begin
 if (select count(*) from public.akatsuki_company_calendars)<>1 then raise exception 'Owner cannot read own entry'; end if;
 if public.akatsuki_company_entries_valid('[{"kind":"transfer","date":"2027-01-11","end":"2027-01-04","label":"swap"},{"kind":"shutdown","date":"2027-01-01","end":"2027-01-05","label":"close"}]',2027) then raise exception 'Overlap accepted'; end if;
 if public.akatsuki_company_entries_valid('[{"kind":"holiday","date":"2027-02-29","label":"bad"}]',2027) then raise exception 'Invalid date accepted'; end if;
 if public.akatsuki_company_entries_valid('[{"kind":"transfer","date":"2027-01-11","end":"2026-12-31","label":"bad"}]',2027) then raise exception 'Cross-year transfer accepted'; end if;
 if not public.akatsuki_company_entries_valid('[{"kind":"shutdown","date":"2027-05-01","end":"2027-05-05","label":"close"}]',2027) then raise exception 'Valid shutdown rejected'; end if;
 begin
   insert into public.akatsuki_company_calendars(owner_id,year,revision,entries) values ('20000000-0000-4000-8000-000000000002',2027,1,'[]');
   raise exception 'Foreign-owner insert accepted';
 exception when insufficient_privilege then null; end;
 begin
   insert into public.akatsuki_company_calendars(owner_id,year,revision,entries) values ('10000000-0000-4000-8000-000000000001',2028,2,'[]');
   raise exception 'Noninitial revision accepted';
 exception when insufficient_privilege then null; end;
 begin
   update public.akatsuki_company_calendars set owner_id='20000000-0000-4000-8000-000000000002';
   raise exception 'Owner reassignment accepted';
 exception when insufficient_privilege then null; end;
 begin
   delete from public.akatsuki_company_calendars;
   raise exception 'Unapproved row deletion accepted';
 exception when insufficient_privilege then null; end;
 begin
   update public.akatsuki_company_calendars set entries='[{"kind":"holiday","date":"2027-01-01","label":"x"},{"kind":"working","date":"2027-01-01","label":"y"}]', revision=2;
   raise exception 'Conflicting row mutation accepted';
 exception when check_violation then null; end;
 update public.akatsuki_company_calendars set revision=2 where year=2027 and revision=1;
 get diagnostics n=row_count;
 if n<>1 then raise exception 'CAS update did not succeed'; end if;
 update public.akatsuki_company_calendars set entries='[]',revision=2 where year=2027 and revision=1;
 get diagnostics n=row_count;
 if n<>0 then raise exception 'Stale CAS modified row'; end if;
end $$;
select set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000002',true);
do $$
declare n integer;
begin
 if exists(select 1 from public.akatsuki_company_calendars) then raise exception 'Foreign owner read'; end if;
 update public.akatsuki_company_calendars set entries='[]',revision=3 where owner_id='10000000-0000-4000-8000-000000000001';
 get diagnostics n=row_count;
 if n<>0 then raise exception 'Foreign owner updated'; end if;
end $$;
insert into public.akatsuki_company_calendars(owner_id,year,revision,entries) values ('20000000-0000-4000-8000-000000000002',2027,1,'[]');
reset role;
set local role anon;
do $$ begin
 begin
   perform * from public.akatsuki_company_calendars;
   raise exception 'Anonymous read accepted';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.akatsuki_company_calendars)<>2 then raise exception 'Owner isolation failed'; end if;
 if not exists(select 1 from public.akatsuki_holiday_sets where year=2027 and holidays='[{"date":"2027-01-11","name":"Coming of Age Day"}]'::jsonb) then raise exception 'Official holiday overwritten'; end if;
 raise notice 'PASS private company calendar owner isolation, grants, constraints, conflict handling and preserved national snapshot';
end $$;
rollback;
