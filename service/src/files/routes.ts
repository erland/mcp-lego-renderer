import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import type {Transfers} from './transfer.js';
import {FileError} from './errors.js';
const params=z.strictObject({id:z.string().uuid()});
export function mountDownloads(app:FastifyInstance,files:Transfers,sessionOwner:(req:FastifyRequest)=>Promise<string|null>){
  for(const kind of ['model','artifact'] as const){
    app.get('/download/'+kind+'/:id',async(req,reply)=>{
      const owner=await sessionOwner(req);
      if(!owner)return reply.code(401).send({error:'UNAUTHORIZED'});
      const p=params.safeParse(req.params);if(!p.success)return reply.code(404).send({error:'NOT_FOUND'});
      try{
        const f=kind==='model'?await files.modelBytes(owner,p.data.id):await files.artifactBytes(owner,p.data.id);
        return reply.header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff')
          .header('Content-Disposition','attachment; filename="'+f.name+'"').type(f.mediaType).send(f.data);
      }catch(e){
        const code=e instanceof FileError?e.code:'INTEGRITY_FAILED';
        return reply.code(code==='NOT_FOUND'?404:code==='RESOURCE_LIMIT'?429:409).send({error:code});
      }
    });
  }
}
