import {ModalClient} from 'modal';
import {parseCredentials} from './credentials.js';
import {lookupModalApp,ensureModalApp,modalAppName} from './app.js';

// Fixed verifier/provisioner subprocess. No user-controlled endpoint, script or CLI args.
async function main(){
  let bytes=0;const chunks:Buffer[]=[];
  for await(const b of process.stdin){const c=Buffer.from(b);bytes+=c.length;if(bytes>2048)throw Error();chunks.push(c);}
  const raw=Buffer.concat(chunks);
  let credentials;
  try{credentials=parseCredentials(JSON.parse(raw.toString('utf8')));}
  finally{raw.fill(0);for(const chunk of chunks)chunk.fill(0);}
  const client=new ModalClient({tokenId:credentials.tokenId,tokenSecret:credentials.tokenSecret,timeoutMs:10000,maxRetries:0});
  try{
    // Only the explicit ensure mode may create the configured application.
    // No image, function, sandbox, or other compute resource is created.
    if(process.argv.length===4&&process.argv[3]==='lookup')await lookupModalApp(client,modalAppName(process.argv[2]));
    else if(process.argv.length===4&&process.argv[3]==='ensure')await ensureModalApp(client,modalAppName(process.argv[2]));
    else if(process.argv.length===2){for await(const _ of client.environments.objects.list()){break;}}
    else throw Error('Invalid verifier operation');
  }finally{client.close();}
}
main().catch(()=>{process.exitCode=1;});
