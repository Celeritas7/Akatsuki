-- ============================================================================
-- Akatsuki R086 · speech gateway: usage log, monthly caps, app tokens.
-- 2026-12-23.  Idempotent: safe to run again (caps you changed are kept).
--
-- NOT APPLIED BY THE PULL REQUEST.  Run it yourself: Supabase → SQL Editor → paste → Run.
-- Order: this file first, then deploy akatsuki-speech and akatsuki-tts.  See docs/speech-gateway.md.
--
--   App ──▶ edge function akatsuki-speech ──▶ akatsuki_speech_take()  (reserve, or refuse)
--                                         ──▶ Azure
--                                         ──▶ akatsuki_speech_settle() (keep, or give back)
--
--   · Two meters, never added together:  tts = billable characters · stt = audio seconds.
--   · Three caps on every call: everything together, that app, that person.  All must have room.
--   · The reservation is made BEFORE Azure is called, under one lock per hub owner, so parallel
--     requests cannot slip past a cap.  No answer from this file = no call to Azure.
--   · The month is the UTC calendar month.
--   · Text and audio are never stored: only counts, the app, the person and the result.
--   · 80 % and 100 % of the shared cap raise one Akatsuki broadcast each, per meter and month.
-- ============================================================================
begin;

-- ═══ A · tables ═════════════════════════════════════════════════════════════
-- user_id is the hub owner everywhere, as in the other akatsuki_ tables.
create table if not exists public.akatsuki_speech_apps (
  user_id    uuid not null references auth.users(id) on delete cascade,
  app        text not null check (app ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  name       text not null check (char_length(btrim(name)) between 1 and 80),
  enabled    boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (user_id, app)
);

-- Signed-in Akatsuki users who may use speech.  Nobody else can, even with a valid login.
create table if not exists public.akatsuki_speech_people (
  person     uuid primary key references auth.users(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  label      text,
  enabled    boolean not null default true,
  created_at timestamptz not null default now()
);

-- key '*' = the default for every app / person without a row of its own.
create table if not exists public.akatsuki_speech_limits (
  user_id    uuid not null references auth.users(id) on delete cascade,
  scope      text not null check (scope in ('total', 'app', 'person')),
  key        text not null default '*',
  meter      text not null check (meter in ('tts', 'stt')),
  cap        bigint not null check (cap >= 0),
  free       bigint check (free >= 0),              -- Azure's free amount, on the 'total' rows; shown, not enforced
  updated_at timestamptz not null default now(),
  primary key (user_id, scope, key, meter),
  check (scope <> 'total' or key = '*')
);

-- For servers and PC scripts that have no Akatsuki login.  Only the SHA-256 is kept.
create table if not exists public.akatsuki_speech_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null,
  app          text not null,
  label        text not null check (char_length(btrim(label)) between 1 and 80),
  token_hash   bytea not null unique,
  realm        text check (realm ~ '^[a-z0-9]{1,20}$'),   -- set: the caller names its own user → person 'realm:<id>'
  person       text,                                      -- realm null: every call counts for this person
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz,
  foreign key (user_id, app) references public.akatsuki_speech_apps (user_id, app) on delete cascade,
  check ((realm is null) <> (person is null))
);

create table if not exists public.akatsuki_speech_usage (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  month      date not null,                               -- first day, UTC
  at         timestamptz not null default now(),
  app        text not null,
  person     text not null,
  meter      text not null check (meter in ('tts', 'stt')),
  units      bigint not null check (units > 0),
  state      text not null default 'reserved' check (state in ('reserved', 'done', 'released')),
  via        text not null,                               -- 'user' · 'token:<label>' · 'queue'
  note       text,                                        -- e.g. 'azure 429', 'timeout'.  Never text or audio.
  settled_at timestamptz
);
comment on column public.akatsuki_speech_usage.state is
  'reserved = sent, outcome unknown (still counted) · done = counted · released = Azure rejected it, not counted';
create index if not exists akatsuki_speech_usage_month on public.akatsuki_speech_usage (user_id, month, meter) include (app, person, units, state);

create table if not exists public.akatsuki_speech_notices (
  user_id uuid not null references auth.users(id) on delete cascade,
  month   date not null,
  meter   text not null,
  level   int  not null check (level in (80, 100)),
  at      timestamptz not null default now(),
  primary key (user_id, month, meter, level)
);

-- ═══ B · RLS: the hub owner reads; nobody writes from a page ════════════════
do $$
declare t text;
begin
  foreach t in array array['apps', 'people', 'limits', 'tokens', 'usage', 'notices'] loop
    execute format('alter table public.akatsuki_speech_%s enable row level security', t);
    execute format('revoke all on public.akatsuki_speech_%s from public, anon, authenticated', t);
  end loop;
  foreach t in array array['apps', 'people', 'limits', 'usage'] loop      -- tokens and notices: no page access at all
    execute format('drop policy if exists akatsuki_speech_%1$s_owner_read on public.akatsuki_speech_%1$s', t);
    execute format('create policy akatsuki_speech_%1$s_owner_read on public.akatsuki_speech_%1$s for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('grant select on public.akatsuki_speech_%s to authenticated', t);
  end loop;
end $$;

-- ═══ C · the meter ══════════════════════════════════════════════════════════
create or replace function public.akatsuki_speech_month() returns date
language sql stable set search_path to 'public' as $$ select date_trunc('month', now() at time zone 'UTC')::date $$;

-- An app's / person's own row, else the '*' row, else 0 (no row = no use).
create or replace function public.akatsuki_speech_cap(p_owner uuid, p_scope text, p_key text, p_meter text) returns bigint
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select cap from akatsuki_speech_limits
                    where user_id = p_owner and scope = p_scope and meter = p_meter and key in (p_key, '*')
                    order by (key = '*') limit 1), 0)
$$;

-- One meter as an app sees it.  remaining = the smallest of the three; state low = 80 % of any of them.
create or replace function public.akatsuki_speech_meter(p_owner uuid, p_app text, p_person text, p_meter text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  ut bigint; ua bigint; up bigint; ct bigint; ca bigint; cp bigint; v_left bigint; v_month date := akatsuki_speech_month();
begin
  select coalesce(sum(units), 0), coalesce(sum(units) filter (where app = p_app), 0), coalesce(sum(units) filter (where person = p_person), 0)
    into ut, ua, up from akatsuki_speech_usage
   where user_id = p_owner and month = v_month and meter = p_meter and state <> 'released';
  ct := akatsuki_speech_cap(p_owner, 'total', '*', p_meter);
  ca := akatsuki_speech_cap(p_owner, 'app', p_app, p_meter);
  cp := akatsuki_speech_cap(p_owner, 'person', p_person, p_meter);
  v_left := greatest(0, least(ct - ut, ca - ua, cp - up));
  return jsonb_build_object(
    'state', case when v_left = 0 then 'blocked' when ut >= ct * 0.8 or ua >= ca * 0.8 or up >= cp * 0.8 then 'low' else 'ok' end,
    'unit', case p_meter when 'tts' then 'characters' else 'seconds' end,
    'remaining', v_left,
    'tightest', case when ct - ut <= least(ca - ua, cp - up) then 'total' when ca - ua <= cp - up then 'app' else 'person' end,
    'resets_at', to_char((v_month + interval '1 month'), 'YYYY-MM-DD"T"00:00:00"Z"'),
    'total',  jsonb_build_object('used', ut, 'cap', ct),
    'app',    jsonb_build_object('used', ua, 'cap', ca),
    'person', jsonb_build_object('used', up, 'cap', cp));
end $$;

create or replace function public.akatsuki_speech_status(p_owner uuid, p_app text, p_person text) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('tts', akatsuki_speech_meter(p_owner, p_app, p_person, 'tts'),
                            'stt', akatsuki_speech_meter(p_owner, p_app, p_person, 'stt'))
$$;

-- One broadcast at 80 % and one at 100 % of the shared cap.  A failure here never blocks speech.
create or replace function public.akatsuki_speech_notice(p_owner uuid, p_meter text, p_refused boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
declare
  m jsonb := akatsuki_speech_meter(p_owner, '', '', p_meter); v_month date := akatsuki_speech_month();
  u bigint := (m->'total'->>'used')::bigint; c bigint := (m->'total'->>'cap')::bigint; v_level int;
  v_name text := case p_meter when 'tts' then 'Text to speech' else 'Speech to text' end;
  v_when text := to_char(v_month + interval '1 month', 'FMDD FMMonth'); v_use text;
begin
  v_level := case when u >= c or (p_refused and u >= c * 0.95) then 100 when u >= c * 0.8 then 80 end;
  if v_level is null or c = 0 then return; end if;
  v_use := case p_meter when 'tts' then to_char(u, 'FM999,999,999,999') || ' of ' || to_char(c, 'FM999,999,999,999') || ' characters'
                        else to_char(u / 3600.0, 'FM999990.0') || ' of ' || to_char(c / 3600.0, 'FM999990.0') || ' hours' end;
  insert into akatsuki_speech_notices (user_id, month, meter, level) values (p_owner, v_month, p_meter, v_level) on conflict do nothing;
  if not found then return; end if;
  insert into akatsuki_broadcasts (user_id, title, body, due_at, created_by) values (p_owner,
    v_name || case v_level when 100 then ': monthly limit reached' else ': 80% used' end,
    v_use || ' used this month. ' || case v_level when 100 then 'Requests that don''t fit are refused until ' else 'It resets on ' end || v_when || ' (UTC).',
    now(), 'akatsuki');
exception when others then
  raise warning 'akatsuki_speech_notice: % (%)', sqlerrm, sqlstate;
end $$;

-- Reserve, or refuse.  Refusals come back as data (not an error) so the notice above is kept.
create or replace function public.akatsuki_speech_take(p_owner uuid, p_app text, p_person text, p_meter text, p_units bigint, p_via text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare m jsonb; v_scope text; v_id uuid;
begin
  if p_owner is null or coalesce(p_app, '') = '' or coalesce(p_person, '') = '' or coalesce(p_via, '') = ''
     or p_meter is null or p_meter not in ('tts', 'stt') or p_units is null or p_units <= 0 then
    perform akatsuki_fail('AK102', 'bad_input', 'speech take needs owner, app, person, meter, via and units above 0');
  end if;
  if not exists (select 1 from akatsuki_speech_limits where user_id = p_owner and scope = 'total' and meter = p_meter) then
    return jsonb_build_object('ok', false, 'reason', 'not_set_up');
  end if;
  if not exists (select 1 from akatsuki_speech_apps where user_id = p_owner and app = p_app and enabled) then
    return jsonb_build_object('ok', false, 'reason', 'unknown_app');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('akatsuki:speech:' || p_owner::text, 0));
  m := akatsuki_speech_meter(p_owner, p_app, p_person, p_meter);
  foreach v_scope in array array['total', 'app', 'person'] loop
    if (m->v_scope->>'used')::bigint + p_units > (m->v_scope->>'cap')::bigint then
      if v_scope = 'total' then perform akatsuki_speech_notice(p_owner, p_meter, true); end if;
      return jsonb_build_object('ok', false, 'reason', 'blocked', 'code', 'AK210', 'blocked_by', v_scope, 'meter', p_meter,
                                'needed', p_units, 'status', m);
    end if;
  end loop;
  insert into akatsuki_speech_usage (user_id, month, app, person, meter, units, via)
  values (p_owner, akatsuki_speech_month(), p_app, p_person, p_meter, p_units, left(p_via, 100)) returning id into v_id;
  perform akatsuki_speech_notice(p_owner, p_meter, false);
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- p_counted false = Azure clearly rejected the call: give the units back.  Returns the meter after it.
create or replace function public.akatsuki_speech_settle(p_id uuid, p_counted boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare r akatsuki_speech_usage;
begin
  update akatsuki_speech_usage set state = case when p_counted then 'done' else 'released' end, note = left(p_note, 120), settled_at = now()
   where id = p_id and state = 'reserved';
  select * into r from akatsuki_speech_usage where id = p_id;
  if not found then return null; end if;
  return akatsuki_speech_meter(r.user_id, r.app, r.person, r.meter);
end $$;

-- ═══ D · who is calling ═════════════════════════════════════════════════════
-- Either a signed-in person (uid checked by the edge function) or an app token.
create or replace function public.akatsuki_speech_caller(p_uid uuid, p_token text, p_app text, p_person text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare t akatsuki_speech_tokens; v_owner uuid; v_person text; v_app text; v_via text;
begin
  if p_token is not null then
    update akatsuki_speech_tokens set last_used_at = now()
     where token_hash = sha256(convert_to(p_token, 'UTF8')) and revoked_at is null returning * into t;
    if not found then return jsonb_build_object('ok', false, 'reason', 'bad_token'); end if;
    if p_app is not null and p_app <> t.app then return jsonb_build_object('ok', false, 'reason', 'wrong_app'); end if;
    if t.realm is not null then
      if coalesce(p_person, '') !~ '^[A-Za-z0-9_-]{1,64}$' then return jsonb_build_object('ok', false, 'reason', 'person_required'); end if;
      v_person := t.realm || ':' || p_person;
    elsif p_person is not null then return jsonb_build_object('ok', false, 'reason', 'person_not_allowed');
    else v_person := t.person; end if;
    v_owner := t.user_id; v_app := t.app; v_via := 'token:' || t.label;
  else
    select user_id into v_owner from akatsuki_speech_people where person = p_uid and enabled;
    if not found then return jsonb_build_object('ok', false, 'reason', 'not_approved'); end if;
    if p_person is not null then return jsonb_build_object('ok', false, 'reason', 'person_not_allowed'); end if;
    v_app := p_app; v_person := p_uid::text; v_via := 'user';
  end if;
  if not exists (select 1 from akatsuki_speech_apps where user_id = v_owner and app = v_app and enabled) then
    return jsonb_build_object('ok', false, 'reason', 'unknown_app'); end if;
  return jsonb_build_object('ok', true, 'owner', v_owner, 'app', v_app, 'person', v_person, 'via', v_via);
end $$;

-- Mint a token.  SQL Editor only (no API role may call it).  The token is shown ONCE.
--   p_realm 'kg' : the caller sends its own user id with each request → counted per person as kg:<id>.
--   p_realm null : a PC script; every call counts for you.
create or replace function public.akatsuki_speech_token_create(p_app text, p_label text, p_realm text default null) returns text
language plpgsql security definer set search_path to 'public' as $$
declare v_owner uuid; v_token text := 'aks_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  select user_id into strict v_owner from akatsuki_speech_apps where app = p_app;
  insert into akatsuki_speech_tokens (user_id, app, label, token_hash, realm, person)
  values (v_owner, p_app, p_label, sha256(convert_to(v_token, 'UTF8')), p_realm, case when p_realm is null then v_owner::text end);
  return v_token;
end $$;

-- ═══ E · the hub's own clip queue (akatsuki-tts) goes through the same meter ═
-- false = the queue's wanted clips have no room left this month, so nothing is claimed.
create or replace function public.akatsuki_speech_queue_open() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(bool_or((akatsuki_speech_meter(q.user_id, q.app, q.user_id::text, 'tts')->>'remaining')::bigint > 0), true)
    from (select distinct a.user_id, coalesce(r.from_app, 'scriptura') as app
            from akatsuki_audio a left join akatsuki_requests r on r.seq = a.req_seq and r.user_id = a.user_id
           where a.status in ('wanted', 'making')) q
$$;

create or replace function public.akatsuki_speech_take_clip(p_lang text, p_key text, p_units bigint) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v_owner uuid; v_app text;
begin
  select a.user_id, coalesce(r.from_app, 'scriptura') into v_owner, v_app
    from akatsuki_audio a left join akatsuki_requests r on r.seq = a.req_seq and r.user_id = a.user_id
   where a.lang = p_lang and a.key = p_key;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_clip'); end if;
  return akatsuki_speech_take(v_owner, v_app, v_owner::text, 'tts', p_units, 'queue');
end $$;

-- A refused clip goes back to the queue without using up one of its 3 attempts.
create or replace function public.akatsuki_audio_wait(p_lang text, p_key text, p_reason text) returns void
language sql security definer set search_path to 'public' as $$
  update akatsuki_audio set status = 'wanted', attempts = greatest(0, attempts - 1), error = left(p_reason, 500), updated_at = now()
   where lang = p_lang and key = p_key and status = 'making'
$$;

-- ═══ F · what the Hub page reads ════════════════════════════════════════════
-- One row per meter for everything together (scope 'total'), and one per app and meter.  RLS of the tables applies.
create or replace view public.akatsuki_speech_this_month with (security_invoker = true) as
with m as (select date_trunc('month', now() at time zone 'UTC')::date as month),
used as (
  select u.user_id, u.app, u.meter, sum(u.units)::bigint as n from public.akatsuki_speech_usage u join m on u.month = m.month
   where u.state <> 'released' group by 1, 2, 3)
select l.user_id, 'total'::text as scope, '*'::text as app, 'All apps'::text as name, true as enabled, l.meter,
       coalesce((select sum(n) from used where used.user_id = l.user_id and used.meter = l.meter), 0)::bigint as used,
       l.cap, l.free, ((m.month + interval '1 month') at time zone 'UTC') as resets_at
  from public.akatsuki_speech_limits l cross join m where l.scope = 'total'
union all
select a.user_id, 'app', a.app, a.name, a.enabled, k.meter,
       coalesce((select n from used where used.user_id = a.user_id and used.app = a.app and used.meter = k.meter), 0),
       coalesce((select l.cap from public.akatsuki_speech_limits l where l.user_id = a.user_id and l.scope = 'app' and l.meter = k.meter
                  and l.key in (a.app, '*') order by (l.key = '*') limit 1), 0),
       null, ((m.month + interval '1 month') at time zone 'UTC')
  from public.akatsuki_speech_apps a cross join (values ('tts'), ('stt')) k(meter) cross join m;
revoke all on public.akatsuki_speech_this_month from public, anon, authenticated;
grant select on public.akatsuki_speech_this_month to authenticated;

-- ═══ G · who may call what ══════════════════════════════════════════════════
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'akatsuki\_speech\_%' or p.proname = 'akatsuki_audio_wait') loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname in ('akatsuki_speech_status', 'akatsuki_speech_take', 'akatsuki_speech_settle', 'akatsuki_speech_caller',
                        'akatsuki_speech_queue_open', 'akatsuki_speech_take_clip', 'akatsuki_audio_wait') then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;                                      -- the rest: only from the functions above, or the SQL Editor
  end loop;
end $$;

-- ═══ H · seed + the contract other apps link to ═════════════════════════════
do $$
declare u uuid;
begin
  select user_id into u from akatsuki_apps where id = 'tts';
  if u is null then raise exception 'R086: no hub owner found (akatsuki_apps has no "tts" card)'; end if;

  insert into akatsuki_speech_people (person, user_id, label) values (u, u, 'owner') on conflict do nothing;
  insert into akatsuki_speech_apps (user_id, app, name) values
    (u, 'kg-chart', 'KG Chart'), (u, 'catalyst', 'Catalyst'), (u, 'commonplace', 'Commonplace'),
    (u, 'speaklear', 'Speaklear'), (u, 'scriptura', 'Scriptura') on conflict do nothing;

  -- tts in characters, stt in seconds.  To change one: update akatsuki_speech_limits set cap = … where …
  insert into akatsuki_speech_limits (user_id, scope, key, meter, cap, free) values
    (u, 'total',  '*',     'tts', 450000, 500000), (u, 'total',  '*',     'stt', 16200, 18000),   -- 4.5 h of 5 h
    (u, 'app',    '*',     'tts', 150000, null),   (u, 'app',    '*',     'stt',  7200, null),    -- 2 h
    (u, 'person', u::text, 'tts', 450000, null),   (u, 'person', u::text, 'stt', 16200, null),    -- you
    (u, 'person', '*',     'tts',  50000, null),   (u, 'person', '*',     'stt',  1800, null)     -- 30 min
  on conflict do nothing;

  insert into akatsuki_vocab (user_id, ns, id, schema, meta) values
  (u, 'kind', 'speech.tts',
     '{"type":"object","required":["op","app","text","voice"],"properties":{"op":{"const":"tts"},"app":{"type":"string"},"text":{"type":"string"},"voice":{"type":"string"},"rate":{"type":"string"},"format":{"type":"string"}}}',
     '{"owner":"hub","direction":"app → hub Edge Function akatsuki-speech","reply":"audio bytes; meter in header x-akatsuki-speech","note":"docs/speech-gateway.md"}'),
  (u, 'kind', 'speech.stt',
     '{"type":"object","required":["op","app","lang","audio"],"properties":{"op":{"const":"stt"},"app":{"type":"string"},"lang":{"type":"string"},"audio":{"type":"string"},"reference_text":{"type":"string"}}}',
     '{"owner":"hub","direction":"app → hub Edge Function akatsuki-speech","reply":"{ok, result: Azure JSON, speech: meter}","note":"base64 WAV, 16 kHz 16-bit mono, 31 s at most"}'),
  (u, 'kind', 'speech.status',
     '{"type":"object","required":["op","app"],"properties":{"op":{"const":"status"},"app":{"type":"string"}}}',
     '{"owner":"hub","direction":"app → hub Edge Function akatsuki-speech","reply":"{ok, speech: {tts, stt}}","note":"uses no credit; state is ok | low | blocked"}')
  on conflict (user_id, ns, id) do update set schema = excluded.schema, meta = excluded.meta;

  insert into akatsuki_sources (user_id, id, name, kind, endpoint, credential, fetch_policy, quota, emits, consumers, cache_ttl) values
  (u, 'azure_tts', 'Azure text to speech', 'api', 'supabase/functions/akatsuki-speech · akatsuki-tts (clip queue)', 'azure_tts',
     'on request + clip queue · reserved before every call', 'metered: see Speech on this page (akatsuki_speech_limits)', 'speech.tts',
     '{kg-chart,catalyst,commonplace,speaklear,scriptura}', null),
  (u, 'azure_stt', 'Azure speech to text', 'api', 'supabase/functions/akatsuki-speech', 'azure_tts',
     'on request · reserved before every call', 'metered: see Speech on this page (akatsuki_speech_limits)', 'speech.stt',
     '{kg-chart,catalyst,commonplace,speaklear}', null)
  on conflict (user_id, id) do update set name = excluded.name, endpoint = excluded.endpoint, fetch_policy = excluded.fetch_policy,
    quota = excluded.quota, emits = excluded.emits, consumers = excluded.consumers;
end $$;

commit;
notify pgrst, 'reload schema';

-- ═══ After it ran ═══════════════════════════════════════════════════════════
-- Caps:    select scope, key, meter, cap, free from akatsuki_speech_limits order by 1, 2, 3;
-- Token:   select akatsuki_speech_token_create('kg-chart', 'kg-pronounce', 'kg');   -- copy it now; it is not shown again
-- Revoke:  update akatsuki_speech_tokens set revoked_at = now() where label = 'kg-pronounce';
-- Approve someone:  insert into akatsuki_speech_people (person, user_id, label)
--                   select id, (select user_id from akatsuki_apps where id = 'tts'), 'name' from auth.users where email = '…';
-- Undo everything (deletes the usage log):  see docs/speech-gateway.md
