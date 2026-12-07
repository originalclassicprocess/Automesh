import {
  bytesToBase64, base64ToBytes, encode, decode, clientStateEncoder, clientStateDecoder,
  mlsMessageEncoder, mlsMessageDecoder, wireformats, protocolVersions, isDefaultCredential,
  createGroup, createCommit, joinGroup, createApplicationMessage, processMessage,
  processPublicMessage, getGroupMembers, getLeafNodeAt, mlsExporter, zeroOutUint8Array,
  defaultKeyPackageEqualityConfig, defaultLifetimeConfig, defaultPaddingConfig,
  type ClientState, type PrivateKeyPackage, type Proposal, type Credential, type MlsMessage,
} from 'ts-mls-pq';
import { createPqMlsContext, createPqGroupKey } from './post-quantum-context';
import { GROUP_KEY_GENERATIONS, GROUP_KEY_HISTORY, GROUP_MLS_PACKET_BYTES, type GroupPlan,
  type GroupCommit, type GroupProfile, parseGroupProfile, uuid } from './protocol';
import { epochOf, validPost, groupFileOffer, groupPackRequest, groupPredecessors, groupVoice,
  type GroupRoom, type GroupKeyDraft, type GroupPost, type GroupEntry } from './storage';
import { parseGroupAction } from './actions';
import { parseGroupMentions } from './mentions';
import { parseGroupFileKey } from './node-object';
import { canonicalJson } from '../core/canonical';
import { bytesToHex } from '../message/encoding';
import { verifyIdentitySignature } from '../identity/signatures';
import { accountIdFromPublicKey } from '../addressing/account-id.js';
import { identityKeyVersion, validIdentityBase64 } from '../identity/profile';
import type { IdentityProvider } from '../identity/identity';

const text = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
const MAX_STATE = 2 * 1024 * 1024;
const stateMagic = Uint8Array.of(77, 65, 77, 2);
const claimAccount = (credential: Credential) => {
  if (!isDefaultCredential(credential) || credential.credentialType !== 1 || credential.identity.length > 8192) throw Error('group_invalid_credential');
  return JSON.parse(decoder.decode(credential.identity)).account as string;
};
async function context(room: GroupRoom, members = room.members) {
  const c = await createPqMlsContext(room.id, members);
  return { ...c, clientConfig: { keyPackageEqualityConfig: defaultKeyPackageEqualityConfig,
    lifetimeConfig: defaultLifetimeConfig, paddingConfig: defaultPaddingConfig,
    keyRetentionConfig: { retainKeysForGenerations: GROUP_KEY_GENERATIONS, retainKeysForEpochs: GROUP_KEY_HISTORY, maximumForwardRatchetSteps: 512 } } };
}
function save(state: ClientState): string {
  const raw = encode(clientStateEncoder, state);
  if (raw.length > MAX_STATE) throw Error('group_state_too_large');
  const bytes = new Uint8Array(4 + raw.length); bytes.set(stateMagic); bytes.set(raw, 4);
  try { return bytesToBase64(bytes); } finally { raw.fill(0); bytes.fill(0); }
}
function load(room: GroupRoom): ClientState {
  if (!room.mls || room.mls.length > 4 * Math.ceil((MAX_STATE + 4) / 3)) throw Error('group_not_ready');
  const raw = base64ToBytes(room.mls);
  try {
    if (!stateMagic.every((v, i) => raw[i] === v)) throw Error('group_invalid_local_state');
    const state = decode(clientStateDecoder, raw.subarray(4), MAX_STATE);
    if (!state) throw Error('group_invalid_local_state');
    roster(room, state); return structuredClone(state);
  } finally { raw.fill(0); }
}
function roster(room: GroupRoom, state: ClientState) {
  const members = getGroupMembers(state).map(leaf => claimAccount(leaf.credential));
  if (decoder.decode(state.groupContext.groupId) !== room.id || state.groupContext.epoch !== BigInt(epochOf(room)) ||
    state.groupContext.cipherSuite !== 61463 || members.length !== room.members.length || new Set(members).size !== members.length ||
    !room.members.every(peer => members.includes(peer))) throw Error('group_invalid_roster');
}
function packet(value: string): MlsMessage {
  if (value.length > 1024 * 1024) throw Error('group_invalid_mls_packet');
  const raw = base64ToBytes(value), p = decode(mlsMessageDecoder, raw, 1024 * 1024);
  if (!p || p.version !== protocolVersions.mls10) throw Error('group_invalid_mls_packet');
  return p;
}
function keyPackage(value: string) {
  const p = packet(value);
  if (p.wireformat !== wireformats.mls_key_package || p.keyPackage.cipherSuite !== 61463) throw Error('group_invalid_key_package');
  return p.keyPackage;
}
const privateKeys = (draft: GroupKeyDraft): PrivateKeyPackage => ({ initPrivateKey: base64ToBytes(draft.init),
  hpkePrivateKey: base64ToBytes(draft.leaf), signaturePrivateKey: base64ToBytes(draft.signature) });
const leafIndex = (state: ClientState, account: string) => {
  for (let i = 0; i < state.ratchetTree.length; i += 2) {
    const node = state.ratchetTree[i];
    if (node?.nodeType === 1 && claimAccount(node.leaf.credential) === account) return i / 2;
  }
  throw Error('group_member_missing');
};
export async function createGroupKeyV2(room: GroupRoom, peer: string, identity: IdentityProvider): Promise<GroupKeyDraft> {
  const raw = await identity.getPublicKeyBytes();
  if (identityKeyVersion(raw) !== 2 || await accountIdFromPublicKey(raw) !== peer) throw Error('group_pq_identity_required');
  const p = await createPqGroupKey(room.id, identity);
  try { return { packet: bytesToBase64(encode(mlsMessageEncoder, { wireformat: wireformats.mls_key_package,
    version: 1, keyPackage: p.publicPackage })), init: bytesToBase64(p.privatePackage.initPrivateKey),
    leaf: bytesToBase64(p.privatePackage.hpkePrivateKey), signature: bytesToBase64(p.privatePackage.signaturePrivateKey) }; }
  finally { Object.values(p.privatePackage).forEach(zeroOutUint8Array); }
}
export async function validateJoinKeyV2(room: GroupRoom, peer: string, value: string) {
  const key = keyPackage(value), c = await context(room, [...new Set([...room.members, peer])]);
  return claimAccount(key.leafNode.credential) === peer && (await c.authService.validateCredentialBatch([[{
    credential: key.leafNode.credential, signaturePublicKey: key.leafNode.signaturePublicKey }]])).kind === 'ok';
}
export async function establishGroupV2(room: GroupRoom, identity: IdentityProvider) {
  const c = await context(room), draft = await createGroupKeyV2(room, room.owner, identity), keys = privateKeys(draft);
  try {
    const state = await createGroup({ context: c, groupId: text.encode(room.id), keyPackage: keyPackage(draft.packet), privateKeyPackage: keys });
    const result = await createCommit({ context: c, state, ratchetTreeExtension: true,
      extraProposals: room.members.filter(p => p !== room.owner).map(p => ({ proposalType: 1, add: { keyPackage: keyPackage(room.keys[p]) } })) });
    try { roster(room, result.newState); if (!result.welcome) throw Error('group_missing_welcome');
      return { mls: save(result.newState), welcome: bytesToBase64(encode(mlsMessageEncoder, result.welcome)) }; }
    finally { result.consumed.forEach(zeroOutUint8Array); }
  } finally { Object.values(keys).forEach(zeroOutUint8Array); }
}
export async function acceptGroupWelcomeV2(room: GroupRoom, value: string) {
  const p = packet(value);
  if (p.wireformat !== wireformats.mls_welcome || !room.draft) throw Error('group_invalid_welcome');
  const keys = privateKeys(room.draft);
  try { const state = await joinGroup({ context: await context(room), welcome: p.welcome,
    keyPackage: keyPackage(room.draft.packet), privateKeys: keys }); roster(room, state); return save(state); }
  finally { Object.values(keys).forEach(zeroOutUint8Array); }
}
export async function createGroupChangeV2(room: GroupRoom, plan: GroupPlan) {
  const state = load(room), allowed = [...new Set([...room.members, ...plan.members])];
  const proposal: Proposal | undefined = plan.rotate ? undefined : plan.key ? { proposalType: 1, add: { keyPackage: keyPackage(plan.key) } }
    : { proposalType: 3, remove: { removed: leafIndex(state, plan.target) } };
  const result = await createCommit({ context: await context(room, allowed), state, extraProposals: proposal ? [proposal] : [],
    ratchetTreeExtension: true, wireAsPublicMessage: true, authenticatedData: text.encode(plan.change) });
  try { roster({ ...room, members: plan.members, epoch: plan.epoch + 1 }, result.newState);
    return { mls: save(result.newState), packet: bytesToBase64(encode(mlsMessageEncoder, result.commit)),
      welcome: result.welcome && bytesToBase64(encode(mlsMessageEncoder, result.welcome)) }; }
  finally { result.consumed.forEach(zeroOutUint8Array); }
}
export async function applyGroupChangeV2(room: GroupRoom, plan: GroupPlan, commit: GroupCommit): Promise<string | undefined> {
  const state = load(room), p = packet(commit.packet);
  if (p.wireformat !== wireformats.mls_public_message) throw Error('group_invalid_commit');
  const content = p.publicMessage.content;
  if (content.contentType !== 3 || content.sender.senderType !== 1 || content.sender.leafIndex !== leafIndex(state, plan.nextOwner) ||
    decoder.decode(content.groupId) !== room.id || content.epoch !== BigInt(plan.epoch) ||
    decoder.decode(content.authenticatedData) !== plan.change) throw Error('group_invalid_commit');
  const result = await processPublicMessage({ context: await context(room, [...new Set([...room.members, ...plan.members])]),
    state, publicMessage: p.publicMessage, callback: action => {
      if (plan.rotate) return action.kind === 'commit' && action.proposals.length === 0 && !!content.commit.path ? 'accept' : 'reject';
      const proposal = action.kind === 'commit' && action.proposals.length === 1 ? action.proposals[0].proposal : undefined;
      if (!proposal) return 'reject';
      if (plan.key) return proposal.proposalType === 1 && 'add' in proposal && bytesToBase64(encode(mlsMessageEncoder, { wireformat: wireformats.mls_key_package,
        version: 1, keyPackage: proposal.add.keyPackage })) === plan.key ? 'accept' : 'reject';
      return proposal.proposalType === 3 && 'remove' in proposal && proposal.remove.removed === leafIndex(state, plan.target) ? 'accept' : 'reject';
    } });
  try { if (result.actionTaken !== 'accept') throw Error('group_invalid_commit');
    if (result.newState.groupActiveState.kind === 'removedFromGroup') return undefined;
    roster({ ...room, members: plan.members, epoch: plan.epoch + 1 }, result.newState); return save(result.newState); }
  finally { result.consumed.forEach(zeroOutUint8Array); }
}
const postBytes = (room: string, epoch: number, post: GroupPost) => text.encode('Automesh group post v3\0' + canonicalJson({ room, epoch, post }));
const hashPacket = async (value: string) => bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(base64ToBytes(value)).buffer)));
export async function encryptGroupPostV2(room: GroupRoom, post: GroupPost, identity: IdentityProvider, profile?: GroupProfile) {
  const state = load(room), epoch = epochOf(room);
  const clean = JSON.parse(JSON.stringify(post)) as GroupPost;
  if (!validPost(clean) || clean.from !== await accountIdFromPublicKey(await identity.getPublicKeyBytes())) throw Error('group_invalid_author');
  const signature = bytesToBase64(await identity.sign(postBytes(room.id, epoch, clean)));
  const content = { version: 2, epoch, post: clean, publicKey: bytesToBase64(await identity.getPublicKeyBytes()), signature,
    ...(profile ? { profile: { nickname: profile.nickname, revision: profile.revision, signature: profile.signature } } : {}) };
  const result = await createApplicationMessage({ context: await context(room), state, message: text.encode(JSON.stringify(content)) });
  try { const p = bytesToBase64(encode(mlsMessageEncoder, result.message));
    if (p.length > GROUP_MLS_PACKET_BYTES) throw Error('group_text_too_long');
    return { mls: save(result.newState), entry: { ...clean, packet: p, epoch, audience: room.members, hash: await hashPacket(p) } }; }
  finally { result.consumed.forEach(zeroOutUint8Array); }
}
export async function decryptGroupPostV2(room: GroupRoom, value: string, hash: string): Promise<{ mls: string; entry: GroupEntry; profile?: GroupProfile }> {
  const p = packet(value), state = load(room);
  if (p.wireformat !== wireformats.mls_private_message || p.privateMessage.contentType !== 1 ||
    decoder.decode(p.privateMessage.groupId) !== room.id || p.privateMessage.epoch > BigInt(epochOf(room)) || await hashPacket(value) !== hash) throw Error('group_invalid_post');
  const epoch = Number(p.privateMessage.epoch), audience = epoch === epochOf(room) ? room.members : room.changes?.find(change => change.plan.epoch === epoch)?.previous;
  if (!audience) throw Error('group_invalid_post_epoch');
  const result = await processMessage({ context: await context(room), state, message: p, callback: () => 'reject' });
  try {
    if (result.kind !== 'applicationMessage') throw Error('group_invalid_post');
    const claim = JSON.parse(decoder.decode(result.message));
    const post = claim?.post;
    const leaf = epoch === epochOf(room) ? getLeafNodeAt(state, result.senderLeafIndex) : state.historicalReceiverData.get(BigInt(epoch))?.ratchetTree[result.senderLeafIndex * 2];
    const author = leaf && 'credential' in leaf ? claimAccount(leaf.credential) : leaf && 'leaf' in leaf ? claimAccount(leaf.leaf.credential) : undefined;
    if (claim.version !== 2 || claim.epoch !== epoch || !validPost(post) || author !== post.from || !room.members.includes(post.from) || !audience.includes(post.from) ||
      !validIdentityBase64(claim.publicKey, claim.signature) || await accountIdFromPublicKey(base64ToBytes(claim.publicKey)) !== post.from ||
      !await verifyIdentitySignature(base64ToBytes(claim.publicKey), postBytes(room.id, epoch, post), base64ToBytes(claim.signature))) throw Error('group_invalid_author');
    const file = groupFileOffer(post.file, post.id), nodeFile = parseGroupFileKey(post.nodeFile), action = parseGroupAction(post.action);
    if (post.file && !file || post.nodeFile && (!file || !nodeFile) || post.action && !action) throw Error('group_invalid_post');
    const mentions = parseGroupMentions(post.text, post.mentions)?.filter(([, , peer]) => peer !== post.from && audience.includes(peer));
    if (action?.kind === 'edit') action.mentions = action.mentions?.filter(([, , peer]) => peer !== post.from && audience.includes(peer));
    const profile = claim.profile && parseGroupProfile({ ...claim.profile, by: post.from, publicKey: claim.publicKey });
    const entry: GroupEntry = { ...post, ...(file ? { file } : {}), ...(post.packRequest ? { packRequest: groupPackRequest(post.packRequest) } : {}), ...(nodeFile ? { nodeFile } : {}),
      ...(action ? { action } : {}), ...(groupVoice(file, post.voice) ? { voice: groupVoice(file, post.voice) } : {}),
      mentions, after: groupPredecessors(post.after, post.id), replyTo: uuid(post.replyTo) && post.replyTo !== post.id ? post.replyTo : undefined,
      packet: value, hash, epoch, audience };
    return { mls: save(result.newState), entry, ...(profile && await (await import('./mls')).verifyGroupProfile(room.id, profile) ? { profile } : {}) };
  } finally { if (result.kind === 'applicationMessage') result.message.fill(0); result.consumed.forEach(zeroOutUint8Array); }
}
export async function groupRecoveryKeyV2(room: GroupRoom) {
  const state = load(room), c = await context(room);
  const secret = await mlsExporter(state.keySchedule.exporterSecret, 'Automesh group recovery v1',
    text.encode(JSON.stringify([room.id, epochOf(room), room.members])), 32, c.cipherSuite);
  try { return await crypto.subtle.importKey('raw', new Uint8Array(secret).buffer, 'AES-GCM', false, ['encrypt', 'decrypt']); }
  finally { secret.fill(0); }
}
export async function groupContextFingerprintV2(room: GroupRoom) {
  const state = load(room);
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(JSON.stringify([
    room.id, epochOf(room), bytesToBase64(state.groupContext.treeHash), bytesToBase64(state.groupContext.confirmedTranscriptHash)])))));
}
