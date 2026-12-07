export type IdentityMetadata = {
  version: number;

  curve: string;

  derivation: string;

  createdAt: number;
};

export const CURRENT_IDENTITY_VERSION = 2;
export const POST_QUANTUM_IDENTITY_VERSION = 2;

export function identityVersionFromMetadata(value: unknown): 1 | 2 {
  if (value === null || value === undefined) return 1;
  if (typeof value !== 'object') throw new Error('unsupported_identity_version');
  const m = value as Partial<IdentityMetadata>;
  if (m.version === 1 && m.curve === 'P-256' && m.derivation === 'mesh/identity/v1') return 1;
  if (m.version === 2 && m.curve === 'P256+MLDSA65' && m.derivation === 'mesh/identity/v2') return 2;
  throw new Error('unsupported_identity_version');
}

export function createIdentityMetadata(version = CURRENT_IDENTITY_VERSION):
  IdentityMetadata {
  if (version !== 1 && version !== 2) throw new Error('unsupported_identity_version');
  return {
    version,

    curve: version === 1 ? 'P-256' : 'P256+MLDSA65',

    derivation: version === 1 ? 'mesh/identity/v1' : 'mesh/identity/v2',

    createdAt: Date.now()
  };
}
