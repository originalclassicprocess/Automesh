import {verifyGroupDelivery} from './group-delivery-proof';
import type { IdentityProvider } from '$lib/identity/identity';
import type { GroupNodeReference } from '$lib/groups/GroupController';
import type { GroupEntry, GroupNodeStatus } from '$lib/groups/storage';
import { deliveryFailure } from './delivery-diagnostics';
import { parseGroupSeal, type GroupNodeSeal, type GroupSharedPost } from '$lib/groups/node-object';
import { base64, unbase64, cipherDigest } from './offline-crypto';
import { attachmentHash, encryptAttachmentPart, validateSharedManifest, type AttachmentManifest } from './attachment-crypto';
import { signCourier, verifyCourier, type CourierJob } from './courier-crypto';
import { GROUP_QUEUE_PROTOCOL, groupQueueId, groupQueueBody, groupQueueRecipients, validateGroupBatch } from './group-queue-protocol';
import { COURIER_TTL, courierId } from './courier-protocol';
import { isValidAccountId } from '$lib/addressing/bech32m';
import { transferredPartBytes } from '$lib/chat/transfer-progress';
import { validGroupReceipt, validGroupSavedReceipt } from '$lib/groups/protocol';
import { verifyGroupReceipt, verifyGroupSavedReceipt } from '$lib/groups/mls';
export type GroupBatch={protocol:string;courier:string;from:string;id:string;expiresAt:number;packet:string;lanOnly:boolean;seal:GroupNodeSeal;publicKey:string;signatures:Record<string,string>};
export type SharedPending={batch:GroupBatch;ref:GroupNodeReference;manifest?:AttachmentManifest;started?:true;stored?:true;canceling?:true;custodian?:string};
export type SharedKnown={courier:string;expiresAt:number;ref:GroupNodeReference;status:'stored'|'finished';custodian:string};
export type SharedQueueState={pending:SharedPending[];known:Record<string,SharedKnown>};
export const emptySharedQueue=():SharedQueueState=>({pending:[],known:{}});
export function restoreSharedQueue(value:unknown):SharedQueueState {
  if(value===undefined)return emptySharedQueue();
  if(!value||typeof value!=='object')throw Error('invalid_group_queue_state');
  const s=value as SharedQueueState;
  if(!Array.isArray(s.pending)||s.pending.length>100||!s.known||typeof s.known!=='object'||Array.isArray(s.known)||Object.keys(s.known).length>4096)throw Error('invalid_group_queue_state');
  const reference=(ref:GroupNodeReference)=>ref?.shared===true&&courierId(ref.group)&&/^[a-f0-9]{64}$/.test(ref.hash)&&(ref.file===undefined||ref.file===true);
  const ids=new Set();
  for(const p of s.pending){
    validateGroupBatch(p.batch,p.batch?.courier,Math.min(Date.now(),p.batch?.expiresAt-1));
    if(ids.has(p.batch.id)||!reference(p.ref)||p.ref.hash!==p.batch.seal.body.hash||p.ref.group!==p.batch.seal.body.group||
        !!p.ref.file!==!!p.batch.seal.body.attachment||!!p.manifest!==!!p.ref.file&&!(p.canceling&&p.ref.file&&!p.manifest)||p.started!==undefined&&p.started!==true||p.stored!==undefined&&p.stored!==true||p.canceling!==undefined&&p.canceling!==true||p.custodian!==undefined&&!p.batch.seal.body.members.includes(p.custodian))throw Error('invalid_group_queue_state');
    if(p.manifest)validateSharedManifest(p.manifest,p.batch.from,groupQueueRecipients(p.batch.seal)[0],p.batch.id,p.batch.seal);
    ids.add(p.batch.id);
  }
  for(const [id,k]of Object.entries(s.known))if(!courierId(id)||!reference(k.ref)||!isValidAccountId(k.courier)||!isValidAccountId(k.custodian)||
      !Number.isSafeInteger(k.expiresAt)||!['stored','finished'].includes(k.status))throw Error('invalid_group_queue_state');
  return structuredClone(s);
}
type SharedPort={
  identity:IdentityProvider;address:string;active():boolean;enabled():boolean;node():{address:string}|null;
  state():SharedQueueState;update(state:SharedQueueState):void;persist():Promise<void>;
  request(path:string,body:unknown):Promise<any>;pace(ms:number):Promise<void>;wake():void;error(value:string):void;
  notification?(ref:GroupNodeReference,providers:unknown):Promise<unknown>;
  groups:{posts(includeStopped?:boolean):Iterable<GroupSharedPost>;eligible(ref:GroupNodeReference):boolean;
    record(ref:GroupNodeReference,statuses:Record<string,GroupNodeStatus>,storage:NonNullable<GroupEntry['nodeStorage']>,proofs?:NonNullable<GroupSharedPost['directReceipts']>):Promise<void>;
    load(ref:GroupNodeReference):Promise<Uint8Array|null>;activity?(ref:GroupNodeReference,active:boolean):void;
    progress?(ref:GroupNodeReference,bytes:number):void;canceling?(ref:GroupNodeReference,active:boolean):void};
};
export class SharedGroupOutbox {
  private uploadOffset=0;
  constructor(private port:SharedPort){}
  private current(){if(!this.port.active())throw Error('courier_stopped');}
  private async set(next:SharedQueueState){this.current();if(JSON.stringify(next)===JSON.stringify(this.port.state()))return;this.port.update(next);await this.port.persist();this.current();}
  async reconcileKeyUpgrade(){
    const pending=[...this.port.state().pending];if(!pending.length)return;
    const result=await this.port.request('/outbox/group/status',{ids:pending.map(p=>p.batch.id)});this.current();
    if(result?.protocol!==GROUP_QUEUE_PROTOCOL||!Array.isArray(result.objects)||result.objects.length>pending.length)throw Error('invalid_group_queue_status');
    for(const object of result.objects){
      const p=pending.find(p=>p.batch.id===object.id);
      if(!p||!['acknowledged','expired','canceled'].includes(object.status))throw Error('node_key_transition_invalid');
      await this.apply(p,object);
    }
  }
  private async prepare(post:GroupSharedPost):Promise<SharedPending> {
    const node=this.port.node();if(!node)throw Error('node_unavailable');
    await verifyCourier(post.seal,'group-object',post.seal.body.author);this.current();
    const id=groupQueueId(post.seal),ref:GroupNodeReference={group:post.group,hash:post.hash,shared:true,...post.manifest?{file:true}:{}};
    const batch:GroupBatch={protocol:GROUP_QUEUE_PROTOCOL,courier:node.address,from:this.port.address,id,
      expiresAt:post.seal.body.expiresAt,packet:base64(unbase64(post.packet.replaceAll('+','-').replaceAll('/','_').replaceAll('=',''))),
      lanOnly:post.seal.body.lanOnly,seal:post.seal,publicKey:'',signatures:{}};
    for(const peer of groupQueueRecipients(post.seal)){
      const proof=await signCourier('job',groupQueueBody(batch,peer),this.port.identity);this.current();
      batch.publicKey=proof.publicKey;batch.signatures[peer]=proof.signature;
    }
    return {batch,ref,...post.manifest?{manifest:post.manifest}:{}};
  }
  private async cancelPending(p:SharedPending,status?:any) {
    this.port.groups.canceling?.(p.ref,true);
    let object=status;
    if(!object){const result=await this.port.request('/outbox/group/status',{ids:[p.batch.id]});
      if(result?.protocol!==GROUP_QUEUE_PROTOCOL||!Array.isArray(result.objects)||result.objects.length>1)throw Error('invalid_group_queue_status');
      object=result.objects.find((value:any)=>value.id===p.batch.id);
      if(result.objects.length&&!object)throw Error('invalid_group_queue_status');}
    this.current();
    if(object){
      // Only the authenticated first custodian can remove this node's copy.
      // Never remove another uploader's copy on behalf of the local author.
      if(object.custodian===this.port.address&&['uploading','stored'].includes(object.status))
        await this.apply(p,await this.port.request('/outbox/group/cancel',{id:p.batch.id}));
      else {await this.apply(p,object);
        if(['uploading','stored'].includes(object.status))await this.set({...this.port.state(),pending:this.port.state().pending.filter(value=>value.batch.id!==p.batch.id),
          known:{...this.port.state().known,[p.batch.id]:{courier:p.batch.courier,ref:p.ref,expiresAt:p.batch.expiresAt,status:'stored',custodian:object.custodian}}});}
    }else await this.set({...this.port.state(),pending:this.port.state().pending.filter(value=>value.batch.id!==p.batch.id),
      known:{...this.port.state().known,[p.batch.id]:{courier:p.batch.courier,ref:p.ref,expiresAt:p.batch.expiresAt,status:'finished',custodian:p.custodian??this.port.address}}});
    this.port.groups.canceling?.(p.ref,false);
  }
  async cancel(ref:GroupNodeReference) {
    const matches=this.port.state().pending.filter(p=>p.ref.group===ref.group&&p.ref.hash===ref.hash&&p.batch.courier===this.port.node()?.address);
    if(!matches.length&&this.port.node()){
      const post=[...this.port.groups.posts(true)].find(post=>post.group===ref.group&&post.hash===ref.hash);
      if(post){const pending=await this.prepare(post);
        if(this.port.state().pending.length>=100)throw Error('courier_busy');
        await this.set({...this.port.state(),pending:[...this.port.state().pending,{...pending,canceling:true}]});matches.push(pending);}
    }
    for(const p of matches){
      await this.set({...this.port.state(),pending:this.port.state().pending.map(value=>value.batch.id===p.batch.id?{...value,canceling:true}:value)});
      try{await this.cancelPending(p);}catch(error){this.port.wake();throw error;}
    }
  }
  private async apply(p:SharedPending,result:any){
    const b=p.batch,{members,received,proofs}=await verifyGroupDelivery(b.seal,b.packet,result);this.current();
    // A node/client may stop between committing a relay's object and applying
    // its self-receipt. Reconcile it from durable local data, not only start/put.
    if(result.status==='stored'&&members.includes(this.port.address)&&!received.includes(this.port.address)){
      let saved=true;
      if(p.ref.file){
        const bytes=await this.port.groups.load(p.ref);this.current();
        try{saved=!!p.manifest&&!!bytes&&bytes.length===p.manifest.offer.size&&await attachmentHash(bytes)===p.manifest.offer.sha256;this.current();}
        finally{bytes?.fill(0);}
      }
      if(saved){
        const receipt=JSON.stringify(await signCourier('receipt',{protocol:'automesh-courier-v1',from:this.port.address,to:result.custodian,
          id:b.id,digest:await cipherDigest(b.packet)},this.port.identity));this.current();
        const answer=await this.port.request('/group-inbox/ack',{id:b.id.replaceAll('-',''),receipt});this.current();
        if(answer?.acknowledged!==true)throw Error('invalid_group_queue_status');
        received.push(this.port.address);
        if(received.length===members.length)result={...result,status:'acknowledged'};
      }
    }
    const statuses:Record<string,GroupNodeStatus>={};
    for(const peer of members){
      const phase=received.includes(peer)?'delivered':result.status==='stored'?'stored':result.status==='expired'?'expired':result.status==='canceled'?'canceled':undefined;
      if(!phase)continue;
      statuses[peer]=phase;
    }
    await this.port.groups.record(p.ref,statuses,{courier:b.courier,custodian:result.custodian,expiresAt:result.expiresAt,status:result.status},proofs);this.current();
    if(result.status==='uploading')return;
    const terminal=result.status!=='stored';
    await this.set({...this.port.state(),pending:terminal?this.port.state().pending.filter(v=>v.batch.id!==b.id):this.port.state().pending.map(v=>v.batch.id===b.id?{...v,started:true,stored:true,custodian:result.custodian}:v),
      known:{...this.port.state().known,[b.id]:{courier:b.courier,expiresAt:result.expiresAt,ref:p.ref,status:terminal?'finished':'stored',custodian:result.custodian}}});
  }
  private async fullyReceived(p:SharedPending) {
    const post=[...this.port.groups.posts(true)].find(post=>post.hash===p.ref.hash&&post.group===p.ref.group);
    const members=groupQueueRecipients(p.batch.seal);
    const proofs=post?.directReceipts??[];
    if(!members.every(peer=>proofs.some(proof=>proof.by===peer)))return false;
    for(const peer of members){
      const proof=proofs.find(proof=>proof.by===peer)!;
      if(proof.hash!==p.ref.hash||!(p.ref.file?validGroupSavedReceipt(proof):validGroupReceipt(proof))||
        !await(p.ref.file?verifyGroupSavedReceipt(p.ref.group,proof as any):verifyGroupReceipt(p.ref.group,proof as any)))return false;
      this.current();
    }
    return true;
  }
  private async finishAbsent(p:SharedPending) {
    const statuses=Object.fromEntries(groupQueueRecipients(p.batch.seal).map(peer=>[peer,'delivered' as const]));
    await this.port.groups.record(p.ref,statuses,{courier:p.batch.courier,custodian:p.custodian??p.batch.from,
      expiresAt:p.batch.expiresAt,status:'acknowledged'});this.current();
    await this.set({...this.port.state(),pending:this.port.state().pending.filter(value=>value.batch.id!==p.batch.id),
      known:{...this.port.state().known,[p.batch.id]:{courier:p.batch.courier,ref:p.ref,expiresAt:p.batch.expiresAt,
        status:'finished',custodian:p.custodian??p.batch.from}}});
  }
  async poll(health:any,lanOnly:boolean){
    if(health.groupQueueProtocol!==GROUP_QUEUE_PROTOCOL||!this.port.node())return;
    const node=this.port.node()!,now=Date.now();
    await this.set({...this.port.state(),known:Object.fromEntries(Object.entries(this.port.state().known).filter(([,k])=>k.expiresAt>now)),
      pending:this.port.state().pending});
    const pending=this.port.state().pending.filter(p=>p.batch.courier===node.address);
    for(const p of pending)if(p.canceling)this.port.groups.canceling?.(p.ref,true);
    const result=pending.length?await this.port.request('/outbox/group/status',{ids:pending.map(p=>p.batch.id)}):undefined;this.current();
    const statuses=new Map<string,any>();
    if(result){if(result.protocol!==GROUP_QUEUE_PROTOCOL||!Array.isArray(result.objects)||result.objects.length>100)throw Error('invalid_group_queue_status');
      for(const object of result.objects)statuses.set(object.id,object);}
    const direct=(p:SharedPending)=>health.groupDirectReceipts==='automesh-group-direct-receipts-v1'?
      ([...this.port.groups.posts(true)].find(post=>post.hash===p.ref.hash&&post.group===p.ref.group)?.directReceipts??[]):[];
    const notifications=async(p:SharedPending)=>!p.batch.lanOnly&&health.groupNotificationProtocol==='automesh-group-node-ready-v1'?
      await this.port.notification?.(p.ref,health.notificationProviders):undefined;
    for(const p of pending){
      let status=statuses.get(p.batch.id);
      const proofs=direct(p);
      if(status&&['uploading','stored'].includes(status.status)&&proofs.some(proof=>!status.directReceipts?.[proof.by])){
        status=await this.port.request('/outbox/group/receipts',{id:p.batch.id,notifications:status.status==='stored'?await notifications(p):undefined,directReceipts:direct(p)});this.current();statuses.set(p.batch.id,status);
      }
      if(p.canceling){try{await this.cancelPending(p,status);}catch(error){this.current();this.port.error(deliveryFailure(error));this.port.wake();}continue;}
      if(status)await this.apply(p,status);
      else if(await this.fullyReceived(p)){await this.finishAbsent(p);}
      else if(p.batch.expiresAt<=now)await this.apply(p,{protocol:GROUP_QUEUE_PROTOCOL,id:p.batch.id,status:'expired',
        custodian:p.custodian??this.port.address,expiresAt:p.batch.expiresAt,receipts:{}});
      else if(p.started)await this.set({...this.port.state(),pending:this.port.state().pending.map(v=>v.batch.id===p.batch.id?{...v,started:undefined,stored:undefined,custodian:undefined}:v)});
    }
    let added=0;
    for(const post of this.port.groups.posts()){
      if(!this.port.enabled())break;
      if(this.port.state().pending.length>=100||Object.keys(this.port.state().known).length>=4096||added>=4)break;
      const id=groupQueueId(post.seal);
      if(lanOnly&&!post.seal.body.lanOnly)continue;
      if(this.port.state().known[id]?.courier===node.address||this.port.state().pending.some(p=>p.batch.id===id))continue;
      if(post.manifest&&post.manifest.offer.size>(health.fileQueue?.maxFileBytes??0))continue;
      const ref:GroupNodeReference={group:post.group,hash:post.hash,shared:true,...post.manifest?{file:true}:{}};
      await verifyCourier(post.seal,'group-object',post.seal.body.author);this.current();
      const batch:GroupBatch={protocol:GROUP_QUEUE_PROTOCOL,courier:node.address,from:this.port.address,id,
        expiresAt:post.seal.body.expiresAt,packet:base64(unbase64(post.packet.replaceAll('+','-').replaceAll('/','_').replaceAll('=',''))),
        lanOnly:post.seal.body.lanOnly,seal:post.seal,publicKey:'',signatures:{}};
      for(const peer of groupQueueRecipients(post.seal)){
        const proof=await signCourier('job',groupQueueBody(batch,peer),this.port.identity);this.current();
        batch.publicKey=proof.publicKey;batch.signatures[peer]=proof.signature;
      }
      if(!this.port.groups.eligible(ref))continue;
      await this.set({...this.port.state(),pending:[...this.port.state().pending,{batch,ref,...post.manifest?{manifest:post.manifest}:{}}]});added++;
    }
    const fileCandidates=this.port.state().pending.filter(p=>p.batch.courier===node.address&&!p.stored&&!p.canceling&&p.manifest&&
      this.port.groups.eligible(p.ref));
    const fileId=fileCandidates.length?fileCandidates[this.uploadOffset++%fileCandidates.length].batch.id:undefined;
    let files=0,texts=0;
    for(const p of [...this.port.state().pending]){
      if(p.batch.courier!==node.address||p.stored||p.canceling||p.manifest&&(files>=1||p.batch.id!==fileId)||!p.manifest&&texts>=4)continue;
      if(p.manifest)files++;else texts++;
      let transferring=false;
      const activity=()=>{if(!transferring){transferring=true;this.port.groups.activity?.(p.ref,true);}};
      try{
        if(!this.port.enabled()&&!p.started)continue;
        if(!this.port.groups.eligible(p.ref))continue;
        const selfReceipt=groupQueueRecipients(p.batch.seal).includes(this.port.address)?JSON.stringify(await signCourier('receipt',{
          protocol:'automesh-courier-v1',from:this.port.address,to:this.port.address,id:p.batch.id,digest:await cipherDigest(p.batch.packet)},this.port.identity)):undefined;
        let status=statuses.get(p.batch.id);
        if(!status){if(!p.manifest)activity();status=await this.port.request('/outbox/group/start',{batch:p.batch,
          notifications:!p.manifest?await notifications(p):undefined,directReceipts:direct(p),...selfReceipt?{selfReceipt}:{}});this.current();await this.apply(p,status);}
        if(status.status!=='uploading')continue;
        if(status.custodian!==this.port.address){this.port.wake();continue;}
        activity();
        const received=new Set<number>(status.received);
        if(!Array.isArray(status.received)||status.received.some((n:unknown)=>!Number.isInteger(n)||Number(n)<0||Number(n)>=p.manifest!.attachment.chunks))throw Error('invalid_attachment_part');
        await this.set({...this.port.state(),pending:this.port.state().pending.map(v=>v.batch.id===p.batch.id?{...v,started:true}:v)});
        const m=p.manifest!,bytes=await this.port.groups.load(p.ref);this.current();
        const progress=()=>this.port.groups.progress?.(p.ref,transferredPartBytes(m.offer.size,m.attachment.chunkBytes,received));
        progress();
        if(!bytes)throw Error('attachment_source_missing');
        try{
          if(bytes.length!==m.offer.size||await attachmentHash(bytes)!==m.offer.sha256)throw Error('attachment_source_changed');
          this.current();
          let budget=8;
          for(let index=0;index<m.attachment.chunks&&budget>0;index++){
            if(received.has(index))continue;
            if(await this.fullyReceived(p))break;
            const part=await encryptAttachmentPart(m,index,bytes.subarray(index*m.attachment.chunkBytes,Math.min(bytes.length,(index+1)*m.attachment.chunkBytes)));this.current();
            try{const answer=await this.port.request('/outbox/file/part',{id:m.attachment.id,index,cipher:base64(part)});this.current();
              if(answer?.stored!==index)throw Error('invalid_attachment_status');}finally{part.fill(0);}
            received.add(index);budget--;
            progress();
            if(received.size<m.attachment.chunks)await this.port.pace(150);
          }
        }finally{bytes.fill(0);}
        if(await this.fullyReceived(p)){
          if(health.groupDirectReceipts==='automesh-group-direct-receipts-v1')await this.apply(p,await this.port.request('/outbox/group/receipts',{id:p.batch.id,directReceipts:direct(p)}));
          continue;
        }
        if(received.size===m.attachment.chunks){const committed=await this.port.request('/outbox/group/put',{id:p.batch.id,
          notifications:await notifications(p),directReceipts:direct(p),...selfReceipt?{selfReceipt}:{}});this.current();await this.apply(p,committed);}
        else this.port.wake();
      }catch(error){this.current();this.port.error(deliveryFailure(error));this.port.wake();}
      finally{if(transferring)this.port.groups.activity?.(p.ref,false);}
    }
  }
}
