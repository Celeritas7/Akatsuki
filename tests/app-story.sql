-- R089 app stories · rollback-only. Run after sql/akatsuki_app_story_R089.sql. Nothing is kept.
begin;
do $$
declare u uuid; p record; ok boolean; v1 text := E'  First line.\n\nIt''s "mine" — 100%.  '; n integer; stmt text;
begin
  select id into u from auth.users limit 1;
  perform set_config('request.jwt.claim.sub', u::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  select * into p from akatsuki_story_preview('r089-test', v1);
  if p.next_version <> 1 or p.current_body is not null or p.result <> v1 then raise exception 'Preview v1'; end if;
  if exists (select 1 from akatsuki_app_story where app_key = 'r089-test') then raise exception 'Preview wrote'; end if;
  if akatsuki_story_add('r089-test', v1, 1, v1) <> 1 then raise exception 'Save v1'; end if;
  select * into p from akatsuki_story_preview('r089-test', 'More');
  if p.next_version <> 2 or left(p.result, length(v1)) <> v1 or right(p.result, 4) <> 'More' then raise exception 'Preview v2'; end if;
  begin perform akatsuki_story_add('r089-test', 'More', 2, 'something else'); ok := true; exception when serialization_failure then ok := false; end;
  if ok then raise exception 'Saved text that was not previewed'; end if;
  perform akatsuki_story_add('r089-test', 'More', 2, p.result);
  begin perform akatsuki_story_add('r089-test', 'More', 2, p.result); ok := true; exception when serialization_failure then ok := false; end;
  if ok then raise exception 'Saved twice'; end if;
  if (select body from akatsuki_app_story where app_key = 'r089-test' and version = 1) <> v1 then raise exception 'v1 changed'; end if;
  if (select version from akatsuki_app_story_current where app_key = 'r089-test') <> 2 then raise exception 'Current'; end if;
  -- Permanent even for the table's owner.
  foreach stmt in array array['update akatsuki_app_story set added = ''x''', 'delete from akatsuki_app_story', 'truncate akatsuki_app_story'] loop
    begin execute stmt; ok := true; exception when insufficient_privilege then ok := false; end;
    if ok then raise exception 'Allowed: %', stmt; end if;
  end loop;
  -- The owner's app session cannot write directly; another account sees nothing.
  set local role authenticated;
  foreach stmt in array array['update akatsuki_app_story set added = ''x''', 'delete from akatsuki_app_story', format('insert into akatsuki_app_story(user_id,app_key,version,added,body) values (%L,''x'',1,''x'',''x'')', u)] loop
    begin execute stmt; ok := true; exception when insufficient_privilege then ok := false; end;
    if ok then raise exception 'App session allowed: %', stmt; end if;
  end loop;
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000ff', true);
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000ff","role":"authenticated"}', true);
  select count(*) into n from akatsuki_app_story; if n <> 0 then raise exception 'Another account reads stories'; end if;
  select count(*) into n from akatsuki_app_story_current; if n <> 0 then raise exception 'Another account reads the current story'; end if;
  reset role;
  perform akatsuki_backup_run();
  if not exists (select 1 from akatsuki_backup where tbl = 'akatsuki_app_story' and rows::text like '%r089-test%') then raise exception 'Not in the nightly copy'; end if;
  raise notice 'PASS app stories';
end $$;
rollback;
