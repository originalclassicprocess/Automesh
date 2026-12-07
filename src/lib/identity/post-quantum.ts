import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import type { Identity, IdentityProvider } from './identity';
import { WebCryptoIdentity } from './webcrypto';
import { PQ_PUBLIC_KEY_PREFIX, PQ_SIGNATURE_PREFIX } from './profile';
import { verifyIdentitySignature } from './signatures';

const context = new TextEncoder().encode('Automesh identity v2 P256+MLDSA65');
const buffer = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;
const concat = (...parts: Uint8Array[]) => {
  const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
};

// Identity v2 is the default for new accounts; legacy accounts select v1 explicitly.
// Both signatures are mandatory; a valid classical signature is never fallback.
export class PostQuantumIdentity implements IdentityProvider {
  private classical = new WebCryptoIdentity();
  private pqSecret: Uint8Array | null = null;
  private publicKey: Uint8Array | null = null;
  private generation = 0;

  dispose(): void {
    this.generation++;
    this.classical.dispose();
    this.pqSecret?.fill(0);
    this.pqSecret = null;
    this.publicKey = null;
  }

  private current(generation: number) {
    if (generation !== this.generation) throw Error('identity_disposed');
  }

  async create(): Promise<Identity> {
    const seed = crypto.getRandomValues(new Uint8Array(32));
    try { return await this.fromSeed(seed); } finally { seed.fill(0); }
  }

  async fromSeed(seed: Uint8Array): Promise<Identity> {
    if (seed.length !== 32) throw Error('identity_seed_must_be_32_bytes');
    this.dispose();
    const generation = this.generation;
    const input = buffer(seed);
    let derived: Uint8Array | undefined;
    let pqSecret: Uint8Array | undefined;
    // Keep an in-flight initializer separate from another initialization.
    const classical = new WebCryptoIdentity();
    try {
      const material = await crypto.subtle.importKey('raw', input, 'HKDF', false, ['deriveBits']);
      this.current(generation);
      derived = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256',
        salt: new Uint8Array(32), info: context }, material, 512));
      this.current(generation);
      const p256 = await classical.fromSeed(derived.subarray(0, 32));
      this.current(generation);
      const pq = ml_dsa65.keygen(derived.subarray(32));
      pqSecret = pq.secretKey;
      const publicKey = concat(PQ_PUBLIC_KEY_PREFIX, p256.publicKey, pq.publicKey);
      this.current(generation);
      this.classical = classical;
      this.pqSecret = pqSecret;
      pqSecret = undefined;
      this.publicKey = publicKey;
      return { publicKey: publicKey.slice() };
    } catch (error) { classical.dispose(); throw error; }
    finally { new Uint8Array(input).fill(0); derived?.fill(0); pqSecret?.fill(0); }
  }

  async sign(data: Uint8Array): Promise<Uint8Array> {
    if (!this.pqSecret || !this.publicKey) throw Error('identity_not_initialized');
    const generation = this.generation;
    // The full public bundle is signed by BOTH algorithms. This prevents mixing
    // a classical half from one identity with a PQ half from another.
    const input = concat(context, this.publicKey, data);
    try {
      const classical = await this.classical.sign(input);
      this.current(generation);
      const pq = ml_dsa65.sign(input, this.pqSecret, { context });
      this.current(generation);
      return concat(PQ_SIGNATURE_PREFIX, classical, pq);
    } finally { input.fill(0); }
  }

  async verify(data: Uint8Array, signature: Uint8Array): Promise<boolean> {
    return verifyIdentitySignature(await this.getPublicKeyBytes(), data, signature);
  }

  async signRadio(data: Uint8Array): Promise<Uint8Array> {
    if (!this.publicKey) throw Error('identity_not_initialized');
    const generation = this.generation;
    const result = await this.classical.sign(data); this.current(generation); return result;
  }

  async getRadioPublicKeyBytes(): Promise<Uint8Array> {
    if (!this.publicKey) throw Error('identity_not_initialized');
    return this.classical.getPublicKeyBytes();
  }

  async getPublicKeyBytes(): Promise<Uint8Array> {
    if (!this.publicKey) throw Error('identity_not_initialized');
    return this.publicKey.slice();
  }
}

export { context as PQ_IDENTITY_CONTEXT };
