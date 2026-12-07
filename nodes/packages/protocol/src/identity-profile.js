// Wire shapes only. Cryptographic validation belongs to the verifier, not this
// module. Keep these bounds shared by browser, signaling and independent nodes.
export const PQ_IDENTITY_VERSION = 2;
export const PQ_PUBLIC_KEY_PREFIX = Uint8Array.of(0x4d, 0x41, 0x49, 2, 1);
export const PQ_SIGNATURE_PREFIX = Uint8Array.of(0x4d, 0x41, 0x53, 2, 1);
export const CLASSICAL_PUBLIC_KEY_BYTES = 65;
export const CLASSICAL_SIGNATURE_BYTES = 64;
export const MLDSA65_PUBLIC_KEY_BYTES = 1952;
export const MLDSA65_SIGNATURE_BYTES = 3309;
export const PQ_PUBLIC_KEY_BYTES = 5 + CLASSICAL_PUBLIC_KEY_BYTES + MLDSA65_PUBLIC_KEY_BYTES;
export const PQ_SIGNATURE_BYTES = 5 + CLASSICAL_SIGNATURE_BYTES + MLDSA65_SIGNATURE_BYTES;
/** @param {Uint8Array} bytes @param {Uint8Array} expected */
const prefix = (bytes, expected) => expected.every((value, index) => bytes[index] === value);

/** @param {unknown} bytes @returns {1 | 2 | null} */
export function identityKeyVersion(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  if (bytes.length === CLASSICAL_PUBLIC_KEY_BYTES && bytes[0] === 4) return 1;
  if (bytes.length === PQ_PUBLIC_KEY_BYTES && prefix(bytes, PQ_PUBLIC_KEY_PREFIX) && bytes[5] === 4) return 2;
  return null;
}

/** @param {unknown} bytes @returns {1 | 2 | null} */
export function identitySignatureVersion(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  if (bytes.length === CLASSICAL_SIGNATURE_BYTES) return 1;
  if (bytes.length === PQ_SIGNATURE_BYTES && prefix(bytes, PQ_SIGNATURE_PREFIX)) return 2;
  return null;
}

/** Bounded hex decoding; never allocate using an unchecked caller length. @param {unknown} value */
export function identityPublicKeyFromHex(value) {
  if (typeof value !== 'string' || ![130, PQ_PUBLIC_KEY_BYTES * 2].includes(value.length) || !/^[a-f0-9]+$/i.test(value)) return null;
  const bytes = Uint8Array.from(value.match(/../g) ?? [], pair => Number.parseInt(pair, 16));
  return identityKeyVersion(bytes) === null ? null : bytes;
}

export const IP_CRYPTO_V2 = Object.freeze({
  id: 'automesh-ip-v2-xwing-aes256gcm', version: 2,
  kem: 'X-Wing', kdf: 'HKDF-SHA256', aead: 'AES-256-GCM',
  publicKeyBytes: 1216, encapsulationBytes: 1120,
});

// Old-format data is still readable. Selecting v2 never authorizes downgrade.
/** @param {unknown} value @returns {1 | 2} */
export function requireIdentityVersion(value) {
  if (value !== 1 && value !== 2) throw Error('unsupported_identity_version');
  return value;
}
