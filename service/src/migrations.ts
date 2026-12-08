import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { Pool } from 'pg';
import {fixtureBinding,validateBinding,roles,quoteRole,type RoleBinding} from './db-roles.js';
import {resetLegacyRows,type LegacyResetOptions,type ResetCounts} from './legacy-reset.js';

// Preserve the original migration files and their raw SHA-256 checksums.
// Resolve historical GRANT/TO placeholders against authenticated identities.
function bindSql(sql:string,b:RoleBinding){
  const map:Record<string,string>={lego_runtime:quoteRole(b.runtime),lego_auth_runtime:quoteRole(b.auth),lego_modal_runtime:b.modal.map(quoteRole).join(', '),lego_dispatch_runtime:quoteRole(b.dispatch)};
  const bound=sql.replace(/\bTO (lego_runtime|lego_auth_runtime|lego_modal_runtime|lego_dispatch_runtime)\b/g,(_match,k)=>'TO '+map[k])
    .replace('USING(dispatch_authorized) WITH CHECK(dispatch_authorized)',"USING(dispatch_authorized AND nullif(current_setting('lego.owner_id',true),'') IS NULL) WITH CHECK(dispatch_authorized AND nullif(current_setting('lego.owner_id',true),'') IS NULL)");
  if(b.modal.includes(b.runtime)&&b.dispatch!==b.runtime){
    return bound.replace('GRANT SELECT, INSERT, UPDATE ON lego_modal.accounts TO '+map.lego_modal_runtime+';', 'GRANT SELECT, INSERT, UPDATE ON lego_modal.accounts TO '+quoteRole(b.runtime)+';\nGRANT SELECT ON lego_modal.accounts TO '+quoteRole(b.dispatch)+';');
  }
  return bound;
}
export async function migrate(admin: Pool, dir?:string, binding?:RoleBinding) {
  return (await migrateWithReport(admin,dir,binding)).files;
}
export async function migrateWithReport(admin: Pool, dir = fileURLToPath(new URL('../migrations/',import.meta.url)), binding?:RoleBinding, legacyReset?:LegacyResetOptions) {
  const b=binding??await fixtureBinding(admin);
  const names=(await readdir(dir)).filter(n=>/^[0-9]{3}_[a-z0-9_]+\.sql$/.test(n)).sort();
  if (!names.length) throw new Error('No migrations');
  const db=await admin.connect();
  let destroy=false;
  let reset:ResetCounts|undefined;
  try {
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(17439001,5001)');
    await validateBinding(db,b,!binding&&process.env.NODE_ENV==='test');
    await db.query('CREATE SCHEMA IF NOT EXISTS lego');
    await db.query('REVOKE ALL ON SCHEMA lego FROM PUBLIC');
    await db.query("CREATE TABLE IF NOT EXISTS lego.schema_history(name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
    const prior=(await db.query<{name:string;sha256:string}>('SELECT name,sha256 FROM lego.schema_history ORDER BY name')).rows;
    if(prior.some((r,i)=>names[i]!==r.name)) throw new Error('Migration history is not a prefix');
    // Bind identities in the same transaction as the first migration.
    await db.query('CREATE SCHEMA IF NOT EXISTS lego_config');
    await db.query('REVOKE ALL ON SCHEMA lego_config FROM PUBLIC');
    await db.query('CREATE TABLE IF NOT EXISTS lego_config.role_binding(singleton boolean PRIMARY KEY CHECK(singleton), binding jsonb NOT NULL)');
    await db.query('REVOKE ALL ON lego_config.role_binding FROM PUBLIC');
    const stored=(await db.query('SELECT binding=$1::jsonb AS matches FROM lego_config.role_binding WHERE singleton=true',[JSON.stringify(b)])).rows[0];
    if(stored&&!stored.matches)throw Error('Database role binding changed; offline ACL migration required');
    if(!stored){
      if(prior.length)throw Error('Unbound legacy database requires offline ACL migration');
      await db.query('INSERT INTO lego_config.role_binding VALUES(true,$1::jsonb)',[JSON.stringify(b)]);
      const names=roles(b).map(quoteRole).join(', ');
      await db.query('GRANT USAGE ON SCHEMA lego_config TO '+names);
      await db.query('GRANT SELECT ON lego_config.role_binding TO '+names);
    }
    for (const [i,name] of names.entries()) {
      const sql=await readFile(join(dir,name),'utf8');
      const hash=createHash('sha256').update(sql).digest('hex');
      if(i<prior.length) {
        if(prior[i].sha256!==hash) throw new Error('Migration checksum drift: '+name);
      } else {
        // Only a database entering this transaction on the exact historical
        // eight-migration prefix may opt into destructive cutover. Prior
        // checksums and binding have already been checked in this transaction.
        // Never run against a fresh, partial-prefix or already-v2 database.
        if(legacyReset&&prior.length===8&&i===8&&name==='009_model_versions.sql'&&names.slice(0,8).every((n,j)=>n.startsWith(String(j+1).padStart(3,'0')+'_'))){
          const counts=await resetLegacyRows(db,legacyReset);
          if(counts.models||counts.jobs||counts.artifacts)reset=counts;
        }
        await db.query(bindSql(sql,b));
        await db.query('INSERT INTO lego.schema_history(name,sha256) VALUES($1,$2)',[name,hash]);
      }
    }
    await db.query('COMMIT');
    return {files:names,...(reset?{legacyReset:reset}:{})};
  } catch(e) {
    try { await db.query('ROLLBACK'); } catch {destroy=true;}
    throw e;
  } finally {db.release(destroy);}
}
