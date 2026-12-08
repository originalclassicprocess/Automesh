import { describe, expect, it } from 'vitest';
import { mnemonicToSeed } from '@scure/bip39';
import { PostQuantumIdentity } from '../identity/post-quantum';
import { deriveIdentitySeed } from '../identity/namespace';
import { accountIdFromPublicKey } from '../addressing/account-id.js';
import { createEncryptedBackup, openEncryptedBackup } from './encrypted-backup';

describe('explicit PQ account recovery', () => {
  it('preserves the identity version and never silently restores it as classical', async () => {
    const phrase = Array(23).fill('abandon').join(' ') + ' art';
    const seed = new TextEncoder().encode(phrase), master = await mnemonicToSeed(phrase);
    const derived = await deriveIdentitySeed(master, 2), signer = new PostQuantumIdentity();
    let restored: Uint8Array | undefined;
    try {
      const id = await accountIdFromPublicKey((await signer.fromSeed(derived)).publicKey);
      const backup = await createEncryptedBackup(seed, 'strong-test-password', id, 'PQ test');
      expect(JSON.parse(backup).version).toBe(3);
      await expect(openEncryptedBackup(backup, 'strong-test-password', '', { allowPostQuantum: false })).rejects.toThrow('backup_identity_update_required');
      const opened = await openEncryptedBackup(backup, 'strong-test-password', id, { allowPostQuantum: true });
      restored = opened.seed;
      expect(opened.identityVersion).toBe(2); expect(opened.accountId).toBe(id); expect(opened.seed).toEqual(seed);
      await expect(openEncryptedBackup(backup, 'wrong-password', id, { allowPostQuantum: true })).rejects.toThrow('backup_cannot_decrypt');
      await expect(openEncryptedBackup(JSON.stringify({ ...JSON.parse(backup), version: 2 }), 'strong-test-password'))
        .rejects.toThrow('backup_cannot_decrypt');
    } finally { signer.dispose(); seed.fill(0); master.fill(0); derived.fill(0); restored?.fill(0); }
  });
});
