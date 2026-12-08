import { hpkeSuiteForVersion } from './hpke-profiles';
import { kemKeyVersion } from '../identity/profile';
import { decodeAccountAddress } from '../addressing/bech32m.js';
import { importP256Private } from '../node/p256-private';

const hex = (b: Uint8Array) => [...b].map(v => v.toString(16).padStart(2, '0')).join('');
const raw = (s: string) => Uint8Array.from(s.match(/../g) ?? [], v => Number.parseInt(v, 16));
export const prekeyVersionFor = (address: string): 1 | 2 => decodeAccountAddress(address)?.version ?? 1;

export async function generateProfilePrekey(version: 1 | 2) {
  const suite = await hpkeSuiteForVersion(version), pair = await suite.kem.generateKeyPair();
  return { publicKey: (version === 2 ? '4d414b0201' : '') + hex(new Uint8Array(await suite.kem.serializePublicKey(pair.publicKey))),
    privateKey: new Uint8Array(await suite.kem.serializePrivateKey(pair.privateKey)) };
}
export async function publicPrekey(value: string) {
  const version = kemKeyVersion(value);
  if (!version) throw Error('courier_key_import_failed');
  const suite = await hpkeSuiteForVersion(version);
  return { version, suite, key: await suite.kem.deserializePublicKey(raw(version === 2 ? value.slice(10) : value)) };
}
export async function privatePrekey(secret: Uint8Array, value: string) {
  const version = kemKeyVersion(value);
  if (!version || secret.length !== 32) throw Error('courier_key_import_failed');
  const suite = await hpkeSuiteForVersion(version);
  return { version, suite, key: version === 1 ? await importP256Private(secret, value) : await suite.kem.deserializePrivateKey(secret) };
}
export function requirePrekeyProfile(address: string, value: string) {
  if (prekeyVersionFor(address) === 2 && kemKeyVersion(value) !== 2) throw Error('secure_crypto_profile_mismatch');
}
