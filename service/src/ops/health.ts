import {get} from 'node:http';
const host=new URL(process.env.PUBLIC_ORIGIN??'').host;
const r=get({hostname:'127.0.0.1',port:Number(process.env.PORT??3000),path:'/readyz',headers:{Host:host},timeout:3000},res=>{
  res.resume();res.once('end',()=>{if(res.statusCode!==200)process.exitCode=1;});
});
r.once('timeout',()=>r.destroy());r.once('error',()=>{process.exitCode=1;});

// Disposable CI acceptance fixture; no runtime behavior change.
