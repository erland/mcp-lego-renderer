import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import type {Transfers} from './transfer.js';
import {FileError} from './errors.js';
import {page,browserHint,escape} from '../auth/web-ui.js';
const params=z.strictObject({id:z.string().uuid()});
// Only exactly one local, canonical download or preview route. No external URL, query,
// fragment, percent encoding, traversal or arbitrary returnTo is permitted.
export function downloadTarget(value:unknown):string|null{
  if(typeof value!=='string')return null;
  const m=/^\/(?:download|preview)\/(version|artifact)\/([0-9a-fA-F-]{36})$/.exec(value);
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

/** Bounded, escaped display of the renderer's CSV dialect (including quotes).
 * Stop after 200 data records; verify full bytes before this display parsing.
 * Cells are text, never spreadsheet formulas or HTML. */
function csvTable(text:string){
  const rows:string[][]=[];let row:string[]=[],cell='',quoted=false,afterQuote=false;
  const pushCell=()=>{row.push(cell);cell='';afterQuote=false;};
  const pushRow=()=>{pushCell();rows.push(row);row=[];};
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quoted){
      if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;afterQuote=true;}}
      else cell+=ch;
    }else if(ch===',' ){pushCell();}
    else if(ch==='\r'||ch==='\n'){if(ch==='\r'&&text[i+1]==='\n')i++;pushRow();if(rows.length>201)break;}
    else if(ch==='"'&&!cell&&!afterQuote)quoted=true;
    else if(afterQuote||ch==='"')throw new FileError('INTEGRITY_FAILED');
    else cell+=ch;
  }
  if(quoted)throw new FileError('INTEGRITY_FAILED');
  if(cell||row.length||afterQuote)pushRow();
  if(rows[0]?.join(',')!=='part,color,quantity'||rows.some(r=>r.length!==3))throw new FileError('INTEGRITY_FAILED');
  const truncated=rows.length>201;
  return '<table class="preview-table"><thead><tr><th scope="col">Part</th><th scope="col">Color</th><th scope="col">Quantity</th></tr></thead><tbody>'+rows.slice(1,201).map(r=>'<tr>'+r.map(v=>'<td>'+escape(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table>'+(truncated?'<p class="notice">Showing the first 200 rows. Download the complete CSV.</p>':'');
}
export function mountPreviews(app:FastifyInstance,files:Transfers,sessionOwner:(req:FastifyRequest)=>Promise<string|null>){
  // Single-replica bounded guard; all preview reads also share Transfers'
  // existing four-read concurrency cap, including download/MCP reads.
  let minute=-1,count=0;
  for(const kind of ['version','artifact'] as const){
    app.get('/preview/'+kind+'/:id',async(req,reply)=>{
      reply.header('Cache-Control','private, no-store').header('X-Robots-Tag','noindex, nofollow, noarchive')
        .header('Referrer-Policy','no-referrer').header('X-Content-Type-Options','nosniff');
      const p=params.safeParse(req.params),q=z.strictObject({resume:z.literal('1').optional()}).safeParse(req.query);
      if(!p.success||!q.success)return reply.code(404).send({error:'NOT_FOUND'});
      const target='/preview/'+kind+'/'+p.data.id,download='/download/'+kind+'/'+p.data.id;
      const browser=typeof req.headers.accept==='string'&&req.headers.accept.split(',').some(v=>v.trim().split(';')[0]==='text/html');
      const owner=await sessionOwner(req);
      if(!owner){
        if(!browser)return reply.code(401).send({error:'UNAUTHORIZED'});
        const login='/settings/login?download='+encodeURIComponent(target);
        if(!q.data.resume)return reply.redirect(login,303);
        return reply.code(401).type('text/html').send(page(reply,'Sign-in required','<p class="notice">The browser did not retain the sign-in session.</p>'+browserHint+'<p><a href="'+login+'">Sign in again</a></p>'));
      }
      const m=Math.floor(Date.now()/60000);if(m!==minute){minute=m;count=0;}
      try{
        if(++count>180)throw new FileError('RESOURCE_LIMIT');
        const f=await files.preview(owner,kind,p.data.id);
        if(f.format==='png'||f.format==='pdf'){
          // Top-level PDF viewer, never embedded active content; fixed MIME.
          return reply.header('Content-Disposition','inline; filename="'+f.name+'"').type(f.format==='png'?'image/png':'application/pdf').send(f.data);
        }
        let text:string;
        try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(f.data);}
        catch{throw new FileError('INTEGRITY_FAILED');}
        if(f.format==='json'){
          try{const parsed=JSON.parse(text);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error();}
          catch{throw new FileError('INTEGRITY_FAILED');}
        }
        const content=f.format==='csv'?csvTable(text):'<pre class="preview-text">'+escape(text)+'</pre>';
        return reply.type('text/html').send(page(reply,f.name,'<p><a href="'+download+'">Download complete file</a> · '+escape(f.data.length)+' bytes</p>'+content+'<p><a href="/portal">Models</a></p>','models'));
      }catch(e){
        const code=e instanceof FileError?e.code:'INTEGRITY_FAILED';
        const status=code==='NOT_FOUND'?404:code==='RESOURCE_LIMIT'?429:409;
        if(!browser)return reply.code(status).send({error:code});
        return reply.code(status).type('text/html').send(page(reply,'Preview unavailable','<p class="notice">'+code+'</p><p>'+ (code==='RESOURCE_LIMIT'?'Preview size or request limit reached. Try downloading the complete file instead.':'The file is unavailable to this account or could not be verified.')+'</p>'+(code==='RESOURCE_LIMIT'?'<p><a href="'+download+'">Download complete file</a></p>':'')+'<p><a href="/portal">Models</a></p>','models'));
      }
    });
  }
}
