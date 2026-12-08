import {describe,it,expect} from 'vitest';
import {WebCryptoIdentity} from '../identity/webcrypto';
import {PostQuantumIdentity} from '../identity/post-quantum';
import {accountIdFromPublicKey} from '../addressing/account-id.js';
import {emptyCourierState} from './courier-state';
import {signCourier,verifyCourier,createCourierJob,generateCourierKey,openCourier,validateQueueSource} from './courier-crypto';
import {cipherDigest} from './offline-crypto';
import {rebindCourierState,verifyNodeKeyTransition,upgradedDeliverySource,verifyDeliverySourceKey} from './key-upgrade';
import {NODE_KEY_TRANSITION,nodeKeyTransitionBytes} from '../../../nodes/packages/protocol/src/node-key-transition.js';
import {acceptDeviceAuthorityTransition} from '../devices/startup';
import {CourierController} from './courier-controller';
import {emptySessionChats,recordSentMessage,setContactState} from '../chat/session-chats';
import {groupQueueBody,groupQueueId,groupQueueRecipients,validateGroupBatch,GROUP_QUEUE_PROTOCOL} from './group-queue-protocol';
import type {GroupBatch} from './shared-group-outbox';
import {createDirectoryClient} from '../devices/directory-client';
const hex=(b:Uint8Array)=>Buffer.from(b).toString('hex'),nodeId='a'.repeat(32);
async function setup(){
  const old=new WebCryptoIdentity(),node=new PostQuantumIdentity(),owner=new PostQuantumIdentity(),peer=new PostQuantumIdentity();
  await old.create();await node.fromSeed(new Uint8Array(32).fill(11));await owner.fromSeed(new Uint8Array(32).fill(12));await peer.fromSeed(new Uint8Array(32).fill(13));
  const ids=await Promise.all([old,node,owner,peer].map(async id=>accountIdFromPublicKey(await id.getPublicKeyBytes())));
  const proof={protocol:NODE_KEY_TRANSITION,nodeId,oldPublicKey:hex(await old.getPublicKeyBytes()),newPublicKey:hex(await node.getPublicKeyBytes()),createdAt:Date.now(),oldSignature:'',newSignature:''};
  const bytes=nodeKeyTransitionBytes(proof);proof.oldSignature=hex(await old.sign(bytes));proof.newSignature=hex(await node.sign(bytes));
  const dispose=()=>[old,node,owner,peer].forEach(i=>i.dispose());
  return {old,node,owner,peer,ids,proof,dispose};
}
describe('node identity V2 transition',()=>{
  it('accepts continuity only from the saved pin at the same endpoint; refuses replay to another installation and downgrade',async()=>{
    const f=await setup();try{
      const saved={url:'https://node.example',nodeId,publicKey:f.proof.oldPublicKey},current={...saved,publicKey:f.proof.newPublicKey};
      await expect(acceptDeviceAuthorityTransition(saved,current,f.proof)).resolves.toBeUndefined();
      await expect(acceptDeviceAuthorityTransition(saved,{...current,url:'https://other.example'},f.proof)).rejects.toThrow();
      await expect(acceptDeviceAuthorityTransition(current,saved,f.proof)).rejects.toThrow();
      await expect(verifyNodeKeyTransition(f.proof,{nodeId:'b'.repeat(32),oldAddress:f.ids[0]})).rejects.toThrow();
      await expect(acceptDeviceAuthorityTransition(saved,current,{...f.proof,newSignature:'00'.repeat(3378)})).rejects.toThrow();
    }finally{f.dispose();}
  });
  it('re-addresses an unsent V2 message without changing its ciphertext/ID or losing its recipient key',async()=>{
    const f=await setup();try{
      const key=await generateCourierKey(f.ids[2],Date.now()+60000);
      const bundle=await signCourier('prekeys',{protocol:'automesh-courier-v1',from:f.ids[3],to:f.ids[2],expiresAt:key.expiresAt,keys:[{id:key.id,publicKey:key.publicKey}]},f.peer);
      const job=await createCourierJob(f.owner,f.ids[2],f.ids[0],bundle,key,crypto.randomUUID(),Date.now(),'still decrypts');
      const state={...emptyCourierState(),node:{url:'https://node.example',nodeId,address:f.ids[0]},pending:[job]};
      const next=await rebindCourierState(state,f.ids[1],f.owner),rebound=next.pending[0];
      expect(state.node.address).toBe(f.ids[0]);expect(next.node?.address).toBe(f.ids[1]);
      expect(rebound.body.packet).toBe(job.body.packet);expect(rebound.body.id).toBe(job.body.id);
      await verifyCourier(rebound,'job',f.ids[2]);
      const hop=await signCourier('hop',{protocol:'automesh-courier-v1',courier:f.ids[1],id:job.body.id,digest:await cipherDigest(job.body.packet)},f.node);
      expect((await openCourier(rebound,hop,key,f.ids[3])).content).toBe('still decrypts');
      await expect(rebindCourierState({...state,pending:[{...job,signature:'00'.repeat(3378)}]},f.ids[1],f.owner)).rejects.toThrow();
    }finally{f.dispose();}
  });
  it('controller persists a verified pin change and consumes terminal receipts before re-addressing',async()=>{
    const f=await setup();let worker:CourierController|undefined;try{
      const job=await signCourier('job',{protocol:'automesh-courier-v1',from:f.ids[2],to:f.ids[3],courier:f.ids[0],id:crypto.randomUUID(),packet:'AQ',expiresAt:Date.now()+60000},f.owner);
      const receipt=JSON.stringify(await signCourier('receipt',{protocol:'automesh-courier-v1',from:f.ids[3],to:f.ids[2],id:job.body.id,digest:await cipherDigest(job.body.packet)},f.peer));
      let state={...emptyCourierState(),node:{url:'https://node.example',nodeId,address:f.ids[0]},pending:[job]};let delivered=0,upgraded=0;
      const chats=setContactState(recordSentMessage(emptySessionChats(),f.ids[3],{id:job.body.id,from:f.ids[2],direction:'outgoing',text:'done',timestamp:Date.now(),delivery:'stored'}),f.ids[3],'accepted');
      const save=async()=>true;
      worker=new CourierController({address:f.ids[2],identity:f.owner,state:()=>state,update:s=>{state=s as typeof state;},persist:save,chats:()=>chats,
        receive:async()=>{},delivery:(_peer,_id,status)=>{if(status==='delivered')delivered++;},keyUpgraded:()=>{upgraded++;},publish:async()=>{},error:()=>{},
        request:async(_url,_id,_identity,_address,path)=>{if(path==='/outbox/status')return {address:f.ids[1],identityTransition:f.proof};if(path==='/outbox/receipts')return {receipts:[{receipt}]};throw Error('unexpected_request:'+path);}});
      await worker.poll();await worker.poll();expect(state.node.address).toBe(f.ids[1]);expect(state.pending).toEqual([]);expect(delivered).toBe(1);expect(upgraded).toBe(1);
    }finally{worker?.stop();await worker?.settled();f.dispose();}
  });
  it('keeps the original group author seal and ciphertext while rebinding every recipient wrapper',async()=>{
    const f=await setup();try{
      const payload=Uint8Array.of(1,2,3),packet=Buffer.from(payload).toString('base64url'),hash=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',payload)));
      const seal=await signCourier('group-object',{protocol:GROUP_QUEUE_PROTOCOL,group:crypto.randomUUID(),message:crypto.randomUUID(),author:f.ids[2],hash,epoch:1,members:[f.ids[2],f.ids[3]],expiresAt:Date.now()+60000,lanOnly:false,sequence:1},f.owner);
      const batch:GroupBatch={protocol:GROUP_QUEUE_PROTOCOL,courier:f.ids[0],from:f.ids[2],id:groupQueueId(seal),expiresAt:seal.body.expiresAt,packet,lanOnly:false,seal,publicKey:'',signatures:{}};
      for(const to of groupQueueRecipients(seal)){const s=await signCourier('job',groupQueueBody(batch,to),f.owner);batch.publicKey=s.publicKey;batch.signatures[to]=s.signature;}
      const state={...emptyCourierState(),node:{url:'https://node.example',nodeId,address:f.ids[0]},sharedQueue:{pending:[{batch,ref:{group:seal.body.group,hash,shared:true as const},started:true as const}],known:{}}};
      const next=await rebindCourierState(state,f.ids[1],f.owner),p=next.sharedQueue!.pending[0];
      validateGroupBatch(p.batch,f.ids[1]);expect(p.batch.seal).toEqual(seal);expect(p.batch.packet).toBe(packet);expect(p.started).toBeUndefined();
      await verifyCourier(p.batch.seal,'group-object',f.ids[2]);
      for(const to of groupQueueRecipients(seal))await verifyCourier({body:groupQueueBody(p.batch,to),publicKey:p.batch.publicKey,signature:p.batch.signatures[to]},'job',f.ids[2]);
    }finally{f.dispose();}
  });
  it('keeps an offline recipient grant scoped to its original owner while learning the new signing key, and rejects rollback',async()=>{
    const f=await setup();try{
      const grant=await signCourier('recipient-inbox',{protocol:'automesh-recipient-inbox-v1',from:f.ids[2],to:f.ids[3],courier:f.ids[0],nodeId,issuedAt:Date.now()-1,expiresAt:Date.now()+60000},f.owner);
      const source={url:'https://node.example',nodeId,address:f.ids[0],grant};
      const next=await upgradedDeliverySource(source,{address:f.ids[1],identityTransition:f.proof});
      validateQueueSource(next,f.ids[2],f.ids[3]);await verifyDeliverySourceKey(next);
      expect(next.grant).toEqual(grant);expect(next.address).toBe(f.ids[1]);
      await expect(upgradedDeliverySource(next,{address:f.ids[0],identityTransition:f.proof})).rejects.toThrow();
      await expect(verifyDeliverySourceKey({...next,nodeId:'e'.repeat(32)})).rejects.toThrow();
      expect(()=>validateQueueSource(next,f.ids[2],f.ids[2])).toThrow();
    }finally{f.dispose();}
  });
  it('never accepts a classical directory checkpoint after the local node pin has advanced to V2',async()=>{
    const f=await setup();let client:ReturnType<typeof createDirectoryClient>|undefined;try{
      const old={url:'https://node.example',nodeId,publicKey:f.proof.oldPublicKey},pin={...old,publicKey:f.proof.newPublicKey};
      client=createDirectoryClient({device:f.ids[2],identity:f.owner,guard:()=>{},authorities:()=>({[f.ids[2]]:old}),trustedAuthority:pin,
        request:async()=>({checkpoint:{publicKey:old.publicKey}})});
      await expect(client.policy(f.ids[2],'0'.repeat(64))).rejects.toThrow('device_checkpoint_invalid');
    }finally{client?.close();f.dispose();}
  });
});
