-- B6B: catalog-only preflight. NOT installation approval.
-- Intended target General_apps (wylxvmkcrexwfpjpbhyy); independently verify
-- the connector/dashboard project identity. No user records or secrets read.
begin transaction isolation level repeatable read read only;
with
installer as (select oid,rolname from pg_catalog.pg_roles where rolname=current_user),
ns as (select oid,nspname from pg_catalog.pg_namespace where nspname in ('public','auth')),
browser_roles as (select * from pg_catalog.pg_roles where rolname in ('anon','authenticated')),
uid as (
  select p.oid,p.prorettype,p.proretset,p.provolatile
  from pg_catalog.pg_proc p join ns n on n.oid=p.pronamespace
  where n.nspname='auth' and p.proname='uid' and p.pronargs=0 and p.prokind='f'
),
collisions as (
  select 'relation' as kind,c.relname::text as name
  from pg_catalog.pg_class c join ns n on n.oid=c.relnamespace
  where n.nspname='public' and left(c.relname,18)='akatsuki_contract_'
  union all
  select 'routine',p.proname||'('||pg_catalog.pg_get_function_identity_arguments(p.oid)||')'
  from pg_catalog.pg_proc p join ns n on n.oid=p.pronamespace
  where n.nspname='public' and left(p.proname,18)='akatsuki_contract_'
  union all
  select 'type',t.typname::text from pg_catalog.pg_type t join ns n on n.oid=t.typnamespace
  where n.nspname='public' and
    (left(t.typname,18)='akatsuki_contract_' or left(t.typname,19)='_akatsuki_contract_')
),
role_checks as (
  select r.rolname,
    (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication or r.rolcanlogin) as elevated_attributes,
    coalesce((select pg_catalog.has_schema_privilege(r.oid,n.oid,'USAGE') from ns n where n.nspname='public'),false) as public_usage,
    coalesce((select pg_catalog.has_schema_privilege(r.oid,n.oid,'CREATE') from ns n where n.nspname='public'),false) as public_create,
    coalesce((select pg_catalog.has_schema_privilege(r.oid,n.oid,'USAGE') from ns n where n.nspname='auth'),false) as auth_usage,
    coalesce((select pg_catalog.has_function_privilege(r.oid,u.oid,'EXECUTE') from uid u),false) as uid_execute
  from browser_roles r
),
memberships as (
  select r.rolname as browser_role, other.rolname as member_of,
    (other.rolname=current_user or other.rolname in ('anon','authenticated','service_role',
      'pg_read_all_data','pg_write_all_data','pg_database_owner','pg_maintain',
      'pg_read_server_files','pg_write_server_files','pg_execute_server_program')
      or other.rolsuper or other.rolbypassrls or other.rolcreaterole
      or other.rolcreatedb or other.rolreplication) as elevated
  from browser_roles r cross join pg_catalog.pg_roles other
  where r.oid<>other.oid and pg_catalog.pg_has_role(r.oid,other.oid,'MEMBER')
),
defaults as (
  select case when d.defaclnamespace=0 then 'global' else 'public' end as scope,
    d.defaclobjtype::text as object_type,
    coalesce(g.rolname::text,'PUBLIC') as grantee,
    a.privilege_type,a.is_grantable,
    (a.grantee not in (0,i.oid) and coalesce(g.rolname::text,'') not in ('anon','authenticated')) as other_grantee,
    case when a.grantee=0 or a.grantee=i.oid or g.rolname in ('anon','authenticated')
      then false
      else exists(select 1 from browser_roles r where pg_catalog.pg_has_role(r.oid,a.grantee,'MEMBER'))
    end as other_browser_reachable
  from pg_catalog.pg_default_acl d
  join installer i on i.oid=d.defaclrole
  cross join lateral pg_catalog.aclexplode(d.defaclacl) a
  left join pg_catalog.pg_roles g on g.oid=a.grantee
  where (d.defaclnamespace=0 or d.defaclnamespace in (select oid from ns where nspname='public'))
    and d.defaclobjtype in ('r','f','S','T')
),
checks as (
  select
    current_setting('transaction_read_only')='on' as read_only,
    current_setting('server_version_num')::integer>=160000 as version_supported,
    current_setting('server_version_num')::integer between 170000 and 179999 as version_tested_major,
    coalesce((select pg_catalog.has_schema_privilege(current_user,n.oid,'USAGE,CREATE')
      and pg_catalog.has_schema_privilege(current_user,n.oid,'USAGE')
      and pg_catalog.has_schema_privilege(current_user,n.oid,'CREATE')
      from ns n where n.nspname='public'),false) as installer_public_access,
    exists(select 1 from uid u where u.prorettype='uuid'::regtype and not u.proretset and u.provolatile in ('s','i')) as uid_signature_ok,
    ((select count(*) from role_checks)=2 and not exists(select 1 from role_checks
      where elevated_attributes or not public_usage or public_create or not auth_usage or not uid_execute)) as browser_roles_ok,
    not exists(select 1 from memberships where elevated) as browser_memberships_ok,
    not exists(select 1 from defaults where other_browser_reachable) as browser_default_grants_ok,
    (select count(*) from collisions) as collision_count,
    (pg_catalog.to_regclass('supabase_migrations.schema_migrations') is not null) as ledger_present
)
select jsonb_build_object(
  'probe','AKATSUKI_B6B_PREFLIGHT_V1',
  'candidate_sha256','80b39a3a7f0bc6b2149f661c8a8dbed5a77394adbc116c163993210f3df4e1a6',
  'intended_project_ref','wylxvmkcrexwfpjpbhyy',
  'database',current_database(),'installer_role',current_user,'session_role',session_user,
  'server_version',current_setting('server_version'),
  'checks',to_jsonb(c),
  'catalog_checks_pass',c.read_only and c.version_supported and c.version_tested_major
    and c.installer_public_access and c.uid_signature_ok and c.browser_roles_ok
    and c.browser_memberships_ok and c.browser_default_grants_ok and c.collision_count=0,
  'collision_objects',coalesce((select jsonb_agg(to_jsonb(x) order by x.kind,x.name) from collisions x),'[]'::jsonb),
  'browser_roles',coalesce((select jsonb_agg(to_jsonb(x) order by x.rolname) from role_checks x),'[]'::jsonb),
  'browser_memberships',coalesce((select jsonb_agg(to_jsonb(x) order by x.browser_role,x.member_of) from memberships x),'[]'::jsonb),
  'installer_default_acls',coalesce((select jsonb_agg(to_jsonb(x) order by x.scope,x.object_type,x.grantee,x.privilege_type,x.is_grantable) from defaults x),'[]'::jsonb),
  'other_default_grants_require_review',exists(select 1 from defaults where other_grantee),
  'project_identity_requires_independent_confirmation',true,
  'migration_history_requires_review',true,
  'installation_authorized',false
) as result from checks c;
rollback;
