-- B6C-E1: SEPARATE reviewed correction; not a migration or install authorization.
-- Predecessor: exact B6A package, SHA-256 80b39a3a7f0bc6b2149f661c8a8dbed5a77394adbc116c163993210f3df4e1a6.
-- Only explicit application compare-and-set conflicts change from 40001 to PT409.
-- No exception handler remaps genuine PostgreSQL serialization failures or deadlocks.
-- Run only with separately approved scope, correct owner and quiescent registry.
begin;
set local search_path = pg_catalog;
do $correction$
declare
  r record;
  v_oid oid;
  v_body text;
  v_def text;
  v_meta jsonb;
  v_after jsonb;
  v_owner oid;
  v_acl aclitem[];
  v_secure boolean;
  v_config text[];
  v_old constant text := 'errcode=''40001''';
  v_new constant text := 'errcode=''PT409''';
begin
  for r in select * from (values
    ('public.akatsuki_contract_version_change(text,text,text,text,integer,jsonb)',
     'c5a8bff6bd33acd552798ac2dd6709e8ee1ab8ce35707d9c81ca5d0b9f187ab7',
     '05cbaefe34b83ff3af81d897fe01a817a3642c7ed543290af2665a29b9b5de94',1,false),
    ('public.akatsuki_contract_version_change_text(text,text,text,text,integer,text)',
     '5061eb006c3ffbb868ef5f9f5802b9f3df9b44034b402701e9b17454cf5c3dbf',
     '0e780041a8bc7f1e5935e347ec35925568411b78a01b8e629ec9d3eaed534eda',1,true),
    ('public.akatsuki_contract_request_change(text,uuid,integer,jsonb)',
     '3d694432da6cec5eb7d791d241a1ac93f7f3a1e8f7fcdef3e1378870427a4bb5',
     'ffd48d44a0cd3ec2007d9f6ae201b7e8c3e332e25a3b4fdbe11c0e0d5a52c83a',1,true),
    ('public.akatsuki_contract_dependency_change(text,integer,jsonb)',
     '15edc7008bd3741a7539a5bff22e57e815d8e131479d9876fc7aa944c6f4b10a',
     'c4eccdbcfd4e765028984aec2b8b92ee79eee3ddbeabe5d2b48049c7e175b622',1,true),
    ('public.akatsuki_contract_health_report(integer,jsonb)',
     'e76ae58f5dc4283f72c1d3bc74313809a1f8b4aa9507614bba155b96b29b0c6c',
     '3742e4993501e7868fa7a47129944681ee415bb8aad8ecbc827425f392be923b',2,true)
  ) as t(signature,before_sha,after_sha,sites,browser_execute)
  loop
    v_oid:=to_regprocedure(r.signature);
    if v_oid is null then raise exception 'B6C-E1 predecessor mismatch: % missing',r.signature; end if;
    select p.prosrc,to_jsonb(p)-'prosrc',p.proowner,p.proacl,p.prosecdef,p.proconfig
      into strict v_body,v_meta,v_owner,v_acl,v_secure,v_config
      from pg_proc p where p.oid=v_oid;
    if encode(sha256(convert_to(v_body,'UTF8')),'hex')<>r.before_sha
       or (length(v_body)-length(replace(v_body,v_old,'')))/length(v_old)<>r.sites
       or pg_get_userbyid(v_owner)<>current_user or not v_secure
       or v_config is distinct from array['search_path=""']::text[]
       or has_function_privilege('anon',v_oid,'EXECUTE')
       or has_function_privilege('authenticated',v_oid,'EXECUTE') is distinct from r.browser_execute
       or exists(select 1 from aclexplode(coalesce(v_acl,acldefault('f',v_owner))) a
                 where a.grantee=0 and a.privilege_type='EXECUTE')
    then raise exception 'B6C-E1 predecessor mismatch: % body, owner, or security',r.signature; end if;
    v_def:=pg_get_functiondef(v_oid);
    if (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old)<>r.sites
    then raise exception 'B6C-E1 definition mismatch: %',r.signature; end if;
    -- Existing canonical definition, exact old body and expected number of sites
    -- verified above. CREATE OR REPLACE retains the existing OID, owner and ACL.
    execute replace(v_def,v_old,v_new);
    select p.prosrc,to_jsonb(p)-'prosrc' into strict v_body,v_after
      from pg_proc p where p.oid=v_oid;
    if encode(sha256(convert_to(v_body,'UTF8')),'hex')<>r.after_sha
       or v_after is distinct from v_meta
    then raise exception 'B6C-E1 postcondition failed: %',r.signature; end if;
    raise notice 'B6C-E1 verified % (% conflict sites)',r.signature,r.sites;
  end loop;
end
$correction$;
commit;
