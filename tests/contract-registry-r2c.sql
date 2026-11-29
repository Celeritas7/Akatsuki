-- Disposable PostgreSQL only. R2C whitespace and history acceptance.
begin;
do $$
begin
  if (select count(*) from r2c_fixture.legacy_requests)<>2
    or (select count(*) from r2c_fixture.legacy_events)<>5
    or exists(select * from r2c_fixture.legacy_requests except
      select * from public.akatsuki_contract_requests where user_id='44444444-4444-4444-8444-444444444444')
    or exists(select * from public.akatsuki_contract_requests where user_id='44444444-4444-4444-8444-444444444444'
      except select * from r2c_fixture.legacy_requests)
    or exists(select * from r2c_fixture.legacy_events except
      select * from public.akatsuki_contract_request_events where user_id='44444444-4444-4444-8444-444444444444')
    or exists(select * from public.akatsuki_contract_request_events where user_id='44444444-4444-4444-8444-444444444444'
      except select * from r2c_fixture.legacy_events)
  then raise exception 'R2C migration rewrote legacy history'; end if;
  raise notice 'PASS R2C migration preserves all pre-existing request and journal fields';
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.akatsuki_contract_register('app','{"app_key":"r2c-app","name":"Validation app"}');
select public.akatsuki_contract_register('service','{"service_key":"r2c-service","name":"Validation service"}');
select public.akatsuki_contract_version_change_text('create','r2c-service','scope','1.0.0',null,'{}');
select public.akatsuki_contract_version_change_text('review','r2c-service','scope','1.0.0',0,'{}');
select public.akatsuki_contract_version_change_text('publish','r2c-service','scope','1.0.0',1,'{}');
do $$
declare
  request_id_a uuid:='aaaaaaaa-2222-4222-8222-222222222222';
  request_id_b uuid:='bbbbbbbb-2222-4222-8222-222222222222';
  payload jsonb:='{"app_key":"r2c-app","service_key":"r2c-service","contract_key":"scope","version":"1.0.0","requested_scopes":["content.read"]}';
  -- Every ECMAScript trim code point individually, plus a mixed sequence.
  spaces text[];
  pad text;
  invalid text;
  action_name text;
  r jsonb;
  before_row jsonb;
  before_events bigint;
  accepted_purpose text:=U&'\65E5\672C\8A9E'||E'\t internal\n'||U&'\092E\0930\093E\0920\0940';
  accepted_review text:=repeat(U&'\+01F600',1000);
  accepted_decision text:=U&'\78BA\8A8D'||E'\n'||U&'\09AC\09BE\0982\09B2\09BE';
begin
  select array_agg(chr(cp) order by ord), string_agg(chr(cp),'' order by ord)
    into spaces,pad
    from unnest(array[9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279])
      with ordinality as w(cp,ord);
  spaces:=spaces||array['',pad,repeat(U&'\+01F600',1001)];
  foreach invalid in array spaces loop
    begin
      perform public.akatsuki_contract_request_change('submit',request_id_a,null,payload||jsonb_build_object('purpose',invalid));
      raise exception 'Invalid purpose accepted';
    exception when invalid_parameter_value then null; end;
  end loop;
  if exists(select 1 from public.akatsuki_contract_requests) or exists(select 1 from public.akatsuki_contract_request_events)
  then raise exception 'Invalid submission wrote request or journal'; end if;
  r:=public.akatsuki_contract_request_change('submit',request_id_a,null,
    payload||jsonb_build_object('purpose',pad||accepted_purpose||pad));
  if r->>'status'<>'requested' or (r->>'revision')::int<>0
    or not exists(select 1 from public.akatsuki_contract_requests where request_id=request_id_a and purpose=accepted_purpose)
  then raise exception 'Multilingual purpose did not normalize exactly'; end if;

  select to_jsonb(q) into before_row from public.akatsuki_contract_requests q where request_id=request_id_a;
  select count(*) into before_events from public.akatsuki_contract_request_events;
  foreach invalid in array spaces loop
    begin
      perform public.akatsuki_contract_request_change('review',request_id_a,0,jsonb_build_object('note',invalid));
      raise exception 'Invalid review note accepted';
    exception when invalid_parameter_value then null; end;
  end loop;
  if before_row is distinct from (select to_jsonb(q) from public.akatsuki_contract_requests q where request_id=request_id_a)
    or before_events<>(select count(*) from public.akatsuki_contract_request_events)
  then raise exception 'Invalid review mutated request or journal'; end if;
  r:=public.akatsuki_contract_request_change('review',request_id_a,0,jsonb_build_object('note',pad||accepted_review||pad));
  if r->>'status'<>'reviewed' or (r->>'revision')::int<>1
    or not exists(select 1 from public.akatsuki_contract_requests where request_id=request_id_a and review_note=accepted_review and reviewed_by=auth.uid())
  then raise exception '1000 supplementary Unicode characters rejected or truncated'; end if;
  select to_jsonb(q) into before_row from public.akatsuki_contract_requests q where request_id=request_id_a;
  select count(*) into before_events from public.akatsuki_contract_request_events;
  foreach action_name in array array['approve','reject'] loop
    foreach invalid in array spaces loop
      begin
        perform public.akatsuki_contract_request_change(action_name,request_id_a,1,jsonb_build_object('note',invalid));
        raise exception 'Invalid decision note accepted: %',action_name;
      exception when invalid_parameter_value then null; end;
    end loop;
  end loop;
  if before_row is distinct from (select to_jsonb(q) from public.akatsuki_contract_requests q where request_id=request_id_a)
    or before_events<>(select count(*) from public.akatsuki_contract_request_events)
  then raise exception 'Invalid decision mutated request or journal'; end if;
  r:=public.akatsuki_contract_request_change('approve',request_id_a,1,jsonb_build_object('note',pad||accepted_decision||pad));
  if r->>'status'<>'approved' or (r->>'revision')::int<>2
    or not exists(select 1 from public.akatsuki_contract_requests where request_id=request_id_a and decision_note=accepted_decision and decided_by=auth.uid())
  then raise exception 'Valid approval note did not normalize'; end if;

  perform public.akatsuki_contract_request_change('submit',request_id_b,null,payload||jsonb_build_object('purpose',accepted_review));
  perform public.akatsuki_contract_request_change('review',request_id_b,0,jsonb_build_object('note',pad||accepted_purpose||pad));
  r:=public.akatsuki_contract_request_change('reject',request_id_b,1,jsonb_build_object('note',pad||accepted_review||pad));
  if r->>'status'<>'rejected' or (r->>'revision')::int<>2
    or not exists(select 1 from public.akatsuki_contract_requests where request_id=request_id_b and decision_note=accepted_review)
    or (select count(*) from public.akatsuki_contract_request_events)<>6
  then raise exception 'Valid rejection or journal failed'; end if;
  raise notice 'PASS R2C all 25 trim characters, mixed whitespace, 1000/1001 Unicode boundaries, multilingual text and atomic rejection';
end $$;
select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',true);
do $$
declare
  pending_id uuid:='44444444-2222-4222-8222-222222222222';
  old_row jsonb;
begin
  select to_jsonb(q) into old_row from public.akatsuki_contract_requests q where request_id=pending_id;
  if old_row->>'purpose'<>E'\t\n' or old_row->>'review_note'<>E'\n\t' then raise exception 'Legacy fixture invalid'; end if;
  begin
    perform public.akatsuki_contract_request_change('reject',pending_id,1,jsonb_build_object('note',E'\t\n'));
    raise exception 'Legacy transition accepted new invalid note';
  exception when invalid_parameter_value then null; end;
  if old_row is distinct from (select to_jsonb(q) from public.akatsuki_contract_requests q where request_id=pending_id)
  then raise exception 'Legacy row modified by invalid decision'; end if;
  perform public.akatsuki_contract_request_change('reject',pending_id,1,jsonb_build_object('note',U&'\3000' || 'Legacy request closed' || U&'\00A0'));
  if not exists(select 1 from public.akatsuki_contract_requests where request_id=pending_id and status='rejected'
    and purpose=E'\t\n' and review_note=E'\n\t' and decision_note='Legacy request closed' and revision=2)
  then raise exception 'Legacy request could not close without historical rewrite'; end if;
end $$;
reset role;
do $$
begin
  if exists(select * from r2c_fixture.legacy_requests where status='approved' except
    select * from public.akatsuki_contract_requests where user_id='44444444-4444-4444-8444-444444444444' and status='approved')
    or exists(select * from r2c_fixture.legacy_events except
    select * from public.akatsuki_contract_request_events where user_id='44444444-4444-4444-8444-444444444444')
  then raise exception 'Legacy terminal decision or journal changed'; end if;
  raise notice 'PASS R2C legacy pending request can close with valid new note; prior fields and terminal history preserved';
end $$;
rollback;
