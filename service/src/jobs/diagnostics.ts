// Finite diagnostic vocabulary. Never include provider messages, stack traces,
// credentials, URLs, source, paths, owner IDs, or sandbox output in events.
export const safeCodes=['CANCELLED','TIMEOUT','NEEDS_RECOVERY','MODAL_NOT_CONNECTED','ACCOUNT_CHANGED','INVALID_MODEL','INTEGRITY_FAILED','RENDER_FAILED','RESOURCE_LIMIT','DB_UNAVAILABLE','MODAL_CLIENT_FAILED','MODAL_APP_UNAVAILABLE','IMAGE_REFERENCE_FAILED','SANDBOX_CREATE_FAILED','MODEL_READ_FAILED','MODEL_TRANSFER_FAILED','ARTIFACT_COLLECTION_FAILED','ARTIFACT_PUBLICATION_FAILED'] as const;
export type SafeCode=typeof safeCodes[number];
export class DispatchFailure extends Error{
  constructor(readonly code:SafeCode){super(code);}
}
export type Stage='preflight'|'controller_preflight'|'model_read'|'modal_account'|'modal_client'|'modal_app_ensure'|'image_reference'|'sandbox_create'|'sandbox_init'|'model_write'|'model_verify'|'rendering'|'artifact_collection'|'artifact_read'|'sandbox_cleanup'|'artifact_publication'|'job_finish';
const safeId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function jobDiagnostic(jobId:string,stage:Stage,outcome:'started'|'success'|'failure',started:number,code?:SafeCode){
  try{console.info(JSON.stringify({event:'lego_job_stage',...(safeId.test(jobId)?{jobId}:{}),stage,outcome,durationMs:Math.round(performance.now()-started),...(code&&safeCodes.includes(code)?{code}:{})}));}catch{/* Logging is best effort. */}
}
export function jobEvent(jobId:string,event:'lego_job_claimed'|'lego_job_finished',started:number,state?:'completed'|'failed'|'cancelled'|'needs_recovery',code?:SafeCode){
  try{console.info(JSON.stringify({event,...(safeId.test(jobId)?{jobId}:{}),durationMs:Math.round(performance.now()-started),...(state?{state}:{}),...(code&&safeCodes.includes(code)?{code}:{})}));}catch{/* Logging is best effort. */}
}
