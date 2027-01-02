-- R091 · Decisions agreed for Health Log, Food Department and the Curiosity list, and Health Log's push registration.
-- Changes registry text only: two cards, one kind, one route. No health data, no app table, no job. Safe to re-run.
do $r091$
declare
  u uuid := 'e91a5f37-e63a-4fd0-8488-4d7a51d56822';
  d1 text := 'R091-1 — DECIDED: germ view shared as a versioned file. Health Log keeps the original, Food Department keeps a copy. No hub function or route. Starts with fridge leftovers. On the last day both apps say "Throw out". Early food stages show only the day count ("Day 1 of 4"), never "Fresh" or "Fine". Not built yet.';
  d2 text := 'R091-2 — DECIDED: Food Department sets the food limits, with a source saved beside each one. Not built yet.';
  d3 text := 'R091-3 — DECIDED: the shared Curiosity list is owned by Akatsuki. Not built yet.';
  d4 text := 'R091-4 — DECIDED: Health Log may send notifications through the hub push service (live: akatsuki-broadcast-push). The only thing it emits is notify.generic, with the fixed text "Health Log: something is waiting for you": no health details, no item names. Not connected yet.';
begin
  update public.akatsuki_apps set
    flags = array(select case when f like '?? R045 — push:%' then d4
                              when f like 'R045 — v1 RECEIVE-ONLY: emits nothing.%' then 'R045, changed by R091-4 — RECEIVE-ONLY except notify.generic. No symptom, medicine, dose or visit data leaves Health Log through the hub.'
                              else f end
                  from unnest(flags) with ordinality x(f, n) where f not like 'R091-%' order by n),
    emits = '{notify.generic}', updated_at = now()
   where user_id = u and id = 'healthlog';
  if not found then raise exception 'R091: Health Log card not found; nothing changed'; end if;
  update public.akatsuki_apps set flags = flags || array[d1, d2, d3] || case when d4 = any(flags) then '{}'::text[] else array[d4] end
   where user_id = u and id = 'healthlog';

  update public.akatsuki_apps set updated_at = now(),
    flags = array(select f from unnest(flags) with ordinality x(f, n) where f not like 'R091-%' order by n) || array[d1, d2]
   where user_id = u and id = 'food';
  if not found then raise exception 'R091: Food Department card not found; nothing changed'; end if;

  insert into public.akatsuki_vocab (user_id, ns, id, schema, meta) values (u, 'kind', 'notify.generic', '{"required":[],"optional":[]}',
    '{"emitted_by":"healthlog","accepted_by":"hub","carrier":"rpc akatsuki_broadcast_create","text":"Health Log: something is waiting for you","privacy":"fixed title, empty body, category general; never health details or item names"}')
  on conflict (user_id, ns, id) do update set schema = excluded.schema, meta = excluded.meta;

  insert into public.akatsuki_routes (user_id, from_app, to_app, kind, access, state, note) values (u, 'healthlog', 'hub', 'notify.generic', 'direct', 'proposed',
    'R091-4 — rpc akatsuki_broadcast_create with the fixed title and no body. Live on the first real message.')
  on conflict (user_id, from_app, to_app, kind) do update set note = excluded.note;
end $r091$;

-- Check (expect: healthlog 4 decisions, {notify.generic}, false · food 2, {}, false)
select id, (select count(*) from unnest(flags) f where f like 'R091-%') as decisions, emits,
       exists (select 1 from unnest(flags) f where f like '%not built)%') as old_push_note
  from public.akatsuki_apps where user_id = 'e91a5f37-e63a-4fd0-8488-4d7a51d56822' and id in ('healthlog', 'food') order by id desc;
