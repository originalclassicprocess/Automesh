import { generateMnemonic, mnemonicToEntropy, mnemonicToSeed } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { PostQuantumIdentity } from './post-quantum';
import { deriveIdentitySeed } from './namespace';
import { createIdentityMetadata } from './metadata';
import { accountIdFromPublicKey } from '../addressing/account-id.js';

export function assertPostQuantumMnemonic(phrase: string): void {
  const entropy = mnemonicToEntropy(phrase, wordlist);
  try {
    // Hashing/expanding an old 128-bit mnemonic does not create 256 bits of
    // entropy. New v2 accounts use 24 words; never silently upgrade old seeds.
    if (entropy.length !== 32) throw Error('identity_pq_mnemonic_entropy');
  } finally { entropy.fill(0); }
}

export async function restorePostQuantumAccount(mnemonic: Uint8Array) {
  const phrase = new TextDecoder('utf-8', { fatal: true }).decode(mnemonic);
  assertPostQuantumMnemonic(phrase);
  const master = await mnemonicToSeed(phrase), provider = new PostQuantumIdentity();
  let derived: Uint8Array | undefined;
  try {
    derived = await deriveIdentitySeed(master, 2);
    const identity = await provider.fromSeed(derived);
    return { provider, publicKey: identity.publicKey, address: await accountIdFromPublicKey(identity.publicKey),
      metadata: createIdentityMetadata(2) };
  } catch (error) { provider.dispose(); throw error; }
  finally { master.fill(0); derived?.fill(0); }
}

export async function createPostQuantumAccount() {
  const mnemonic = new TextEncoder().encode(generateMnemonic(wordlist, 256));
  try { return { ...await restorePostQuantumAccount(mnemonic), mnemonic }; }
  catch (error) { mnemonic.fill(0); throw error; }
}
