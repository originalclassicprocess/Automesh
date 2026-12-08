import type {IdentityProvider} from '../identity/identity';
import type {CourierState} from './courier-state';
import type {DeliverySource} from './courier-crypto';
import {signCourier,verifyCourier} from './courier-crypto';
import {accountIdFromPublicKey} from '../addressing/account-id.js';
import {groupQueueBody,groupQueueRecipients} from './group-queue-protocol';
import {verifyNodeKeyTransition} from '../../../nodes/packages/protocol/src/node-key-transition.js';
export {verifyNodeKeyTransition};
export async function upgradedDeliverySource<T extends DeliverySource>(source:T,reply:any):Promise<T>{
  if(!reply.address||reply.address===source.address)return source;
  const previousAddress=source.previousAddress??source.address;
  const proof=await verifyNodeKeyTransition(reply.identityTransition,{nodeId:source.nodeId,oldAddress:previousAddress});
  if(proof.address!==reply.address)throw Error('node_key_transition_invalid');
  return {...source,address:proof.address,previousAddress,identityTransition:reply.identityTransition};
}
export async function verifyDeliverySourceKey(source:DeliverySource){
  if(source.previousAddress!==undefined||source.identityTransition!==undefined){
    if(!source.previousAddress)throw Error('node_key_transition_invalid');
    const proof=await verifyNodeKeyTransition(source.identityTransition,{nodeId:source.nodeId,oldAddress:source.previousAddress});
    if(proof.address!==source.address)throw Error('node_key_transition_invalid');
  }
}

// Re-sign only routing wrappers owned by this account. Ciphertext, recipient
// keys, file manifests, IDs and original group-author seals stay byte-identical.
// Callers reconcile terminal receipts before this transformation.
export async function rebindCourierState(state:CourierState,address:string,identity:IdentityProvider):Promise<CourierState>{
  if(!state.node)return state;
  const old=state.node.address,owner=await accountIdFromPublicKey(await identity.getPublicKeyBytes());
  const pending=await Promise.all(state.pending.map(async job=>{
    if(job.body.courier!==old)return job;
    if(job.body.from!==owner)throw Error('node_key_transition_invalid');
    await verifyCourier(job,'job',owner);
    return signCourier('job',{...job.body,courier:address},identity);
  }));
  const sharedQueue=state.sharedQueue?{...state.sharedQueue,pending:await Promise.all(state.sharedQueue.pending.map(async p=>{
    if(p.batch.courier!==old)return p;
    if(p.batch.from!==owner)throw Error('node_key_transition_invalid');
    const batch={...p.batch,courier:address,signatures:{} as Record<string,string>};
    for(const peer of groupQueueRecipients(batch.seal)){
      await verifyCourier({body:groupQueueBody(p.batch,peer),publicKey:p.batch.publicKey,signature:p.batch.signatures[peer]},'job',owner);
      const signature=await signCourier('job',groupQueueBody(batch,peer),identity);
      batch.publicKey=signature.publicKey;batch.signatures[peer]=signature.signature;
    }
    const{started:_started,stored:_stored,custodian:_custodian,...rest}=p;
    return {...rest,batch};
  }))}:undefined;
  return {...state,node:{...state.node,address},pending,...(sharedQueue?{sharedQueue}:{})};
}
