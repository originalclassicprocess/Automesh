# Automesh 0.6.1 — node key continuity and visible protection

Adopt an existing node's V1-to-V2 identity only after verifying a certificate
signed by both keys and bound to the saved node ID/address. Persist the new pin
before use; reject reversed, unrelated or damaged transitions. A classical pin
does not gain retroactive quantum security from this continuity procedure.

Consume terminal receipts before changing local routing wrappers, preserving
ciphertext, original authors, IDs, manifests and original group seals. Pending
personal and shared-group wrappers are re-signed by their own account only.
Never resend a known delivered object just because the node key changed.
An old recipient grant can pull a new node delivery through verified continuity;
the signed grant and its original access scope/expiry are preserved.

Historical device policies remain root-signed. New directory checkpoints verify
against the upgraded key through continuity; an already pinned V2 directory
cannot fall back to a classical checkpoint. Existing owner metadata is adopted
before the owner publishes a policy bound to the new authority.

Account/contact cards, group members and node settings distinguish V1 and V2.
An active direct-session label requires two V2 identities and a connected
session. Identity, group-content protection and node signatures are described
separately. LoRa and native live-call media are not presented as PQ protected.
Node migration waiting is retryable, not an immediate failed send.

Requires node 0.5.1. New accounts remain V2 with 24 recovery words; legacy
accounts/groups are not converted by updating the app. No automatic account or
queue reset, cloud backup or change to LoRa/WebRTC media is included.

Validation results and outstanding device acceptance must be reported for the
actual release run. This release does not claim independent cryptographic audit.
