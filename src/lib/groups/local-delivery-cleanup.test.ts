import {it,expect} from 'vitest';
import {pruneGroupDeliveries} from './local-delivery-cleanup';
import {emptyCourierState,type CourierState} from '$lib/node/courier-state';
it('removes selected attachment keys but retains cancellation proofs and unrelated group jobs',()=>{
  const ref={group:'g',hash:'h',file:true as const,shared:true as const},other={...ref,hash:'other'};
  const job=(id:string)=>({body:{id,to:'peer'}});
  const common=(id:string,canceling=false)=>({batch:{id,courier:'node',from:'self',expiresAt:10},ref,manifest:{secret:'key'},canceling:canceling||undefined});
  const state={...emptyCourierState(),pending:[job('cancel'),job('drop'),job('other')],canceling:['cancel'],
    groupJobs:{cancel:ref,drop:ref,other},outgoingFiles:{cancel:{secret:'cancel-key'},drop:{secret:'drop-key'},other:{secret:'keep'}},
    incomingFiles:[{group:ref},{group:other}],sharedQueue:{known:{},pending:[common('active'),common('cancel-common',true),{...common('other-common'),ref:other}]}} as unknown as CourierState;
  const result=pruneGroupDeliveries(state,{group:'g',hashes:['h']});
  expect(result.pending.map(job=>job.body.id)).toEqual(['cancel','other']);
  expect(Object.keys(result.outgoingFiles)).toEqual(['other']);expect(result.canceling).toEqual(['cancel']);
  expect(result.incomingFiles.map(file=>file.group?.hash)).toEqual(['other']);
  expect(result.sharedQueue?.pending.map(p=>[p.batch.id,!!p.manifest])).toEqual([['cancel-common',false],['other-common',true]]);
  expect(result.sharedQueue?.known.active.ref).toEqual(ref);
  expect(state.sharedQueue?.pending[0].manifest).toBeDefined(); // do not mutate a running worker's snapshot
});
