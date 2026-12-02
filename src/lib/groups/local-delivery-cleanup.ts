import type {CourierState} from '$lib/node/courier-state';
import type {GroupNodeReference} from './GroupController';

// Local deletion must also remove attachment keys from upload manifests. Keep
// only already requested cancellations and key-free custody/dedup metadata.
export function pruneGroupDeliveries(state:CourierState,scope:{group:string;hashes?:readonly string[]}):CourierState {
  const matches=(ref?:GroupNodeReference)=>ref?.group===scope.group&&(!scope.hashes||scope.hashes.includes(ref.hash));
  const ids=new Set(Object.entries(state.groupJobs??{}).filter(([,ref])=>matches(ref)).map(([id])=>id));
  const pending=(state.pending??[]).filter(job=>!ids.has(job.body.id)||state.canceling?.includes(job.body.id));
  const kept=new Set(pending.map(job=>job.body.id));
  const shared=state.sharedQueue;
  const known={...shared?.known};
  const sharedPending=shared?.pending.flatMap(p=>{
    if(!matches(p.ref))return[p];
    if(p.canceling)return[{...p,manifest:undefined}];
    known[p.batch.id]={courier:p.batch.courier,ref:p.ref,expiresAt:p.batch.expiresAt,status:p.stored?'stored':'finished',custodian:p.custodian??p.batch.from};
    return[];
  });
  return{...state,pending,
    ...(state.groupJobs?{groupJobs:Object.fromEntries(Object.entries(state.groupJobs).filter(([id])=>kept.has(id)))}:{}),
    ...(state.canceling?{canceling:state.canceling.filter(id=>kept.has(id))}:{}),
    outgoingFiles:Object.fromEntries(Object.entries(state.outgoingFiles??{}).filter(([id])=>!ids.has(id))),
    incomingFiles:(state.incomingFiles??[]).filter(file=>!matches(file.group)),
    ...(shared?{sharedQueue:{pending:sharedPending!,known}}:{}),
  };
}
