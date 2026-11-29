-- Review 2 correction closure: disposable PostgreSQL fixture only.
-- Use the precision-preserving API and required-field validation on the same
-- target. Verify complete version/event equality through access decisions.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','55555555-5555-4555-8555-555555555555',true);
select public.akatsuki_contract_register('app','{"app_key":"closure-app","name":"Closure app"}');
select public.akatsuki_contract_register('service','{"service_key":"closure-service","name":"Closure service"}');
do $$
declare
  raw text:='{"n":9007199254740993,"nested":{"decimal":0.12345678901234567890123456789,"huge":1e400},"name":"日本語"}';
  spec_text text;
  digest text;
  before_version jsonb;
  before_events jsonb;
  before_request jsonb;
  request_id_a uuid:='55555555-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  payload jsonb:='{"app_key":"closure-app","service_key":"closure-service","contract_key":"precision","version":"1.0.0","requested_scopes":["content.read"]}';
  padding text:=E'\t\n'||U&'\3000\00A0\FEFF';
  r jsonb;
begin
  perform public.akatsuki_contract_version_change_text('create','closure-service','precision','1.0.0',null,raw);
  select specification_text into strict spec_text from public.akatsuki_contract_version_text
    where service_key='closure-service' and contract_key='precision' and version='1.0.0';
  if spec_text::jsonb<>raw::jsonb or spec_text::jsonb->>'n'<>'9007199254740993'
    or spec_text::jsonb#>>'{nested,decimal}'<>'0.12345678901234567890123456789'
  then raise exception 'Closure precision changed'; end if;
  begin
    perform public.akatsuki_contract_request_change('submit',request_id_a,null,payload||jsonb_build_object('purpose','Not yet published'));
    raise exception 'Draft target accepted';
  exception when object_not_in_prerequisite_state then null; end;
  perform public.akatsuki_contract_version_change_text('review','closure-service','precision','1.0.0',0,spec_text);
  perform public.akatsuki_contract_version_change_text('publish','closure-service','precision','1.0.0',1,spec_text);
  digest:=encode(sha256(convert_to(spec_text,'UTF8')),'hex');
  select to_jsonb(v) into strict before_version from public.akatsuki_contract_versions v
    where service_key='closure-service' and contract_key='precision' and version='1.0.0';
  select jsonb_agg(to_jsonb(e) order by e.revision) into before_events
    from public.akatsuki_contract_version_events e;
  if before_version->>'specification_sha256' is distinct from digest then raise exception 'Publication digest mismatch'; end if;

  begin
    perform public.akatsuki_contract_request_change('submit',request_id_a,null,payload||jsonb_build_object('purpose',padding));
    raise exception 'Whitespace-only purpose accepted';
  exception when invalid_parameter_value then null; end;
  if exists(select 1 from public.akatsuki_contract_requests) or exists(select 1 from public.akatsuki_contract_request_events)
  then raise exception 'Invalid purpose produced records'; end if;
  r:=public.akatsuki_contract_request_change('submit',request_id_a,null,payload||jsonb_build_object('purpose',padding||'学習'||padding));
  if r->>'status'<>'requested' or (r->>'revision')::int<>0 then raise exception 'Closure submission failed'; end if;
  perform public.akatsuki_contract_request_change('review',request_id_a,0,jsonb_build_object('note',padding||'Reviewed 日本語'||padding));
  select to_jsonb(q) into strict before_request from public.akatsuki_contract_requests q where request_id=request_id_a;
  begin
    perform public.akatsuki_contract_request_change('approve',request_id_a,1,jsonb_build_object('note',padding));
    raise exception 'Whitespace-only approval accepted';
  exception when invalid_parameter_value then null; end;
  if before_request is distinct from (select to_jsonb(q) from public.akatsuki_contract_requests q where request_id=request_id_a)
    or (select count(*) from public.akatsuki_contract_request_events)<>2
  then raise exception 'Invalid approval mutated request or journal'; end if;
  r:=public.akatsuki_contract_request_change('approve',request_id_a,1,jsonb_build_object('note',padding||'Registry only मराठी'||padding));
  if r->>'status'<>'approved' or (r->>'revision')::int<>2 then raise exception 'Closure approval failed'; end if;
  begin
    perform public.akatsuki_contract_request_change('approve',request_id_a,1,jsonb_build_object('note','Retry'));
    raise exception 'Already applied decision repeated';
  exception when serialization_failure then null; end;
  if not exists(select 1 from public.akatsuki_contract_requests where request_id=request_id_a
    and purpose='学習' and review_note='Reviewed 日本語' and decision_note='Registry only मराठी'
    and status='approved' and revision=2 and reviewed_by=auth.uid() and decided_by=auth.uid())
    or (select count(*) from public.akatsuki_contract_request_events)<>3
  then raise exception 'Normalized decision or atomic history incomplete'; end if;
  if before_version is distinct from (select to_jsonb(v) from public.akatsuki_contract_versions v
    where service_key='closure-service' and contract_key='precision' and version='1.0.0')
    or before_events is distinct from (select jsonb_agg(to_jsonb(e) order by e.revision) from public.akatsuki_contract_version_events e)
    or not exists(select 1 from public.akatsuki_contract_version_text where service_key='closure-service'
      and contract_key='precision' and version='1.0.0' and lifecycle='published' and revision=2
      and specification_text=spec_text and specification_sha256=digest)
  then raise exception 'Access decision changed exact version or lifecycle journal'; end if;
  raise notice 'PASS Review 2 closure: precise publication, invalid request atomicity, normalized decision, retry denial, unchanged specification/digest/version journal';
end $$;
reset role;
rollback;
