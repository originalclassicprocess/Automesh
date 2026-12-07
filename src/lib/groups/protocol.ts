import {parseSettingsNotice,type GroupSettingsNotice} from './appearance';
import {parseGroupArchive,type GroupArchive} from './recovery';
import { notificationRoute, type NotificationRoute } from '$lib/notifications/state';
import { decodeAccountAddress, isValidAccountId } from '$lib/addressing/bech32m.js';
import { validIdentityBase64 } from '../identity/profile';
import { FILE_CHUNK_BYTES } from '$lib/chat/file-transfer';
import { parseGroupSeal, type GroupNodeSeal } from './node-object';
import { parseGroupAppearance, type GroupAppearance } from './appearance';

export const MAX_GROUP_MEMBERS = 10;
// Wire inventory page size, not a limit on durable conversation history.
export const GROUP_SYNC_PAGE = 128;
export const GROUP_KEY_GENERATIONS = 128;
export const GROUP_ACTION_PAGE = GROUP_SYNC_PAGE * (MAX_GROUP_MEMBERS + 1) + MAX_GROUP_MEMBERS + 32;
export const GROUP_KEY_HISTORY = 4;
export const GROUP_CHANGE_HISTORY = 24;
export const GROUP_TEXT_BYTES = 2048;
export const GROUP_PACKET_BYTES = 40 * 1024;
export const GROUP_MLS_PACKET_BYTES = 48 * 1024;
export const GROUP_CONTROL_BYTES = 1024 * 1024;
export const GROUP_RECEIPT_BATCH = 24;
export const GROUP_PREFIX = '\u0000automesh-group-v1:';
export const MAX_GROUPS = 12;
export const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const account = (value: unknown): value is string => typeof value === 'string' && isValidAccountId(value);
export const digest = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
export const groupTitle = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 60 && !/[\u0000-\u001f\u007f]/.test(value);
// Only immutable, checksum-verified public addresses are cached. The bound is
// independent of history size; malformed inputs are never retained.
const memberVersions = new Map<string, 1 | 2>();
export function groupMembers(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_GROUP_MEMBERS || new Set(value).size !== value.length) return false;
  // Decode each address once. Restoration validates this roster for every
  // retained post; repeating full checksum verification multiplies history cost.
  let version: 1 | 2 | undefined;
  for (const id of value) {
    if (typeof id !== 'string') return false;
    let next = memberVersions.get(id);
    if (next === undefined) {
      next = decodeAccountAddress(id)?.version;
      if (next === undefined) return false;
      if (memberVersions.size >= 512) memberVersions.delete(memberVersions.keys().next().value!);
      memberVersions.set(id, next);
    }
    if (version !== undefined && next !== version) return false;
    version = next;
  }
  return true;
}
export const encodedMls = (value: unknown, limit = GROUP_CONTROL_BYTES): value is string =>
  typeof value === 'string' && value.length >= 4 && value.length <= limit && /^[A-Za-z0-9+/]+={0,2}$/.test(value) && value.length % 4 === 0;

export type GroupProof = { publicKey: string; signature: string };
export type GroupReceipt = GroupProof & { hash: string; by: string; state: 'received' | 'read' };
export type GroupSavedReceipt = GroupProof & {hash:string;by:string;state:'saved'};
export function validGroupSavedReceipt(value:unknown):value is GroupSavedReceipt{
  return validGroupProof(value)&&digest((value as GroupSavedReceipt).hash)&&account((value as GroupSavedReceipt).by)&&(value as GroupSavedReceipt).state==='saved';
}
export type GroupProfile = GroupProof & { by: string; nickname: string; revision: number };

// Shape checks are repeated for every record on durable history restoration.
// Cache only canonical public strings, never cryptographic authorization.
// Bounded to at most 512 proofs (under 4 million base64 characters).
const proofShapes = new Map<string, string>();
export function validGroupProof(value: unknown): value is GroupProof {
  if (!value || typeof value !== 'object') return false;
  const { publicKey, signature } = value as GroupProof;
  if (typeof publicKey !== 'string' || typeof signature !== 'string') return false;
  if (proofShapes.get(signature) === publicKey) return true;
  if (!validIdentityBase64(publicKey, signature)) return false;
  if (proofShapes.size >= 512) proofShapes.delete(proofShapes.keys().next().value!);
  proofShapes.set(signature, publicKey);
  return true;
}

export function validGroupReceipt(value: unknown): value is GroupReceipt {
  if (!validGroupProof(value)) return false;
  const { by, hash, state } = value as GroupReceipt;
  return account(by) && digest(hash) && (state === 'received' || state === 'read');
}

export const validNickname = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 32 && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);

export function parseGroupProfile(value: unknown): GroupProfile | null {
  if (!validGroupProof(value)) return null;
  const { by, nickname, revision, publicKey, signature } = value as GroupProfile;
  return account(by) && validNickname(nickname) && groupEpoch(revision)
    ? { by, nickname, revision, publicKey, signature } : null;
}

type ChangeRef = { group: string; epoch: number; change: string };
export type GroupOffer = ChangeRef & { type: 'group-offer'; title: string; owner: string; target: string; members: string[]; proof: GroupProof };
export type GroupPlan = ChangeRef & { type: 'group-plan'; owner: string; target: string; nextOwner: string; members: string[]; key?: string; rotate?:true; proof: GroupProof };
export type GroupCommit = ChangeRef & { type: 'group-commit'; packet: string; welcome?: string; proof: GroupProof };
export type GroupReady = ChangeRef & { type: 'group-ready'; by: string; proof: GroupProof };
export type GroupLeave = { type: 'group-leave'; group: string; epoch: number; by: string; proof: GroupProof };
export type MembershipFrame = GroupOffer | GroupPlan | GroupCommit | GroupReady | GroupLeave
  | (ChangeRef & { type: 'group-join'; packet: string });

export const groupEpoch = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < Number.MAX_SAFE_INTEGER;

type FileRef = { group: string; hash: string; request: string; epoch: number };
export type GroupFileFrame = FileRef & (
  { type: 'file-request' | 'file-unavailable' } |
  { type: 'file-part'; index: number; data: string }
);

export type GroupFrame =
  | {type:'settings-notice';group:string;value:GroupSettingsNotice}
  | {type:'state-archive';group:string;value:GroupArchive}
  | {type:'appearance';group:string;value:GroupAppearance}
  | {type:'notification-route';group:string;epoch:number;by:string;route:NotificationRoute;proof:GroupProof}
  | MembershipFrame
  | GroupFileFrame
  | { type: 'invite'; group: string; title: string; members: string[] }
  | { type: 'join' | 'welcome'; group: string; packet: string }
  | { type: 'welcome-proof'; group: string; packet: string; proof: GroupProof }
  | { type: 'message'; group: string; packet: string; seal?:GroupNodeSeal }
  | { type: 'ack'; group: string; hash: string }
  | { type: 'file-ack'; group: string; hashes: string[] }
  | { type: 'receipts'; group: string; receipts: GroupReceipt[] }
  | {type:'saved-receipts';group:string;receipts:GroupSavedReceipt[]}
  | { type: 'sync'; group: string; known: string[]; seen?: number[]; hasWelcome?: boolean; epoch?: number; requestEpoch?: boolean; profiles?: GroupProfile[]; actionKnown?: string;
      context?:string; appearanceKnown?:Record<string,string>; paged?: true; inventory?: { id:string; part:number; last:boolean } };

// The adapter supplies authenticated Mesh IDs. It owns discovery, framing,
// reconnection and any fragmentation required by its transport.
export interface GroupTransport {
  ready(peer: string): boolean;
  send(peer: string, frame: GroupFrame): Promise<void>;
}

export function parseGroupFrame(value: unknown): GroupFrame | null {
  if (!value || typeof value !== 'object') return null;
  const frame = value as Record<string, unknown>;
  if (!uuid(frame.group)) return null;
  const group = frame.group;
  if(frame.type==='settings-notice'){const value=parseSettingsNotice(frame.value);return value&&value.body.group===group?{type:'settings-notice',group,value}:null;}
  if(frame.type==='state-archive'){const value=parseGroupArchive(frame.value);return value&&value.body.group===group&&(value.body.kind==='controls'||value.body.kind==='changes'||value.body.kind==='repair'||value.body.kind==='leave'||value.body.kind==='roster')?{type:'state-archive',group,value}:null;}
  if(frame.type==='appearance'){const value=parseGroupAppearance(frame.value);return value?{type:'appearance',group,value}:null;}
  if (typeof frame.type === 'string' && frame.type.startsWith('group-')) return parseMembershipFrame(frame, group);
  switch (frame.type) {
    case 'notification-route': {
      const route=notificationRoute(frame.route);
      return groupEpoch(frame.epoch)&&account(frame.by)&&route&&validGroupProof(frame.proof)?{type:'notification-route',group,epoch:frame.epoch,by:frame.by,route,proof:frame.proof}:null;
    }
    case 'file-request':
    case 'file-unavailable':
    case 'file-part': {
      if (!digest(frame.hash) || !uuid(frame.request) || !groupEpoch(frame.epoch)) return null;
      const ref = { group, hash:frame.hash, request:frame.request, epoch:frame.epoch };
      if (frame.type !== 'file-part') return { ...ref, type:frame.type };
      return typeof frame.index === 'number' && Number.isSafeInteger(frame.index) && frame.index >= 0 &&
        encodedMls(frame.data, 4 * Math.ceil(FILE_CHUNK_BYTES / 3))
        ? { ...ref, type:frame.type, index:frame.index, data:frame.data } : null;
    }
    case 'invite':
      return groupTitle(frame.title) && groupMembers(frame.members) ? { type:'invite', group, title:frame.title, members:frame.members } : null;
    case 'join':
    case 'welcome':
      return encodedMls(frame.packet) ? { type:frame.type, group, packet:frame.packet } : null;
    case 'message': {
      const seal=parseGroupSeal(frame.seal);
      return encodedMls(frame.packet,GROUP_MLS_PACKET_BYTES) && (frame.seal===undefined || !!seal)
        ? {type:'message',group,packet:frame.packet,...seal?{seal}:{}} : null;
    }
    case 'welcome-proof':
      return encodedMls(frame.packet) && validGroupProof(frame.proof)
        ? { type:'welcome-proof', group, packet:frame.packet,
          proof:{ publicKey:frame.proof.publicKey, signature:frame.proof.signature } } : null;
    case 'saved-receipts':
      return Array.isArray(frame.receipts)&&frame.receipts.length>0&&frame.receipts.length<=GROUP_RECEIPT_BATCH&&frame.receipts.every(validGroupSavedReceipt)
        ?{type:'saved-receipts',group,receipts:frame.receipts}:null;
    case 'receipts':
      return Array.isArray(frame.receipts) && frame.receipts.length > 0 && frame.receipts.length <= GROUP_RECEIPT_BATCH &&
        frame.receipts.every(validGroupReceipt) ? { type:'receipts', group,
          receipts:frame.receipts.map(({ hash, by, state, publicKey, signature }) => ({ hash, by, state, publicKey, signature })) } : null;
    case 'sync': {
      if (!Array.isArray(frame.known) || frame.known.length > GROUP_SYNC_PAGE || !frame.known.every(digest)) return null;
      const seen = frame.seen;
      if (seen === undefined) return { type:'sync', group, known:frame.known };
      if (!Array.isArray(seen) || seen.length !== frame.known.length ||
        !seen.every(mask => Number.isInteger(mask) && mask >= 0 && mask < 2 ** (MAX_GROUP_MEMBERS * 2)) ||
        typeof frame.hasWelcome !== 'boolean') return null;
      const profiles = Array.isArray(frame.profiles) && frame.profiles.length <= MAX_GROUP_MEMBERS
        ? frame.profiles.flatMap(value => { const profile = parseGroupProfile(value); return profile ? [profile] : []; })
        : undefined;
      const actionKnown = typeof frame.actionKnown === 'string' && frame.actionKnown.length <= GROUP_ACTION_PAGE * 16 &&
        frame.actionKnown.length % 16 === 0 && /^[A-Za-z0-9+/]*$/.test(frame.actionKnown) ? frame.actionKnown : undefined;
      const inventory = frame.inventory as { id:string; part:number; last:boolean } | undefined;
      if (inventory !== undefined && (frame.paged !== true || !inventory || !uuid(inventory.id) ||
          !Number.isInteger(inventory.part) || inventory.part < 0 || inventory.part > 65535 ||
          typeof inventory.last !== 'boolean' || actionKnown === undefined)) return null;
      return { type:'sync', group, known:frame.known, seen, ...(digest(frame.context)?{context:frame.context}:{}), hasWelcome:frame.hasWelcome, epoch:groupEpoch(frame.epoch) ? frame.epoch : undefined,
        ...(frame.appearanceKnown&&typeof frame.appearanceKnown==='object'&&!Array.isArray(frame.appearanceKnown)&&Object.keys(frame.appearanceKnown).length<=11&&
          Object.entries(frame.appearanceKnown).every(([key,v])=>(key==='settings'||account(key))&&typeof v==='string'&&(v.length===88||v.length===4504))?{appearanceKnown:frame.appearanceKnown as Record<string,string>}:{}),
        requestEpoch:frame.requestEpoch === true, ...(profiles?.length ? { profiles } : {}), ...(actionKnown !== undefined ? { actionKnown } : {}),
        ...(frame.paged === true ? { paged:true as const } : {}), ...(inventory ? { inventory:{ id:inventory.id, part:inventory.part, last:inventory.last } } : {}) };
    }
    case 'ack':
      return digest(frame.hash) ? { type:'ack', group, hash:frame.hash } : null;
    case 'file-ack':
      return Array.isArray(frame.hashes) && frame.hashes.length > 0 && frame.hashes.length <= GROUP_SYNC_PAGE &&
        frame.hashes.every(digest) ? { type:'file-ack', group, hashes:frame.hashes } : null;
    default: return null;
  }
}

function parseMembershipFrame(frame: Record<string, unknown>, group: string): MembershipFrame | null {
  if (frame.type === 'group-leave') return groupEpoch(frame.epoch) && account(frame.by) && validGroupProof(frame.proof)
    ? { type:frame.type, group, epoch:frame.epoch, by:frame.by, proof:frame.proof } : null;
  if (!groupEpoch(frame.epoch) || !uuid(frame.change)) return null;
  const ref = { group, epoch:frame.epoch, change:frame.change };
  if (frame.type === 'group-join') return encodedMls(frame.packet)
    ? { ...ref, type:frame.type, packet:frame.packet } : null;
  if (!validGroupProof(frame.proof)) return null;
  const proof = { publicKey:frame.proof.publicKey, signature:frame.proof.signature };
  switch (frame.type) {
    case 'group-offer':
      return groupTitle(frame.title) && account(frame.owner) && account(frame.target) &&
        groupMembers(frame.members) && frame.members.includes(frame.owner) && frame.members.includes(frame.target)
        ? { ...ref, type:frame.type, title:frame.title, owner:frame.owner, target:frame.target, members:frame.members, proof } : null;
    case 'group-plan':
      return account(frame.owner) && account(frame.target) && account(frame.nextOwner) &&
        groupMembers(frame.members) && frame.members.includes(frame.nextOwner) &&
        (frame.key === undefined || encodedMls(frame.key)) && (frame.rotate===undefined||frame.rotate===true&&frame.key===undefined&&frame.target===frame.owner&&frame.nextOwner===frame.owner)
        ? { ...ref, type:frame.type, owner:frame.owner, target:frame.target, nextOwner:frame.nextOwner,
          members:frame.members, key:frame.key, ...(frame.rotate===true?{rotate:true as const}:{}), proof } : null;
    case 'group-commit':
      return encodedMls(frame.packet) && (frame.welcome === undefined || encodedMls(frame.welcome)) &&
        frame.packet.length + (frame.welcome?.length ?? 0) <= GROUP_CONTROL_BYTES - 16384
        ? { ...ref, type:frame.type, packet:frame.packet, welcome:frame.welcome, proof } : null;
    case 'group-ready':
      return account(frame.by) ? { ...ref, type:frame.type, by:frame.by, proof } : null;
    default: return null;
  }
}

export function isMembershipFrame(frame: GroupFrame): frame is MembershipFrame {
  return frame.type.startsWith('group-');
}

export function isGroupFileFrame(frame: GroupFrame): frame is GroupFileFrame {
  return frame.type === 'file-request' || frame.type === 'file-unavailable' || frame.type === 'file-part';
}
