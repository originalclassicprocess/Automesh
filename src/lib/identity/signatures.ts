import { identityKeyVersion, identitySignatureVersion } from './profile';

const context = new TextEncoder().encode('Automesh identity v2 P256+MLDSA65');
const buffer = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;

export async function verifyIdentitySignature(publicKey: Uint8Array, data: Uint8Array,
  signature: Uint8Array, subtle: SubtleCrypto = crypto.subtle): Promise<boolean> {
  // Snapshot before the first await: callers own and may mutate the arrays.
  const keyBytes = publicKey.slice(), sig = signature.slice(), message = data.slice();
  const version = identityKeyVersion(keyBytes);
  if (version === null || identitySignatureVersion(sig) !== version) return false;
  try {
    const classical = version === 1 ? keyBytes : keyBytes.subarray(5, 70);
    const key = await subtle.importKey('raw', buffer(classical), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    if (version === 1) return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, buffer(sig), buffer(message));
    const input = new Uint8Array(context.length + keyBytes.length + message.length);
    input.set(context); input.set(keyBytes, context.length); input.set(message, context.length + keyBytes.length);
    try {
      if (!await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, buffer(sig.subarray(5, 69)), buffer(input))) return false;
      const { ml_dsa65 } = await import('@noble/post-quantum/ml-dsa.js');
      return ml_dsa65.verify(sig.subarray(69), input, keyBytes.subarray(70), { context });
    } finally { input.fill(0); }
  } catch { return false; }
}
