import type { XWing } from '@hpke/hybridkem-x-wing';
import { IP_CRYPTO_V2, requireIdentityVersion } from '../identity/profile';

const buffer = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;
let hybrid: Promise<XWing> | undefined;
const xwing = () => hybrid ??= import('@hpke/hybridkem-x-wing').then(({ XWing }) => new XWing());

// KEM composition is implemented upstream. This adapter does NOT concatenate
// ECDH/ML-KEM secrets or invent another combiner.
export class SessionAgreement {
  readonly version: 1 | 2;
  constructor(version: number) { this.version = requireIdentityVersion(version); }
  get publicKeyBytes() { return this.version === 1 ? 65 : IP_CRYPTO_V2.publicKeyBytes; }
  get responseBytes() { return this.version === 1 ? 65 : IP_CRYPTO_V2.encapsulationBytes; }
  get context() { return this.version === 1 ? 'MeshAutonomy online E2EE v1' : IP_CRYPTO_V2.id; }

  async generate(): Promise<CryptoKeyPair> {
    return this.version === 1
      ? crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
      : (await xwing()).generateKeyPair();
  }
  async publicKey(pair: CryptoKeyPair): Promise<Uint8Array> {
    return new Uint8Array(this.version === 1
      ? await crypto.subtle.exportKey('raw', pair.publicKey)
      : await (await xwing()).serializePublicKey(pair.publicKey));
  }
  async respond(remote: Uint8Array): Promise<{ response: Uint8Array; secret: Uint8Array }> {
    if (remote.length !== this.publicKeyBytes) throw Error('secure_hello_invalid');
    if (this.version === 1) {
      const pair = await this.generate();
      return { response: await this.publicKey(pair), secret: await this.finish(pair, remote) };
    }
    const kem = await xwing();
    const result = await kem.encap({ recipientPublicKey: await kem.deserializePublicKey(buffer(remote)) });
    return { response: new Uint8Array(result.enc), secret: new Uint8Array(result.sharedSecret) };
  }
  async finish(pair: CryptoKeyPair, response: Uint8Array): Promise<Uint8Array> {
    if (response.length !== this.responseBytes) throw Error('secure_welcome_invalid');
    if (this.version === 2) return new Uint8Array(await (await xwing()).decap({ recipientKey: pair, enc: buffer(response) }));
    const remote = await crypto.subtle.importKey('raw', buffer(response), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: remote }, pair.privateKey, 256));
  }
}
