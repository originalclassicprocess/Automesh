import type { IdentityProvider } from './identity';
import { WebCryptoIdentity } from './webcrypto';
import { requireIdentityVersion } from './profile';

// Version is explicit. Never infer v2 from an old seed or retry as v1 on error.
export async function createVersionedIdentity(version: number): Promise<IdentityProvider> {
  requireIdentityVersion(version);
  if (version === 1) return new WebCryptoIdentity();
  const { PostQuantumIdentity } = await import('./post-quantum');
  return new PostQuantumIdentity();
}
