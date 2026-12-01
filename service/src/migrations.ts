import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { Pool } from 'pg';

export async function migrate(admin: Pool, dir = fileURLToPath(new URL('../migrations/',import.meta.url))) {
  const names=(await readdir(dir)).filter(n=>/^[0-9]{3}_[a-z0-9_]+\.sql$/.test(n)).sort();
  if (!names.length) throw new Error('No migrations');
  const db=await admin.connect();
  let destroy=false;
  try {
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(17439001,5001)');
    await db.query('CREATE SCHEMA IF NOT EXISTS lego');
    await db.query('REVOKE ALL ON SCHEMA lego FROM PUBLIC');
    await db.query("CREATE TABLE IF NOT EXISTS lego.schema_history(name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
    const prior=(await db.query<{name:string;sha256:string}>('SELECT name,sha256 FROM lego.schema_history ORDER BY name')).rows;
    if(prior.some((r,i)=>names[i]!==r.name)) throw new Error('Migration history is not a prefix');
    for (const [i,name] of names.entries()) {
      const sql=await readFile(join(dir,name),'utf8');
      const hash=createHash('sha256').update(sql).digest('hex');
      if(i<prior.length) {
        if(prior[i].sha256!==hash) throw new Error('Migration checksum drift: '+name);
      } else {
        await db.query(sql);
        await db.query('INSERT INTO lego.schema_history(name,sha256) VALUES($1,$2)',[name,hash]);
      }
    }
    await db.query('COMMIT');
    return names;
  } catch(e) {
    try { await db.query('ROLLBACK'); } catch {destroy=true;}
    throw e;
  } finally {db.release(destroy);}
}
