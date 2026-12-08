import { describe, expect, it } from 'vitest';
import {
  createGroup, createCommit, joinGroup, createApplicationMessage, processMessage,
  encode, decode, mlsMessageEncoder, mlsMessageDecoder, wireformats,
  zeroOutUint8Array, getGroupMembers,
} from 'ts-mls-pq';
import { createPqGroupKey, createPqMlsContext } from './post-quantum-context';
import { PostQuantumIdentity } from '../identity/post-quantum';
import { accountIdFromPublicKey } from '../addressing/account-id.js';

const group = '00000000-0000-4000-8000-000000000001';
const fixture = async (count: number) => {
  const identities: PostQuantumIdentity[] = [], accounts: string[] = [];
  for (let i = 1; i <= count; i++) {
    const identity = new PostQuantumIdentity(); identities.push(identity);
    accounts.push(await accountIdFromPublicKey((await identity.fromSeed(new Uint8Array(32).fill(i))).publicKey));
  }
  const context = await createPqMlsContext(group, accounts);
  const keys = await Promise.all(identities.map(identity => createPqGroupKey(group, identity)));
  const dispose = () => { identities.forEach(identity => identity.dispose()); keys.forEach(key => Object.values(key.privatePackage).forEach(zeroOutUint8Array)); };
  return { identities, accounts, context, keys, dispose };
};

describe('isolated PQ MLS integration', () => {
  it('measures the full ten-member handshake before choosing production packet budgets', async () => {
    const f = await fixture(10);
    try {
      const state = await createGroup({ context: f.context, groupId: new TextEncoder().encode(group),
        keyPackage: f.keys[0].publicPackage, privateKeyPackage: f.keys[0].privatePackage });
      const added = await createCommit({ context: f.context, state, ratchetTreeExtension: true,
        extraProposals: f.keys.slice(1).map(key => ({ proposalType: 1 as const, add: { keyPackage: key.publicPackage } })) });
      const bytes = encode(mlsMessageEncoder, added.welcome!);
      const last = await joinGroup({ context: f.context, welcome: added.welcome!.welcome,
        keyPackage: f.keys[9].publicPackage, privateKeys: f.keys[9].privatePackage });
      expect(getGroupMembers(last)).toHaveLength(10);
      const sent = await createApplicationMessage({ context: f.context, state: added.newState, message: new TextEncoder().encode('ten members') });
      expect((await processMessage({ context: f.context, state: last, message: sent.message })).kind).toBe('applicationMessage');
      console.info('PQ_MLS_BUDGET', JSON.stringify({ members: 10, welcomeBytes: bytes.length,
        credentialBytes: f.keys[0].publicPackage.leafNode.credential.credentialType === 1 && 'identity' in f.keys[0].publicPackage.leafNode.credential
          ? f.keys[0].publicPackage.leafNode.credential.identity.length : 0,
        messageBytes: encode(mlsMessageEncoder, sent.message).length }));
    } finally { f.dispose(); }
  }, 30000);

  it('establishes a group, encrypts messages and excludes a removed member', async () => {
    const f = await fixture(3);
    try {
      const state = await createGroup({ context: f.context, groupId: new TextEncoder().encode(group),
        keyPackage: f.keys[0].publicPackage, privateKeyPackage: f.keys[0].privatePackage });
      const added = await createCommit({ context: f.context, state, ratchetTreeExtension: true,
        extraProposals: f.keys.slice(1).map(key => ({ proposalType: 1 as const, add: { keyPackage: key.publicPackage } })) });
      expect(added.welcome).toBeDefined();
      const welcome = decode(mlsMessageDecoder, encode(mlsMessageEncoder, added.welcome!))!;
      if (welcome.wireformat !== wireformats.mls_welcome) throw Error('wrong_welcome');
      const bob = await joinGroup({ context: f.context, welcome: welcome.welcome,
        keyPackage: f.keys[1].publicPackage, privateKeys: f.keys[1].privatePackage });
      const carol = await joinGroup({ context: f.context, welcome: welcome.welcome,
        keyPackage: f.keys[2].publicPackage, privateKeys: f.keys[2].privatePackage });
      expect(getGroupMembers(bob)).toHaveLength(3);
      const plain = new TextEncoder().encode('PQ group message');
      const sent = await createApplicationMessage({ context: f.context, state: added.newState, message: plain });
      const received = await processMessage({ context: f.context, state: bob, message: sent.message });
      expect(received.kind).toBe('applicationMessage');
      if (received.kind !== 'applicationMessage') throw Error('wrong_message');
      expect(received.message).toEqual(plain);
      await expect(processMessage({ context: f.context, state: received.newState, message: sent.message })).rejects.toThrow();
      const removed = await createCommit({ context: f.context, state: sent.newState, wireAsPublicMessage: true,
        ratchetTreeExtension: true, extraProposals: [{ proposalType: 3, remove: { removed: 2 } }] });
      const bobAfter = await processMessage({ context: f.context, state: received.newState, message: removed.commit });
      const carolAfter = await processMessage({ context: f.context, state: carol, message: removed.commit });
      expect(carolAfter.newState.groupActiveState.kind).toBe('removedFromGroup');
      const next = await createApplicationMessage({ context: f.context, state: removed.newState, message: plain });
      expect((await processMessage({ context: f.context, state: bobAfter.newState, message: next.message })).kind).toBe('applicationMessage');
      await expect(processMessage({ context: f.context, state: carolAfter.newState, message: next.message })).rejects.toThrow();
    } finally { f.dispose(); }
  }, 20000);

  it('rejects a valid credential copied into another group or paired with another signing key', async () => {
    const f = await fixture(2);
    try {
      const key = f.keys[0].publicPackage.leafNode;
      const valid = [{ credential: key.credential, signaturePublicKey: key.signaturePublicKey }];
      expect(await f.context.authService.validateCredentialBatch([valid])).toEqual({ kind: 'ok' });
      const other = await createPqMlsContext('00000000-0000-4000-8000-000000000002', f.accounts);
      expect((await other.authService.validateCredentialBatch([valid])).kind).toBe('error');
      expect((await f.context.authService.validateCredentialBatch([[{
        credential: key.credential, signaturePublicKey: f.keys[1].publicPackage.leafNode.signaturePublicKey,
      }]])).kind).toBe('error');
    } finally { f.dispose(); }
  });
});
