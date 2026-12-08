import { Aes256Gcm, CipherSuite, DhkemP256HkdfSha256, HkdfSha256 } from '@hpke/core';
import { requireIdentityVersion } from '../identity/profile';

const suites = new Map<number, Promise<CipherSuite>>();
// Explicit profile selection for the node/offline migration. Authentication and
// account authorization remain mandatory at the caller; HPKE base mode is not
// a sender signature. No fallback to P-256 after an invalid v2 encapsulation.
export function hpkeSuiteForVersion(version: number): Promise<CipherSuite> {
  requireIdentityVersion(version);
  let suite = suites.get(version);
  if (!suite) {
    suite = version === 1
      ? Promise.resolve(new CipherSuite({ kem: new DhkemP256HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() }))
      : import('@hpke/hybridkem-x-wing').then(({ XWing }) => new CipherSuite({ kem: new XWing(), kdf: new HkdfSha256(), aead: new Aes256Gcm() }));
    suites.set(version, suite);
  }
  return suite;
}
