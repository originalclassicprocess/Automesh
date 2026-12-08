import { describe, expect, it } from 'vitest';
import { createPostQuantumAccount, restorePostQuantumAccount, assertPostQuantumMnemonic } from './post-quantum-account';

describe('new PQ account lifecycle', () => {
  it('creates a 256-bit mnemonic and restores the same versioned account', async () => {
    const account = await createPostQuantumAccount();
    try {
      expect(new TextDecoder().decode(account.mnemonic).split(' ')).toHaveLength(24);
      const restored = await restorePostQuantumAccount(account.mnemonic);
      try {
        expect(restored.address).toBe(account.address);
        expect(restored.publicKey).toEqual(account.publicKey);
        expect(restored.metadata.version).toBe(2);
      } finally { restored.provider.dispose(); }
    } finally { account.mnemonic.fill(0); account.provider.dispose(); }
  });
  it('does not present a classical 12-word seed as new PQ entropy', async () => {
    const old = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    expect(() => assertPostQuantumMnemonic(old)).toThrow('identity_pq_mnemonic_entropy');
    await expect(restorePostQuantumAccount(new TextEncoder().encode(old))).rejects.toThrow('identity_pq_mnemonic_entropy');
  });
});
