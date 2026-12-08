import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPublicKey, generateKeyPairSync, sign, verify as nativeVerify } from 'node:crypto';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { PostQuantumIdentity, PQ_IDENTITY_CONTEXT } from './post-quantum';
import { verifyIdentitySignature } from './signatures';
import { createVersionedIdentity } from './versioned';
import { WebCryptoIdentity } from './webcrypto';
import { createIdentityMetadata } from './metadata';
import { deriveIdentitySeed } from './namespace';
import { PQ_PUBLIC_KEY_BYTES, PQ_SIGNATURE_BYTES, identityKeyVersion } from './profile';
import { accountIdFromPublicKey } from '../addressing/account-id.js';
import { decodeAccountAddress, encodeAccountId, isValidAccountId } from '../addressing/bech32m.js';
import { getAccountId } from '../addressing/address';
import { bytesToHex } from '../message/encoding';
import { buildPayload, buildSignInput, parsePayload } from '../message/envelope';
import { verifySignedEnvelope } from '../core/envelopes';
import { webCryptoEnvironment } from '../core/ports';

const identities: PostQuantumIdentity[] = [];
const identity = async (value = 1) => {
  const signer = new PostQuantumIdentity(); identities.push(signer);
  await signer.fromSeed(new Uint8Array(32).fill(value));
  return signer;
};
afterEach(() => { identities.splice(0).forEach(signer => signer.dispose()); vi.restoreAllMocks(); });
const message = new TextEncoder().encode('Automesh PQ тест');

describe('versioned PQ identities', () => {
  it('restores exactly the same identity and retains v1 address encoding', async () => {
    const a = await identity(), b = await identity(), c = await identity(2);
    const key = await a.getPublicKeyBytes();
    expect(key.length).toBe(PQ_PUBLIC_KEY_BYTES);
    expect(await b.getPublicKeyBytes()).toEqual(key);
    const address = await accountIdFromPublicKey(key);
    // Frozen v2 vector, independently reconstructed with Node hkdfSync and
    // P-256 point derivation. A change here requires a new derivation version.
    expect(address).toBe('mesh1qfwdgfuvfge2xt3wxw2pa86sr9msd04mymjgcnzj9fnn7pdy6uje6hp9w9r');
    expect(address).toHaveLength(64);
    expect(decodeAccountAddress(address)?.version).toBe(2);
    expect(await getAccountId(bytesToHex(key))).toBe(address);
    expect(await accountIdFromPublicKey(await c.getPublicKeyBytes())).not.toBe(address);
    expect(encodeAccountId(new Uint8Array(20).fill(1))).toBe('mesh1qyqszqgpqyqszqgpqyqszqgpqyqszqgpqyhjxl32');
    expect(isValidAccountId(address.slice(0, -1) + (address.endsWith('q') ? 'p' : 'q'))).toBe(false);
    const legacy = new WebCryptoIdentity();
    try { expect(await accountIdFromPublicKey((await legacy.fromSeed(new Uint8Array(32).fill(1))).publicKey)).not.toBe(address); }
    finally { legacy.dispose(); }
  });

  it('requires both signatures and binds the entire public bundle', async () => {
    const a = await identity(), other = await identity(2);
    const key = await a.getPublicKeyBytes(), signature = await a.sign(message);
    expect(signature).toHaveLength(PQ_SIGNATURE_BYTES);
    await expect(a.verify(message, signature)).resolves.toBe(true);
    for (const index of [0, 4, 5, 68, 69, signature.length - 1]) {
      const bad = signature.slice(); bad[index] ^= 1;
      await expect(verifyIdentitySignature(key, message, bad)).resolves.toBe(false);
    }
    await expect(verifyIdentitySignature(key, message, signature.subarray(5, 69))).resolves.toBe(false);
    const mixed = key.slice(); mixed.set((await other.getPublicKeyBytes()).subarray(70), 70);
    await expect(verifyIdentitySignature(mixed, message, signature)).resolves.toBe(false);
    const changed = message.slice(); changed[0] ^= 1;
    await expect(verifyIdentitySignature(key, changed, signature)).resolves.toBe(false);
    const unknown = key.slice(); unknown[4] = 255;
    expect(identityKeyVersion(unknown)).toBeNull();
    await expect(accountIdFromPublicKey(unknown)).rejects.toThrow('invalid_public_key');
  });

  it('verifies a complete v2 transport envelope and snapshots caller buffers', async () => {
    const signer = await identity();
    const publicKey = await signer.getPublicKeyBytes(), from = await accountIdFromPublicKey(publicKey);
    const to = await accountIdFromPublicKey(await (await identity(2)).getPublicKeyBytes());
    const timestamp = Date.now(), messageId = crypto.randomUUID();
    const signature = await signer.sign(buildSignInput(message, timestamp, messageId, from, to));
    const payload = buildPayload(publicKey, message);
    expect(parsePayload(payload).pubKeyBytes).toEqual(publicKey);
    const envelope = { from, to, timestamp, messageId, signature, payload, ttl: 7 };
    const pending = verifySignedEnvelope(envelope, to, webCryptoEnvironment());
    signature.fill(0); payload.fill(0);
    const opened = await pending;
    expect(opened.from).toBe(from); expect(opened.encryptedFrame).toEqual(message);
    const bad = buildPayload(publicKey, message); bad[6] = 0xff;
    expect(() => parsePayload(bad)).toThrow('invalid_public_key_payload');
  });

  it('separates seed derivation by version and rejects unknown versions', async () => {
    const master = new Uint8Array(64).fill(7);
    expect(await deriveIdentitySeed(master, 2)).toEqual(await deriveIdentitySeed(master, 2));
    expect(await deriveIdentitySeed(master, 2)).not.toEqual(await deriveIdentitySeed(master, 1));
    await expect(createVersionedIdentity(3)).rejects.toThrow('unsupported_identity_version');
    expect(() => createIdentityMetadata(3)).toThrow('unsupported_identity_version');
    expect(createIdentityMetadata(2)).toMatchObject({ version: 2, curve: 'P256+MLDSA65', derivation: 'mesh/identity/v2' });
    expect(master).toEqual(new Uint8Array(64).fill(7));
  });

  it('clears retained PQ secrets and rejects signatures finishing after lock', async () => {
    const signer = await identity();
    const secret = (signer as unknown as { pqSecret: Uint8Array }).pqSecret;
    const original = crypto.subtle.sign.bind(crypto.subtle);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(crypto.subtle, 'sign').mockImplementation(async (...args) => { await gate; return original(...args); });
    const pending = signer.sign(message);
    const rejected = expect(pending).rejects.toThrow('identity_disposed');
    signer.dispose(); release(); await rejected;
    expect(secret.every(byte => byte === 0)).toBe(true);
    await expect(signer.sign(message)).rejects.toThrow('identity_not_initialized');
  });

  it('does not resurrect a disposed in-flight initialization', async () => {
    const original = crypto.subtle.deriveBits.bind(crypto.subtle);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(crypto.subtle, 'deriveBits').mockImplementation(async (...args) => { await gate; return original(...args); });
    const signer = new PostQuantumIdentity(); identities.push(signer);
    const pending = signer.fromSeed(new Uint8Array(32).fill(9));
    const rejected = expect(pending).rejects.toThrow('identity_disposed');
    signer.dispose(); release(); await rejected;
    await expect(signer.getPublicKeyBytes()).rejects.toThrow('identity_not_initialized');
  });
});

// Node/OpenSSL is a second implementation, not another call to our wrapper.
let nativePq = false;
try { generateKeyPairSync('ml-dsa-65'); nativePq = true; } catch { /* Node 22 lacks native ML-DSA. */ }
describe.skipIf(!nativePq)('ML-DSA interoperability with native OpenSSL', () => {
  it('validates Automesh PQ signatures with a native verifier', async () => {
    const signer = await identity();
    const key = await signer.getPublicKeyBytes(), signature = await signer.sign(message);
    const publicKey = createPublicKey({ format: 'der', type: 'spki', key: Buffer.concat([
      Buffer.from('308207b2300b0609608648016503040312038207a100', 'hex'), key.subarray(70),
    ]) });
    const input = Buffer.concat([PQ_IDENTITY_CONTEXT, key, message]);
    expect(nativeVerify(null, input, { key: publicKey, context: PQ_IDENTITY_CONTEXT }, signature.subarray(69))).toBe(true);
    expect(nativeVerify(null, input, publicKey, signature.subarray(69))).toBe(false);
  });
  it('validates native signatures with the JS implementation', () => {
    const native = generateKeyPairSync('ml-dsa-65');
    const signature = sign(null, message, { key: native.privateKey, context: PQ_IDENTITY_CONTEXT });
    const publicKey = native.publicKey.export({ format: 'der', type: 'spki' }).subarray(-1952);
    expect(ml_dsa65.verify(signature, message, publicKey, { context: PQ_IDENTITY_CONTEXT })).toBe(true);
  });
});
