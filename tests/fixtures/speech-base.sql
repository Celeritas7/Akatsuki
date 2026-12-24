-- Disposable database only: the pieces of the hub that sql/akatsuki_speech_R086.sql builds on, with one synthetic owner.
-- The clip queue itself is loaded from sql/akatsuki_card_scriptura_R019.sql by tests/speech-sql.sh.
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key);
insert into auth.users values ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002'), ('00000000-0000-4000-8000-000000000003');
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;      -- as Supabase does
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function akatsuki_fail(p_code text, p_name text, p_msg text) returns void language plpgsql as $$
begin raise exception using errcode = p_code, message = 'akatsuki ' || p_code || ': ' || p_msg, hint = p_name; end $$;
create table akatsuki_apps (user_id uuid not null default auth.uid(), id text not null, name text, primary key (user_id, id));
insert into akatsuki_apps values ('00000000-0000-4000-8000-000000000001', 'tts', 'Speech');
create table akatsuki_vocab (user_id uuid not null, ns text not null check (ns in ('context','kind','icon','palette','enum','error')), id text not null, schema jsonb, meta jsonb, primary key (user_id, ns, id));
create table akatsuki_sources (user_id uuid not null, id text not null, name text not null, kind text, endpoint text not null, credential text, fetch_policy text, quota text, emits text not null, consumers text[] not null default '{}', cache_ttl interval, primary key (user_id, id));
create sequence akatsuki_seq;
create table akatsuki_requests (seq bigint primary key default nextval('akatsuki_seq'), user_id uuid not null, from_app text not null, to_app text not null default 'tts', kind text not null, payload jsonb not null, status text default 'pending', reply jsonb, reply_seq bigint, delivered_at timestamptz);
create table akatsuki_broadcasts (id uuid primary key default gen_random_uuid(), user_id uuid not null, title text not null check (length(title) <= 120), body text check (length(body) <= 1000), due_at timestamptz not null, created_by text not null);
insert into akatsuki_vocab (user_id, ns, id, schema) values ('00000000-0000-4000-8000-000000000001', 'enum', 'tts_voice', '{"values":{"korean":{"default":"ko-KR-SunHiNeural"}}}');
