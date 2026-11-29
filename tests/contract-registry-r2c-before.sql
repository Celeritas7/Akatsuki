-- CI ONLY. Seed old whitespace-only records through the pre-R2C RPC.
-- Run after R2B and before R2C, in the disposable PostgreSQL fixture.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',true);
select public.akatsuki_contract_register('app','{"app_key":"r2c-legacy-app","name":"Legacy app"}');
select public.akatsuki_contract_register('service','{"service_key":"r2c-legacy-service","name":"Legacy service"}');
select public.akatsuki_contract_version_change_text('create','r2c-legacy-service','legacy','1.0.0',null,'{}');
select public.akatsuki_contract_version_change_text('review','r2c-legacy-service','legacy','1.0.0',0,'{}');
select public.akatsuki_contract_version_change_text('publish','r2c-legacy-service','legacy','1.0.0',1,'{}');
do $$
declare
  payload jsonb:=jsonb_build_object('app_key','r2c-legacy-app','service_key','r2c-legacy-service',
    'contract_key','legacy','version','1.0.0','requested_scopes',jsonb_build_array('content.read'),'purpose',E'\t\n');
  first_id uuid:='44444444-1111-4111-8111-111111111111';
  second_id uuid:='44444444-2222-4222-8222-222222222222';
begin
  perform public.akatsuki_contract_request_change('submit',first_id,null,payload);
  perform public.akatsuki_contract_request_change('review',first_id,0,jsonb_build_object('note',E'\t\r'));
  perform public.akatsuki_contract_request_change('approve',first_id,1,jsonb_build_object('note',U&'\00A0\3000'));
  perform public.akatsuki_contract_request_change('submit',second_id,null,payload);
  perform public.akatsuki_contract_request_change('review',second_id,0,jsonb_build_object('note',E'\n\t'));
end $$;
reset role;
create schema r2c_fixture;
create table r2c_fixture.legacy_requests as
  select * from public.akatsuki_contract_requests where user_id='44444444-4444-4444-8444-444444444444';
create table r2c_fixture.legacy_events as
  select * from public.akatsuki_contract_request_events where user_id='44444444-4444-4444-8444-444444444444';
commit;
