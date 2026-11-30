-- B6B: run only if the preflight reports ledger_present=true.
-- Read only the nine registry version identifiers; never read statements.
begin transaction isolation level repeatable read read only;
select jsonb_build_object(
  'probe','AKATSUKI_B6B_LEDGER_V1',
  'read_only',current_setting('transaction_read_only')='on',
  'matching_versions',coalesce(jsonb_agg(version::text order by version::text),'[]'::jsonb),
  'match_count',count(*),
  'installation_authorized',false
) as result
from supabase_migrations.schema_migrations
where version::text in ('20261115073011','20261115073735','20261129152500',
  '20261129153500','20261129161000','20261129162800','20261129165000',
  '20261130104100','20261130110000');
rollback;
