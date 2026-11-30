// B6A: deterministic release integrity check. No network or database access.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p));
const m=JSON.parse(read('sql/release/akatsuki-contract-registry-b6a.json'));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const git=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
assert.equal(m.format,1);assert.equal(m.target.project_ref,'wylxvmkcrexwfpjpbhyy');
assert.equal(m.target.schema,'public');
const migrationPaths=fs.readdirSync(path.join(root,'supabase/migrations')).filter(n=>n.endsWith('.sql')).sort().map(n=>'supabase/migrations/'+n);
assert.equal(migrationPaths.length,9,'New or missing migration: deliberate release review required');
assert.deepEqual(m.sources.map(x=>x.path),migrationPaths.concat('sql/akatsuki_contract_registry_sec2_f1.sql'));
assert.equal(m.package_path,'sql/release/akatsuki-contract-registry-b6a.sql');
let sql="-- AKATSUKI B6A registry installation candidate — NOT APPROVED FOR HOSTED EXECUTION.\n"+
  "-- Target intention: General_apps (wylxvmkcrexwfpjpbhyy), public registry only.\n"+
  "-- Fresh installation only. Do not use on a partial/existing registry or without approved preflight.\n"+
  "-- Source baseline: "+m.baseline+"\n"+
  "-- All original SQL bodies preserved; only explicit outer transaction boundaries consolidated.\n"+
  "-- No fixture SQL, migration ledger updates, service activation or application data migration.\nbegin;\n";
for(const e of m.sources){
  const raw=read(e.path),s=raw.toString('utf8');
  assert.equal(git(raw),e.git_blob_sha,e.path+' Git blob drift');
  assert.equal(sha(raw),e.sha256,e.path+' SHA-256 drift');
  assert(raw.equals(Buffer.from(s))&&s.endsWith('\n')&&!s.includes('\r'),'Unexpected SQL encoding: '+e.path);
  const lines=s.split('\n'),markers=lines.flatMap((l,i)=>/^(begin|commit|rollback|start transaction|abort)\s*;$/i.test(l)?[i+1]:[]);
  assert.deepEqual(markers,e.outer_transaction_lines||[],e.path+' transaction drift');
  if(e.outer_transaction_lines){
    const [b,c]=e.outer_transaction_lines;
    assert.equal(lines[b-1],'begin;');assert.equal(lines[c-1],'commit;');
    for(const n of [b,c])lines[n-1]='-- original transaction boundary consolidated by B6A';
  }
  sql+='\n-- BEGIN SOURCE '+e.path+' (Git blob '+e.git_blob_sha+')\n'+lines.join('\n')+'-- END SOURCE '+e.path+'\n';
}
sql+='\ncommit;\n';
const packageBytes=read(m.package_path);
assert(packageBytes.equals(Buffer.from(sql)),'Committed package differs from deterministic source assembly');
assert.equal(sha(packageBytes),m.package_sha256,'Package SHA-256 mismatch');
assert.deepEqual(sql.split('\n').filter(l=>/^(begin|commit|rollback|start transaction|abort)\s*;$/i.test(l)),['begin;','commit;'],'Expected one transaction');
console.log('PASS B6A release: '+m.sources.length+' pinned ordered inputs, unchanged SQL bodies, one transaction, '+packageBytes.length+' bytes');
console.log('B6A_PACKAGE_SHA256='+m.package_sha256);
