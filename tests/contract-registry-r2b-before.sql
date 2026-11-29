-- CI-only: seed a pre-R2B publication and draft using the historical RPC.
-- This runs only in the disposable fixture BEFORE the R2B migration.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select public.akatsuki_contract_register('service','{"service_key":"legacy-service","name":"Legacy fixture"}');
select public.akatsuki_contract_version_change('create','legacy-service','legacy-contract','1.0.0',null,
  '{"n":9007199254740993,"decimal":0.12345678901234567890123456789}');
select public.akatsuki_contract_version_change('review','legacy-service','legacy-contract','1.0.0',0,null);
select public.akatsuki_contract_version_change('publish','legacy-service','legacy-contract','1.0.0',1,null);
select public.akatsuki_contract_version_change('create','legacy-service','legacy-contract','2.0.0',null,'{"draft":true}');
reset role;
create schema r2b_fixture;
create table r2b_fixture.legacy_snapshot as
  select to_jsonb(v) as row_data from public.akatsuki_contract_versions v
  where user_id='33333333-3333-4333-8333-333333333333';
commit;
