import { describe, expect, it } from 'vitest';
import { PostQuantumIdentity } from '../identity/post-quantum';
import { accountIdFromPublicKey } from '../addressing/account-id.js';
import { createGroupKey, establishGroup, acceptGroupWelcome, encryptGroupPost, decryptGroupPost,
  createGroupChange, applyGroupChange, groupRecoveryKey, groupContextFingerprint, signGroupProfile,
  signGroupReceipt, verifyGroupReceipt } from './mls';
import { restoreGroups, type GroupRoom } from './storage';
import type { GroupPlan, GroupCommit } from './protocol';
import { fragmentGroupContent, GroupFragmentReceiver, GROUP_FRAGMENT_BYTES } from './fragments';

async function fixture(count = 3) {
  const identities = await Promise.all(Array.from({ length: count }, async (_, i) => {
    const identity = new PostQuantumIdentity(); await identity.fromSeed(new Uint8Array(32).fill(i + 1)); return identity;
  }));
  const members = await Promise.all(identities.map(async id => accountIdFromPublicKey(await id.getPublicKeyBytes())));
  const room: GroupRoom = { id: crypto.randomUUID(), title: 'PQ', owner: members[0], members, keys: {}, entries: [] };
  const drafts = await Promise.all(identities.map((id, i) => createGroupKey(room, members[i], id)));
  members.slice(1).forEach((id, i) => room.keys[id] = drafts[i + 1].packet);
  const start = await establishGroup(room, identities[0]);
  const rooms = await Promise.all(members.map(async (_, i) => ({ ...room, draft: drafts[i],
    mls: i ? await acceptGroupWelcome({ ...room, draft: drafts[i] }, start.welcome) : start.mls })));
  return { identities, members, room, rooms, start, close: () => identities.forEach(id => id.dispose()) };
}
describe('production PQ group operations', () => {
  it('persists ten-member state, carries fragmented Welcome, and exchanges signed rich posts and receipts', async () => {
    const f = await fixture(10), receiver = new GroupFragmentReceiver();
    try {
      expect(f.start.welcome.length).toBeGreaterThan(40 * 1024);
      const content = JSON.stringify({ welcome: f.start.welcome });
      const pieces = await fragmentGroupContent(content);
      expect(pieces.length).toBeGreaterThan(2);
      let restored: string | undefined;
      for (const piece of pieces.reverse()) restored = await receiver.accept(f.members[0], piece) ?? restored;
      expect(restored).toBe(content);
      const sender = restoreGroups(JSON.parse(JSON.stringify([f.rooms[0]])))[0];
      expect(sender.mls).toBe(f.rooms[0].mls);
      const post = { id: crypto.randomUUID(), from: f.members[0], text: 'Voice and stickers', sentAt: Date.now(),
        packRequest: { id: 'a'.repeat(64), name: 'Pack' }, after: [crypto.randomUUID()] };
      const profile = await signGroupProfile(f.room.id, { by: f.members[0], nickname: 'Sender', revision: 1 }, f.identities[0]);
      const sent = await encryptGroupPost(sender, post, f.identities[0], profile);
      const received = await decryptGroupPost(f.rooms[9], sent.entry.packet, sent.entry.hash);
      expect(received.entry.packRequest).toEqual(post.packRequest);
      expect(received.entry.after).toEqual(post.after);
      expect(received.profile?.nickname).toBe('Sender');
      await expect(decryptGroupPost({ ...f.rooms[9], mls: received.mls }, sent.entry.packet, sent.entry.hash)).rejects.toThrow();
      const receipt = await signGroupReceipt(f.room.id, { hash: sent.entry.hash, by: f.members[9], state: 'received' }, f.identities[9]);
      expect(await verifyGroupReceipt(f.room.id, receipt)).toBe(true);
      expect(await verifyGroupReceipt(crypto.randomUUID(), receipt)).toBe(false);
      expect(await groupContextFingerprint(f.rooms[0])).toBe(await groupContextFingerprint(f.rooms[9]));
      const keyA = await groupRecoveryKey(f.rooms[0]), keyB = await groupRecoveryKey(f.rooms[9]), iv = new Uint8Array(12);
      const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, keyA, new Uint8Array([42]));
      expect(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, keyB, cipher))).toEqual(new Uint8Array([42]));
    } finally { receiver.clear(); f.close(); }
  }, 60000);
  it('applies signed membership changes and denies future traffic to a removed member', async () => {
    const f = await fixture();
    try {
      const plan: GroupPlan = { type: 'group-plan', group: f.room.id, change: crypto.randomUUID(), epoch: 1,
        owner: f.members[0], nextOwner: f.members[0], target: f.members[2], members: f.members.slice(0, 2), proof: { publicKey: '', signature: '' } };
      const changed = await createGroupChange(f.rooms[0], plan);
      const commit: GroupCommit = { type: 'group-commit', group: f.room.id, change: plan.change, epoch: 1,
        packet: changed.packet, proof: plan.proof };
      const bob = await applyGroupChange(f.rooms[1], plan, commit);
      expect(await applyGroupChange(f.rooms[2], plan, commit)).toBeUndefined();
      const next = { ...f.room, members: plan.members, epoch: 2, mls: changed.mls };
      const sent = await encryptGroupPost(next, { id: crypto.randomUUID(), from: f.members[0], text: 'Only current members' }, f.identities[0]);
      expect((await decryptGroupPost({ ...next, mls: bob }, sent.entry.packet, sent.entry.hash)).entry.text).toBe('Only current members');
      await expect(decryptGroupPost(f.rooms[2], sent.entry.packet, sent.entry.hash)).rejects.toThrow();
    } finally { f.close(); }
  }, 30000);
  it('bounds fragment memory, isolates senders, rejects conflicting parts and discards disconnected sessions', async () => {
    const receiver = new GroupFragmentReceiver();
    try {
      const pieces = await fragmentGroupContent('x'.repeat(GROUP_FRAGMENT_BYTES + 1));
      expect(await receiver.accept('a', pieces[0])).toBeUndefined();
      expect(await receiver.accept('b', pieces[1])).toBeUndefined();
      receiver.clear('a');
      expect(await receiver.accept('a', pieces[1])).toBeUndefined();
      const bad = JSON.parse(pieces[0].split(':').slice(1).join(':')); bad.hash = 'f'.repeat(64);
      await expect(receiver.accept('a', '\0automesh-group-fragment-v2:' + JSON.stringify(bad))).rejects.toThrow();
      const huge = { ...bad, total: 1024 * 1024 + 1 };
      await expect(receiver.accept('a', '\0automesh-group-fragment-v2:' + JSON.stringify(huge))).rejects.toThrow();
    } finally { receiver.clear(); }
  });
});
