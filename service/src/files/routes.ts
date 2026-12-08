import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import type {Transfers} from './transfer.js';
import {FileError} from './errors.js';
import {page,browserHint} from '../auth/web-ui.js';
const params=z.strictObject({id:z.string().uuid()});
// Only exactly one local, canonical download route. No external URL, query,
// fragment, percent encoding, traversal or arbitrary returnTo is permitted.
export function downloadTarget(value:unknown):string|null{
  if(typeof value!=='string')return null;
  const m=/^\/download\/(version|artifact)\/([0-9a-fA-F-]{36})$/.exec(value);
  return m&&m[0]===value&&params.safeParse({id:m[2]}).success?value:null;
}
export function mountDownloads(app:FastifyInstance,files:Transfers,sessionOwner:(req:FastifyRequest)=>Promise<string|null>){
  for(const kind of ['version','artifact'] as const){
    app.get('/download/'+kind+'/:id',async(req,reply)=>{
      const owner=await sessionOwner(req);
      const p=params.safeParse(req.params);
      const browser=typeof req.headers.accept==='string'&&req.headers.accept.split(',').some(v=>v.trim().split(';')[0]==='text/html');
      if(!owner){
        if(!browser)return reply.code(401).send({error:'UNAUTHORIZED'});
        if(!p.success)return reply.code(404).send({error:'NOT_FOUND'});
        const target='/download/'+kind+'/'+p.data.id;
        const login='/settings/login?download='+encodeURIComponent(target);
        // Browser navigation starts the existing Google flow. If the cookie
        // was lost after callback, stop instead of looping through Google.
        if((req.query as {resume?:unknown})?.resume!=='1')return reply.redirect(login,303);
        return reply.code(401).type('text/html').send(page(reply,'Sign-in required',
          '<p class="notice">The browser did not retain the sign-in session.</p>'+browserHint+'<p><a class="primary" href="'+login+'">Sign in again</a></p>'));
      }
      if(!p.success)return reply.code(404).send({error:'NOT_FOUND'});
      try{
        const f=kind==='version'?await files.modelBytes(owner,p.data.id):await files.artifactBytes(owner,p.data.id);
        return reply.header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff')
          .header('Content-Disposition','attachment; filename="'+f.name+'"').type(f.mediaType).send(f.data);
      }catch(e){
        const code=e instanceof FileError?e.code:'INTEGRITY_FAILED';
        const status=code==='NOT_FOUND'?404:code==='RESOURCE_LIMIT'?429:409;
        if(browser)return reply.code(status).type('text/html').send(page(reply,'Download unavailable',
          '<p class="notice">'+code+'</p><p>The file is unavailable to this account or could not be verified.</p><p><a href="/portal">Return to models &amp; jobs</a></p>'));
        return reply.code(status).send({error:code});
      }
    });
  }
}
