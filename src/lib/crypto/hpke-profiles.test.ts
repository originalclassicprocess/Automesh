import { describe, expect, it } from 'vitest';
import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';
import { hpkeSuiteForVersion } from './hpke-profiles';
import { SessionAgreement } from '../chat/session-agreement';

describe('explicit HPKE cryptographic profiles', () => {
  it('encrypts an offline object under v2 and authenticates metadata', async () => {
    const suite = await hpkeSuiteForVersion(2), keys = await suite.kem.generateKeyPair();
    const info = new TextEncoder().encode('Automesh offline v2: sender/recipient/key-id/expires-at');
    const plain = new TextEncoder().encode('one encrypted group object');
    const sender = await suite.createSenderContext({ recipientPublicKey: keys.publicKey, info });
    const encrypted = new Uint8Array(await sender.seal(plain, info));
    const receiver = await suite.createRecipientContext({ recipientKey: keys, enc: sender.enc, info });
    expect(new Uint8Array(await receiver.open(encrypted, info))).toEqual(plain);
    expect(sender.enc.byteLength).toBe(1120);
    const wrong = await suite.createRecipientContext({ recipientKey: keys, enc: sender.enc, info });
    await expect(wrong.open(encrypted, new Uint8Array([0]))).rejects.toThrow();
    await expect(suite.createRecipientContext({ recipientKey: keys, enc: sender.enc.slice(1), info })).rejects.toThrow();
    expect(() => hpkeSuiteForVersion(3)).toThrow('unsupported_identity_version');
  });

  it('interoperates between two independent X-Wing implementations', async () => {
    const suite = await hpkeSuiteForVersion(2);
    const seed = new Uint8Array(32).fill(17);
    const noble = ml_kem768_x25519.keygen(seed);
    const nativeKey = await suite.kem.deserializePrivateKey(seed);
    try {
      const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(noble.publicKey);
      const opened = new Uint8Array(await suite.kem.decap({ recipientKey: nativeKey, enc: cipherText }));
      expect(opened).toEqual(sharedSecret);
      const hpke = await suite.kem.encap({ recipientPublicKey: await suite.kem.deserializePublicKey(noble.publicKey) });
      const second = ml_kem768_x25519.decapsulate(new Uint8Array(hpke.enc), noble.secretKey);
      expect(second).toEqual(new Uint8Array(hpke.sharedSecret));
      opened.fill(0); sharedSecret.fill(0); second.fill(0); new Uint8Array(hpke.sharedSecret).fill(0);
    } finally { seed.fill(0); noble.secretKey.fill(0); }
  });

  it('does not negotiate a classical fallback on a malformed hybrid response', async () => {
    const agreement = new SessionAgreement(2), keys = await agreement.generate();
    await expect(agreement.finish(keys, new Uint8Array(65))).rejects.toThrow('secure_welcome_invalid');
    await expect(agreement.respond(new Uint8Array(65))).rejects.toThrow('secure_hello_invalid');
    expect(() => new SessionAgreement(255)).toThrow('unsupported_identity_version');
  });
});
