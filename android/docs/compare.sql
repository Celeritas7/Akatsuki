-- OwnTracks (ot:pixel) against the new app (ot:oneplus), per day, Tokyo time.
-- Read only. No coordinates. Run it in the Supabase SQL editor after three full days.
-- Set the first full day on the next line. Leave out the day you installed the app.
with settings as (select date '2026-12-28' as first_day, 3 as days),
devices(device) as (values ('ot:pixel'), ('ot:oneplus')),
day as (
  select d::date as day, tstzrange(d at time zone 'Asia/Tokyo', (d + interval '1 day') at time zone 'Asia/Tokyo') as span
  from settings, generate_series(first_day::timestamp, first_day + (days - 1) * interval '1 day', interval '1 day') d),
covered as (
  select dv.device, dy.day, dy.span,
         coalesce(range_agg(tstzrange(c.since, c.until, '[]') * dy.span) filter (where c.since is not null), '{}'::tstzmultirange) as got
  from devices dv cross join day dy
  left join akatsuki_location_coverage c on c.device = dv.device and tstzrange(c.since, c.until, '[]') && dy.span
  group by 1, 2, 3),
gaps as (
  select c.device, c.day, extract(epoch from upper(g) - lower(g)) / 3600 as hours
  from covered c, unnest(tstzmultirange(c.span) - c.got) g
  where upper(g) - lower(g) > interval '30 minutes'),
-- The night on its own, 00:00 to 07:00.
night as (
  select c.device, c.day, n.span, c.got * tstzmultirange(n.span) as got
  from covered c, lateral (select tstzrange(lower(c.span), lower(c.span) + interval '7 hours') as span) n),
night_gaps as (
  select n.device, n.day, extract(epoch from upper(g) - lower(g)) / 3600 as hours
  from night n, unnest(tstzmultirange(n.span) - n.got) g
  where upper(g) - lower(g) > interval '30 minutes'),
-- akatsuki_visits holds each device's own stays. The merged view would show only one device where both overlap.
leaves as (
  select v.device, (v.until at time zone 'Asia/Tokyo')::date as day, p.class,
         string_agg(to_char(v.until at time zone 'Asia/Tokyo', 'HH24:MI') || case when v.end_reason = 'left' then '' else '?' end,
                    ', ' order by v.until) as times
  from akatsuki_visits v
  left join akatsuki_anchors a on a.user_id = v.user_id and a.id = v.anchor_id
  join akatsuki_places p on p.user_id = v.user_id and p.id = coalesce(v.place_id, a.place_id)
  where v.until is not null and p.class in ('home', 'office')
  group by 1, 2, 3)
select c.day, c.device,
       round((select coalesce(sum(extract(epoch from upper(r) - lower(r))), 0) from unnest(c.got) r) / 3600, 1) as hours_covered,
       (select count(*) from gaps g where g.device = c.device and g.day = c.day) as gaps_over_30_min,
       (select round(max(hours), 1) from gaps g where g.device = c.device and g.day = c.day) as longest_gap_hours,
       (select round(coalesce(sum(extract(epoch from upper(r) - lower(r))), 0) / 3600, 1)
          from night n, unnest(n.got) r where n.device = c.device and n.day = c.day) as night_hours_of_7,
       (select count(*) from night_gaps g where g.device = c.device and g.day = c.day) as night_gaps,
       (select round(max(hours), 1) from night_gaps g where g.device = c.device and g.day = c.day) as longest_night_gap_hours,
       -- A "?" means that the recording stopped there, so the real leaving time is unknown.
       (select times from leaves l where l.device = c.device and l.day = c.day and l.class = 'home') as left_home,
       (select times from leaves l where l.device = c.device and l.day = c.day and l.class = 'office') as left_office
from covered c
order by c.day, c.device;
