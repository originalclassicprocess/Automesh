// Experimental v2 boundary. Do not feed these packages to the v1 controller:
// its packet budgets and durable state migration are separate acceptance gates.
import {
  bytesToBase64, base64ToBytes, generateKeyPackageWithKey, generateSignatureKeyPair,
  getCiphersuiteImpl, type AuthenticationService, type Credential, type MlsContext,
  type CiphersuiteImpl, isDefaultCredential,
} from 'ts-mls-pq';
import type { IdentityProvider } from '../identity/identity';
import { identityKeyVersion } from '../identity/profile';
import { verifyIdentitySignature } from '../identity/signatures';
import { accountIdFromPublicKey } from '../addressing/account-id.js';
import { decodeAccountAddress } from '../addressing/bech32m.js';

export const PQ_MLS_SUITE = 'MLS_256_XWING_AES256GCM_SHA256_MLDSA65';
export const PQ_MLS_MAX_CREDENTIAL_BYTES = 8192;
const text = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
let suite: Promise<CiphersuiteImpl> | undefined;
const cryptoSuite = () => suite ??= getCiphersuiteImpl(PQ_MLS_SUITE);
const proofBytes = (group: string, account: string, leaf: Uint8Array) =>
  text.encode(JSON.stringify(['Automesh MLS credential v2', PQ_MLS_SUITE, group, account, bytesToBase64(leaf)]));

function parseClaim(credential: Credential) {
  if (!isDefaultCredential(credential) || credential.credentialType !== 1 || credential.identity.length > PQ_MLS_MAX_CREDENTIAL_BYTES) throw Error('group_invalid_credential');
  const claim = JSON.parse(decoder.decode(credential.identity));
  if (!claim || Object.keys(claim).sort().join(',') !== 'account,group,publicKey,signature,version' || claim.version !== 2 ||
    typeof claim.account !== 'string' || typeof claim.group !== 'string' || typeof claim.publicKey !== 'string' ||
    typeof claim.signature !== 'string' || claim.publicKey.length !== 2696 || claim.signature.length !== 4504) throw Error('group_invalid_credential');
  const key = base64ToBytes(claim.publicKey), signature = base64ToBytes(claim.signature);
  if (identityKeyVersion(key) !== 2 || bytesToBase64(key) !== claim.publicKey || bytesToBase64(signature) !== claim.signature) throw Error('group_invalid_credential');
  return { ...claim, key, signatureBytes: signature } as {
    account: string; group: string; publicKey: string; signature: string; key: Uint8Array; signatureBytes: Uint8Array;
  };
}

export async function createPqMlsContext(group: string, members: readonly string[]): Promise<MlsContext> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(group) || members.length < 1 || members.length > 10 || new Set(members).size !== members.length ||
    members.some(account => decodeAccountAddress(account)?.version !== 2)) throw Error('group_invalid_pq_roster');
  const allowed = new Set(members);
  const authService: AuthenticationService = {
    batchSize: 10,
    async validateCredentialBatch(batches) {
      try {
        for (const batch of batches) for (const item of batch) {
          const claim = parseClaim(item.credential);
          if (item.signaturePublicKey.length !== 1952 || claim.group !== group || !allowed.has(claim.account) ||
            await accountIdFromPublicKey(claim.key) !== claim.account ||
            !await verifyIdentitySignature(claim.key, proofBytes(group, claim.account, item.signaturePublicKey), claim.signatureBytes))
            return { kind: 'error', error: 'group_invalid_credential' };
        }
        return { kind: 'ok' };
      } catch { return { kind: 'error', error: 'group_invalid_credential' }; }
    },
  };
  return { cipherSuite: await cryptoSuite(), authService };
}

export async function createPqGroupKey(group: string, identity: IdentityProvider) {
  const key = await identity.getPublicKeyBytes();
  if (identityKeyVersion(key) !== 2) throw Error('group_pq_identity_required');
  const account = await accountIdFromPublicKey(key), cipherSuite = await cryptoSuite();
  const signatureKeyPair = await generateSignatureKeyPair(cipherSuite);
  try {
    const signature = await identity.sign(proofBytes(group, account, signatureKeyPair.publicKey));
    const credential: Credential = { credentialType: 1, identity: text.encode(JSON.stringify({
      version: 2, group, account, publicKey: bytesToBase64(key), signature: bytesToBase64(signature),
    })) };
    if (credential.identity.length > PQ_MLS_MAX_CREDENTIAL_BYTES) throw Error('group_credential_too_large');
    const now = BigInt(Math.floor(Date.now() / 1000));
    const result = await generateKeyPackageWithKey({ credential, signatureKeyPair, cipherSuite,
      lifetime: { notBefore: now - 300n, notAfter: now + 604800n },
      capabilities: { versions: [1], ciphersuites: [cipherSuite.id], extensions: [], proposals: [], credentials: [1] },
    });
    // Upstream returns the signing key by reference. Preserve the returned
    // private package before clearing our temporary key generation material.
    result.privatePackage.signaturePrivateKey = result.privatePackage.signaturePrivateKey.slice();
    return result;
  } finally { signatureKeyPair.signKey.fill(0); }
}
