-- R090 · Trim the scheduled-job log (cron.job_run_details). pg_cron never cleans it, and it had grown to 217 MB.
-- Keeps the last 7 days, and failed runs for 90 days. Touches no app data and no job. Safe to re-run.

-- STEP 1 · remove old log lines, and do the same every night (18:20 UTC = 03:20 JST)
delete from cron.job_run_details
 where start_time < now() - interval '7 days' and (status is distinct from 'failed' or start_time < now() - interval '90 days');
select cron.schedule('akatsuki-cron-log-cleanup', '20 18 * * *', $$
  delete from cron.job_run_details
   where start_time < now() - interval '7 days' and (status is distinct from 'failed' or start_time < now() - interval '90 days')
$$);

-- STEP 2 · give the space back. Run this line ALONE, in a new query (it cannot run together with others):
--   vacuum full cron.job_run_details;

-- STEP 3 · check (select only):
--   select pg_size_pretty(pg_database_size(current_database())) as database_size,
--          pg_size_pretty(pg_total_relation_size('cron.job_run_details')) as log_size,
--          (select count(*) from cron.job_run_details) as log_lines,
--          (select count(*) from cron.job where active) as active_jobs;
