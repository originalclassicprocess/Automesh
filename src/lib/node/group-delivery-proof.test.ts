import {expect,it,onTestFinished} from 'vitest';
import {WebCryptoIdentity} from '$lib/identity/webcrypto';
import {accountIdFromPublicKey} from '$lib/addressing/account-id';
import {sha256Hex} from '$lib/chat/file-transfer';
import {signGroupReceipt,signGroupSavedReceipt} from '$lib/groups/mls';
import {signCourier} from './courier-crypto';
import {base64,cipherDigest} from './offline-crypto';
import {GROUP_QUEUE_PROTOCOL,groupQueueId} from './group-queue-protocol';
import {verifyGroupDelivery} from './group-delivery-proof';
async function fixture(file=false){
 const users=await Promise.all([1,2,3].map(async n=>{const identity=new WebCryptoIdentity();await identity.fromSeed(new Uint8Array(32).fill(n));return{identity,address:await accountIdFromPublicKey(await identity.getPublicKeyBytes())};}));
 onTestFinished(()=>users.forEach(u=>u.identity.dispose()));const [author,receiver,outsider]=users,bytes=new Uint8Array([10,20,30,40]),packet=base64(bytes),group=crypto.randomUUID();
 const seal=await signCourier('group-object',{protocol:GROUP_QUEUE_PROTOCOL,group,message:crypto.randomUUID(),author:author.address,hash:await sha256Hex(bytes),epoch:1,sequence:1,members:[author.address,receiver.address],expiresAt:Date.now()+60000,lanOnly:false,
  ...file?{attachment:{protocol:'automesh-attachment-v1',id:'1'.repeat(32),size:1,chunks:1,chunkBytes:32768,bytes:17,digest:'2'.repeat(64)}}:{}},author.identity);
 const result={protocol:GROUP_QUEUE_PROTOCOL,id:groupQueueId(seal),status:'acknowledged',custodian:author.address,expiresAt:seal.body.expiresAt,receipts:{},directReceipts:{}};
 return {author,receiver,outsider,packet,group,seal,result};
}
it('accepts a signed original-recipient receipt but rejects another protocol or a mismatched packet',async()=>{
 const f=await fixture(),body={protocol:'automesh-courier-v1',from:f.receiver.address,to:f.author.address,id:f.result.id,digest:await cipherDigest(f.packet)};
 const result={...f.result,receipts:{[f.receiver.address]:JSON.stringify(await signCourier('receipt',body,f.receiver.identity))}};
 expect((await verifyGroupDelivery(f.seal,f.packet,result)).received).toEqual([f.receiver.address]);
 await expect(verifyGroupDelivery(f.seal,f.packet,{...result,receipts:{[f.receiver.address]:JSON.stringify(await signCourier('receipt',{...body,protocol:'another-protocol'},f.receiver.identity))}})).rejects.toThrow('invalid_group_queue_status');
 await expect(verifyGroupDelivery(f.seal,base64(new Uint8Array([1,2,3])),result)).rejects.toThrow('invalid_group_queue_status');
});
it('requires a full saved-file proof and rejects card/read ACKs, outsiders and an unproven terminal claim',async()=>{
 const f=await fixture(true),proof=await signGroupSavedReceipt(f.group,f.seal.body.hash,f.receiver.address,f.receiver.identity);
 expect((await verifyGroupDelivery(f.seal,f.packet,{...f.result,directReceipts:{[f.receiver.address]:proof}})).proofs).toEqual([proof]);
 for(const state of ['received','read'] as const){const card=await signGroupReceipt(f.group,{hash:f.seal.body.hash,by:f.receiver.address,state},f.receiver.identity);
  await expect(verifyGroupDelivery(f.seal,f.packet,{...f.result,directReceipts:{[f.receiver.address]:card}})).rejects.toThrow('invalid_group_queue_status');}
 await expect(verifyGroupDelivery(f.seal,f.packet,{...f.result,directReceipts:{[f.outsider.address]:await signGroupSavedReceipt(f.group,f.seal.body.hash,f.outsider.address,f.outsider.identity)}})).rejects.toThrow('invalid_group_queue_status');
 await expect(verifyGroupDelivery(f.seal,f.packet,f.result)).rejects.toThrow('invalid_group_queue_status');
});
