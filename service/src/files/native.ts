import {lookup} from 'node:dns/promises';
import {BlockList,isIP} from 'node:net';
import {request,type RequestOptions} from 'node:https';
import type {IncomingMessage} from 'node:http';
import {FileError} from './errors.js';

export const MAX_SOURCE=8*1024*1024;
const ipv4=new BlockList();
for(const [ip,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]] as [string,number][])ipv4.addSubnet(ip,bits,'ipv4');
const ipv6Global=new BlockList();ipv6Global.addSubnet('2000::',3,'ipv6');
const ipv6Denied=new BlockList();
for(const [ip,bits] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]] as [string,number][])ipv6Denied.addSubnet(ip,bits,'ipv6');
export function publicIP(address:string){
  const family=isIP(address);
  return family===4?!ipv4.check(address,'ipv4'):family===6&&!address.includes('%')&&ipv6Global.check(address,'ipv6')&&!ipv6Denied.check(address,'ipv6');
}
type Address={address:string;family:number};
type Resolve=(hostname:string)=>Promise<Address[]>;
type Open=(options:RequestOptions)=>Promise<IncomingMessage>;
function open(options:RequestOptions):Promise<IncomingMessage>{
  return new Promise((resolve,reject)=>{
    const req=request(options,resolve);req.once('error',reject);req.end();
  });
}
function abortable<T>(p:Promise<T>,signal:AbortSignal):Promise<T>{
  return new Promise((resolve,reject)=>{
    const stop=()=>reject(new FileError('DOWNLOAD_FAILED'));
    if(signal.aborted){stop();return;}
    signal.addEventListener('abort',stop,{once:true});
    p.then(resolve,reject).finally(()=>signal.removeEventListener('abort',stop)).catch(()=>{});
  });
}
function urlOf(raw:string,base?:URL){
  if(raw.length>8192||/[\x00-\x20\x7f\\]/.test(raw))throw new FileError('UNSAFE_URL');
  let u:URL;try{u=new URL(raw,base);}catch{throw new FileError('UNSAFE_URL');}
  const host=u.hostname;
  // DNS names only; reject literal IPs (including alternate numeric representations parsed by URL).
  if(u.protocol!=='https:'||u.port&&u.port!=='443'||u.username||u.password||u.hash||
     isIP(host.replace(/^\[|\]$/g,''))||host.length>253||!host.includes('.')||host.endsWith('.')||
     !host.split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s))||
     /(^|\.)(localhost|local|internal|test|invalid|onion|home|lan|arpa)$/.test(host))throw new FileError('UNSAFE_URL');
  return u;
}
// Dependency injection is trusted test code only, never reachable through MCP arguments.
export class NativeDownloader{
  constructor(private readonly resolve:Resolve=h=>lookup(h,{all:true,verbatim:true}),
    private readonly dial:Open=open,private readonly timeoutMs=30000,
    private readonly allowedHosts:ReadonlySet<string>=new Set()){}
  async download(raw:string):Promise<Buffer>{
    const signal=AbortSignal.timeout(Math.min(this.timeoutMs,30000));
    let u=urlOf(raw);
    try{
      for(let hop=0;hop<=3;hop++){
        if(this.allowedHosts.size&&!this.allowedHosts.has(u.hostname))throw new FileError('UNSAFE_URL');
        const addresses=await abortable(this.resolve(u.hostname),signal);
        if(!addresses.length||addresses.length>32||addresses.some(a=>isIP(a.address)!==a.family||!publicIP(a.address)))throw new FileError('UNSAFE_URL');
        // Pin the socket to the checked IP, preserving SNI, Host and normal TLS verification.
        // No subsequent DNS lookup, proxy, cookies, auth headers, or automatic redirects.
        const chosen=addresses.find(a=>a.family===4)??addresses[0];
        const res=await abortable(this.dial({hostname:chosen.address,family:chosen.family,port:443,servername:u.hostname,
          method:'GET',path:u.pathname+u.search,headers:{Host:u.host,Accept:'application/octet-stream, text/plain, */*','Accept-Encoding':'identity'},
          agent:false,rejectUnauthorized:true,signal,maxHeaderSize:16384}),signal);
        try{
          if([301,302,303,307,308].includes(res.statusCode??0)){
            if(hop===3||typeof res.headers.location!=='string')throw new FileError('DOWNLOAD_FAILED');
            u=urlOf(res.headers.location,u);continue;
          }
          if(res.statusCode!==200||res.headers['content-range']||
            res.headers['content-encoding']&&res.headers['content-encoding']!=='identity')throw new FileError('DOWNLOAD_FAILED');
          const len=res.headers['content-length'];
          if(len!==undefined&&(!/^\d+$/.test(len)||Number(len)>MAX_SOURCE))throw new FileError('RESOURCE_LIMIT');
          const chunks:Buffer[]=[];let total=0;
          for await(const chunk of res){
            if(signal.aborted)throw new FileError('DOWNLOAD_FAILED');
            const b=Buffer.from(chunk);total+=b.length;
            if(total>MAX_SOURCE)throw new FileError('RESOURCE_LIMIT');
            chunks.push(b);
          }
          if(!res.complete||!total||len!==undefined&&Number(len)!==total)throw new FileError('DOWNLOAD_FAILED');
          return Buffer.concat(chunks,total);
        }finally{res.destroy();}
      }
    }catch(e){if(e instanceof FileError)throw e;throw new FileError('DOWNLOAD_FAILED');}
    throw new FileError('DOWNLOAD_FAILED');
  }
}
