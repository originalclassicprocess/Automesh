import { accountIdFromPublicKey } from './account-id.js';
import { identityPublicKeyFromHex } from '../identity/profile';

export async function getAccountId(pubKeyHex: string): Promise<string> {
  const publicKey = identityPublicKeyFromHex(pubKeyHex);
  if (!publicKey) throw new Error('invalid_public_key');
  return accountIdFromPublicKey(publicKey);
}
