import type {Pool} from 'pg';
import {owned} from '../repositories.js';
import {z} from 'zod';
const prefs=z.strictObject({width:z.number().int().min(128).max(2048),height:z.number().int().min(128).max(2048),view:z.enum(['iso','front','side','top'])});
export class Settings {
  constructor(private readonly pool:Pool){}
  async get(owner:string){
    return owned(this.pool,owner,async c=>(await c.query('SELECT width,height,view FROM lego.settings WHERE owner_id=$1',[owner])).rows[0]??{width:1000,height:800,view:'iso'});
  }
  async set(owner:string,input:unknown){
    const value=prefs.parse(input);
    return owned(this.pool,owner,async c=>(await c.query('INSERT INTO lego.settings(owner_id,width,height,view) VALUES($1,$2,$3,$4) ON CONFLICT(owner_id) DO UPDATE SET width=EXCLUDED.width,height=EXCLUDED.height,view=EXCLUDED.view RETURNING width,height,view',[owner,value.width,value.height,value.view])).rows[0]);
  }
}
