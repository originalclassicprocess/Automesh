import { describe, it, expect } from 'vitest';
import { accountFromMnemonic } from '$lib/application/account';
import { createEncryptedBackup, openEncryptedBackup } from '$lib/vault/encrypted-backup';
import { assertNewBackupPassword, generatePassword } from '$lib/vault/password-policy';
import { normalizeLocalChatData } from '$lib/chat/local-store';
import { createFullBackup, openFullBackup, disposeFullBackup } from './full-backup';
import { createDataBackup, openDataBackup } from './data-backup';

const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const seed = new TextEncoder().encode(phrase), strong = 'test-fixture-long-password', legacy = '12345678';
const bytes = (a: Uint8Array) => new Uint8Array(a).buffer as ArrayBuffer;
async function key(password: string, salt: Uint8Array) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: bytes(salt) }, raw,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
// Test-only conversion produces a historical-format weak-password archive.
// Production creation must refuse it; historical readers must still open it.
async function oldAccount(serialized: string) {
  const raw = JSON.parse(serialized), salt = Uint8Array.from(atob(raw.salt), c => c.charCodeAt(0)), iv = Uint8Array.from(atob(raw.iv), c => c.charCodeAt(0));
  const params = { name: 'AES-GCM', iv: bytes(iv), additionalData: new TextEncoder().encode(`Automesh account backup v${raw.version}:PBKDF2-SHA256-600000:AES-256-GCM`) };
  const plain = new Uint8Array(await crypto.subtle.decrypt(params, await key(strong, salt), Uint8Array.from(atob(raw.ciphertext), c => c.charCodeAt(0))));
  try { raw.ciphertext = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.encrypt(params, await key(legacy, salt), bytes(plain))))); }
  finally { plain.fill(0); }
  return JSON.stringify(raw);
}
async function oldArchive(file: Blob, full: boolean) {
  const header = new Uint8Array(await file.slice(0, 36).arrayBuffer()), salt = header.slice(8,24), iv = header.slice(24);
  const params = { name: 'AES-GCM', iv: bytes(iv), additionalData: new TextEncoder().encode(`Automesh ${full ? 'full' : 'data'} backup v1:PBKDF2-SHA256-600000:AES-256-GCM`) };
  let plain = new Uint8Array(await crypto.subtle.decrypt(params, await key(strong, salt), await file.slice(36).arrayBuffer()));
  try {
    if (full) {
      const length = new DataView(plain.buffer).getUint32(0), metadata = JSON.parse(new TextDecoder().decode(plain.slice(4,4+length)));
      metadata.identity = await oldAccount(metadata.identity);
      const nextMeta = new TextEncoder().encode(JSON.stringify(metadata)), next = new Uint8Array(4+nextMeta.length+plain.length-4-length);
      new DataView(next.buffer).setUint32(0,nextMeta.length); next.set(nextMeta,4); next.set(plain.slice(4+length),4+nextMeta.length);
      plain.fill(0); plain = next;
    }
    const cipher = await crypto.subtle.encrypt(params, await key(legacy,salt), bytes(plain));
    return new Blob([bytes(header),cipher]);
  } finally { plain.fill(0); }
}

describe('new backup passwords and historical readers', () => {
  it('uses the account creation policy with Unicode code points and cryptographic generation', () => {
    for (const password of ['12345678','123456789','😀'.repeat(5),' '.repeat(20),'x'.repeat(257)])
      expect(() => assertNewBackupPassword(password)).toThrow('backup_password_short');
    expect(() => assertNewBackupPassword('😀'.repeat(10))).not.toThrow();
    expect(() => assertNewBackupPassword(generatePassword())).not.toThrow();
  });
  it('refuses weak new exports in all three formats and still reads historical 8-character passwords', async () => {
    const account = await accountFromMnemonic(phrase), accountId = account.accountId;
    account.identitySeed.fill(0); account.provider.dispose();
    const profile = { accountId, data: normalizeLocalChatData({}), files: new Map<string,Uint8Array>() };
    for (const password of ['12345678','😀'.repeat(5),' '.repeat(20)]) {
      await expect(createEncryptedBackup(seed,password,accountId)).rejects.toThrow('backup_password_short');
      await expect(createFullBackup({seed,password,accountId,nickname:'',profiles:[profile]})).rejects.toThrow('backup_password_short');
      await expect(createDataBackup({password,accountId,profile})).rejects.toThrow('backup_password_short');
    }
    const identity = await createEncryptedBackup(seed,strong,accountId);
    const opened = await openEncryptedBackup(await oldAccount(identity),legacy);
    try { expect(opened.accountId).toBe(accountId); } finally { opened.seed.fill(0); }
    const full = await createFullBackup({seed,password:strong,accountId,nickname:'',profiles:[profile]});
    const openedFull = await openFullBackup(await oldArchive(full.file,true),legacy);
    try { expect(openedFull.accountId).toBe(accountId); } finally { openedFull.seed.fill(0); disposeFullBackup(openedFull.full); }
    const data = await createDataBackup({password:strong,accountId,profile});
    const openedData = await openDataBackup(await oldArchive(data.file,false),legacy,accountId);
    try { expect(openedData.accountId).toBe(accountId); } finally { disposeFullBackup(openedData); }
  }, 30000);
});
