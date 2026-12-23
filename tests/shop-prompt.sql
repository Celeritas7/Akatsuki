-- R077 shop prompts · rollback-only regression test.  Run after sql/akatsuki_shop_prompt_R077.sql.
-- Nothing is kept: every visit, place, setting and prompt made here is rolled back at the end.
-- Test stays use their own devices, place ids and far-away coordinates, so the person's real stays
-- (if any are open while this runs) neither help nor block these checks.
begin;
do $$
declare
  u uuid; t0 timestamptz := now(); b uuid; n integer; bad_ok boolean;
  lat0 constant double precision := -45.0; lng0 constant double precision := 170.0;   -- open ocean, far from any real place
  dev_a constant text := 'r077-test-a'; dev_b constant text := 'r077-test-b'; dev_c constant text := 'r077-test-c';
  qs text; qe text;
begin
  select user_id into u from akatsuki_stop_settings limit 1;
  if u is null then select user_id into u from akatsuki_broadcasts limit 1; end if;
  if u is null then raise exception 'Existing owner required'; end if;
  perform set_config('request.jwt.claim.sub', u::text, true);

  -- Known settings for the test: on, 5 minutes, no quiet hours, default classes.
  perform akatsuki_shop_prompt_settings_set(true, 5, null, null, array['home','office','transit'], 'Asia/Tokyo');
  insert into akatsuki_places (user_id, id, label, class, lat, lng, radius_m, added_by) values
    (u, 'r077-test-home', 'R077 test home', 'home', lat0 + 1, lng0, 80, 'test'),
    (u, 'r077-test-office', 'R077 test office', 'office', lat0 + 2, lng0, 80, 'test'),
    (u, 'r077-test-station', 'R077 test station', 'transit', lat0 + 3, lng0, 80, 'test'),
    (u, 'r077-test-shop', 'R077 test shop', 'out', lat0, lng0, 80, 'test');

  -- ── 1 · fires at 5 minutes, not at 4 ────────────────────────────────────
  insert into akatsuki_visits (user_id, device, since, last_seen_at, lat, lng, place_id, source_app)
  values (u, dev_a, t0 - interval '4 minutes', t0 - interval '4 minutes', lat0, lng0, 'r077-test-shop', 'test');
  perform akatsuki_shop_prompt_sweep(t0);
  if exists (select 1 from akatsuki_broadcasts where user_id = u and stay_device = dev_a) then raise exception 'Fired at 4 minutes'; end if;
  perform akatsuki_shop_prompt_sweep(t0 + interval '1 minute');            -- no new fix arrived: the clock alone decides
  select id into b from akatsuki_broadcasts where user_id = u and stay_device = dev_a and category = 'cost.shop_prompt';
  if b is null then raise exception 'Did not fire at 5 minutes'; end if;
  if not exists (select 1 from akatsuki_broadcasts where id = b and state = 'scheduled' and title = 'Shopped here? Add it to Cost'
                   and body = 'R077 test shop' and created_by = 'akatsuki'
                   and expires_at = t0 + interval '1 minute' + interval '3 hours'
                   and link_url = akatsuki_cost_app_url() || '?ak=shop_prompt&device=r077-test-a&since='
                                  || akatsuki_shop_prompt_enc(to_char((t0 - interval '4 minutes') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))) then
    raise exception 'Prompt row shape';
  end if;
  raise notice 'PASS fires at 5 minutes, not at 4';

  -- once per stay: later sweeps add nothing
  perform akatsuki_shop_prompt_sweep(t0 + interval '2 minutes');
  perform akatsuki_shop_prompt_sweep(t0 + interval '30 minutes');
  if (select count(*) from akatsuki_broadcasts where user_id = u and stay_device = dev_a) <> 1 then raise exception 'Fired twice for one stay'; end if;
  raise notice 'PASS once per stay';

  -- push only: not in the overlay feed, not in the reminder lists
  if exists (select 1 from jsonb_array_elements(akatsuki_broadcast_feed()) e where (e->>'id')::uuid = b) then raise exception 'Shop prompt in overlay feed'; end if;
  if exists (select 1 from akatsuki_task_status where occurrence_id = b) then raise exception 'Shop prompt in reminder lists'; end if;
  if (select count(*) from akatsuki_task_status where user_id = u and task_type = 'cost.shop_prompt') <> 0 then raise exception 'Shop task listed'; end if;
  raise notice 'PASS push only (no overlay, no reminder list)';

  -- ── 2 · never for home / office / transit; a stay with no saved place does prompt ──
  insert into akatsuki_visits (user_id, device, since, last_seen_at, lat, lng, place_id, source_app) values
    (u, 'r077-test-home', t0 - interval '10 minutes', t0, lat0 + 1, lng0, 'r077-test-home', 'test'),
    (u, 'r077-test-office', t0 - interval '10 minutes', t0, lat0 + 2, lng0, 'r077-test-office', 'test'),
    (u, 'r077-test-station', t0 - interval '10 minutes', t0, lat0 + 3, lng0, 'r077-test-station', 'test'),
    (u, 'r077-test-noplace', t0 - interval '10 minutes', t0, lat0 + 4, lng0, null, 'test');
  perform akatsuki_shop_prompt_sweep(t0);
  if exists (select 1 from akatsuki_broadcasts where user_id = u and stay_device in ('r077-test-home','r077-test-office','r077-test-station')) then
    raise exception 'Fired at home, office or transit'; end if;
  if not exists (select 1 from akatsuki_broadcasts where user_id = u and stay_device = 'r077-test-noplace' and body = 'You''ve been here 5 minutes') then
    raise exception 'Unnamed stay did not prompt'; end if;
  raise notice 'PASS not for home/office/transit; unnamed stays prompt';

  -- ── 3 · not for a stay that began more than 2 hours ago (backlog flush) ──
  insert into akatsuki_visits (user_id, device, since, last_seen_at, lat, lng, place_id, source_app)
  values (u, 'r077-test-old', t0 - interval '2 hours 1 minute', t0, lat0 + 5, lng0, null, 'test');
  perform akatsuki_shop_prompt_sweep(t0);
  if akatsuki_shop_prompt_fire(u, 'r077-test-old', t0 - interval '2 hours 1 minute', t0) is not null
     or exists (select 1 from akatsuki_broadcasts where user_id = u and stay_device = 'r077-test-old') then raise exception 'Fired for an old stay'; end if;
  -- and not for a closed stay
  insert into akatsuki_visits (user_id, device, since, until, last_seen_at, lat, lng, place_id, source_app, end_reason)
  values (u, 'r077-test-closed', t0 - interval '20 minutes', t0 - interval '1 minute', t0 - interval '1 minute', lat0 + 6, lng0, null, 'test', 'left');
  perform akatsuki_shop_prompt_sweep(t0);
  if exists (select 1 from akatsuki_broadcasts where user_id = u and stay_device = 'r077-test-closed') then raise exception 'Fired for a closed stay'; end if;
  raise notice 'PASS not for a stay older than 2 hours, nor a closed one';

  -- ── 4 · two devices on one stay fire once ───────────────────────────────
  insert into akatsuki_visits (user_id, device, since, last_seen_at, lat, lng, place_id, source_app) values
    (u, dev_b, t0 - interval '7 minutes', t0, lat0 + 0.0003, lng0, null, 'test'),       -- ~33 m from dev_a, no place
    (u, dev_c, t0 - interval '6 minutes', t0, lat0, lng0, 'r077-test-shop', 'test');     -- same place as dev_a
  perform akatsuki_shop_prompt_sweep(t0 + interval '1 minute');
  if (select count(*) from akatsuki_broadcasts where user_id = u and stay_device in (dev_a, dev_b, dev_c)) <> 1 then
    raise exception 'Two devices on one stay fired more than once'; end if;
  raise notice 'PASS once for two devices';

  -- ── 5 · not in quiet hours (window around now, local time; also overnight form) ──
  qs := to_char((t0 - interval '1 hour') at time zone 'Asia/Tokyo', 'HH24:MI');
  qe := to_char((t0 + interval '1 hour') at time zone 'Asia/Tokyo', 'HH24:MI');
  perform akatsuki_shop_prompt_settings_set(true, 5, qs, qe, array['home','office','transit'], 'Asia/Tokyo');
  insert into akatsuki_visits (user_id, device, since, last_seen_at, lat, lng, place_id, source_app)
  values (u, 'r077-test-quiet', t0 - interval '10 minutes', t0, lat0 + 7, lng0, null, 'test');
  perform akatsuki_shop_prompt_sweep(t0);
  if exists (select 1 from akatsuki_broadcasts where user_id = u and stay_device = 'r077-test-quiet') then raise exception 'Fired in quiet hours'; end if;
  if not akatsuki_shop_prompt_quiet('22:00', '07:00', 'Asia/Tokyo', '2026-12-23 23:30+09')
     or not akatsuki_shop_prompt_quiet('22:00', '07:00', 'Asia/Tokyo', '2026-12-24 06:59+09')
     or akatsuki_shop_prompt_quiet('22:00', '07:00', 'Asia/Tokyo', '2026-12-24 07:00+09') then raise exception 'Overnight quiet hours'; end if;
  perform akatsuki_shop_prompt_settings_set(true, 5, null, null, array['home','office','transit'], 'Asia/Tokyo');
  perform akatsuki_shop_prompt_sweep(t0);                                    -- quiet over: the same stay prompts now
  if not exists (select 1 from akatsuki_broadcasts where user_id = u and stay_device = 'r077-test-quiet') then raise exception 'Did not fire after quiet hours'; end if;
  -- switched off: nothing
  perform akatsuki_shop_prompt_settings_set(false, 5, null, null, array['home','office','transit'], 'Asia/Tokyo');
  insert into akatsuki_visits (user_id, device, since, last_seen_at, lat, lng, place_id, source_app)
  values (u, 'r077-test-off', t0 - interval '10 minutes', t0, lat0 + 8, lng0, null, 'test');
  perform akatsuki_shop_prompt_sweep(t0);
  if exists (select 1 from akatsuki_broadcasts where user_id = u and stay_device = 'r077-test-off') then raise exception 'Fired while off'; end if;
  perform akatsuki_shop_prompt_settings_set(true, 5, null, null, array['home','office','transit'], 'Asia/Tokyo');
  raise notice 'PASS not in quiet hours, not while off';

  -- ── 6 · an error never blocks the visit write, nor the other stays ───────
  alter table akatsuki_broadcasts add constraint r077_test_fail check (stay_device is distinct from 'r077-test-fail') not valid;
  insert into akatsuki_visits (user_id, device, since, last_seen_at, lat, lng, place_id, source_app) values
    (u, 'r077-test-fail', t0 - interval '10 minutes', t0 - interval '10 minutes', lat0 + 9, lng0, null, 'test'),
    (u, 'r077-test-next', t0 - interval '9 minutes', t0, lat0 + 10, lng0, null, 'test');
  n := akatsuki_shop_prompt_sweep(t0);                                      -- must not raise
  if exists (select 1 from akatsuki_broadcasts where stay_device = 'r077-test-fail') then raise exception 'Failing prompt was saved'; end if;
  if not exists (select 1 from akatsuki_broadcasts where user_id = u and stay_device = 'r077-test-next') then raise exception 'One failure stopped the other stays'; end if;
  -- visit writes on the failing stay still go through (fix seen, then close), with the sweep broken for it
  update akatsuki_visits set last_seen_at = t0 + interval '1 minute' where user_id = u and device = 'r077-test-fail';
  perform akatsuki_shop_prompt_sweep(t0 + interval '1 minute');
  update akatsuki_visits set until = t0 + interval '1 minute', end_reason = 'left' where user_id = u and device = 'r077-test-fail';
  if not exists (select 1 from akatsuki_visits where user_id = u and device = 'r077-test-fail' and until = t0 + interval '1 minute') then
    raise exception 'Visit write was blocked'; end if;
  alter table akatsuki_broadcasts drop constraint r077_test_fail;
  raise notice 'PASS an error does not block the visit write';

  -- ── 7 · expiry after 3 hours; the link column only takes the Cost address ──
  perform akatsuki_shop_prompt_sweep(t0 + interval '3 hours');
  if (select state from akatsuki_broadcasts where id = b) <> 'scheduled' then raise exception 'Expired early'; end if;
  perform akatsuki_shop_prompt_sweep(t0 + interval '3 hours 1 minute');
  if (select state from akatsuki_broadcasts where id = b) <> 'cancelled' then raise exception 'Did not expire after 3 hours'; end if;
  begin
    update akatsuki_broadcasts set link_url = 'https://example.com/?ak=shop_prompt&device=x&since=2026-12-23T05%3A12%3A00.000000Z' where id = b;
    bad_ok := true;
  exception when check_violation then bad_ok := false; end;
  if bad_ok then raise exception 'Link allow-list accepted another address'; end if;
  begin
    update akatsuki_broadcasts set link_url = akatsuki_cost_app_url() || '?ak=shop_prompt&device=x&since=now"><script>' where id = b;
    bad_ok := true;
  exception when check_violation then bad_ok := false; end;
  if bad_ok then raise exception 'Link allow-list accepted free text'; end if;
  begin
    insert into akatsuki_broadcasts (user_id, title, due_at, link_url) values (u, 'x', t0, akatsuki_shop_prompt_link('x', t0));
    bad_ok := true;
  exception when check_violation then bad_ok := false; end;
  if bad_ok then raise exception 'A normal broadcast took a link'; end if;
  raise notice 'PASS expires after 3 hours; link allow-list';

  -- ── 8 · settings RPC refuses bad input ──────────────────────────────────
  begin perform akatsuki_shop_prompt_settings_set(true, 0, null, null, '{}', null); bad_ok := true;
  exception when sqlstate '22023' then bad_ok := false; end;
  if bad_ok then raise exception 'Accepted 0 minutes'; end if;
  begin perform akatsuki_shop_prompt_settings_set(true, 5, '22:00', null, '{}', null); bad_ok := true;
  exception when sqlstate '22023' then bad_ok := false; end;
  if bad_ok then raise exception 'Accepted half quiet hours'; end if;
  begin perform akatsuki_shop_prompt_settings_set(true, 5, null, null, array['shop'], null); bad_ok := true;
  exception when sqlstate '22023' then bad_ok := false; end;
  if bad_ok then raise exception 'Accepted an unknown place class'; end if;
  perform set_config('request.jwt.claim.sub', '', true);
  begin perform akatsuki_shop_prompt_settings_set(true, 5, null, null, '{}', null); bad_ok := true;
  exception when sqlstate '42501' then bad_ok := false; end;
  if bad_ok then raise exception 'Accepted a signed-out save'; end if;
  raise notice 'PASS settings validation';
end $$;
rollback;
