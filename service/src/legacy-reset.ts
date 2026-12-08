import type {PoolClient} from 'pg';

export type ResetCounts={artifacts:number|null;jobs:number|null;models:number|null};
export type LegacyResetOptions={admissionDisabled:boolean;dispatchDisabled:boolean};

// Caller owns the transaction, advisory lock, verified 001–008 history
// and role binding. Only this fixed legacy domain is ever removed.
export async function resetLegacyRows(c:PoolClient,automatic?:LegacyResetOptions):Promise<ResetCounts>{
  const tables=['lego.models','lego.jobs','lego.artifacts'];
  const checkPeers=async()=>{
    const peers=(await c.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()")).rows[0].n;
    if(peers!==0)throw Error('RESET_OTHER_CONNECTIONS');
  };
  if(!automatic)await checkPeers();
  const owned=(await c.query("SELECT relrowsecurity,relforcerowsecurity,relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AS owned FROM pg_class WHERE oid=ANY(ARRAY['lego.models'::regclass,'lego.jobs'::regclass,'lego.artifacts'::regclass])")).rows;
  if(owned.length!==3||owned.some(x=>!x.owned||!x.relrowsecurity||!x.relforcerowsecurity))throw Error('RESET_ROLE_OR_RLS_MISMATCH');
  await c.query('LOCK TABLE lego.models,lego.jobs,lego.artifacts IN ACCESS EXCLUSIVE MODE NOWAIT');
  for(const table of tables)await c.query('ALTER TABLE '+table+' NO FORCE ROW LEVEL SECURITY');
  const nonempty=(await c.query("SELECT EXISTS(SELECT 1 FROM lego.models) OR EXISTS(SELECT 1 FROM lego.jobs) OR EXISTS(SELECT 1 FROM lego.artifacts) AS nonempty")).rows[0].nonempty;
  let counts:ResetCounts={artifacts:0,jobs:0,models:0};
  if(nonempty||!automatic){
    if(automatic&&(!automatic.admissionDisabled||!automatic.dispatchDisabled))throw Error('RESET_RUNTIME_ENABLED');
    await checkPeers();
    if((await c.query("SELECT EXISTS(SELECT 1 FROM lego.jobs WHERE status IN ('queued','running','needs_recovery')) AS active")).rows[0].active)throw Error('RESET_ACTIVE_JOBS');
    counts={
      artifacts:(await c.query('DELETE FROM lego.artifacts')).rowCount,
      jobs:(await c.query('DELETE FROM lego.jobs')).rowCount,
      models:(await c.query('DELETE FROM lego.models')).rowCount
    };
  }
  for(const table of tables)await c.query('ALTER TABLE '+table+' FORCE ROW LEVEL SECURITY');
  return counts;
}
