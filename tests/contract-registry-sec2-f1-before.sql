-- Historical isolated reproduction only: original registration accepted a
-- credential-bearing authority. Synthetic marker, never an actual credential.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','c2010000-0000-4000-8000-000000000001',true);
do $$
begin
  perform public.akatsuki_contract_register('app','{"app_key":"sec2-f1-before","name":"Fixture","repository_url":"https://dummy-user:dummy-pass@example.invalid/repo"}');
  if not exists(select 1 from public.akatsuki_contract_apps where app_key='sec2-f1-before' and repository_url='https://dummy-user:dummy-pass@example.invalid/repo') then
    raise exception 'SEC2-F1 original behavior changed; review historical reproduction';
  end if;
  raise notice 'PASS SEC2-F1 historical reproduction in disposable original schema';
end $$;
reset role;
rollback;
