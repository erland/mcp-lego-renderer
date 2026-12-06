import type {ModalClient} from 'modal';
export function modalAppName(value:string|undefined){
  const name=value??'lego-renderer';
  if(!/^[a-z0-9-]{1,63}$/.test(name))throw Error('Invalid configured Modal app');
  return name;
}
// Read-only lookup in the same SDK default environment as the dispatcher.
// Do not create applications, images or compute during verification.
export function lookupModalApp(client:Pick<ModalClient,'apps'>,name:string){
  return client.apps.fromName(modalAppName(name),{createIfMissing:false});
}

// Only invoked on explicitly authorized provisioning or a confirmed job.
export function ensureModalApp(client:Pick<ModalClient,'apps'>,name:string){
  return client.apps.fromName(modalAppName(name),{createIfMissing:true});
}
