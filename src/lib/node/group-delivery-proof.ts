import {verifyCourier} from './courier-crypto';
import {sha256Hex} from '$lib/chat/file-transfer';
import {unbase64} from './offline-crypto';
import {cipherDigest} from './offline-crypto';
import {GROUP_QUEUE_PROTOCOL,groupQueueRecipients,groupQueueId} from './group-queue-protocol';
import {validGroupReceipt,validGroupSavedReceipt,type GroupReceipt,type GroupSavedReceipt} from '$lib/groups/protocol';
import {verifyGroupReceipt,verifyGroupSavedReceipt} from '$lib/groups/mls';
import type {GroupNodeSeal} from '$lib/groups/node-object';
export async function verifyGroupDelivery(seal:GroupNodeSeal,packet:string,result:any){
  const members=groupQueueRecipients(seal) as string[],file=!!seal.body.attachment;
  if(result?.protocol!==GROUP_QUEUE_PROTOCOL||result.id!==groupQueueId(seal)||!['uploading','stored','acknowledged','expired','canceled'].includes(result.status)||
    !seal.body.members.includes(result.custodian)||!Number.isSafeInteger(result.expiresAt)||result.expiresAt<=0||result.expiresAt>seal.body.expiresAt)throw Error('invalid_group_queue_status');
  await verifyCourier(seal,'group-object',seal.body.author);
  const bytes=unbase64(packet);try{if(await sha256Hex(bytes)!==seal.body.hash)throw Error('invalid_group_queue_status');}finally{bytes.fill(0);}
  const packetDigest=await cipherDigest(packet);
  const received:string[]=[],proofs:(GroupReceipt|GroupSavedReceipt)[]=[];
  for(const [peer,text]of Object.entries(result.receipts??{})){
    if(!members.includes(peer)||typeof text!=='string'||text.length>16384)throw Error('invalid_group_queue_status');
    const receipt=JSON.parse(text);await verifyCourier(receipt,'receipt',peer);
    if(receipt.body.protocol!=='automesh-courier-v1'||receipt.body.from!==peer||receipt.body.to!==result.custodian||receipt.body.id!==result.id||receipt.body.digest!==packetDigest)throw Error('invalid_group_queue_status');
    received.push(peer);
  }
  for(const [peer,raw]of Object.entries(result.directReceipts??{})){
    if(!members.includes(peer)||!(file?validGroupSavedReceipt(raw):validGroupReceipt(raw)))throw Error('invalid_group_queue_status');
    const proof=raw as GroupReceipt|GroupSavedReceipt;
    if(proof.by!==peer||proof.hash!==seal.body.hash||!await(file?verifyGroupSavedReceipt(seal.body.group,proof as GroupSavedReceipt):verifyGroupReceipt(seal.body.group,proof as GroupReceipt)))throw Error('invalid_group_queue_status');
    if(!received.includes(peer))received.push(peer);proofs.push(proof);
  }
  if(result.status==='acknowledged'&&received.length!==members.length)throw Error('invalid_group_queue_status');
  return {members,received,proofs};
}
