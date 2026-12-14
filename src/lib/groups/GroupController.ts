import {settingsNotices,restoreMembershipEvents} from './membership-events';
import {GROUP_STATE_PROTOCOL,controlFrames,controlToken,recoveryRoom,retainArchives,archiveSlot,parseGroupArchive,signRepairRecord,signLeaveRecord,sealGroupArchive,openGroupArchive,type GroupArchive} from './recovery';
import {groupRecoveryKey,groupContextFingerprint,verifyMembership} from './mls';
import {restoreGroups} from './storage';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '$lib/message/encoding';
import { COURIER_TTL } from '$lib/node/courier-protocol.js';
import type { IdentityProvider } from '$lib/identity/identity';
import { acceptGroupWelcome, createGroupKey, decryptGroupPost, encryptGroupPost, establishGroup, groupPacketHash,
  signGroupNotification, verifyGroupNotification, signGroupProfile, signGroupReceipt, signGroupWelcome, validateJoinKey, verifyGroupProfile, verifyGroupReceipt, verifyGroupWelcome } from './mls';
import { GroupMembership } from './GroupMembership';
import { appearanceKey, appearanceAllowed, newerAppearance, signGroupAppearance, verifyGroupAppearance, type GroupAppearance } from './appearance';
import { signGroupSavedReceipt, verifyGroupSavedReceipt } from './mls';
import type { GroupSavedReceipt } from './protocol';
import { GroupAttachments, type GroupFilePayload, type GroupFileStore, type StagedGroupFile } from './attachments';
import { createGroupFileKey, createGroupSeal, groupNodeManifest, validGroupSealFor, type GroupSharedPost, type GroupNodeSeal } from './node-object';
import { verifyCourier, signCourier, type CourierJob } from '$lib/node/courier-crypto';
import { base64, unbase64 } from '$lib/node/offline-crypto';
import { editGroupMentions, parseGroupMentions, type GroupMention } from './mentions';
import { groupActionToken, groupCanAddress, groupCanEdit, groupRecords, latestGroupAction, parseGroupAction,
  retainGroupActions, type GroupActionRequest } from './actions';
import { normalizeFileOffer, safeFileName, sameFileOffer, sha256Hex, MAX_FILE_BYTES, type FileOffer } from '$lib/chat/file-transfer';
import { GROUP_KEY_HISTORY, GROUP_RECEIPT_BATCH, MAX_GROUPS, MAX_GROUP_MEMBERS, groupMembers, groupTitle, isMembershipFrame, parseGroupFrame,
  GROUP_PREFIX, GROUP_CONTROL_BYTES, GROUP_SYNC_PAGE, GROUP_ACTION_PAGE, isGroupFileFrame, validNickname, type GroupFrame, type GroupProfile, type GroupReceipt, type GroupTransport } from './protocol';
import { epochOf, groupAudience, groupChronology, groupComposerDraft, groupEntryUnread, groupPeers, validPost, type GroupComposerDraft, type GroupEntry, type GroupNodeStatus, type GroupRoom, type GroupRooms } from './storage';

type GroupMessageFrame = Extract<GroupFrame, { type:'message' }>;
export type GroupNodeReference = { group: string; hash: string; file?: true; shared?:true };
export type GroupNodePost = GroupNodeReference & { id: string; peer: string; content: string; relay: boolean; offer?: FileOffer; sealed?:true };
const messageFrame=(group:string,entry:GroupEntry):GroupMessageFrame=>({type:'message',group,packet:entry.packet,...entry.nodeSeal?{seal:entry.nodeSeal}:{}});
const encoder = new TextEncoder();
const availableSince = (entry: GroupEntry) => entry.nodeSince ?? entry.sentAt;
const replayOrder = (a: GroupEntry, b: GroupEntry) =>
  (a.epoch ?? 1) - (b.epoch ?? 1) || (a.sentAt ?? 0) - (b.sentAt ?? 0);
const newerProfile = (profile: GroupProfile, previous?: GroupProfile) => !previous ||
  profile.revision > previous.revision || profile.revision === previous.revision && profile.nickname > previous.nickname;

type GroupPort = {
  self: string;
  identity: IdentityProvider;
  active(): boolean;
  contact(peer: string): boolean;
  allowed(peer: string): boolean;
  notificationRoute?(peer:string,route:import('$lib/notifications/state').NotificationRoute):Promise<void>;
  nickname?(): string;
  avatar?():string;
  readsEnabled?(): boolean;
  nodeEnabled?(): boolean;
  lanOnly?(): boolean;
  rooms(): GroupRooms;
  save(rooms: GroupRooms, file?: StagedGroupFile, forgetGroup?: string, removeFiles?: {group:string;hashes:string[]}): Promise<void>;
  trackTransfer?(group: string, hash: string): () => void;
  progress?(group: string, hash: string, bytes: number, uploading: boolean): void;
  files?: GroupFileStore;
  recoveryKey?():CryptoKey|null;
  welcomeFailed?(group: string): void;
  transport: GroupTransport;
};

function receiptBits(room: GroupRoom, entry: GroupEntry, receipt: GroupReceipt): number {
  const index = groupAudience(room, entry).indexOf(receipt.by);
  if (index < 0) return 0;
  const bit = 1 << index;
  return receipt.state === 'read' ? bit | (bit << MAX_GROUP_MEMBERS) : bit;
}

function withReceipt(entry: GroupEntry, receipt: GroupReceipt): GroupEntry {
  return { ...entry, receipts:[...(entry.receipts ?? []).filter(item => item.by !== receipt.by), receipt] };
}

export class GroupController {
  private tail: Promise<unknown> = Promise.resolve();
  private receivingFiles=new Set<string>();
  claimFileDownload(ref:GroupNodeReference):(()=>void)|undefined{
    const key=ref.group+':'+ref.hash;if(!this.port.active()||this.receivingFiles.has(key))return;
    this.receivingFiles.add(key);return()=>{this.receivingFiles.delete(key);};
  }
  private syncing = new Set<string>();
  private requestedSync = new Map<string, { epoch: number; known: string[]; seen?: number[]; actionKnown?: string }>();
  private peersWithActions = new Set<string>();
  private hellos = new Set<string>();
  private welcomed = new Set<string>();
  private peerEpochs = new Map<string, number>();
  private inventories = new Map<string, { id:string; part:number; epoch:number; at:number; known:string[]; seen:number[]; actions:string[] }>();
  private sendingInventories = new Set<string>();
  private pendingDrafts = new Map<string, GroupComposerDraft | undefined>();
  private savingDrafts = new Map<string, Promise<void>>();
  private contextReplies = new Set<string>();
  private futureArchives = new Map<string,GroupArchive>();
  private archivesShared = new Map<string,Set<string>>();
  private savedShared = new Map<string, Set<string>>();
  private readonly membership: GroupMembership;
  private readonly attachments?: GroupAttachments;
  constructor(private readonly port: GroupPort) {
    if (port.files) this.attachments = new GroupAttachments({ ...port, room:id => this.room(id), files:port.files });
    this.membership = new GroupMembership({
      ...port, save:(room,forget) => this.save(room,undefined,forget), deliver:(peer, frame) => this.deliver(peer, frame),
      changed:room => {
        for (const peer of groupPeers(room, this.port.self)) this.background(this.hello(room, peer));
      },
    });
  }

  private run<T>(action: () => Promise<T>): Promise<T> {
    const result = this.tail.then(() => {
      if (!this.port.active()) throw new Error('group_inactive');
      return action();
    });
    this.tail = result.catch(() => {});
    return result;
  }

  // Background synchronization is best effort. Its promises must be observed:
  // an account can close between scheduling and the serialized active check.
  private background(task:Promise<unknown>){void task.catch(()=>{});}

  private room(id: string) { return this.port.rooms().find(room => room.id === id); }

  async settled() {
    await this.tail;
    for (const [id, draft] of this.pendingDrafts) await this.saveDraft(id, draft ?? { text:'' });
  }

  saveDraft(id: string, value: GroupComposerDraft): Promise<void> {
    this.pendingDrafts.set(id, groupComposerDraft(value));
    const previous = this.savingDrafts.get(id);
    if (previous) return previous;
    const saving = this.run(async () => {
      while (this.pendingDrafts.has(id)) {
        const draft = this.pendingDrafts.get(id);
        this.pendingDrafts.delete(id);
        const room = this.room(id);
        if (!room || room.departed || room.leaving) return;
        if (JSON.stringify(room.composerDraft) !== JSON.stringify(draft)) {
          try { await this.save({ ...room, composerDraft:draft }); }
          catch (error) {
            if (!this.pendingDrafts.has(id)) this.pendingDrafts.set(id, draft);
            throw error;
          }
        }
      }
    }).finally(() => this.savingDrafts.delete(id));
    this.savingDrafts.set(id, saving);
    return saving;
  }
  private async save(room: GroupRoom, file?: StagedGroupFile, forget = false, removeFiles?: string[]) {
    if (!this.port.active()) throw new Error('group_inactive');
    if(this.port.recoveryKey?.()&&room.mls)room={...room,stateCapable:{...room.stateCapable,[this.port.self]:true}};
    if(this.port.recoveryKey?.()&&!room.receiveOnly&&room.mls&&room.owner===this.port.self){
      const settings=room.appearance?.find(a=>a.kind==='settings');
      if(!settings||settings.kind==='settings'&&settings.epoch!==epochOf(room)){
        const value=await signGroupAppearance(room.id,{kind:'settings',by:this.port.self,epoch:epochOf(room),
          revision:Math.max(Date.now(),(settings?.revision??0)+1),title:room.title,photo:settings?.photo??''},this.port.identity);
        room={...room,appearance:[...(room.appearance??[]).filter(a=>a.kind!=='settings'),value]};
      }
    }
    const rooms = this.port.rooms();
    const previous=rooms.find(value=>value.id===room.id);
    if(this.port.recoveryKey?.()&&!room.receiveOnly&&room.mls&&(!previous?.mls||controlToken(previous,this.port.self)!==controlToken(room,this.port.self)||epochOf(previous)!==epochOf(room))){
      const revision=Math.max(Date.now(),(room.recovery?.revision??0)+1),archives=[...room.recovery?.archives??[]];
      if(previous?.mls&&epochOf(previous)!==epochOf(room)){
        const change=room.changes?.find(change=>change.plan.epoch===epochOf(previous));
        if(change&&(change.plan.nextOwner===this.port.self||!previous.stateCapable?.[change.plan.nextOwner])){const frames:GroupFrame[]=[...change.leave?[change.leave]:[],change.plan,change.commit];
          archives.push(await this.archiveControls(previous,frames,revision,true));}
      }
      archives.push(await this.archiveControls(room,controlFrames(room,this.port.self),revision+1));
      room={...room,recovery:{...room.recovery,revision:revision+1,archives:retainArchives(archives)}};
    }else if(this.port.recoveryKey?.()&&!room.receiveOnly&&previous?.mls&&!room.mls){
      const change=room.changes?.find(change=>change.plan.epoch===epochOf(previous));
      if(change&&(change.plan.nextOwner===this.port.self||!previous.stateCapable?.[change.plan.nextOwner])){const revision=Math.max(Date.now(),(room.recovery?.revision??0)+1);
        const archive=await this.archiveControls(previous,[...change.leave?[change.leave]:[],change.plan,change.commit],revision,true);
        room={...room,recovery:{...room.recovery,revision,archives:retainArchives([...room.recovery?.archives??[],archive])}};}
    }
    if(this.port.recoveryKey?.()){
      const intents=[...room.leaves??[],...room.leaving?[room.leaving]:[]];
      let archives=room.recovery?.archives??[],revision=room.recovery?.revision??1;
      for(const intent of intents)if(!archives.some(a=>a.body.kind==='leave'&&a.body.from===this.port.self&&a.body.intent?.proof.signature===intent.proof.signature)){
        const members=room.members.includes(this.port.self)&&room.members.includes(intent.by)?room.members:previous?.members;
        if(!members?.includes(this.port.self)||!members.includes(intent.by))continue;
        revision=Math.max(Date.now(),revision+1);archives=retainArchives([...archives,await signLeaveRecord(room.id,this.port.self,members,intent,revision,this.port.identity)]);
      }
      if(archives!==room.recovery?.archives)room={...room,recovery:{...room.recovery,revision,archives}};
    }
    if(this.port.recoveryKey?.()&&!room.receiveOnly&&room.mls&&room.owner===this.port.self&&room.members.length>1&&
      !room.recovery?.archives.some(a=>a.body.kind==='roster'&&a.body.from===this.port.self&&a.body.epoch===epochOf(room))){
      const revision=Math.max(Date.now(),(room.recovery?.revision??0)+1),roster=await signCourier('group-state',{
        protocol:GROUP_STATE_PROTOCOL,kind:'roster' as const,group:room.id,from:this.port.self,epoch:epochOf(room),members:room.members,revision},this.port.identity);
      room={...room,recovery:{...room.recovery,revision,archives:retainArchives([...room.recovery?.archives??[],roster])}};
    }
    const updated = rooms.some(item => item.id === room.id)
      ? rooms.map(item => item.id === room.id ? room : item) : [...rooms, room];
    await this.port.save([...updated.filter(item => !item.departed), ...updated.filter(item => item.departed).slice(-MAX_GROUPS * 7)], file, forget ? room.id : undefined,
      removeFiles?.length ? {group:room.id,hashes:removeFiles} : undefined);
    for(const archive of room.recovery?.archives??[])if(archive.body.kind!=='checkpoint'&&archive.body.from===this.port.self&&
      !previous?.recovery?.archives.some(value=>value.signature===archive.signature)){
      for(const peer of archive.body.members)if(peer!==this.port.self)this.background(this.sendRecovery(room,peer));
    }
  }

  private async sendRecovery(room:GroupRoom,peer:string){
    const id=room.id+':'+peer,sent=this.archivesShared.get(id)??new Set<string>();this.archivesShared.set(id,sent);let count=0;
    for(const value of room.recovery?.archives??[]){
      if(value.body.kind==='checkpoint'||!value.body.members.includes(peer)||sent.has(value.signature))continue;
      if(!this.port.active()||!this.port.allowed(peer)||!this.port.transport.ready(peer))return;
      const frame={type:'state-archive' as const,group:room.id,value};
      if(encoder.encode(GROUP_PREFIX+JSON.stringify(frame)).length>GROUP_CONTROL_BYTES)continue;
      try{await this.port.transport.send(peer,frame);sent.add(value.signature);}catch{return;}
      if(++count>=16)return;
    }
  }
  private async archiveControls(room:GroupRoom,frames:GroupFrame[],revision:number,changes=false){
    return sealGroupArchive({protocol:GROUP_STATE_PROTOCOL,kind:changes?'changes':'controls',group:room.id,from:this.port.self,
      epoch:epochOf(room),members:room.members,revision},{frames},await groupRecoveryKey(room),this.port.identity);
  }
  prepareRecovery(){return this.run(async()=>{
    const key=this.port.recoveryKey?.();if(!key)return;
    for(let room of [...this.port.rooms()]){
      if(room.historyOnly)continue;
      await this.repairSavedInside(room.id);room=this.room(room.id)!;
      if(room.restorePending&&room.receiveOnly&&room.owner===this.port.self&&!room.plan&&room.members.every(peer=>peer===this.port.self||room.stateCapable?.[peer])){
        await this.membership.rotate({...room,receiveOnly:undefined,restorePending:undefined});room=this.room(room.id)!;
      }
      if(room.mls&&!room.receiveOnly&&!room.repair&&!room.plan&&(room.recoveryTarget??0)>epochOf(room)&&room.owner!==this.port.self)await this.requestRepair(room,'0'.repeat(64));
      if(room.restorePending&&room.receiveOnly&&room.owner!==this.port.self&&!room.repair)await this.requestRepair(room,'0'.repeat(64));
      room=this.room(room.id)!;
      if(room.receiveOnly||room.repair)continue;
      await this.refreshAppearanceInside(room.id);await this.saveOwnProfile(room.id);room=this.room(room.id)!;
      if(room.mls&&!room.recovery?.archives.some(a=>a.body.kind==='controls'&&a.body.from===this.port.self&&a.body.epoch===epochOf(room))){
        const revision=Math.max(Date.now(),(room.recovery?.revision??0)+1),archive=await this.archiveControls(room,controlFrames(room,this.port.self),revision);
        room={...room,recovery:{...room.recovery,revision,archives:retainArchives([...room.recovery?.archives??[],archive])}};
        await this.save(room);
      }
      const metadata=recoveryRoom(room),token=await sha256Hex(encoder.encode(JSON.stringify(metadata)));
      if(room.recovery?.backupToken===token)continue;
      const revision=Math.max(Date.now(),(room.recovery?.revision??0)+1);
      const checkpoint=await sealGroupArchive({protocol:GROUP_STATE_PROTOCOL,kind:'checkpoint',group:room.id,from:this.port.self,
        epoch:1,members:[this.port.self],revision,stateEpoch:epochOf(room)},metadata,key,this.port.identity);
      await this.save({...room,recovery:{...room.recovery,revision,backupToken:token,
        archives:retainArchives([...room.recovery?.archives??[],checkpoint])}});
    }
  });}
  *recoveryRecords():Iterable<GroupArchive>{
    if(!this.port.active())return;
    for(const room of this.port.rooms())for(const archive of room.recovery?.archives??[])yield archive;
  }
  repairGroup(id:string){return this.run(async()=>{const room=this.room(id);if(room)await this.requestRepair(room,room.mls?undefined:'0'.repeat(64));});}
  private async requestRepair(room:GroupRoom,context?:string){
    if(room.owner===this.port.self||room.departed||room.leaving)return;
    if(room.repair){this.background(this.sendRecovery(room,room.owner));return;}
    const draft=await createGroupKey(room,this.port.self,this.port.identity),revision=Math.max(Date.now(),(room.recovery?.revision??0)+1);
    const request=await signRepairRecord(room.id,this.port.self,{type:'request',to:room.owner,id:crypto.randomUUID(),epoch:epochOf(room),
      context:context??(room.mls?await groupContextFingerprint(room):'0'.repeat(64)),packet:draft.packet},revision,this.port.identity);
    await this.save({...room,repair:{request,draft},recovery:{...room.recovery,revision,archives:retainArchives([...room.recovery?.archives??[],request])}});
  }
  private recoveredEvents(room:GroupRoom,target:string,changes:{plan:{change:string;epoch:number}}[]){
    const ids=new Set(changes.map(c=>c.plan.change)),last=changes.at(-1)!;
    return restoreMembershipEvents([...(room.membershipEvents??[]).filter(e=>!ids.has(e.id)),{
      id:last.plan.change,epoch:last.plan.epoch+1,kind:'recovered',actor:target,target,actorName:room.profiles?.[target]?.nickname}]);
  }
  private async handleRepair(room:GroupRoom,record:GroupArchive){
    const repair=record.body.repair;if(!repair)return;
    if(repair.type==='welcome'){
      const [remove,add]=repair.changes;
      if(remove.plan.key||remove.plan.rotate||remove.plan.target!==repair.to||remove.plan.members.includes(repair.to)||remove.commit.welcome||
        add.plan.rotate||!add.plan.key||add.plan.target!==repair.to||!add.commit.welcome||add.plan.epoch!==remove.plan.epoch+1||
        remove.plan.owner!==record.body.from||add.plan.owner!==record.body.from||remove.plan.nextOwner!==record.body.from||add.plan.nextOwner!==record.body.from||
        JSON.stringify(add.plan.members)!==JSON.stringify([...remove.plan.members,repair.to]))return;
    }
    if(repair.type==='welcome'&&repair.to!==this.port.self){
      if(record.body.from!==repair.changes[1].plan.owner||!room.members.includes(repair.to)||
        !repair.changes.every(change=>room.changes?.some(known=>known.plan.change===change.plan.change&&known.commit.packet===change.commit.packet)))return;
      for(const change of repair.changes)if(!await verifyMembership(change.plan,change.plan.owner)||!await verifyMembership(change.commit,change.plan.nextOwner))return;
      await this.run(async()=>{const current=this.room(room.id);if(!current)return;
        await this.save({...current,membershipEvents:this.recoveredEvents(current,repair.to,repair.changes),memberSince:{...current.memberSince,[repair.to]:Math.min(current.memberSince?.[repair.to]??repair.since,repair.since)},
          recovery:{...current.recovery,revision:current.recovery?.revision??1,archives:retainArchives([...current.recovery?.archives??[],record])}});});return;
    }
    if(repair.to!==this.port.self)return;
    if(repair.type==='request'){
      if(room.receiveOnly||room.owner!==this.port.self||record.body.from===this.port.self||!this.port.allowed(record.body.from)||
        !room.members.includes(record.body.from)&&room.repairing?.signature!==record.signature||room.recovery?.applied?.includes(record.signature))return;
      if(room.repairing&&room.repairing.signature!==record.signature)return;
      // A request from before this member's fresh admission is obsolete. A
      // newer control archive alone cannot prove private sender state is safe:
      // saving the repair request itself can publish such an archive.
      if(room.repairing?.signature!==record.signature&&((room.memberSince?.[record.body.from]??1)>repair.epoch||
        room.changes?.some(change=>change.plan.target===record.body.from&&change.plan.key&&change.plan.key!==repair.packet&&change.plan.epoch>=repair.epoch)))return;
      // Matching public context does not prove that the requester's private
      // sender state is safe to reuse. A signed fresh-leaf request still needs
      // a response; silently ignoring it leaves that member unable to send.
      if(!await validateJoinKey({...room,members:[...room.members.filter(p=>p!==record.body.from),record.body.from]},record.body.from,repair.packet))return;
      await this.run(async()=>{
        let current=this.room(room.id);if(!current||current.owner!==this.port.self||current.receiveOnly||current.leaving||current.plan||!current.members.includes(record.body.from)&&current.repairing?.signature!==record.signature)return;
        await this.save({...current,repairing:record,repairingSince:current.repairingSince??current.memberSince?.[record.body.from]??epochOf(current)});current=this.room(room.id)!;
        const changes=await this.membership.recover(current,record.body.from,repair.packet);
        current=this.room(room.id)!;
        const revision=Math.max(Date.now(),(current.recovery?.revision??0)+1);
        let result=await signRepairRecord(room.id,this.port.self,{type:'welcome',to:record.body.from,request:repair.id,since:current.repairingSince??repair.epoch,changes},revision,this.port.identity);
        result=await signCourier('group-state',{...result.body,members:current.members},this.port.identity);
        await this.save({...current,repairing:undefined,repairingSince:undefined,membershipEvents:this.recoveredEvents(current,record.body.from,changes),memberSince:{...current.memberSince,[record.body.from]:current.repairingSince??repair.epoch},recovery:{...current.recovery,revision,
          applied:[...current.recovery?.applied??[],record.signature].slice(-321),archives:retainArchives([...current.recovery?.archives??[],result])}});
      });
      const current=this.room(room.id);if(current)this.background(this.sendRecovery(current,record.body.from));
    }else{
      const pending=room.repair,request=pending?.request.body.repair;
      if(!pending||request?.type!=='request'||repair.since>request.epoch||request.id!==repair.request||request.to!==record.body.from||room.owner!==record.body.from)return;
      const [remove,add]=repair.changes;
      if(remove.plan.key||remove.plan.target!==this.port.self||remove.plan.owner!==room.owner||remove.plan.nextOwner!==room.owner||
        remove.plan.members.includes(this.port.self)||add.plan.epoch!==remove.plan.epoch+1||add.plan.target!==this.port.self||
        add.plan.owner!==room.owner||add.plan.nextOwner!==room.owner||add.plan.key!==pending.draft.packet||!add.commit.welcome||
        JSON.stringify(add.plan.members)!==JSON.stringify([...remove.plan.members,this.port.self]))return;
      for(const change of repair.changes)if(!await verifyMembership(change.plan,room.owner)||!await verifyMembership(change.commit,room.owner))return;
      const mls=await acceptGroupWelcome({...room,members:add.plan.members,epoch:add.plan.epoch+1,draft:pending.draft,mls:undefined},add.commit.welcome);
      await this.run(async()=>{
        const current=this.room(room.id);if(!current?.repair||current.repair.request.signature!==pending.request.signature||current.owner!==record.body.from||epochOf(current)>add.plan.epoch+1||current.leaving||current.departed)return;
        await this.save({...current,mls,epoch:add.plan.epoch+1,members:add.plan.members,membershipEvents:this.recoveredEvents(current,this.port.self,repair.changes),memberSince:{...current.memberSince,[this.port.self]:repair.since},receiveOnly:undefined,restorePending:undefined,recoveryOffer:undefined,recoveryTarget:undefined,repair:undefined,offer:undefined,plan:undefined,draft:undefined,
          keys:{},welcome:undefined,welcomeProof:undefined,changes:repair.changes,
          ...(current.mls?{pastStates:[...current.pastStates??[],{mls:current.mls,epoch:epochOf(current),members:current.members}].slice(-2)}:{}),
          recovery:{...current.recovery,revision:current.recovery?.revision??1,archives:retainArchives([...current.recovery?.archives??[],record])}});
      });
      for(const peer of room.members)if(peer!==this.port.self)this.background(this.hello(this.room(room.id)!,peer));
    }
  }
  async replayRecovery(){
    for(let pass=0;pass<24;pass++){
      const before=this.port.rooms().map(room=>[room.id,epochOf(room),!!room.mls]).join('|');
      const controls=[...this.recoveryRecords(),...this.futureArchives.values()].sort((a,b)=>Number(a.body.kind==='checkpoint')-Number(b.body.kind==='checkpoint')||a.body.epoch-b.body.epoch||a.body.revision-b.body.revision);
      for(const value of controls)await this.receiveRecovery(value).catch(()=>{});
      if(before===this.port.rooms().map(room=>[room.id,epochOf(room),!!room.mls]).join('|'))break;
    }
  }
  async receiveRecovery(value:unknown){
    const archive=parseGroupArchive(value);if(!archive||!archive.body.members.includes(this.port.self)||!this.port.active())return;
    if(this.port.rooms().some(r=>r.id===archive.body.group&&r.historyOnly))return;
    await verifyCourier(archive,'group-state',archive.body.from);
    let room=this.room(archive.body.group);
    if(archive.body.kind==='roster'){
      // A roster is discovery metadata, never a substitute for private MLS keys
      // or explicit acceptance when this account has no recovery checkpoint.
      if(archive.body.from===this.port.self||!room&&!this.port.contact(archive.body.from)||room?.departed||room?.leaving)return;
      if(room&&room.owner!==archive.body.from)return;
      await this.run(async()=>{const current=this.room(archive.body.group);
        if(current?.departed||current?.leaving||current&&current.owner!==archive.body.from)return;
        if(!current&&this.port.rooms().filter(r=>!r.departed).length>=MAX_GROUPS)return;
        if(current&&(current.recoveryTarget??0)>=archive.body.epoch&&current.recovery?.archives.some(a=>a.signature===archive.signature))return;
        await this.save({...current??{id:archive.body.group,title:'Group',owner:archive.body.from,members:archive.body.members,epoch:archive.body.epoch,keys:{},entries:[],activityAt:Date.now()},
          ...!current?.mls?{recoveryOffer:archive}:{},recoveryTarget:Math.max(current?.recoveryTarget??0,archive.body.epoch),
          recovery:{...current?.recovery,revision:current?.recovery?.revision??1,archives:retainArchives([...current?.recovery?.archives??[],archive])}});
      });
      room=this.room(archive.body.group);
      if(room?.mls&&archive.body.epoch===epochOf(room)&&JSON.stringify(archive.body.members)!==JSON.stringify(room.members)&&!room.repair&&!room.receiveOnly)
        await this.run(async()=>{const current=this.room(archive.body.group);if(current&&!current.plan)await this.requestRepair(current);});
      return;
    }
    if(archive.body.kind==='leave'){
      if(room&&!room.departed&&archive.body.intent)await this.receive(archive.body.from,archive.body.intent,undefined,archive.body.from===this.port.self);return;
    }
    if(archive.body.kind==='repair'){
      if(room&&!room.departed&&!room.leaving){
        if(archive.body.repair?.type==='welcome'&&room.members.includes(archive.body.from)&&!room.recovery?.archives.some(a=>a.signature===archive.signature))
          await this.run(async()=>{const current=this.room(archive.body.group);if(current)await this.save({...current,recovery:{...current.recovery,revision:current.recovery?.revision??1,archives:retainArchives([...current.recovery?.archives??[],archive])}});});
        await this.handleRepair(this.room(room.id)!,archive);
      }return;
    }
    if(archive.body.kind==='checkpoint'){
      if(archive.body.from!==this.port.self||!this.port.recoveryKey?.())return;
      // A local leave/deletion is authoritative. A delayed backup must never
      // resurrect a departed chat or overwrite its retained conversation.
      if(room?.departed||room?.leaving||room?.offer||room?.draft)return;
      const restored=restoreGroups([await openGroupArchive(archive,this.port.recoveryKey()!)])[0];
      if(!restored||epochOf(restored)!==archive.body.stateEpoch||restored.id!==archive.body.group||!restored.members.includes(this.port.self)&&!restored.departed||
        restored.departed&&restored.departed!==this.port.self||this.port.rooms().filter(r=>!r.departed).length>=MAX_GROUPS&&!room)return;
      const rejoined=room?.changes?.some(change=>change.plan.key&&change.plan.target===this.port.self&&change.plan.epoch>=epochOf(restored));
      if(room?.mls&&(restored.leaving||restored.departed)&&!rejoined){
        // A more recent self-signed exit on another device also cancels this
        // device's membership. Do not copy that device's MLS private leaf.
        const localCheckpoint=room.recovery?.archives.find(a=>a.body.kind==='checkpoint'&&a.body.from===this.port.self);
        if(localCheckpoint&&localCheckpoint.body.revision>=archive.body.revision)return;
        await this.leave(room.id,restored.plan?.nextOwner,true);return;
      }
      if(room?.mls&&room.plan?.rotate){
        const rotation=restored.changes?.find(change=>change.plan.rotate&&change.plan.change===room!.plan!.change&&change.plan.epoch===room!.plan!.epoch);
        if(rotation&&restored.mls&&await verifyMembership(rotation.plan,this.port.self)&&await verifyMembership(rotation.commit,this.port.self)){
          await this.run(async()=>{const current=this.room(restored.id);if(!current||current.departed||current.leaving)return;
            await this.save({...restored,receiveOnly:true,restorePending:undefined,repair:undefined,entries:current.entries,actions:current.actions,
              recovery:{revision:Math.max(current.recovery?.revision??0,archive.body.revision),archives:retainArchives([...current.recovery?.archives??[],archive])}});
          });return;
        }
      }
      if(room?.mls){
        if(room.recovery?.archives.some(value=>value.signature===archive.signature))return;
        await this.run(async()=>{const current=this.room(archive.body.group);if(!current)return;
          await this.save({...current,recovery:{...current.recovery,revision:Math.max(current.recovery?.revision??0,archive.body.revision),
            archives:retainArchives([...current.recovery?.archives??[],archive])}});});return;
      }
      await this.run(async()=>{
        const current=this.room(restored.id);if(current?.mls||current?.departed||current?.leaving)return;
        await this.save({...restored,repair:undefined,receiveOnly:true,restorePending:true,entries:current?.entries??[],actions:current?.actions,
          recovery:{revision:archive.body.revision,archives:retainArchives([...current?.recovery?.archives??[],archive])}});
      });
      return;
    }
    if(!room||room.departed||room.leaving&&archive.body.from===this.port.self)return;
    if(!room.members.includes(archive.body.from)||!this.port.allowed(archive.body.from))return;
    if(room.recovery?.applied?.includes(archive.signature))return;
    if(archive.body.epoch>epochOf(room)+24)return;
    if(archive.body.epoch>epochOf(room)){
      const slot=room.id+':'+archiveSlot(archive);
      const previous=this.futureArchives.get(slot);
      if(previous&&previous.body.revision>=archive.body.revision)return;
      // Undecryptable future input must never evict a verified durable control
      // or grow memory without bound. The node inbox can retry on its next scan.
      const total=[...this.futureArchives.values()].reduce((n,a)=>n+(a.body.cipher?.length??0),0);
      if(this.futureArchives.size<512&&total+(archive.body.cipher?.length??0)-(previous?.body.cipher?.length??0)<=2*1024*1024)
        this.futureArchives.set(slot,archive);
      return;
    }
    if(!room.mls)return;
    // Never use a newer encrypted archive as authority to replace MLS secrets.
    // Catch-up processes the signed, authorized commits from the current epoch.
    if(archive.body.epoch!==epochOf(room)||JSON.stringify(archive.body.members)!==JSON.stringify(room.members))return;
    let payload:{frames:unknown[]};
    try{payload=await openGroupArchive(archive,await groupRecoveryKey(room)) as {frames:unknown[]};}
    catch(error){
      // Only a signed current-owner archive can request branch repair. Arbitrary
      // members cannot force key rotations by sending undecryptable ciphertext.
      if(archive.body.from===room.owner&&room.owner!==this.port.self&&!room.repair&&!room.receiveOnly)
        await this.run(async()=>{const current=this.room(archive.body.group);if(current&&!current.plan)await this.requestRepair(current);});
      throw error;
    }
    if(!Array.isArray(payload?.frames)||payload.frames.length>64)return;
    const frames=payload.frames.map(parseGroupFrame);
    if(frames.some(frame=>!frame||frame.group!==room!.id||!['group-leave','group-plan','group-commit','appearance','sync','settings-notice'].includes(frame.type)))return;
    this.futureArchives.delete(room.id+':'+archiveSlot(archive));
    for(const frame of frames)await this.receive(archive.body.from,frame,undefined,archive.body.from===this.port.self);
    await this.run(async()=>{
      room=this.room(archive.body.group);if(!room)return;
      await this.save({...room,stateCapable:{...room.stateCapable,[archive.body.from]:true},recovery:{...room.recovery,revision:archive.body.from===this.port.self?Math.max(room.recovery?.revision??0,archive.body.revision):room.recovery?.revision??1,
        archives:retainArchives([...room.recovery?.archives??[],archive]),
        applied:[...room.recovery?.applied??[],archive.signature].slice(-321)}});
    });
  }

  private async deliver(peer: string, value: GroupFrame) {
    let entry: GroupEntry | undefined;
    if (value.type === 'message') {
      const room = this.room(value.group);
      if (!room?.mls || room.leaving || (room.plan && !room.plan.key) || !room.members.includes(peer) ||
        this.peerEpochs.get(room.id + ':' + peer) !== epochOf(room)) return;
      const control = room.actions?.find(item => item.packet === value.packet);
      if (control && (!room.members.includes(control.from) || !groupAudience(room, control).includes(peer) ||
          epochOf(room) - (control.epoch ?? 1) >= GROUP_KEY_HISTORY || !this.peersWithActions.has(room.id + ':' + peer))) return;
      entry = room.entries.find(item => item.from === this.port.self && item.packet === value.packet);
      if (room.entries.some(item=>item.packet===value.packet&&(item.hidden||item.transferStopped))) return;
    }
    if (!this.port.active() || !this.port.allowed(peer) || !this.port.transport.ready(peer)) return;
    const stop = entry && !entry.file ? this.port.trackTransfer?.(value.group, entry.hash) : undefined;
    try { await this.port.transport.send(peer, value); }
    catch { /* The next sync can retry the packet. */ }
    finally { stop?.(); }
  }

  private relay(room: GroupRoom, frame: GroupFrame, skip?: string) {
    for (const peer of room.members) if (peer !== this.port.self && peer !== skip)
      void this.deliver(peer, frame);
  }

  async create(title: string, selected: string[]): Promise<string> {
    return this.run(async () => {
      const members = [this.port.self, ...selected];
      if (!groupTitle(title) || !selected.length || !groupMembers(members) || selected.some(peer => !this.port.contact(peer)) ||
        this.port.rooms().filter(room => !room.departed).length >= MAX_GROUPS) throw new Error('group_invalid_selection');
      const room: GroupRoom = { id:crypto.randomUUID(), title, members, owner:this.port.self, keys:{}, entries:[], activityAt:Date.now() };
      await this.save(room);
      for (const peer of selected) this.background(this.hello(room, peer));
      return room.id;
    });
  }

  async accept(id: string) {
    return this.run(async () => {
      const room = this.room(id);
      if (!room || room.departed || room.owner === this.port.self || room.mls || !this.port.contact(room.owner)) throw new Error('group_invite_unavailable');
      if(room.recoveryOffer){await this.requestRepair(room,'0'.repeat(64));return;}
      const accepted = room.draft ? room : { ...room, draft:await createGroupKey(room, this.port.self, this.port.identity) };
      if (!room.draft) await this.save(accepted);
      for (const peer of room.members) if (peer !== this.port.self) this.background(this.hello(accepted, peer));
    });
  }

  invite(id: string, peer: string) {
    return this.changeMembership(id, room => {if(room.receiveOnly)throw Error('group_message_unavailable');return this.membership.invite(room,peer);});
  }

  exclude(id: string, peer: string) {
    return this.changeMembership(id, room => {if(room.receiveOnly)throw Error('group_message_unavailable');return this.membership.exclude(room,peer);});
  }

  leave(id: string, successor?: string, forget = false) {
    if(this.room(id)?.historyOnly&&forget)return this.run(async()=>{await this.port.save(this.port.rooms().filter(r=>r.id!==id),undefined,id);});
    return this.changeMembership(id, room => this.membership.leave(room, successor, forget));
  }

  private changeMembership(id: string, action: (room: GroupRoom) => Promise<void>) {
    return this.run(async () => {
      const room = this.room(id);
      if (!room || room.historyOnly || room.departed) throw new Error('group_change_unavailable');
      await action(await this.signedWelcome(room));
    });
  }

  resumeMembership() {
    return this.run(async () => {
      for (const room of this.port.rooms()) {
        if(room.historyOnly)continue;
        if (room.plan || room.leaves?.length) {
          if(!room.receiveOnly||room.leaving)await this.membership.resume(room).catch(() => {});
        }
        // Repair resumption is scheduled outside this serial mutation to avoid
        // nesting the controller queue. Its request and draft are durable.
        const current=this.room(room.id);if(current?.repairing)queueMicrotask(()=>void this.handleRepair(current,current.repairing!).catch(()=>{}));
        if(current?.repair)this.background(this.sendRecovery(current,current.owner));
      }
    });
  }

  async sendNotificationRoute(group:string,peer:string,route:import('$lib/notifications/state').NotificationRoute){
    const room=this.room(group);
    if(!this.port.active()||!room?.mls||room.departed||room.leaving||!room.members.includes(peer)||peer===this.port.self||!this.port.allowed(peer))return;
    await this.deliver(peer,await signGroupNotification(group,epochOf(room),this.port.self,route,this.port.identity));
  }

  async send(id: string, text: string, replyTo?: string, attachment?: GroupFilePayload, mentions?: GroupMention[], forwarded = false, packRequest?: {id:string;name:string}) {
    return this.run(async () => {
      const room = this.room(id);
      if (attachment && (!this.attachments || attachment.bytes.length > MAX_FILE_BYTES)) throw new Error('group_file_unavailable');
      const postId = crypto.randomUUID();
      const details=attachment?.details?{...attachment.details}:undefined,voice=details?.voice;
      if(details)delete details.voice;
      const file = attachment && { id:postId, name:safeFileName(attachment.name), mime:attachment.mime,
        size:attachment.bytes.length, sha256:await sha256Hex(attachment.bytes), details:details&&Object.keys(details).length?details:undefined };
      const trimStart = text.length - text.trimStart().length;
      const trimmedText = text.trim();
      const moved = parseGroupMentions(trimmedText, mentions?.map(([start, end, peer]) =>
        [start - trimStart, end - trimStart, peer]))?.filter(([, , peer]) =>
        peer !== this.port.self && room?.members.includes(peer) && this.port.allowed(peer));
      const previous = new Map(groupChronology(room?.entries ?? []).filter(entry => room?.members.includes(entry.from))
        .map(entry => [entry.from, entry.id]));
      const after = [...previous.values()];
      const nodeFile=room?.mls&&room.members.length>1&&file&&attachment
        ? await createGroupFileKey(room,file,attachment.bytes,this.port.self) : undefined;
      const post = { ...(voice?{voice}:{}),id:postId, from:this.port.self, text:trimmedText || file?.name || '', sentAt:Date.now(), replyTo,
        ...(after.length ? { after } : {}),
        ...(forwarded ? { forwarded:true as const } : {}), ...(packRequest ? {packRequest} : {}),
        ...(file ? { file } : {}), ...(nodeFile?{nodeFile}:{}), ...(moved?.length ? { mentions:moved } : {}) };
      if (!room?.mls || room.receiveOnly || room.repair || (room.plan && !room.plan.key) || room.leaving || !validPost(post)) throw new Error('group_message_unavailable');
      if (replyTo !== undefined && !room.entries.some(entry => entry.id === replyTo)) throw new Error('group_reply_unavailable');
      const profile = await this.ownProfile(room);
      const { mls, entry } = await encryptGroupPost(room, post, this.port.identity, profile);
      const saved = { ...entry, nodeSeal:await createGroupSeal(id,entry,this.port.identity,this.port.lanOnly?.(),(room.nodeSequence??0)+1), nodeSince:post.sentAt, ...(attachment ? { fileReady:true as const } : {}) };
      const next = { ...room, mls, nodeSequence:(room.nodeSequence??0)+1, entries:[...room.entries, saved], activityAt:post.sentAt,
        ...(profile ? { profiles:{ ...room.profiles, [profile.by]:profile } } : {}) };
      if (room.actions) next.actions = retainGroupActions(next, room.actions);
      await this.save(next, attachment && { group:id, hash:entry.hash, bytes:attachment.bytes });
      this.relay(next, messageFrame(id,saved));
      for (const peer of groupPeers(next, this.port.self)) {
        if (this.peerEpochs.get(id + ':' + peer) !== epochOf(next)) this.background(this.hello(next, peer));
      }
      return entry.id;
    });
  }

  actOnMessage(group: string, request: GroupActionRequest) {
    return this.run(async () => {
      const room = this.room(group), from = this.port.self;
      if (!room?.mls || room.receiveOnly || room.repair || room.departed || room.leaving || room.plan && !room.plan.key || !room.members.includes(from))
        throw new Error('group_message_unavailable');
      const target = room.entries.find(entry => entry.id === request.targetId && !entry.hidden);
      if (request.targetId !== null && (!target || !groupCanAddress(room, target))) throw new Error('group_message_unavailable');
      const previous = latestGroupAction(room, from, request);
      const revision = (previous?.revision ?? 0) + 1;
      let value: unknown;
      if (request.kind === 'edit') {
        if (!target || target.from !== from || !groupCanEdit(target))
          throw new Error('group_message_unavailable');
        if ((previous?.revision ?? 0) !== request.previousRevision) throw new Error('message_edit_changed');
        const before = previous?.kind === 'edit' ? previous : target;
        const text = request.text.trim();
        if (text === before.text) return;
        value = { ...request, revision, text, mentions:editGroupMentions(before.text, text, before.mentions ?? [])
          .filter(([, , peer]) => room.members.includes(peer) && this.port.allowed(peer)) };
      } else if (request.kind === 'reaction') {
        value = { ...request, revision, emoji:previous?.kind === 'reaction' && previous.emoji === request.emoji ? null : request.emoji };
      } else {
        if ((previous?.targetId ?? null) === request.targetId) return;
        value = { ...request, revision };
      }
      const action = parseGroupAction(value);
      if (!action) throw new Error(request.kind === 'edit' ? 'message_too_large' : 'group_message_unavailable');
      const now = Date.now();
      const { mls, entry } = await encryptGroupPost(room, { id:crypto.randomUUID(), from, text:'', sentAt:now, action }, this.port.identity);
      const saved={...entry,nodeSeal:await createGroupSeal(group,entry,this.port.identity,this.port.lanOnly?.(),(room.nodeSequence??0)+1),nodeSince:now};
      const next = { ...room, mls, nodeSequence:(room.nodeSequence??0)+1, actions:retainGroupActions(room, [...room.actions ?? [], saved]) };
      await this.save(next);
      this.relay(next, messageFrame(group,saved));
      for (const peer of groupPeers(next, from)) {
        if (!this.peersWithActions.has(group + ':' + peer)) this.background(this.hello(next, peer));
      }
    });
  }

  async readFile(group: string, hash: string) {
    if(!this.port.active())return null;
    const room=this.room(group),entry=room?.entries.find(e=>e.hash===hash&&!e.hidden);
    if(room?.historyOnly&&entry?.file&&this.port.files){
      const bytes=await this.port.files.read(group,hash);
      if(bytes&&bytes.length===entry.file.size&&await sha256Hex(bytes)===entry.file.sha256)return bytes;
      bytes?.fill(0);return null;
    }
    return this.attachments?.read(group, hash) ?? Promise.resolve(null);
  }

  async obtainFile(group: string, hash: string) {
    if (!this.attachments) throw new Error('group_file_unavailable');
    const release=this.claimFileDownload({group,hash,file:true});if(!release)throw Error('group_file_busy');
    try{await this.attachments.obtain(group, hash);
    await this.run(async () => {
      const room = this.room(group), entry = room?.entries.find(item => item.hash === hash);
      // A completed durable write may win the race with a local stop. It is a
      // real received copy and must still be acknowledged; deletion stays final.
      if (!room || !entry?.file || entry.hidden || entry.fileReady && !entry.fileRequested && entry.savedReceipts?.some(proof=>proof.by===this.port.self)) return;
      const proof=await signGroupSavedReceipt(group,hash,this.port.self,this.port.identity);
      await this.save({ ...room, entries:room.entries.map(item =>
        item === entry ? { ...item, fileReady:true, fileRequested:undefined,savedReceipts:[...(item.savedReceipts??[]).filter(r=>r.by!==this.port.self),proof] } : item) });
      this.relay(room,{type:'saved-receipts',group,receipts:[proof]});
      if (entry.from !== this.port.self) void this.deliver(entry.from, { type:'file-ack', group, hashes:[hash] });
    });}finally{release();}
  }

  hideMessages(group: string, ids: readonly string[]) {
    return this.run(async () => {
      const room = this.room(group);
      if (!room?.mls || room.departed || room.leaving) return;
      const selected = new Set(ids);
      const removed=room.entries.filter(entry=>selected.has(entry.id)).map(entry=>entry.hash);
      for (const hash of removed) this.attachments?.cancel(group,hash);
      await this.save({ ...room, entries:room.entries.map(entry => selected.has(entry.id) ? {
        ...entry,hidden:true,transferStopped:true,text:'Сообщение удалено',file:undefined,nodeFile:undefined,packRequest:undefined,
        fileRequested:undefined,fileReady:undefined,fileNode:undefined,mentions:undefined,replyTo:undefined,
      } : entry) },undefined,false,removed);
    });
  }

  setTransfersStopped(group: string, ids: readonly string[], stopped: boolean) {
    return this.run(async () => {
      const room=this.room(group);
      if (!room?.mls || room.departed || room.leaving) throw Error('group_message_unavailable');
      const selected=new Set(ids);
      const entries=room.entries.map(entry=>selected.has(entry.id)&&!entry.hidden ? {
        ...entry,transferStopped:stopped?true as const:undefined,
        ...entry.file&&entry.from!==this.port.self?{fileRequested:stopped?undefined:true as const}:{},
      }:entry);
      for (const entry of entries) if(selected.has(entry.id)&&entry.file&&stopped)this.attachments?.cancel(group,entry.hash);
      const next={...room,entries};await this.save(next);
      if(!stopped)for(const entry of entries)if(selected.has(entry.id)&&entry.from===this.port.self&&!entry.hidden)this.relay(next,messageFrame(group,entry));
    });
  }

  fileRequested(group: string, hash: string) {
    return this.room(group)?.entries.find(entry => entry.hash === hash)?.fileRequested === true;
  }

  requestFile(group: string, hash: string, requested = true) {
    return this.run(async () => {
      const room = this.room(group);
      const entry = room?.entries.find(post => post.hash === hash);
      if (!room?.mls || room.departed || room.leaving || !entry?.file || entry.hidden || entry.transferStopped || entry.from === this.port.self ||
          !!entry.fileRequested === requested) return;
      const updated = { ...entry, fileRequested:requested ? true as const : undefined };
      await this.save({ ...room, entries:room.entries.map(post => post === entry ? updated : post) });
    });
  }

  close() { this.attachments?.close(); }

  canStoreOnNode(ref: GroupNodeReference, peer: string) {
    if (!this.port.active() || !this.port.nodeEnabled?.()) return false;
    const room = this.room(ref.group);
    const entry = room && groupRecords(room).find(post => post.hash === ref.hash);
    return !!room && !!entry && this.canQueueNodePost(room, entry, peer, Date.now(), ref.file);
  }

  private canQueueNodePost(room: GroupRoom, entry: GroupEntry, peer: string, now: number, file = false) {
    if (!room.mls || room.departed || room.leaving || room.plan && !room.plan.key || entry.hidden || entry.transferStopped) return false;
    if (entry.from === peer || peer === this.port.self || !room.members.includes(peer) || !this.port.contact(peer) || !this.port.allowed(peer)) return false;
    if (!room.members.includes(entry.from) || epochOf(room) - (entry.epoch ?? 1) >= GROUP_KEY_HISTORY) return false;
    const since = availableSince(entry);
    const audience = groupAudience(room, entry);
    if (since === undefined || now - since < 2000 || now - since >= COURIER_TTL ||
        !audience.includes(this.port.self) || !audience.includes(peer)) return false;
    // Each sender queues one encrypted copy per recipient. A recipient can
    // still serve verified bytes directly without duplicating node uploads.
    if (file) return entry.from === this.port.self && !!entry.file &&
      !entry.fileReceivedBy?.includes(peer) && !entry.savedReceipts?.some(proof=>proof.by===peer) && entry.nodeFileStatus?.[peer] !== 'delivered' && entry.nodeFileStatus?.[peer] !== 'finished';
    return !entry.receivedBy?.includes(peer) && !entry.receipts?.some(receipt => receipt.by === peer) &&
      entry.nodeStatus?.[peer] !== 'delivered' && entry.nodeStatus?.[peer] !== 'finished';
  }

  canReleaseNodeCopy(ref: GroupNodeReference, peer: string) {
    const room = this.room(ref.group);
    if (!this.port.active() || !room) return false;
    if (room.departed || room.leaving || !room.members.includes(peer) || !this.port.allowed(peer)) return true;
    const entry = groupRecords(room).find(post => post.hash === ref.hash);
    if (ref.file) return !!entry && (!room.members.includes(entry.from) ||
      !groupAudience(room, entry).includes(peer) || entry.fileReceivedBy?.includes(peer) || entry.savedReceipts?.some(proof=>proof.by===peer) || epochOf(room) - (entry.epoch ?? 1) >= GROUP_KEY_HISTORY);
    return entry !== undefined && (!room.members.includes(entry.from) || entry.receivedBy?.includes(peer) === true ||
      entry.receipts?.some(receipt => receipt.by === peer) === true);
  }

  *nodePosts(file = false): Iterable<GroupNodePost> {
    if (!this.port.nodeEnabled?.() || !this.port.active()) return;
    const now = Date.now();
    for (const room of this.port.rooms()) for (const entry of file ? room.entries : groupRecords(room).sort(replayOrder)) {
      if (availableSince(entry) === undefined) continue;
      const ref = { group:room.id, hash:entry.hash };
      for (const peer of room.members) {
        if (!this.canQueueNodePost(room, entry, peer, now, file)) continue;
        const relay = entry.from !== this.port.self;
        // The node indexes jobs by ID, even when several senders use it.
        // Preserve existing author reservations and namespace relayed copies.
        const jobKey = relay ? [room.id, entry.hash, peer, this.port.self] : [room.id, entry.hash, peer];
        if (file) jobKey.push('file');
        const hex = bytesToHex(sha256(encoder.encode(JSON.stringify(jobKey))));
        const id = hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-5' + hex.slice(13, 16) + '-8' + hex.slice(17, 20) + '-' + hex.slice(20, 32);
        const frame = messageFrame(room.id,entry);
        yield { ...ref, id, peer, content:GROUP_PREFIX + JSON.stringify(frame), relay,
          ...(entry.nodeSeal?{sealed:true as const}:{}),
          ...(file ? { file:true, offer:entry.file } : {}) };
      }
    }
  }

  *sharedNodePosts(includeStopped=false):Iterable<GroupSharedPost> {
    if(!this.port.active()||!includeStopped&&!this.port.nodeEnabled?.())return;
    for(const room of this.port.rooms())for(const entry of groupRecords(room).sort(replayOrder)) {
      const seal=entry.nodeSeal;
      if(!seal||entry.hidden||!includeStopped&&!this.canStoreShared({group:room.id,hash:entry.hash,shared:true,...entry.file?{file:true as const}:{}}))continue;
      const manifest=entry.file?groupNodeManifest(room.id,entry):undefined;
      if(entry.file&&!manifest)continue;
      yield {group:room.id,hash:entry.hash,packet:entry.packet,seal,directReceipts:entry.file?entry.savedReceipts:entry.receipts,...manifest?{manifest}:{}};
    }
  }
  canStoreShared(ref:GroupNodeReference) {
    const room=this.room(ref.group),entry=room&&groupRecords(room).find(e=>e.hash===ref.hash),seal=entry?.nodeSeal;
    if(!this.port.active()||!this.port.nodeEnabled?.()||!room?.mls||room.departed||room.leaving||room.plan&&!room.plan.key||
        !entry||entry.hidden||entry.transferStopped||!seal||!seal.body.members.includes(this.port.self)||!room.members.includes(this.port.self)||
        seal.body.expiresAt<=Date.now())return false;
    if(entry.file && !entry.fileReady && entry.from!==this.port.self)return false;
    const pending=seal.body.members.filter(peer=>peer!==entry.from&&peer!==this.port.self&&
      (entry.file ? !entry.fileReceivedBy?.includes(peer)&&!entry.savedReceipts?.some(proof=>proof.by===peer)&&entry.nodeFileStatus?.[peer]!=='delivered'&&entry.nodeFileStatus?.[peer]!=='finished' :
        !entry.receivedBy?.includes(peer)&&!entry.receipts?.some(r=>r.by===peer)&&entry.nodeStatus?.[peer]!=='delivered'));
    if(!pending.length)return false;
    if(pending.some(peer=>!this.port.transport.ready(peer)))return true;
    return Date.now()-(availableSince(entry)??Date.now())>=2000&&(!entry.file||!this.attachments?.isSharing(room.id,entry.hash));
  }
  async receiveSharedNode(peer:string,job:CourierJob,node:string) {
    const seal=job.body.shared;
    if(!seal||!seal.body.members.includes(this.port.self)||seal.body.author===this.port.self)return;
    const raw=unbase64(job.body.packet),packet=btoa(String.fromCharCode(...raw));raw.fill(0);
    // The author proof, not a relay's private-contact relationship, authorizes
    // this group payload. Keep the actual custodian in delivery metadata.
    if(!this.port.allowed(seal.body.author))return;
    await this.receive(seal.body.author,{type:'message',group:seal.body.group,packet,seal},node);
    const room=this.room(seal.body.group),entry=room&&groupRecords(room).find(e=>e.hash===seal.body.hash);
    if(!room||!entry||entry.hidden||!await validGroupSealFor(room.id,entry,seal))return;
    await this.run(async()=>{
      const current=this.room(room.id)!,field=entry.action?'actions':'entries';
      const post=current[field]?.find(e=>e.hash===entry.hash);
      if(post&&!post.hidden)await this.save({...current,[field]:current[field]!.map(e=>e===post?{...e,route:{peer,node},
        nodeStorage:{courier:node,custodian:peer,expiresAt:job.body.expiresAt,status:'stored' as const}}:e)});
    });
    const ref:GroupNodeReference={group:room.id,hash:entry.hash,shared:true,...entry.file?{file:true}:{}};
    const manifest=entry.file?groupNodeManifest(room.id,{...entry,nodeSeal:seal}):undefined;
    if(entry.file&&!manifest)return;
    return {ref,...manifest?{manifest}:{}};
  }

  recordNodeStatus(ref: GroupNodeReference, peer: string, status: GroupNodeStatus) {
    return this.run(async () => {
      const room = this.room(ref.group);
      const entry = room && groupRecords(room).find(post => post.hash === ref.hash);
      const key = ref.file ? 'nodeFileStatus' : 'nodeStatus';
      if (!room || !entry || entry.from === peer || !groupAudience(room, entry).includes(peer) ||
          entry[key]?.[peer] === status || entry[key]?.[peer] === 'delivered') return;
      const updated = { ...entry, nodeSince:availableSince(entry) ?? Date.now(), [key]:{ ...entry[key], [peer]:status } };
      const field = entry.action ? 'actions' : 'entries';
      await this.save({ ...room, [field]:room[field]!.map(post => post === entry ? updated : post) });
    });
  }
  recordSharedNodeState(ref:GroupNodeReference,statuses:Record<string,GroupNodeStatus>,storage:NonNullable<GroupEntry['nodeStorage']>,proofs:NonNullable<GroupSharedPost['directReceipts']>=[]) {
    return this.run(async()=>{
      const room=this.room(ref.group),entry=room&&groupRecords(room).find(e=>e.hash===ref.hash),seal=entry?.nodeSeal;
      if(!room||!entry||!seal||!seal.body.members.includes(storage.custodian)||storage.expiresAt>seal.body.expiresAt)return;
      const update=(before:GroupEntry['nodeStatus'])=>({...before,...Object.fromEntries(Object.entries(statuses).filter(([peer])=>
        peer!==entry.from&&seal.body.members.includes(peer)&&before?.[peer]!=='delivered'))});
      const accepted:NonNullable<GroupSharedPost['directReceipts']>=[];
      for(const proof of proofs){if(proof.hash!==entry.hash||proof.by===entry.from||!groupAudience(room,entry).includes(proof.by))continue;
        if(entry.file ? proof.state==='saved'&&await verifyGroupSavedReceipt(room.id,proof) : proof.state!=='saved'&&await verifyGroupReceipt(room.id,proof))accepted.push(proof);
      }
      const saved=accepted.filter((p):p is GroupSavedReceipt=>p.state==='saved'),receipts=accepted.filter((p):p is GroupReceipt=>p.state!=='saved');
      const next={...entry,nodeStorage:storage,nodeStatus:update(entry.nodeStatus),...ref.file?{nodeFileStatus:update(entry.nodeFileStatus)}:{},
        ...(saved.length?{savedReceipts:[...entry.savedReceipts??[],...saved.filter(proof=>!entry.savedReceipts?.some(old=>old.by===proof.by))],
          fileReceivedBy:[...new Set([...entry.fileReceivedBy??[],...saved.map(proof=>proof.by)])]}:{}),
        ...(receipts.length?{receipts:[...entry.receipts??[],...receipts.filter(proof=>!entry.receipts?.some(old=>old.by===proof.by))]}:{})};
      if(JSON.stringify(next)===JSON.stringify(entry))return;
      const field=entry.action?'actions':'entries';await this.save({...room,[field]:room[field]!.map(e=>e===entry?next:e)});
      if(saved.length)this.relay(room,{type:'saved-receipts',group:room.id,receipts:saved});if(receipts.length)this.relayReceipts(room,receipts);
    });
  }

  async receiveNodePost(peer: string, frame: GroupMessageFrame, node: string) {
    if (!this.port.active() || !this.port.contact(peer) || !this.port.allowed(peer)) return false;
    const acceptedAction = await this.receive(peer, frame, node);
    const room = this.room(frame.group);
    return !!room?.mls && room.members.includes(peer) && (!!acceptedAction || groupRecords(room).some(entry =>
      entry.packet === frame.packet && groupAudience(room, entry).includes(peer)));
  }

  nodeFileOffer(ref: GroupNodeReference, peer: string, offer: FileOffer): FileOffer | undefined {
    if (!this.port.active() || !ref.shared&&(!this.port.contact(peer)||!this.port.allowed(peer))) return;
    const room = this.room(ref.group);
    if (!room?.mls || room.departed || room.leaving || (room.plan && !room.plan.key) || !ref.shared&&!room.members.includes(peer) ||
        !room.members.includes(this.port.self)) return;
    const entry = room.entries.find(value => value.hash === ref.hash);
    if(ref.shared&&(!entry?.nodeSeal||!this.port.allowed(entry.nodeSeal.body.author)))return;
    const normalized = normalizeFileOffer(offer);
    if (entry?.file && !entry.hidden && (!entry.transferStopped||entry.fileReady) && normalized && (ref.shared ? !!entry.nodeSeal&&entry.nodeSeal.body.members.includes(peer) : room.members.includes(entry.from)) &&
        epochOf(room) - (entry.epoch ?? 1) < GROUP_KEY_HISTORY &&
        groupAudience(room, entry).includes(peer) && groupAudience(room, entry).includes(this.port.self) &&
        sameFileOffer(normalizeFileOffer({ ...entry.file, id:offer.id })!, normalized)) return entry.file;
  }

  async receiveNodeFile(peer: string, frame: GroupMessageFrame, node: string, offer: FileOffer): Promise<GroupNodeReference | undefined> {
    if (!await this.receiveNodePost(peer, frame, node)) return;
    const ref: GroupNodeReference = { group:frame.group, hash:await groupPacketHash(frame.packet), file:true };
    if (this.nodeFileOffer(ref, peer, offer)) return ref;
  }

  completeNodeFile(ref: GroupNodeReference, peer: string, node: string, offer: FileOffer, bytes: Uint8Array) {
    return this.run(async () => {
      if (!this.nodeFileOffer(ref, peer, offer) || bytes.length !== offer.size || await sha256Hex(bytes) !== offer.sha256 ||
          !this.nodeFileOffer(ref, peer, offer)) throw new Error('group_file_unavailable');
      const room = this.room(ref.group)!;
      const proof=await signGroupSavedReceipt(ref.group,ref.hash,this.port.self,this.port.identity);
      await this.save({ ...room, entries:room.entries.map(entry => entry.hash === ref.hash ? { ...entry, fileReady:true, fileNode:node, fileRequested:undefined,
        savedReceipts:[...(entry.savedReceipts??[]).filter(r=>r.by!==this.port.self),proof] } : entry) },
        { group:ref.group, hash:ref.hash, bytes });
      this.relay(room,{type:'saved-receipts',group:ref.group,receipts:[proof]});
    });
  }

  async markRead(id: string, hashes: string[]) {
    return this.run(async () => {
      const room = this.room(id);
      if (!room?.mls || room.leaving) return;
      const visible = new Set(hashes);
      const unread = room.entries.filter(entry => groupEntryUnread(entry, this.port.self) && visible.has(entry.hash));
      if (!unread.length) return;
      const readIds = new Set(unread.map(entry => entry.hash));
      const signed = this.port.readsEnabled?.()
        ? await Promise.all(unread.map(entry => this.signReceipt(room, entry, 'read').catch(() => undefined)))
        : [];
      const receipts = this.port.readsEnabled?.() ? signed.filter(receipt => receipt !== undefined) : [];
      const byHash = new Map(receipts.map(receipt => [receipt.hash, receipt]));
      const entries = room.entries.map(entry => {
        if (!readIds.has(entry.hash)) return entry;
        const read = { ...entry, unread:undefined };
        const receipt = byHash.get(entry.hash);
        return receipt ? withReceipt(read, receipt) : read;
      });
      await this.save({ ...room, entries });
      if (this.port.readsEnabled?.()) this.relayReceipts(room, receipts);
    });
  }

  private signReceipt(room: GroupRoom, entry: GroupEntry, state: GroupReceipt['state']) {
    return signGroupReceipt(room.id, { hash:entry.hash, by:this.port.self, state }, this.port.identity);
  }

  private relayReceipts(room: GroupRoom, receipts: GroupReceipt[], skip?: string) {
    for (let offset = 0; offset < receipts.length; offset += GROUP_RECEIPT_BATCH) {
      this.relay(room, { type:'receipts', group:room.id, receipts:receipts.slice(offset, offset + GROUP_RECEIPT_BATCH) }, skip);
    }
  }

  private async ownReceived(room: GroupRoom, entry: GroupEntry): Promise<GroupEntry> {
    if (!groupAudience(room, entry).includes(this.port.self) || entry.from === this.port.self || entry.receipts?.some(receipt => receipt.by === this.port.self)) return entry;
    try { return withReceipt(entry, await this.signReceipt(room, entry, 'received')); }
    catch { return entry; } // Receipt signing must not prevent saving a message.
  }

  private async signedWelcome(room: GroupRoom): Promise<GroupRoom> {
    if (room.owner !== this.port.self || epochOf(room) !== 1 || !room.welcome || room.welcomeProof) return room;
    const next = { ...room, welcomeProof:await signGroupWelcome(room, room.welcome, this.port.identity) };
    await this.save(next);
    return next;
  }

  private async sendWelcome(room: GroupRoom, peer: string, legacy: boolean) {
    if (!room.welcome) return;
    if (room.welcomeProof) {
      await this.deliver(peer, { type:'welcome-proof', group:room.id, packet:room.welcome, proof:room.welcomeProof });
    }
    if (legacy && room.owner === this.port.self) await this.deliver(peer, { type:'welcome', group:room.id, packet:room.welcome });
  }

  private async hello(room: GroupRoom, peer: string, repeatWelcome = false) {
    const key = `${room.id}:${peer}`;
    if (room.departed || room.historyOnly) return;
    const phase = `${key}:${epochOf(room)}:${repeatWelcome ? 'repeat-welcome' : room.mls ? 'active' : room.draft ? 'accepted' : 'invited'}`;
    if (this.hellos.has(phase)) return;
    this.hellos.add(phase);
    try {
      const peerEpoch = this.peerEpochs.get(key);
      // An original invitee may still need the epoch-one Welcome before later commits.
      if (epochOf(room) > 1 && (peerEpoch ?? 0) <= 1 && room.welcomeProof &&
        room.changes?.find(change => change.plan.epoch === 1)?.previous.includes(peer)) {
        await this.sendWelcome(room, peer, false);
      }
      await this.membership.sync(room, peer, peerEpoch);
      await this.sendRecovery(this.room(room.id)??room,peer);
      if (!room.members.includes(peer) || room.offer && !room.mls) return;
      if (room.owner === this.port.self) {
        if (!room.mls) {
          await this.deliver(peer, { type:'invite', group:room.id, title:room.title, members:room.members });
          return;
        }
        if (epochOf(room) === 1 && room.welcome && (repeatWelcome || !this.welcomed.has(key))) {
          await this.sendWelcome(room, peer, true);
        }
      } else if (repeatWelcome && epochOf(room) === 1) {
        await this.sendWelcome(room, peer, false);
      } else if (!room.mls && room.draft) {
        await this.deliver(peer, { type:'join', group:room.id, packet:room.draft.packet });
        return;
      }
      await this.sendSync(room.id, peer, true);
    } finally { this.hellos.delete(phase); }
  }

  private async sendSync(group: string, peer: string, requestEpoch = false) {
    let room = this.room(group);
    if (!room?.mls || !room.members.includes(peer) || !this.port.transport.ready(peer)) return;
    if (this.canShareProfiles(room)) {
      await this.run(()=>this.refreshAppearanceInside(group)).catch(()=>{});
      const nickname = this.port.nickname?.();
      if (validNickname(nickname) && room.profiles?.[this.port.self]?.nickname !== nickname)
        await this.run(() => this.saveOwnProfile(group)).catch(() => {});
      room = this.room(group);
    }
    if (!room?.mls || !room.members.includes(peer)) return;
    const profiles = this.canShareProfiles(room) ? room.members.flatMap(member => {
      const profile = room?.profiles?.[member];
      return profile && this.port.allowed(member) ? [profile] : [];
    }) : [];
    await this.deliver(peer, {
      type:'sync', group, known:room.entries.slice(-GROUP_SYNC_PAGE).map(entry => entry.hash), hasWelcome:!!room.welcomeProof,
      epoch:epochOf(room), requestEpoch,
      ...(this.port.recoveryKey?.()?{context:await groupContextFingerprint(room)}:{}),
      seen:room.entries.slice(-GROUP_SYNC_PAGE).map(entry => (entry.receipts ?? []).reduce((mask, receipt) => mask | receiptBits(room, entry, receipt), 0)),
      actionKnown:(room.actions ?? []).slice(-GROUP_ACTION_PAGE).map(entry => groupActionToken(entry.hash)).join(''),
      paged:true,
      appearanceKnown:Object.fromEntries((room.appearance??[]).map(a=>[appearanceKey(a),a.proof.signature])),
      ...(profiles.length ? { profiles } : {}),
    });
    const hashes = room.entries.filter(entry => entry.from === peer && entry.fileReady).map(entry => entry.hash);
    for (let offset = 0; offset < hashes.length; offset += GROUP_SYNC_PAGE)
      await this.deliver(peer, { type:'file-ack', group, hashes:hashes.slice(offset, offset + GROUP_SYNC_PAGE) });
    await this.sendSaved(room,peer,room.entries.slice(-GROUP_SYNC_PAGE));
  }

  private async sendInventory(room: GroupRoom, peer: string) {
    const key = room.id + ':' + peer, epoch = epochOf(room);
    if (this.sendingInventories.has(key)) return;
    this.sendingInventories.add(key);
    await this.repairSavedReceipts(room.id);
    room=this.room(room.id)??room;
    const entries = room.entries, actions = room.actions ?? [], id = crypto.randomUUID();
    const pages = Math.max(1, Math.ceil(entries.length / GROUP_SYNC_PAGE), Math.ceil(actions.length / GROUP_ACTION_PAGE));
    try {
      for (let part = 0; part < pages; part++) {
        if (!this.port.active() || !this.port.transport.ready(peer) || epochOf(this.room(room.id) ?? room) !== epoch) return;
        const records = entries.slice(part * GROUP_SYNC_PAGE, (part + 1) * GROUP_SYNC_PAGE);
        await this.deliver(peer, { type:'sync', group:room.id, epoch, hasWelcome:!!room.welcomeProof, paged:true,
          inventory:{ id, part, last:part === pages - 1 }, known:records.map(entry => entry.hash),
          seen:records.map(entry => (entry.receipts ?? []).reduce((mask, receipt) => mask | receiptBits(room, entry, receipt), 0)),
          actionKnown:actions.slice(part * GROUP_ACTION_PAGE, (part + 1) * GROUP_ACTION_PAGE).map(entry => groupActionToken(entry.hash)).join('') });
      }
    } finally { this.sendingInventories.delete(key); }
  }

  private canShareProfiles(room: GroupRoom) {
    return !room.departed && !room.leaving && !room.plan && room.members.includes(this.port.self);
  }

  private async ownProfile(room: GroupRoom) {
    const nickname = this.port.nickname?.(), by = this.port.self;
    if (!this.canShareProfiles(room) || !validNickname(nickname)) return;
    const previous = room.profiles?.[by];
    if (previous?.nickname === nickname) return previous;
    const revision = Math.max(Date.now(), (previous?.revision ?? 0) + 1);
    return signGroupProfile(room.id, { by, nickname, revision }, this.port.identity);
  }

  private async saveOwnProfile(group: string) {
    const room = this.room(group);
    if (!room?.mls) return;
    const profile = await this.ownProfile(room);
    if (profile && profile !== room.profiles?.[profile.by]) await this.save({ ...room, profiles:{ ...room.profiles, [profile.by]:profile } });
  }

  private async refreshAppearanceInside(group:string,force=false){
    let room=this.room(group);if(!room||!this.canShareProfiles(room))return;
    const previous=room.appearance??[],updates:GroupAppearance[]=[];
    const own=previous.find(a=>a.kind==='avatar'&&a.by===this.port.self),photo=this.port.avatar?.();
    if(photo!==undefined&&(!own||force&&photo!==own.photo))updates.push(await signGroupAppearance(group,
      {kind:'avatar',by:this.port.self,photo,revision:Math.max(Date.now(),(own?.revision??0)+1)},this.port.identity));
    const settings=previous.find(a=>a.kind==='settings');
    if(room.owner===this.port.self&&(!settings||settings.kind==='settings'&&settings.epoch!==epochOf(room)))
      updates.push(await signGroupAppearance(group,{kind:'settings',by:this.port.self,title:room.title,photo:settings?.photo??'',
        epoch:epochOf(room),revision:(settings?.revision??0)+1},this.port.identity));
    if(!updates.length)return;
    room={...room,appearance:[...previous.filter(a=>!updates.some(b=>appearanceKey(a)===appearanceKey(b))),...updates]};
    await this.save(room);for(const value of updates)this.relay(room,{type:'appearance',group,value});
  }
  refreshAppearance(){return this.run(async()=>{for(const room of this.port.rooms())await this.refreshAppearanceInside(room.id,true);});}
  updateSettings(group:string,title:string,photo:string){return this.run(async()=>{
    const room=this.room(group);if(!room||room.receiveOnly||room.repair||!this.canShareProfiles(room)||room.owner!==this.port.self||!groupTitle(title))throw Error('group_change_unavailable');
    const prior=room.appearance?.find(a=>a.kind==='settings');
    if(title===room.title&&photo===(prior?.photo??''))return;
    const event={id:crypto.randomUUID(),at:Date.now(),after:groupChronology(room.entries).slice(-MAX_GROUP_MEMBERS).map(e=>e.id),
      ...title!==room.title?{title:true as const}:{},...photo!==(prior?.photo??'')?{photo:true as const}:{}};
    const value=await signGroupAppearance(group,{kind:'settings',by:this.port.self,title,photo,event,epoch:epochOf(room),revision:(prior?.revision??0)+1},this.port.identity);
    if(!parseGroupFrame({type:'appearance',group,value}))throw Error('group_invalid_avatar');
    const notice=await signCourier('group-settings-notice',{group,by:this.port.self,epoch:epochOf(room),id:event.id,at:event.at,after:event.after,
      ...event.title?{title}:{},...event.photo?{photo:true as const}:{}},this.port.identity);
    const next={...room,title,settingsNotices:[...room.settingsNotices??[],notice].slice(-48),membershipEvents:settingsNotices(room,value),appearance:[...(room.appearance??[]).filter(a=>a.kind!=='settings'),value]};
    await this.save(next);this.relay(next,{type:'appearance',group,value});this.relay(next,{type:'settings-notice',group,value:notice});
  });}

  private async receiveProfiles(room: GroupRoom, via: string, profiles: GroupProfile[]) {
    if (!this.canShareProfiles(room)) return room;
    const next = { ...room.profiles };
    let changed = false;
    for (const profile of profiles) {
      if (profile.by === this.port.self || !room.members.includes(profile.by) || !this.port.allowed(profile.by)) continue;
      const previous = next[profile.by];
      if (!newerProfile(profile, previous)) continue;
      if (!await verifyGroupProfile(room.id, profile)) continue;
      next[profile.by] = profile;
      changed = true;
    }
    if (!changed) return room;
    const updated = { ...room, profiles:next };
    await this.save(updated);
    for (const peer of room.members) {
      if (peer !== via && peer !== this.port.self && this.peerEpochs.get(room.id + ':' + peer) === epochOf(room))
        this.background(this.sendSync(room.id, peer));
    }
    return updated;
  }

  peerOffline(peer: string) {
    this.attachments?.peerOffline(peer);
    for (const room of this.port.rooms()) {
      const key = room.id + ':' + peer;
      for(const context of this.contextReplies)if(context.startsWith(key+':'))this.contextReplies.delete(context);
      this.archivesShared.delete(key);
      this.savedShared.delete(key);
      this.peerEpochs.delete(key);
      this.peersWithActions.delete(key);
      this.requestedSync.delete(key);
      this.inventories.delete(key);
    }
  }

  peerOnline(peer: string) {
    for (const room of this.port.rooms()) {
      if (!room.historyOnly && groupPeers(room, this.port.self).includes(peer)) this.background(this.hello(room, peer));
    }
  }

  private async reply(room: GroupRoom, peer: string, known: string[], seen?: number[], actionKnown?: string) {
    const key = room.id + ':' + peer;
    this.requestedSync.set(key, { epoch:epochOf(room), known, seen, actionKnown });
    if (this.syncing.has(key)) return;
    this.syncing.add(key);
    try {
      let request;
      while ((request = this.requestedSync.get(key))) {
        this.requestedSync.delete(key);
        const current = this.room(room.id);
        if (current && epochOf(current) === request.epoch)
          await this.sendMissing(current, peer, request.known, request.seen, request.actionKnown);
      }
    } finally { this.syncing.delete(key); }
  }

  // Older clients saved bytes without a portable proof. Never use a read/card
  // receipt as a substitute: verify the durable local bytes before signing.
  repairSavedReceipts(group:string,limit=8){return this.run(()=>this.repairSavedInside(group,limit));}
  private async repairSavedInside(group:string,limit=8){
    const room=this.room(group);
    if(!room?.mls||room.departed||room.leaving||!this.attachments)return;
    const entries=[...room.entries];let changed=false,count=0;
    for(let i=0;i<entries.length&&count<limit;i++){
      const entry=entries[i];
      if(!entry.fileReady||entry.hidden||!entry.file||entry.from===this.port.self||
        !groupAudience(room,entry).includes(this.port.self)||entry.savedReceipts?.some(proof=>proof.by===this.port.self))continue;
      count++;
      const bytes=await this.attachments.read(group,entry.hash);if(!bytes)continue;bytes.fill(0);
      const proof=await signGroupSavedReceipt(group,entry.hash,this.port.self,this.port.identity);
      entries[i]={...entry,savedReceipts:[...entry.savedReceipts??[],proof]};changed=true;
    }
    if(changed)await this.save({...room,entries});
  }

  private async sendSaved(room:GroupRoom,peer:string,entries:GroupEntry[]){
    const key=room.id+':'+peer, sent=this.savedShared.get(key)??new Set<string>();
    this.savedShared.set(key,sent);
    const proofs=entries.flatMap(entry=>groupAudience(room,entry).includes(peer)?entry.savedReceipts??[]:[])
      .filter(proof=>proof.by!==peer&&!sent.has(proof.signature));
    for(let offset=0;offset<proofs.length;offset+=GROUP_RECEIPT_BATCH){
      if(!this.port.active()||!this.port.transport.ready(peer))return;
      const batch=proofs.slice(offset,offset+GROUP_RECEIPT_BATCH);
      // A transport failure may be ambiguous. Retrying this signed metadata is
      // harmless, and reconnection clears the per-connection optimization.
      try{await this.port.transport.send(peer,{type:'saved-receipts',group:room.id,receipts:batch});
        for(const proof of batch)sent.add(proof.signature);}catch{return;}
    }
  }

  private async sendMissing(room: GroupRoom, peer: string, known: string[], seen?: number[], actionKnown?: string) {
    const epoch = epochOf(room);
    const ready = () => {
      const current = this.room(room.id);
      return this.port.active() && this.port.transport.ready(peer) && !!current && !current.departed &&
        !current.leaving && current.members.includes(peer) &&
        epochOf(current) === epoch && this.peerEpochs.get(room.id + ':' + peer) === epoch;
    };
    if (!ready()) return;
    const shareable = room.entries.filter(entry => groupAudience(room, entry).includes(peer));
    const inventory = new Map(known.map((hash, index) => [hash, seen?.[index] ?? 0]));
    const tokens = new Set(actionKnown?.match(/.{16}/g));
    const messages = shareable.filter(entry => !inventory.has(entry.hash));
    if (actionKnown !== undefined) {
      messages.push(...(room.actions ?? []).filter(entry => !tokens.has(groupActionToken(entry.hash)) &&
        groupAudience(room, entry).includes(peer)));
      messages.sort(replayOrder);
    }
    for (const entry of messages) {
      if (!ready()) return;
      if (entry.action && !this.room(room.id)?.actions?.some(current => current.hash === entry.hash)) continue;
      await this.deliver(peer, messageFrame(room.id,entry));
    }
    await this.sendSaved(this.room(room.id)??room,peer,shareable);
    if (!seen) return;
    const missing = shareable.flatMap(entry => (entry.receipts ?? []).filter(receipt => {
      const bits = receiptBits(room, entry, receipt);
      return ((inventory.get(entry.hash) ?? 0) & bits) !== bits;
    }));
    for (let offset = 0; offset < missing.length && ready(); offset += GROUP_RECEIPT_BATCH)
      await this.deliver(peer, { type:'receipts', group:room.id, receipts:missing.slice(offset, offset + GROUP_RECEIPT_BATCH) });
  }

  private async receiveReceipts(room: GroupRoom, peer: string, receipts: GroupReceipt[]) {
    const entries = new Map(groupRecords(room).map(entry => [entry.hash, entry]));
    const accepted: GroupReceipt[] = [];
    for (const receipt of receipts) {
      const entry = entries.get(receipt.hash);
      if (!entry || receipt.by === entry.from || !groupAudience(room, entry).includes(receipt.by)) continue;
      const existing = entry.receipts?.find(item => item.by === receipt.by);
      if (existing && (existing.state === 'read' || existing.state === receipt.state)) continue;
      if (!await verifyGroupReceipt(room.id, receipt)) continue;
      entries.set(entry.hash, withReceipt(entry, receipt));
      accepted.push(receipt);
    }
    if (!accepted.length) return;
    await this.save({ ...room, entries:room.entries.map(entry=>entries.get(entry.hash)!),actions:room.actions?.map(entry=>entries.get(entry.hash)!) });
    this.relayReceipts(room, accepted, peer);
  }

  private async acknowledge(room: GroupRoom, peer: string, hashes: string[], actionKnown?: string) {
    const known = new Set(hashes);
    const tokens = new Set(actionKnown?.match(/.{16}/g));
    let changed = false;
    const acknowledgeEntry = (entry: GroupEntry) => {
      if (!known.has(entry.hash) && !(entry.action && tokens.has(groupActionToken(entry.hash))) ||
          !entry.action && entry.from !== this.port.self || entry.from === peer ||
          !groupAudience(room, entry).includes(peer) || entry.receivedBy?.includes(peer)) return entry;
      changed = true;
      return { ...entry, receivedBy: [...(entry.receivedBy ?? []), peer] };
    };
    const entries = room.entries.map(acknowledgeEntry), actions = room.actions?.map(acknowledgeEntry);
    if (changed) await this.save({ ...room, entries, actions });
  }

  receive(peer: string, value: unknown, node?: string, ownArchive=false): Promise<void | true> {
    const frame = parseGroupFrame(value);
    if (frame && 'group' in frame && this.port.rooms().some(r=>r.id===frame.group&&r.historyOnly)) return Promise.resolve();
    if (!frame || !this.port.allowed(peer) || peer === this.port.self&&!ownArchive) return Promise.resolve();
    if(ownArchive&&peer===this.port.self&&!(isMembershipFrame(frame)||frame.type==='appearance'||frame.type==='sync'||frame.type==='settings-notice'))return Promise.resolve();
    if(frame.type==='state-archive')return this.receiveRecovery(frame.value).then(()=>this.replayRecovery()).catch(()=>{});
    if (isGroupFileFrame(frame)) {
      if (!node) this.attachments?.receive(peer, frame);
      return Promise.resolve();
    }
    return this.run<void | true>(async () => {
      const room = this.room(frame.group);
      if(frame.type==='settings-notice'){
        const b=frame.value.body;if(!room?.mls||room.departed||!room.members.includes(peer)||room.settingsNotices?.some(a=>a.body.id===b.id))return;
        const owner=b.epoch===epochOf(room)?room.owner:room.changes?.find(change=>change.plan.epoch===b.epoch)?.plan.owner;
        if(owner!==b.by||!this.port.allowed(b.by))return;
        try{await verifyCourier(frame.value,'group-settings-notice',b.by);}catch{return;}
        const next={...room,settingsNotices:[...room.settingsNotices??[],frame.value].sort((a,b)=>a.body.epoch-b.body.epoch||a.body.at-b.body.at||a.body.id.localeCompare(b.body.id)).slice(-48),
          membershipEvents:restoreMembershipEvents([...(room.membershipEvents??[]),{...b,kind:'settings',actor:b.by,target:b.by,actorName:room.profiles?.[b.by]?.nickname}])};
        await this.save(next);this.relay(next,frame,peer);return;
      }
      if(frame.type==='appearance'){
        if(!room||!room.members.includes(peer)||!appearanceAllowed(room,frame.value)||!this.port.allowed(frame.value.by))return;
        const previous=room.appearance?.find(a=>appearanceKey(a)===appearanceKey(frame.value));
        if(!newerAppearance(frame.value,previous)||!await verifyGroupAppearance(room.id,frame.value))return;
        const next={...room,membershipEvents:settingsNotices(room,frame.value),...frame.value.kind==='settings'?{title:frame.value.title}:{},
          appearance:[...room.appearance??[]].filter(a=>appearanceKey(a)!==appearanceKey(frame.value)).concat(frame.value)};
        await this.save(next);this.relay(next,frame,peer);return;
      }
      if(frame.type==='notification-route'){
        if(room?.mls&&!room.departed&&!room.leaving&&room.members.includes(peer)&&frame.by===peer&&frame.epoch===epochOf(room)&&await verifyGroupNotification(frame))await this.port.notificationRoute?.(peer,frame.route);
        return;
      }
      if (isMembershipFrame(frame)) {
        await this.membership.receive(room, peer, frame);
        return;
      }
      if (frame.type === 'invite') {
        if (frame.members.length < 2 || !this.port.contact(peer) || !frame.members.includes(peer) || !frame.members.includes(this.port.self)) return;
        if (room) {
          if (!room.departed && !room.offer && room.owner === peer && !room.mls && room.draft) this.background(this.hello(room, peer));
        } else if (this.port.rooms().filter(room => !room.departed).length < MAX_GROUPS) {
          await this.save({ id:frame.group, title:frame.title, owner:peer, members:frame.members, keys:{}, entries:[], activityAt:Date.now() });
        }
        return;
      }
      if (!room || room.departed || room.offer && !room.mls) return;
      if (!room.members.includes(peer)) {
        if (frame.type === 'sync') this.background(this.membership.sync(room, peer, frame.epoch ?? 1));
        const seal=frame.type==='message'&&frame.seal;
        if(!node||!seal||!seal.body.members.includes(peer)||!seal.body.members.includes(this.port.self))return;
        try{await verifyCourier(seal,'group-object',seal.body.author);}catch{return;}
      }
      if (frame.type === 'join') {
        const ownsGroup = room.owner === this.port.self;
        if (ownsGroup ? !this.port.contact(peer) : !room.mls || !room.welcomeProof) return;
        if (room.keys[peer] && room.keys[peer] !== frame.packet || !await validateJoinKey(room, peer, frame.packet)) return;
        if (room.mls) {
          const ready = await this.signedWelcome(room);
          this.background(this.hello(ready, peer, true));
          return;
        }
        const next = { ...room, keys:{ ...room.keys, [peer]:frame.packet } };
        if (room.members.every(member => member === this.port.self || next.keys[member])) {
          const established = await this.signedWelcome({ ...next, ...await establishGroup(next, this.port.identity), keys:{} });
          for (const member of room.members) if (member !== this.port.self) this.background(this.hello(established, member));
        } else await this.save(next);
        return;
      }
      if (frame.type === 'welcome' || frame.type === 'welcome-proof') {
        if (!this.port.contact(room.owner) || room.welcomeProof || room.welcome && room.welcome !== frame.packet) return;
        const proof = frame.type === 'welcome-proof' ? frame.proof : undefined;
        if (proof) {
          if (!await verifyGroupWelcome(room, frame.packet, proof)) {if(peer===room.owner&&room.draft&&!room.mls&&this.port.recoveryKey?.())await this.requestRepair(room,'0'.repeat(64));return;}
        } else if (peer !== room.owner || room.mls) return;
        if (room.mls) {
          if (proof) await this.save({ ...room, welcome:frame.packet, welcomeProof:proof });
          return;
        }
        if (!room.draft) return;
        let joined: GroupRoom;
        try {
          joined = { ...room, mls:await acceptGroupWelcome(room, frame.packet), draft:undefined, welcome:frame.packet, welcomeProof:proof };
          await this.save(joined);
        } catch {
          if (this.port.active()) this.port.welcomeFailed?.(room.id);
          if(this.port.recoveryKey?.())await this.requestRepair(room,'0'.repeat(64));
          return;
        }
        for (const member of room.members) if (member !== this.port.self) this.background(this.hello(joined, member));
        return;
      }
      if (!room.mls || (room.leaving && frame.type !== 'sync')) return;
      if (frame.type === 'sync') {
        const epoch = frame.epoch ?? 1;
        const peerKey = room.id + ':' + peer;
        if(frame.context&&epoch===epochOf(room)&&this.port.recoveryKey?.()){
          const context=await groupContextFingerprint(room);
          if(context!==frame.context){
            // Never merge MLS secrets by timestamp or an unverified snapshot.
            // First replay signed controls; request a fresh leaf from the owner.
            this.background(this.sendRecovery(room,peer));this.background(this.membership.sync(room,peer,0));
            if(room.owner!==this.port.self)await this.requestRepair(room,context);
            else if(!this.contextReplies.has(peerKey+':'+frame.context)){this.contextReplies.add(peerKey+':'+frame.context);if(this.contextReplies.size>256)this.contextReplies.delete(this.contextReplies.values().next().value!);this.background(this.sendSync(room.id,peer));}
            return;
          }
        }
        this.peerEpochs.set(peerKey, epoch);
        if (frame.actionKnown === undefined) this.peersWithActions.delete(peerKey);
        else this.peersWithActions.add(peerKey);
        if (epoch !== epochOf(room)) {
          if (epoch < epochOf(room)) this.background(this.membership.sync(room, peer, epoch));
          else if (frame.requestEpoch) this.background(this.sendSync(room.id, peer));
          return;
        }
        this.welcomed.add(room.id + ':' + peer);
        if(frame.appearanceKnown)for(const value of room.appearance??[])if(frame.appearanceKnown[appearanceKey(value)]!==value.proof.signature)
          void this.deliver(peer,{type:'appearance',group:room.id,value});
        if (frame.inventory) {
          const { id, part, last } = frame.inventory;
          let state = this.inventories.get(peerKey);
          if (part === 0) {
            state = { id, part:0, epoch, at:Date.now(), known:[], seen:[], actions:[] };
            this.inventories.set(peerKey, state);
          }
          if (!state || state.id !== id || state.part !== part || state.epoch !== epoch ||
              Date.now() - state.at > 60_000 || state.known.length + frame.known.length > 1_000_000 ||
              state.actions.length + (frame.actionKnown?.length ?? 0) / 16 > 1_000_000) {
            this.inventories.delete(peerKey); return;
          }
          state.part++; state.known.push(...frame.known); state.seen.push(...frame.seen ?? []);
          state.actions.push(...frame.actionKnown?.match(/.{16}/g) ?? []);
          if (last) {
            this.inventories.delete(peerKey);
            const actionKnown = state.actions.join('');
            await this.acknowledge(room, peer, state.known, actionKnown);
            this.background(this.reply(this.room(room.id)!, peer, state.known, state.seen, actionKnown));
          }
          return;
        }
        await this.acknowledge(room, peer, frame.known, frame.actionKnown);
        let current = this.room(room.id)!;
        if (epoch > (current.memberEpochs?.[peer] ?? 1)) {
          current = { ...current, memberEpochs:{ ...current.memberEpochs, [peer]:epoch } };
          await this.save(current);
        }
        if (frame.profiles) current = await this.receiveProfiles(current, peer, frame.profiles);
        if (frame.requestEpoch) this.background(this.sendSync(current.id, peer));
        if (frame.seen) {
          if (!frame.hasWelcome && epoch === 1) {
            current = await this.signedWelcome(current);
            if (current.welcomeProof) this.background(this.sendWelcome(current, peer, false));
          }
          const previous = current.entries;
          const entries = await Promise.all(previous.map(entry => this.ownReceived(current, entry)));
          const added = entries.flatMap((entry, index) => entry === previous[index]
            ? [] : (entry.receipts ?? []).filter(receipt => receipt.by === this.port.self));
          if (added.length) {
            current = { ...current, entries };
            await this.save(current);
            this.relayReceipts(current, added, peer);
          }
        }
        if (frame.paged) this.background(this.sendInventory(current, peer));
        else this.background(this.reply(current, peer, frame.known, frame.seen, frame.actionKnown));
        return;
      }
      if (frame.type === 'ack') { await this.acknowledge(room, peer, [frame.hash]); return; }
      if (frame.type === 'file-ack') {
        const hashes = new Set(frame.hashes);
        const entries = room.entries.map(entry => entry.from === this.port.self && entry.file && hashes.has(entry.hash) &&
          groupAudience(room, entry).includes(peer) && !entry.fileReceivedBy?.includes(peer)
          ? { ...entry, fileReceivedBy:[...entry.fileReceivedBy ?? [], peer] } : entry);
        if (entries.some((entry,index) => entry !== room.entries[index])) await this.save({ ...room, entries });
        return;
      }
      if (frame.type === 'receipts') { await this.receiveReceipts(room, peer, frame.receipts); return; }
      if(frame.type==='saved-receipts'){
        const entries=[...room.entries],accepted:GroupSavedReceipt[]=[];
        for(const proof of frame.receipts){const index=entries.findIndex(e=>e.hash===proof.hash),entry=entries[index];
          if(!entry?.file||!groupAudience(room,entry).includes(proof.by)||proof.by===entry.from||entry.savedReceipts?.some(r=>r.by===proof.by)||!await verifyGroupSavedReceipt(room.id,proof))continue;
          entries[index]={...entry,savedReceipts:[...entry.savedReceipts??[],proof],fileReceivedBy:[...new Set([...entry.fileReceivedBy??[],proof.by])]};accepted.push(proof);}
        if(accepted.length){const next={...room,entries};await this.save(next);this.relay(next,{type:'saved-receipts',group:room.id,receipts:accepted},peer);}return;
      }
      if(frame.type!=='message')return;
      if (room.plan && !room.plan.key) return;
      const hash = await groupPacketHash(frame.packet);
      const records = groupRecords(room);
      const known = records.find(entry => entry.hash === hash);
      if (known) {
        if(frame.seal && !known.nodeSeal && await validGroupSealFor(room.id,known,frame.seal)) {
          const field=known.action?'actions':'entries';
          await this.save({...room,[field]:room[field]!.map(e=>e===known?{...e,nodeSeal:frame.seal}:e)});
        }
        if (known.action) void this.deliver(peer, { type:'ack', group:room.id, hash });
        else if (known.from !== this.port.self) void this.deliver(known.from, { type:'ack', group:room.id, hash });
        return;
      }
      let decoded:Awaited<ReturnType<typeof decryptGroupPost>>,past=-1;
      try{decoded=await decryptGroupPost(room,frame.packet,hash);}catch(error){
        if(!room.members.includes(peer)&&!node)throw error;
        let found:Awaited<ReturnType<typeof decryptGroupPost>>|undefined;
        for(let i=0;i<(room.pastStates?.length??0);i++){const state=room.pastStates![i];if(!state.members.includes(peer)||!state.members.includes(this.port.self)||epochOf(room)-state.epoch>=GROUP_KEY_HISTORY&&!(state.until&&state.until>Date.now()))continue;
          try{found=await decryptGroupPost({...room,...state},frame.packet,hash);past=i;break;}catch{/* Try the other retained local branch. */}}
        if(!found)throw error;decoded=found;
      }
      const {entry,profile}=decoded;
      const mls=past<0?decoded.mls:room.mls;
      const pastStates=past>=0?room.pastStates!.map((state,index)=>index===past?{...state,mls:decoded.mls}:state):room.pastStates;
      if(frame.seal) {
        if(!await validGroupSealFor(room.id,entry,frame.seal))return;
        (entry as GroupEntry).nodeSeal=frame.seal;
      }
      if (entry.from === this.port.self || (node && !groupAudience(room, entry).includes(peer)) ||
          records.some(item => item.id === entry.id)) return;
      if (entry.action) {
        const accepted = await this.ownReceived(room,{ ...entry, nodeSince:Date.now(), receivedBy:[peer] });
        const next = { ...room, mls, pastStates, actions:retainGroupActions(room, [...room.actions ?? [], accepted]) };
        await this.save(next);
        void this.deliver(peer, { type:'ack', group:room.id, hash });
        if (next.actions.includes(accepted)) this.relay(next, messageFrame(room.id,accepted), peer);
        return true;
      }
      // An accepted carrier already has these ciphertext bytes. Never queue the
      // same packet back to it, or to the original author.
      const received = await this.ownReceived(room, { ...entry, unread:true, route:{ peer, ...(node ? { node } : {}) }, nodeSince:Date.now(), receivedBy:[peer] });
      const next = { ...room, mls, pastStates, entries:[...room.entries, received], activityAt:Date.now(),
        ...(profile && newerProfile(profile, room.profiles?.[profile.by]) ? { profiles:{ ...room.profiles, [profile.by]:profile } } : {}) };
      if (room.actions) next.actions = retainGroupActions(next, room.actions);
      await this.save(next);
      void this.deliver(entry.from, { type:'ack', group:room.id, hash });
      this.relay(next, messageFrame(room.id,received), peer);
      this.relayReceipts(next, received.receipts ?? []);
    }).catch(() => {
      // A replay, malformed MLS packet or closed account never changes the room.
    });
  }
}
