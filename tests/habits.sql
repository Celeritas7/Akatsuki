-- R087 habit checklist · rollback-only. Run after sql/akatsuki_habits_R087.sql. Nothing is kept.
begin;
do $$
declare u uuid; n integer; ok boolean; r record;
begin
  select user_id into u from akatsuki_habits limit 1;
  if u is null then raise exception 'Existing owner required'; end if;
  perform set_config('request.jwt.claim.sub', u::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);

  n := akatsuki_habits_add('wf', array['r087 one', '  R087 One! ', '', 'r087 two'], 'daily', 'morning');
  if n <> 2 then raise exception 'Add: expected 2 new, got %', n; end if;
  if akatsuki_habits_add('astrocyte', array['r087 ONE'], 'daily', 'any') <> 0 then raise exception 'Duplicate added under another app'; end if;

  -- An app builds it: same line, now the app's, with your time of day.
  perform akatsuki_habit_put('wf', 'r087-app-1', 'R087 one', 'daily', 'any');
  select count(*) c, max(source_id) s, max(slot) sl, max(added_by) a into r from akatsuki_habit_checklist where user_id = u and akatsuki_habit_norm(title) = 'r087 one';
  if r.c <> 1 or r.s <> 'r087-app-1' or r.sl <> 'morning' or r.a <> 'app' then raise exception 'App did not take over the typed line: %', r; end if;
  perform akatsuki_habit_put('wf', 'r087-app-1', 'R087 one renamed');
  if not exists (select 1 from akatsuki_habit_checklist where user_id = u and title = 'R087 one renamed') then raise exception 'Rename lost'; end if;
  perform akatsuki_habit_edit('wf', 'r087-app-1', 'mine', 'weekly', 'evening', true);
  perform akatsuki_habit_put('wf', 'r087-app-1', 'R087 one renamed');
  if exists (select 1 from akatsuki_habit_checklist where user_id = u and source_id = 'r087-app-1') then raise exception 'An app undid Remove'; end if;

  -- Remove, then add again: one line.
  perform akatsuki_habit_edit('wf', source_id, title, cadence, slot, true) from akatsuki_habit_checklist where user_id = u and title = 'r087 two';
  if exists (select 1 from akatsuki_habit_checklist where user_id = u and title = 'r087 two') then raise exception 'Remove failed'; end if;
  if akatsuki_habits_add('wf', array['r087 two']) <> 1 or (select count(*) from akatsuki_habits where user_id = u and title = 'r087 two') <> 1 then raise exception 'Re-add made a copy'; end if;

  -- Astrocyte, read live.
  perform akatsuki_habits_add('astrocyte', array['r087 water'], 'daily', 'morning');
  insert into astrocyte_items (user_id, kind, id, data) values
    (u, 'habit', 'r087-a', '{"id":"r087-a","name":"R087 water","kind":"making"}'), (u, 'habit', 'r087-b', '{"id":"r087-b","name":"R087 scroll","kind":"breaking"}'),
    (u, 'habit', 'r087-c', '{"id":"r087-c","name":"New habit to build","kind":"making"}');
  select count(*) c, max(source_id) s, max(slot) sl into r from akatsuki_habit_checklist where user_id = u and akatsuki_habit_norm(title) = 'r087 water';
  if r.c <> 1 or r.s <> 'r087-a' or r.sl <> 'morning' then raise exception 'Astrocyte duplicate or lost slot: %', r; end if;
  if not (select breaking from akatsuki_habit_checklist where user_id = u and source_id = 'r087-b') then raise exception 'Breaking flag'; end if;
  if exists (select 1 from akatsuki_habit_checklist where user_id = u and source_id = 'r087-c') then raise exception 'Unnamed habit listed'; end if;
  perform akatsuki_habit_edit('astrocyte', 'r087-b', 'x', 'weekly', 'evening', false);
  if (select title || slot from akatsuki_habit_checklist where user_id = u and source_id = 'r087-b') <> 'R087 scrollevening' then raise exception 'Astrocyte slot'; end if;
  update astrocyte_items set deleted = true, data = null where user_id = u and id = 'r087-b';
  if exists (select 1 from akatsuki_habit_checklist where user_id = u and source_id = 'r087-b') then raise exception 'Deleted in Astrocyte but still listed'; end if;

  begin perform akatsuki_habits_add('wf', array['r087 bad'], 'hourly', 'any'); ok := true; exception when check_violation then ok := false; end;
  if ok then raise exception 'Bad cadence accepted'; end if;
  perform set_config('request.jwt.claim.sub', '', true); perform set_config('request.jwt.claims', '', true);
  begin perform akatsuki_habits_add('wf', array['r087 x']); ok := true; exception when insufficient_privilege then ok := false; end;
  if ok then raise exception 'Signed-out add accepted'; end if;

  -- Another account sees none of it.
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000ff', true);
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000ff","role":"authenticated"}', true);
  set local role authenticated;
  select count(*) into n from akatsuki_habit_checklist;
  if n <> 0 then raise exception 'Another account can read % habits', n; end if;
  begin insert into akatsuki_habits (user_id, app, source_id, title) values (u, 'wf', 'x', 'x'); ok := true; exception when insufficient_privilege then ok := false; end;
  if ok then raise exception 'Direct write accepted'; end if;
  reset role;
  raise notice 'PASS habit checklist';
end $$;
rollback;
