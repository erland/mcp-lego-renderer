import pg from 'pg';
import type {PoolConfig} from 'pg';

// Only fixed codes leave this boundary. In particular never log a pg error
// object: its client can contain connection parameters and backend secrets.
const transient=new Set(['57P01','57P02','57P03','08000','08001','08003','08006','53300',
  'ECONNRESET','ECONNREFUSED','ECONNABORTED','EPIPE','ETIMEDOUT','EHOSTUNREACH','ENETUNREACH','EAI_AGAIN','ENOTFOUND']);
const disconnectMessages=new Set(['Connection terminated unexpectedly','Connection terminated',
  'timeout exceeded when trying to connect','Connection terminated due to connection timeout']);
export function transientDatabaseCode(error:unknown):string|undefined{
  if(!error||typeof error!=='object')return;
  const e=error as {code?:unknown;message?:unknown};
  if(typeof e.code==='string'&&transient.has(e.code))return e.code;
  if(typeof e.message==='string'&&disconnectMessages.has(e.message))return 'CONNECTION_LOST';
}
export function runtimePool(config:PoolConfig,service:'api'|'dispatcher'){
  const pool=new pg.Pool(config);
  // pg-pool removes the failed idle client before emitting this event.
  // Subsequent requests obtain a fresh connection, without replaying SQL.
  pool.on('error',(error)=>{
    console.warn(JSON.stringify({event:'lego_db_pool_error',service,code:transientDatabaseCode(error)??'DB_ERROR'}));
  });
  return pool;
}
