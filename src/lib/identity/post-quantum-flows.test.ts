import { it, expect, vi } from 'vitest';
import { encodeChatContent } from '../chat/message-details';
import { normalizeLocalChatData } from '../chat/local-store';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { accountFromMnemonic } from '../application/account';
import { PostQuantumIdentity } from './post-quantum';
import { accountIdFromPublicKey } from '../addressing/account-id.js';
import { openBrowserProfileBundle } from '../profiles/browser';
import { createFullBackup, openFullBackup, disposeFullBackup } from '../backup/full-backup';
import { verifyProfileRegistry } from '../profiles/backup';
import { newDevicePrekey, sealDeviceMail, openDeviceMail } from '../devices/node-mail-crypto';
import { DEVICE_DIRECTORY } from '../../../nodes/packages/protocol/src/devices.js';
import { generatePrekey, signObject, sealOffline, openOffline, receiptFor, verifyReceipt, cipherDigest } from '../node/offline-crypto';
import { normalizeRadioState } from '../radio/account-state';
import { RadioCrypto, encodeRadioContact, parseRadioContact, digest } from '../radio/crypto';
import { signDirectInvite, encodeDirectInvite, decodeDirectInvite } from '../transport/direct-invite';
import { testSdp } from '../transport/direct-test-fixtures';
import { createPendingDeviceVault, openPendingDeviceVault } from '../devices/pending-vault';
import { webCryptoEnvironment } from '../core/ports';
import type { SealedCoreRecord } from '../core/durable-state';

const phrase = Array(23).fill('abandon').join(' ') + ' art', password = 'Synthetic-PQ-backup-password';
async function identities() {
  return Promise.all([1, 2].map(async n => { const identity = new PostQuantumIdentity();
    await identity.fromSeed(new Uint8Array(32).fill(n)); return { identity, address: await accountIdFromPublicKey(await identity.getPublicKeyBytes()) }; }));
}
it('restores a PQ account, independent child profiles and a full encrypted backup', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  const account = await accountFromMnemonic(phrase, 2);
  const bundle = await openBrowserProfileBundle({ root: account.identitySeed, scope: account.accountId, trusted: true });
  try {
    await bundle.initializePersonal(true);
    const registry = await bundle.create('custom', 'Work'), child = registry.profiles.at(-1)!;
    expect(registry.schema).toBe(2); expect(child.accountId).toHaveLength(64);
    const signer = await bundle.openIdentity(child.id);
    try { expect(await accountIdFromPublicKey(await signer.provider.getPublicKeyBytes())).toBe(child.accountId); }
    finally { signer.close(); }
    const backup = await createFullBackup({ seed: new TextEncoder().encode(phrase), password,
      accountId: account.accountId, nickname: 'PQ', registry, profiles: [{ accountId: account.accountId,
        data: normalizeLocalChatData({ chats: { order: [], byPeer: {} } }), files: new Map() }] });
    const opened = await openFullBackup(backup.file, password, account.accountId);
    try {
      expect(opened.identityVersion).toBe(2); expect(opened.profiles).toEqual(registry);
      expect(await verifyProfileRegistry(account.identitySeed, account.accountId, opened.profiles)).toEqual(registry);
      const restored = await accountFromMnemonic(new TextDecoder().decode(opened.seed), opened.identityVersion);
      expect(restored.accountId).toBe(account.accountId); restored.provider.dispose(); restored.identitySeed.fill(0);
    } finally { opened.seed.fill(0); disposeFullBackup(opened.full); }
  } finally { bundle.close(); account.provider.dispose(); account.identitySeed.fill(0); vi.unstubAllGlobals(); }
}, 30000);

it('uses X-Wing for offline and linked-device mail, including durable pending device identity', async () => {
  const [a, b] = await identities(), nodeId = 'c'.repeat(32), expiresAt = Date.now() + 60000;
  try {
    const key = await generatePrekey(a.address, nodeId, expiresAt);
    expect(key.publicKey).toHaveLength(2442);
    const bundle = await signObject({ version: 1 as const, from: b.address, to: a.address,
      node: { nodeId, url: 'https://node.example' }, expiresAt, keys: [{ id: key.id, publicKey: key.publicKey }] }, 'prekeys', b.identity);
    const id = crypto.randomUUID(), cipher = await sealOffline(a.identity, a.address, bundle, key, id, Date.now(), encodeChatContent('PQ offline'));
    const opened = await openOffline(cipher, key, b.address, nodeId, id.replaceAll('-', ''), expiresAt);
    expect(opened.content).toBe(encodeChatContent('PQ offline'));
    const receipt = await receiptFor(opened.packet, cipher, b.identity);
    await verifyReceipt(receipt, { version: 1, from: b.address, to: a.address, id, nodeId, digest: await cipherDigest(cipher) });
    const dk = await newDevicePrekey(expiresAt, 2);
    const mail = await sealDeviceMail({ nodeId, id: 'b'.repeat(32), eventId: crypto.randomUUID(), from: a.address,
      fromOwner: a.address, toDevice: b.address, toOwner: b.address, keyId: dk.id, expiresAt }, dk.publicKey, 'PQ device mail', a.identity);
    expect(mail.body.protocol).toBe(DEVICE_DIRECTORY);
    expect((await openDeviceMail(mail, dk, b.address, b.address, nodeId)).packet).toBe('PQ device mail');
    const rows = new Map<string, SealedCoreRecord>(), records = {
      read: async (id: string) => rows.get(id), compareAndSwap: async (id: string, revision: number | null, next: SealedCoreRecord) => {
        if ((rows.get(id)?.revision ?? null) !== revision) return false; rows.set(id, structuredClone(next)); return true;
      } };
    const options = { records, environment: webCryptoEnvironment(), guard: () => {}, identityVersion: 2 as const };
    const vault = await createPendingDeviceVault('PQ device', password, options), deviceId = vault.deviceId; vault.close();
    const restored = await openPendingDeviceVault(deviceId, password, options);
    try { expect(await accountIdFromPublicKey(await restored.signer.getPublicKeyBytes())).toBe(deviceId); expect(deviceId).toHaveLength(64); }
    finally { restored.close(); }
  } finally { a.identity.dispose(); b.identity.dispose(); }
}, 30000);

it('keeps LoRa packets small with a root-authenticated classical delegation and signs direct invites with both algorithms', async () => {
  const [a, b] = await identities();
  const ra = await RadioCrypto.create(a.identity, 'a'.repeat(64), 100), rb = await RadioCrypto.create(b.identity, 'a'.repeat(64), 200);
  try {
    const ca = await parseRadioContact(encodeRadioContact(ra.contact), 'a'.repeat(64)), cb = await parseRadioContact(encodeRadioContact(rb.contact), 'a'.repeat(64));
    const saved = await ra.save(), state = normalizeRadioState({ own: saved, keys: [saved] });
    expect(state.own).toEqual(saved); expect(state.keys).toEqual([saved]);
    const reopened = await RadioCrypto.restore(a.identity, state.own!); reopened.dispose();
    const packet = await ra.seal(cb, 'Radio stays classical'); expect(packet.length).toBeLessThan(512);
    expect((await rb.open(ca, packet)).text).toBe('Radio stays classical');
    const receipt = await rb.receipt(ca, packet); expect(receipt.length).toBe(118);
    await ra.verifyReceipt(cb, receipt, await digest(packet));
    const created = Date.now(), publicKey = await a.identity.getPublicKeyBytes();
    const invite = await signDirectInvite({ type: 'mesh-direct', version: 1, kind: 'offer', session: crypto.randomUUID(),
      from: a.address, to: '', created, expires: created + 60000, sdp: testSdp(), replyTo: '' }, { publicKey, sign: bytes => a.identity.sign(bytes) });
    expect((await decodeDirectInvite(await encodeDirectInvite(invite))).from).toBe(a.address);
    const bad = structuredClone(ra.contact); bad.body.radioKey = cb.body.radioKey;
    await expect(parseRadioContact(encodeRadioContact(bad), 'a'.repeat(64))).rejects.toThrow();
  } finally { ra.dispose(); rb.dispose(); a.identity.dispose(); b.identity.dispose(); }
}, 30000);
