-- R086 speech meter.  Run by tests/speech-sql.sh on a disposable database, after the migration was applied twice.
create function pg_temp.ok(c boolean, m text) returns void language plpgsql as $$ begin if c is not true then raise exception 'FAIL %', m; end if; raise notice 'PASS %', m; end $$;
create function pg_temp.fresh() returns void language sql as $$ delete from akatsuki_speech_usage; delete from akatsuki_speech_notices; delete from akatsuki_broadcasts; $$;
\set o '''00000000-0000-4000-8000-000000000001'''
\set p2 '''00000000-0000-4000-8000-000000000002'''

select pg_temp.ok((select jsonb_object_agg(scope || ':' || case when key = '*' then '*' else 'owner' end || ':' || meter, cap) from akatsuki_speech_limits)
  = '{"total:*:tts":450000,"total:*:stt":16200,"app:*:tts":150000,"app:*:stt":7200,"person:owner:tts":450000,"person:owner:stt":16200,"person:*:tts":50000,"person:*:stt":1800}', 'the approved monthly caps are seeded');

-- take / settle / refund
select akatsuki_speech_take(:o, 'kg-chart', 'kg:a', 'tts', 1000, 'token:t') as t \gset
select pg_temp.ok((:'t'::jsonb->>'ok')::boolean, 'a request with room is accepted');
select pg_temp.ok((akatsuki_speech_status(:o, 'kg-chart', 'kg:a')#>>'{tts,app,used}')::int = 1000, 'counted while its outcome is unknown');
select pg_temp.ok((akatsuki_speech_settle((:'t'::jsonb->>'id')::uuid, false, 'azure 429')#>>'{app,used}')::int = 0, 'a clear Azure refusal is given back');
select pg_temp.ok((akatsuki_speech_settle((:'t'::jsonb->>'id')::uuid, true, 'x')#>>'{app,used}')::int = 0 and (select state from akatsuki_speech_usage) = 'released', 'a settled row cannot be changed again');

-- each cap on its own, and the two meters apart
select akatsuki_speech_take(:o, 'kg-chart', 'kg:a', 'tts', 50000, 'token:t') as t \gset
select pg_temp.ok((:'t'::jsonb->>'ok')::boolean, 'a request may use the last unit');
select akatsuki_speech_take(:o, 'kg-chart', 'kg:a', 'tts', 1, 'token:t') as t \gset
select pg_temp.ok(:'t'::jsonb->>'blocked_by' = 'person' and :'t'::jsonb->>'code' = 'AK210' and :'t'::jsonb#>>'{status,state}' = 'blocked', 'person cap: one more is refused');
select pg_temp.ok((akatsuki_speech_take(:o, 'kg-chart', 'kg:a', 'stt', 5, 'token:t')->>'ok')::boolean, 'speech to text still works when text to speech is blocked');
select akatsuki_speech_take(:o, 'kg-chart', 'kg:b', 'tts', 50000, 't'), akatsuki_speech_take(:o, 'kg-chart', 'kg:c', 'tts', 50000, 't') \gset x
select akatsuki_speech_take(:o, 'kg-chart', 'kg:d', 'tts', 1, 't') as t \gset
select pg_temp.ok(:'t'::jsonb->>'blocked_by' = 'app', 'app cap: refused for a new person too');
select pg_temp.ok((akatsuki_speech_take(:o, 'catalyst', :o, 'tts', 150000, 't')->>'ok')::boolean, 'another app still has room');
select pg_temp.ok(not exists (select 1 from akatsuki_broadcasts), 'no message below 80 %');
select pg_temp.ok((akatsuki_speech_take(:o, 'commonplace', :o, 'tts', 60000, 't')->>'ok')::boolean and (akatsuki_speech_take(:o, 'commonplace', :o, 'tts', 1, 't')->>'ok')::boolean, 'requests above 80 % still pass');
select pg_temp.ok((select count(*) = 1 and min(title) = 'Text to speech: 80% used' from akatsuki_broadcasts), '80 % of the shared cap: one message only');
select pg_temp.ok((akatsuki_speech_take(:o, 'commonplace', :o, 'tts', 89999, 't')->>'ok')::boolean, 'the shared cap can be filled exactly');
select akatsuki_speech_take(:o, 'speaklear', :p2, 'tts', 1, 't') as t \gset
select pg_temp.ok(:'t'::jsonb->>'blocked_by' = 'total', 'shared cap: refused for every app');
select akatsuki_speech_take(:o, 'speaklear', :p2, 'tts', 1, 't') \gset x
select pg_temp.ok((select count(*) = 2 and max(body) filter (where title like '%limit reached') like '450,000 of 450,000 characters used this month. Requests that don''t fit are refused until 1 %(UTC).' from akatsuki_broadcasts), '100 %: one more message only');
select pg_temp.ok((select sum(units) from akatsuki_speech_usage where meter = 'tts' and state <> 'released') = 450000, 'the total never passes the cap');

-- a new month starts at zero
update akatsuki_speech_usage set month = (month - interval '1 month')::date;
select pg_temp.ok((akatsuki_speech_status(:o, 'kg-chart', 'kg:a')#>>'{tts,remaining}')::int = 50000, 'last month does not count');

-- a failing broadcast never blocks speech
select pg_temp.fresh();
alter table akatsuki_broadcasts rename to akatsuki_broadcasts_off;
select pg_temp.ok((akatsuki_speech_take(:o, 'catalyst', :o, 'stt', 7200, 't')->>'ok')::boolean and (akatsuki_speech_take(:o, 'commonplace', :o, 'stt', 7200, 't')->>'ok')::boolean, 'a failed message does not stop the request');
alter table akatsuki_broadcasts_off rename to akatsuki_broadcasts;

-- refusals that never reach the meter
select pg_temp.ok(akatsuki_speech_take(:o, 'nope', :o, 'tts', 1, 't')->>'reason' = 'unknown_app', 'an app that is not listed is refused');
select pg_temp.ok(akatsuki_speech_take(:p2, 'catalyst', :o, 'tts', 1, 't')->>'reason' = 'not_set_up', 'no caps = no use');
do $$ begin perform akatsuki_speech_take('00000000-0000-4000-8000-000000000001', 'catalyst', 'x', 'tts', -5, 't'); raise exception 'FAIL'; exception when sqlstate 'AK102' then raise notice 'PASS negative units are refused'; end $$;

-- callers: people and tokens
select akatsuki_speech_token_create('kg-chart', 'kg-pronounce', 'kg') as kg, akatsuki_speech_token_create('catalyst', 'script') as cat \gset
select pg_temp.ok(akatsuki_speech_caller(null, :'kg', null, 'u1') @> '{"ok":true,"app":"kg-chart","person":"kg:u1","via":"token:kg-pronounce"}', 'a server token counts per named person');
select pg_temp.ok(akatsuki_speech_caller(null, :'kg', null, null)->>'reason' = 'person_required', 'and must name one');
select pg_temp.ok(akatsuki_speech_caller(null, :'cat', 'catalyst', null)->>'person' = :o, 'a script token counts for the owner');
select pg_temp.ok(akatsuki_speech_caller(null, :'cat', 'kg-chart', null)->>'reason' = 'wrong_app', 'a token cannot name another app');
select pg_temp.ok(akatsuki_speech_caller(null, 'aks_wrong', null, null)->>'reason' = 'bad_token', 'an unknown token is refused');
select pg_temp.ok(not exists (select 1 from akatsuki_speech_tokens t where t::text like '%' || :'kg' || '%'), 'the token itself is not stored');
update akatsuki_speech_tokens set revoked_at = now() where label = 'script';
select pg_temp.ok(akatsuki_speech_caller(null, :'cat', null, null)->>'reason' = 'bad_token', 'a revoked token is refused');
select pg_temp.ok(akatsuki_speech_caller(:o, null, 'speaklear', null) @> '{"ok":true,"via":"user"}', 'the owner is approved');
select pg_temp.ok(akatsuki_speech_caller(:p2, null, 'speaklear', null)->>'reason' = 'not_approved', 'another valid login is not');
insert into akatsuki_speech_people (person, user_id) values (:p2, :o);
select pg_temp.ok(akatsuki_speech_caller(:p2, null, 'speaklear', null)->>'person' = :p2, 'until the owner approves it');
update akatsuki_speech_apps set enabled = false where app = 'speaklear';
select pg_temp.ok(akatsuki_speech_caller(:o, null, 'speaklear', null)->>'reason' = 'unknown_app', 'an app can be switched off');

-- the clip queue
select pg_temp.fresh();
insert into akatsuki_requests (user_id, from_app, kind, payload) values (:o, 'scriptura', 'audio.wanted', '{"lang":"korean","voice":"ko-KR-SunHiNeural","items":[{"key":"a","text":"가"}]}');
select pg_temp.ok((select count(*) from akatsuki_audio_claim(5)) = 1, 'the real queue hands out the clip');
select pg_temp.ok((akatsuki_speech_take_clip('korean', 'a', 40)->>'ok')::boolean, 'the clip has room');
select pg_temp.ok(exists (select 1 from akatsuki_speech_usage where app = 'scriptura' and via = 'queue' and units = 40), 'a clip is logged for the app that asked');
select akatsuki_audio_wait('korean', 'a', 'waiting') \gset x
select pg_temp.ok((select status = 'wanted' and attempts = 0 from akatsuki_audio), 'a waiting clip keeps its 3 attempts');
select pg_temp.ok(akatsuki_speech_queue_open(), 'the queue runs while there is room');
update akatsuki_speech_limits set cap = 40 where scope = 'app' and key = '*' and meter = 'tts';
select pg_temp.ok(not akatsuki_speech_queue_open(), 'and pauses when there is none');
update akatsuki_speech_limits set cap = 150000 where scope = 'app' and key = '*' and meter = 'tts';

-- RLS and grants, as the roles a page really has
set request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
set role authenticated;
select pg_temp.ok((select count(*) from akatsuki_speech_usage) = 1 and (select used = 40 and cap = 450000 and free = 500000 from akatsuki_speech_this_month where scope = 'total' and meter = 'tts')
  and (select count(*) = 10 and sum(used) = 40 and max(cap) = 150000 and min(cap) = 7200 from akatsuki_speech_this_month where scope = 'app'), 'the owner reads the log and the Hub figures');
do $$
declare s text;
begin
  foreach s in array array['insert into akatsuki_speech_people (person, user_id) values (auth.uid(), auth.uid())', 'update akatsuki_speech_limits set cap = 9', 'delete from akatsuki_speech_usage',
    'select * from akatsuki_speech_tokens', 'select * from akatsuki_speech_notices', 'select akatsuki_speech_token_create(''kg-chart'',''x'')',
    'select akatsuki_speech_take(auth.uid(),''kg-chart'',''x'',''tts'',1,''x'')', 'select akatsuki_speech_settle(gen_random_uuid(),false)', 'select akatsuki_speech_caller(auth.uid(),null,''kg-chart'',null)',
    'select akatsuki_speech_status(auth.uid(),''kg-chart'',''x'')', 'select akatsuki_speech_meter(auth.uid(),''kg-chart'',''x'',''tts'')', 'select akatsuki_speech_cap(auth.uid(),''total'',''*'',''tts'')',
    'select akatsuki_speech_queue_open()', 'select akatsuki_speech_take_clip(''a'',''b'',1)', 'select akatsuki_audio_wait(''a'',''b'',''c'')', 'select akatsuki_speech_notice(auth.uid(),''tts'',true)'] loop
    begin execute s; raise exception 'FAIL a page could run: %', s; exception when insufficient_privilege then null; end;
  end loop;
  raise notice 'PASS a page can change nothing, not even the owner''s';
end $$;
set request.jwt.claim.sub = '00000000-0000-4000-8000-000000000003';
select pg_temp.ok((select count(*) from akatsuki_speech_usage) + (select count(*) from akatsuki_speech_limits) + (select count(*) from akatsuki_speech_apps) + (select count(*) from akatsuki_speech_people) = 0
  and not exists (select 1 from akatsuki_speech_this_month), 'another account sees nothing');
reset role; set role anon;
do $$ begin perform * from akatsuki_speech_this_month; raise exception 'FAIL'; exception when insufficient_privilege then raise notice 'PASS signed-out callers are refused'; end $$;
reset role; set role service_role;
do $$ begin perform akatsuki_speech_token_create('kg-chart', 'x'); raise exception 'FAIL'; exception when insufficient_privilege then raise notice 'PASS tokens can only be made in the SQL Editor'; end $$;
select pg_temp.ok((akatsuki_speech_caller('00000000-0000-4000-8000-000000000001', null, 'kg-chart', null)->>'ok')::boolean, 'the edge function role can use the meter');
reset role;
