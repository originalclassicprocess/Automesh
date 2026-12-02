import { ATTACHMENT_PROTOCOL, validateAttachment } from '$lib/node/attachment-protocol';
import { createAttachmentManifest, type AttachmentManifest, type Attachment } from '$lib/node/attachment-crypto';
import { signCourier, verifyCourier } from '$lib/node/courier-crypto';
import { base64, unbase64, type Signed } from '$lib/node/offline-crypto';
import { COURIER_TTL } from '$lib/node/courier-protocol';
import { GROUP_QUEUE_PROTOCOL, validateGroupSeal } from '$lib/node/group-queue-protocol';
import type { FileOffer } from '$lib/chat/file-transfer';
import type { IdentityProvider } from '$lib/identity/identity';
import type { GroupEntry, GroupRoom } from './storage';

export type GroupNodeSeal = Signed<{protocol:string;group:string;message:string;author:string;hash:string;epoch:number;members:string[];expiresAt:number;lanOnly:boolean;sequence:number;attachment?:Attachment}>;
export type GroupFileKey = { attachment:Attachment; key:string; nonce:string };
export type GroupSharedPost = { group:string;hash:string;packet:string;seal:GroupNodeSeal;manifest?:AttachmentManifest;directReceipts?:(import('./protocol').GroupReceipt|import('./protocol').GroupSavedReceipt)[] };
export const groupFileContext = (group:string,epoch:number,members:string[]) =>
  JSON.stringify([GROUP_QUEUE_PROTOCOL,group,epoch,members]);
export function parseGroupFileKey(value:unknown):GroupFileKey|undefined {
  if(!value || typeof value!=='object')return;
  const key=value as GroupFileKey;
  try {
    validateAttachment(key.attachment);
    if(!/^[A-Za-z0-9_-]{43}$/.test(key.key)||!/^[A-Za-z0-9_-]{11}$/.test(key.nonce)||
        base64(unbase64(key.key))!==key.key||base64(unbase64(key.nonce))!==key.nonce)return;
    return {attachment:key.attachment,key:key.key,nonce:key.nonce};
  }catch{return;}
}
export async function createGroupFileKey(room:GroupRoom,offer:FileOffer,bytes:Uint8Array,from:string):Promise<GroupFileKey> {
  const m=await createAttachmentManifest(offer,bytes,from,groupFileContext(room.id,room.epoch??1,room.members));
  return {attachment:m.attachment,key:m.key,nonce:m.nonce};
}
export function groupNodeManifest(group:string,entry:GroupEntry):AttachmentManifest|undefined {
  const secret=parseGroupFileKey(entry.nodeFile),seal=entry.nodeSeal;
  if(!secret||!seal||!entry.file||entry.file.size!==secret.attachment.size||
      JSON.stringify(secret.attachment)!==JSON.stringify(seal.body.attachment))return;
  return {protocol:ATTACHMENT_PROTOCOL, ...secret, offer:entry.file, from:entry.from,
    to:groupFileContext(group,entry.epoch??1,entry.audience??seal.body.members), shared:seal};
}
export async function createGroupSeal(group:string,entry:GroupEntry,identity:IdentityProvider,lanOnly=false,sequence=1):Promise<GroupNodeSeal|undefined> {
  if(!entry.audience||entry.audience.length<2)return;
  return signCourier('group-object',{protocol:GROUP_QUEUE_PROTOCOL,group,message:entry.id,author:entry.from,hash:entry.hash,
    epoch:entry.epoch??1,members:entry.audience,expiresAt:Date.now()+COURIER_TTL,lanOnly,sequence,
    ...(entry.nodeFile?{attachment:entry.nodeFile.attachment}:{})},identity);
}
export function parseGroupSeal(value:unknown):GroupNodeSeal|undefined {
  try {
    const seal=value as GroupNodeSeal;
    validateGroupSeal(seal,Math.min(Date.now(),seal?.body?.expiresAt-1));return seal;
  }catch{return;}
}
export async function validGroupSealFor(group:string,entry:GroupEntry,seal:GroupNodeSeal) {
  if(!parseGroupSeal(seal)||seal.body.group!==group||seal.body.message!==entry.id||seal.body.author!==entry.from||
      seal.body.hash!==entry.hash||seal.body.epoch!==(entry.epoch??1)||
      JSON.stringify(seal.body.members)!==JSON.stringify(entry.audience)||
      JSON.stringify(seal.body.attachment)!==JSON.stringify(entry.nodeFile?.attachment))return false;
  try{await verifyCourier(seal,'group-object',entry.from);return true;}catch{return false;}
}
