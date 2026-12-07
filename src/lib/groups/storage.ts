import { isIdentitySignatureHex } from "../identity/profile";
import {normalizeMessageDetails,type MessageDetails} from '$lib/chat/message-details';
import {parseGroupArchive,retainArchives,type GroupArchive} from './recovery';
import { restoreMembershipEvents, type MembershipEvent } from './membership-events';
import {parseSettingsNotice,type GroupSettingsNotice} from './appearance';
import { restoreAppearance, type GroupAppearance } from './appearance';
import { validGroupSavedReceipt, type GroupSavedReceipt } from './protocol';
import { isValidAccountId } from '$lib/addressing/bech32m.js';
import { normalizeFileOffer, type FileOffer } from '$lib/chat/file-transfer';
import { parseGroupMentions, type GroupMention } from './mentions';
import { parseGroupAction, retainGroupActions, type GroupAction } from './actions';
import { parseGroupFileKey, parseGroupSeal, type GroupFileKey, type GroupNodeSeal } from './node-object';
import { GROUP_MLS_PACKET_BYTES, digest, encodedMls, GROUP_TEXT_BYTES, groupEpoch, groupMembers, groupTitle, GROUP_CHANGE_HISTORY, MAX_GROUPS, MAX_GROUP_MEMBERS, parseGroupFrame, parseGroupProfile, uuid,
  validGroupProof, validGroupReceipt, type GroupCommit, type GroupFrame, type GroupLeave, type GroupOffer, type GroupPlan, type GroupProfile, type GroupProof, type GroupReceipt } from './protocol';

export type GroupKeyDraft = { packet: string; init: string; leaf: string; signature: string };
export type GroupComposerDraft = { text: string; replyTo?: string; mentions?: GroupMention[] };
export function groupComposerDraft(value: unknown): GroupComposerDraft | undefined {
  if (!value || typeof value !== 'object') return;
  const { text, replyTo, mentions } = value as GroupComposerDraft;
  if (typeof text !== 'string' || text.length > GROUP_TEXT_BYTES * 4) return;
  const parsed = parseGroupMentions(text, mentions);
  return text || uuid(replyTo) ? { text, ...(uuid(replyTo) ? { replyTo } : {}), ...(parsed?.length ? { mentions:parsed } : {}) } : undefined;
}
export type GroupPackRequest = {id:string;name:string};
export function groupPackRequest(value: unknown): GroupPackRequest | undefined {
  if (!value || typeof value !== 'object') return;
  const {id,name} = value as GroupPackRequest;
  return digest(id) && typeof name === 'string' && name.length > 0 && name.length <= 64 && !/[\u0000-\u001f\u007f]/.test(name) ? {id,name} : undefined;
}
export function groupVoice(file:FileOffer|null|undefined,voice:unknown){return file&&/^audio\//.test(file.mime)&&file.size<=5*1024*1024?normalizeMessageDetails({voice})?.voice:undefined;}
export type GroupPost = {voice?:MessageDetails['voice']; id: string; from: string; text: string; sentAt?: number; replyTo?: string; after?: string[]; forwarded?: true; file?: FileOffer; nodeFile?:GroupFileKey; mentions?: GroupMention[]; action?: GroupAction; packRequest?: GroupPackRequest };
export type GroupNodeStatus = 'stored' | 'delivered' | 'finished' | 'expired' | 'canceled';
export type GroupRoute = { peer: string; node?: string };
export type GroupEntry = GroupPost & { hash: string; packet: string; audience?: string[]; epoch?: number; unread?: true; route?: GroupRoute; nodeSince?: number;
  nodeSeal?:GroupNodeSeal;
  nodeStorage?:{courier:string;custodian:string;expiresAt:number;status:'uploading'|'stored'|'acknowledged'|'expired'|'canceled'};
  nodeStatus?: Record<string, GroupNodeStatus>; nodeFileStatus?: Record<string, GroupNodeStatus>; fileNode?: string; fileRequested?: true;
  restoredFromBackup?:true; fileReady?: true; hidden?: true; transferStopped?: true; fileReceivedBy?: string[]; receivedBy?: string[]; receipts?: GroupReceipt[]; savedReceipts?:GroupSavedReceipt[] };
export type GroupRoom = {
  id: string; title: string; owner: string; members: string[]; historyOnly?:true;
  draft?: GroupKeyDraft; keys: Record<string, string>; welcome?: string; mls?: string; entries: GroupEntry[]; actions?: GroupEntry[];
  recoveryOffer?:GroupArchive;
  recoveryTarget?:number;
  receiveOnly?:true;
  restorePending?:true;
  stateCapable?:Record<string,true>;
  repair?:{request:GroupArchive;draft:GroupKeyDraft};
  repairing?:GroupArchive;
  pastStates?:{mls:string;epoch:number;members:string[];until?:number}[];
  recovery?:{archives:GroupArchive[];revision:number;backupToken?:string;applied?:string[]};
  activityAt?: number;
  nodeSequence?:number;
  composerDraft?: GroupComposerDraft;
  epoch?: number;
  departed?: string;
  leaving?: GroupLeave;
  leaves?: GroupLeave[];
  offer?: GroupOffer;
  plan?: GroupPlan;
  memberSince?:Record<string,number>;
  repairingSince?:number;
  memberEpochs?: Record<string, number>;
  profiles?: Record<string, GroupProfile>;
  appearance?:GroupAppearance[];
  changes?: GroupChange[];
  membershipEvents?:MembershipEvent[];
  settingsNotices?:GroupSettingsNotice[];
  welcomeProof?: GroupProof;
};
export type GroupRooms = GroupRoom[];
export type GroupChange = { plan: GroupPlan; commit: GroupCommit; previous: string[]; leave?:GroupLeave };
export const epochOf = (room: GroupRoom) => room.epoch ?? 1;
export const groupVisible = (room: GroupRoom) => !room.departed && !room.leaving;
export const groupAudience = (room: GroupRoom, entry: GroupEntry) => entry.audience ?? room.members;

export const groupTimestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;
export const groupEntryUnread = (entry: GroupEntry, self: string) => !entry.hidden && entry.unread === true && entry.from !== self;
export const groupPostMentions = (entry: GroupEntry, accountId: string) =>
  entry.mentions?.some(mention => mention[2] === accountId) === true;

export function groupPredecessors(value: unknown, self: string) {
  return Array.isArray(value) && value.length <= MAX_GROUP_MEMBERS &&
    value.every(id => uuid(id) && id !== self) && new Set(value).size === value.length ? value as string[] : undefined;
}

export function groupChronology(entries: readonly GroupEntry[]): GroupEntry[] {
  const ordered = [...entries].sort((a, b) =>
    (a.sentAt ?? 0) - (b.sentAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const indices = new Map(ordered.map((entry, index) => [entry.id, index]));
  const remaining = new Uint32Array(ordered.length), placed = new Set<number>();
  const dependents = new Map<number, number[]>(), ready: number[] = [];
  const push = (index: number) => {
    let at = ready.length;
    ready.push(index);
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (ready[parent] <= index) break;
      ready[at] = ready[parent]; at = parent;
    }
    ready[at] = index;
  };
  const pop = () => {
    const first = ready[0], last = ready.pop()!;
    if (ready.length) {
      let at = 0;
      while (at * 2 + 1 < ready.length) {
        let child = at * 2 + 1;
        if (child + 1 < ready.length && ready[child + 1] < ready[child]) child++;
        if (ready[child] >= last) break;
        ready[at] = ready[child]; at = child;
      }
      ready[at] = last;
    }
    return first;
  };
  ordered.forEach((entry, index) => {
    const deps = new Set([...entry.after ?? [], entry.replyTo].flatMap(id => {
      const dependency = id ? indices.get(id) : undefined;
      return dependency !== undefined && dependency !== index ? [dependency] : [];
    }));
    remaining[index] = deps.size;
    for (const dependency of deps) {
      const waiting = dependents.get(dependency) ?? [];
      waiting.push(index); dependents.set(dependency, waiting);
    }
    if (!deps.size) push(index);
  });
  const timeline: GroupEntry[] = [];
  let fallback = 0;
  while (timeline.length < ordered.length) {
    while (placed.has(fallback)) fallback++;
    // Keep the same deterministic fallback for malformed cyclic dependencies.
    const index = ready.length ? pop() : fallback;
    if (placed.has(index)) continue;
    placed.add(index); timeline.push(ordered[index]);
    for (const dependent of dependents.get(index) ?? []) if (--remaining[dependent] === 0) push(dependent);
  }
  return timeline;
}

export function groupPeers(room: GroupRoom, self: string): string[] {
  if (room.departed || room.historyOnly) return [];
  return [...new Set([...room.members, ...(room.offer ? [room.offer.target] : [])])].filter(peer => peer !== self);
}

function storedFrame<T extends GroupFrame['type']>(value: unknown, type: T, group: string) {
  const frame = parseGroupFrame(value);
  return frame?.type === type && frame.group === group ? frame as Extract<GroupFrame, { type: T }> : undefined;
}

const encoder = new TextEncoder();
export function groupFileOffer(value: unknown, id: string): FileOffer | null {
  const file = normalizeFileOffer(value);
  if (!file || file.id !== id) return null;
  const media = file.details?.media;
  if (file.details && (!file.size || Object.keys(file.details).length !== 1 || !media ||
      (media.kind === 'sticker' ? !['image/webp','image/png','image/gif'].includes(file.mime)
        : media.kind !== 'gif' || file.mime !== 'image/gif'))) return null;
  return file;
}

export const validPost = (value: unknown): value is GroupPost => {
  if (!value || typeof value !== 'object') return false;
  const post = value as GroupPost;
  if (!uuid(post.id) || !isValidAccountId(post.from) || typeof post.text !== 'string') return false;
  if (post.action !== undefined) return post.text === '' && !!parseGroupAction(post.action) &&
    !post.packRequest && !post.file && !post.nodeFile && !post.replyTo && !post.after && !post.forwarded && !post.mentions;
  return !!post.text.trim() && post.text.length <= GROUP_TEXT_BYTES && encoder.encode(post.text).length <= GROUP_TEXT_BYTES &&
    (post.packRequest === undefined || !post.file && !!groupPackRequest(post.packRequest)) &&
    (post.file === undefined || groupFileOffer(post.file, post.id) !== null) &&
    (post.voice===undefined||groupVoice(post.file,post.voice)!==undefined) &&
    (post.nodeFile === undefined || !!post.file && !!parseGroupFileKey(post.nodeFile) && post.nodeFile.attachment.size===post.file.size);
};

export function restoreGroups(value: unknown): GroupRooms {
  if (!Array.isArray(value)) return [];
  const rooms: GroupRooms = [];
  for (const raw of value.slice(0, MAX_GROUPS * 8)) {
    if (!raw || !uuid(raw.id) || !groupTitle(raw.title) || !groupMembers(raw.members) ||
      !isValidAccountId(raw.owner) || !raw.members.includes(raw.owner) || rooms.some(room => room.id === raw.id)) continue;
    const members: string[] = raw.members;
    const keys = Object.fromEntries(members.filter(member => member !== raw.owner && encodedMls(raw.keys?.[member]))
      .map(member => [member, raw.keys[member]]));
    const draft = raw.draft;
    const restoreRecords = (records: unknown, controls = false): GroupEntry[] =>
      (Array.isArray(records) ? records as GroupEntry[] : []).filter(entry => validPost(entry) && !!entry.action === controls &&
      (groupMembers(entry.audience) ? entry.audience : members).includes(entry.from) &&
      digest(entry.hash) && encodedMls(entry.packet, GROUP_MLS_PACKET_BYTES)).map(entry => {
      const audience = groupMembers(entry.audience) ? entry.audience : members;
      const file = groupFileOffer(entry.file, entry.id);
      const action = parseGroupAction(entry.action);
      const mentions = parseGroupMentions(entry.text, entry.mentions)?.filter(([, , peer]) => peer !== entry.from && audience.includes(peer));
      const restoreNodeStatus = (statuses?: Record<string, GroupNodeStatus>) => Object.fromEntries(audience.flatMap(peer => {
        const value = statuses?.[peer];
        return peer !== entry.from && (value === 'stored' || value === 'delivered' || value === 'finished' || value==='expired' || value==='canceled') ? [[peer, value]] : [];
      }));
      return {
        id:entry.id, from:entry.from, text:entry.text, hash:entry.hash, packet:entry.packet, audience,
        ...(file ? { file } : {}),
        ...(groupVoice(file,entry.voice)?{voice:groupVoice(file,entry.voice)}:{}),
        ...(file && parseGroupFileKey(entry.nodeFile) ? {nodeFile:parseGroupFileKey(entry.nodeFile)} : {}),
        ...(parseGroupSeal(entry.nodeSeal) ? {nodeSeal:parseGroupSeal(entry.nodeSeal)} : {}),
        ...(entry.nodeStorage&&isValidAccountId(entry.nodeStorage.courier)&&isValidAccountId(entry.nodeStorage.custodian)&&groupTimestamp(entry.nodeStorage.expiresAt)&&
            ['uploading','stored','acknowledged','expired','canceled'].includes(entry.nodeStorage.status)
          ? {nodeStorage:{courier:entry.nodeStorage.courier,custodian:entry.nodeStorage.custodian,expiresAt:entry.nodeStorage.expiresAt,status:entry.nodeStorage.status}} : {}),
        ...(action ? { action } : {}),
        ...(groupPackRequest(entry.packRequest) ? {packRequest:groupPackRequest(entry.packRequest)} : {}),
        ...(mentions?.length ? { mentions } : {}),
        epoch:groupEpoch(entry.epoch) ? entry.epoch : 1,
        ...(groupTimestamp(entry.sentAt) ? { sentAt:entry.sentAt } : {}),
        ...(uuid(entry.replyTo) && entry.replyTo !== entry.id ? { replyTo:entry.replyTo } : {}),
        ...(entry.after ? { after:groupPredecessors(entry.after, entry.id) } : {}),
        ...(entry.forwarded === true ? { forwarded:true as const } : {}),
        ...(groupTimestamp(entry.nodeSince) ? { nodeSince:entry.nodeSince, nodeStatus:restoreNodeStatus(entry.nodeStatus) } : {}),
        ...(file && entry.nodeFileStatus ? { nodeFileStatus:restoreNodeStatus(entry.nodeFileStatus) } : {}),
        ...(file && isValidAccountId(entry.fileNode ?? '') ? { fileNode:entry.fileNode } : {}),
        ...(file && entry.fileRequested === true ? { fileRequested:true as const } : {}),
        ...(file && entry.fileReady === true ? { fileReady:true as const } : {}),
        ...(file && Array.isArray(entry.fileReceivedBy) ? { fileReceivedBy:audience.filter(peer => peer !== entry.from && entry.fileReceivedBy!.includes(peer)) } : {}),
        ...(file&&Array.isArray(entry.savedReceipts)?{savedReceipts:entry.savedReceipts.filter(r=>validGroupSavedReceipt(r)&&r.hash===entry.hash&&audience.includes(r.by)&&r.by!==entry.from).slice(0,MAX_GROUP_MEMBERS)}:{}),
        ...(entry.restoredFromBackup === true ? {restoredFromBackup:true as const} : {}),
        ...(entry.hidden === true ? { hidden:true as const } : {}),
        ...(entry.transferStopped === true ? { transferStopped:true as const } : {}),
        ...(isValidAccountId(entry.route?.peer ?? '') ? { route:{ peer:entry.route!.peer,
          ...(isValidAccountId(entry.route?.node ?? '') ? { node:entry.route!.node } : {}) } } : {}),
        ...(entry.unread === true ? { unread:true as const } : {}),
        receivedBy: Array.isArray(entry.receivedBy)
          ? audience.filter(peer => peer !== entry.from && entry.receivedBy!.includes(peer)) : [],
        receipts: Array.isArray(entry.receipts) ? audience.flatMap(peer => {
          if (peer === entry.from) return [];
          const receipt = entry.receipts!.find(item => validGroupReceipt(item) && item.hash === entry.hash && item.by === peer);
          return receipt ? [receipt] : [];
        }) : [],
      };
    });
    const entries = restoreRecords(raw.entries);
    const plan = storedFrame(raw.plan, 'group-plan', raw.id);
    const epoch = groupEpoch(raw.epoch) ? raw.epoch : undefined;
    const memberEpochs = Object.fromEntries(members.flatMap(peer => {
      const seen = raw.memberEpochs?.[peer];
      return groupEpoch(seen) && seen <= (epoch ?? 1) ? [[peer, seen]] : [];
    }));
    const profiles = Object.fromEntries(members.flatMap(peer => {
      const profile = parseGroupProfile(raw.profiles?.[peer]);
      return profile?.by === peer ? [[peer, profile]] : [];
    }));
    const changes = Array.isArray(raw.changes) ? raw.changes.slice(-GROUP_CHANGE_HISTORY).flatMap((value: GroupChange) => {
      const plan = storedFrame(value?.plan, 'group-plan', raw.id), commit = storedFrame(value?.commit, 'group-commit', raw.id);
      return plan && commit && plan.change === commit.change && plan.epoch === commit.epoch && groupMembers(value.previous)
        ? [{ plan, commit, previous:value.previous, ...(!plan.key && (storedFrame(value.leave,'group-leave',raw.id)?.epoch??Infinity) <= plan.epoch && storedFrame(value.leave,'group-leave',raw.id)?.by === plan.target ? {leave:storedFrame(value.leave,'group-leave',raw.id)} : {}) }] : [];
    }) : undefined;
    const repairRequest=parseGroupArchive(raw.repair?.request),repairDraft=raw.repair?.draft;
    const repairing=parseGroupArchive(raw.repairing);
    const room: GroupRoom = { ...(raw.historyOnly===true?{historyOnly:true as const}:{}), id:raw.id, title:raw.title, owner:raw.owner, members, keys, entries,
      epoch, memberEpochs,
      memberSince:Object.fromEntries(members.map(peer=>[peer,groupEpoch(raw.memberSince?.[peer])&&raw.memberSince[peer]<=(epoch??1)?raw.memberSince[peer]:
        (changes??[]).findLast((change:GroupChange)=>!!change.plan.key&&change.plan.target===peer)?.plan.epoch!+1||((epoch??1)===1||changes?.[0]?.plan.epoch===1?1:epoch??1)])),
      ...(groupEpoch(raw.repairingSince)?{repairingSince:raw.repairingSince}:{}),
      ...(parseGroupArchive(raw.recoveryOffer)?.body.kind==='roster'?{recoveryOffer:parseGroupArchive(raw.recoveryOffer)}:{}),
      ...(groupEpoch(raw.recoveryTarget)?{recoveryTarget:raw.recoveryTarget}:{}),
      ...(raw.receiveOnly===true?{receiveOnly:true as const}:{}),...(raw.restorePending===true?{restorePending:true as const}:{}),
      ...(raw.stateCapable&&typeof raw.stateCapable==='object'?{stateCapable:Object.fromEntries(members.flatMap(peer=>raw.stateCapable[peer]===true?[[peer,true as const]]:[]))}:{}),
      ...(repairRequest?.body.kind==='repair'&&repairRequest.body.repair?.type==='request'&&repairDraft&&encodedMls(repairDraft.packet)&&
        repairRequest.body.repair.packet===repairDraft.packet&&[repairDraft.init,repairDraft.leaf].every(value=>encodedMls(value,256))&&encodedMls(repairDraft.signature,8192)?{repair:{request:repairRequest,draft:repairDraft}}:{}),
      ...(repairing?.body.kind==='repair'&&repairing.body.repair?.type==='request'?{repairing}:{}),
      ...(Array.isArray(raw.pastStates)?{pastStates:raw.pastStates.slice(-GROUP_CHANGE_HISTORY).flatMap((state:unknown)=>{const a=state as {mls:string;epoch:number;members:string[];until?:number};return encodedMls(a?.mls,3*1048576)&&groupEpoch(a.epoch)&&groupMembers(a.members)&&(a.until===undefined||groupTimestamp(a.until)&&a.until<=Date.now()+7*86400000)?[a]:[];})}:{}), ...(Object.keys(profiles).length ? { profiles } : {}),
      ...(groupComposerDraft(raw.composerDraft) ? { composerDraft:groupComposerDraft(raw.composerDraft) } : {}),
      departed:typeof raw.departed === 'string' && isValidAccountId(raw.departed) ? raw.departed : undefined,
      leaving:storedFrame(raw.leaving, 'group-leave', raw.id),
      leaves:Array.isArray(raw.leaves) ? raw.leaves.slice(0, members.length).flatMap((value: unknown) => {
        const frame = storedFrame(value, 'group-leave', raw.id);
        return frame && members.includes(frame.by) ? [frame] : [];
      }) : undefined,
      offer:storedFrame(raw.offer, 'group-offer', raw.id),
      ...(raw.recovery&&Number.isSafeInteger(raw.recovery.revision)&&raw.recovery.revision>0?{recovery:{revision:raw.recovery.revision,
        archives:retainArchives((Array.isArray(raw.recovery.archives)?raw.recovery.archives:[]).slice(-321).flatMap((value:unknown)=>{const a=parseGroupArchive(value);return a&&a.body.group===raw.id?[a]:[];})),
        ...(typeof raw.recovery.backupToken==='string'&&digest(raw.recovery.backupToken)?{backupToken:raw.recovery.backupToken}:{}),
        applied:(Array.isArray(raw.recovery.applied)?raw.recovery.applied:[]).filter((value:unknown)=>typeof value==='string'&&isIdentitySignatureHex(value)).slice(-321)}}:{}),
      settingsNotices:Array.isArray(raw.settingsNotices)?raw.settingsNotices.slice(-48).flatMap((value:unknown)=>{const a=parseSettingsNotice(value);return a&&a.body.group===raw.id?[a]:[];}):undefined,
      plan, changes, appearance:restoreAppearance(raw.appearance,members), membershipEvents:restoreMembershipEvents(raw.membershipEvents),
      ...(Number.isSafeInteger(raw.activityAt) && raw.activityAt > 0 ? { activityAt:raw.activityAt } : {}),
      ...(Number.isSafeInteger(raw.nodeSequence)&&raw.nodeSequence>=0?{nodeSequence:raw.nodeSequence}:{}),
      ...(encodedMls(raw.mls, 3*1048576) ? { mls:raw.mls } : {}),
      ...(encodedMls(raw.welcome) ? { welcome:raw.welcome } : {}),
      ...(encodedMls(raw.welcome) && validGroupProof(raw.welcomeProof) ? { welcomeProof:raw.welcomeProof } : {}),
      ...(draft && encodedMls(draft.packet) && [draft.init, draft.leaf].every(key => encodedMls(key, 256)) && encodedMls(draft.signature, 8192)
        ? { draft:{ packet:draft.packet, init:draft.init, leaf:draft.leaf, signature:draft.signature } } : {}),
    };
    if (Array.isArray(raw.actions)) room.actions = retainGroupActions(room, restoreRecords(raw.actions, true));
    rooms.push(room);
  }
  return rooms;
}
