export type IdentityMetadata = {
  version: number;

  curve: string;

  derivation: string;

  createdAt: number;
};

export const CURRENT_IDENTITY_VERSION = 1;
export const POST_QUANTUM_IDENTITY_VERSION = 2;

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
