# Automesh 0.6.5

Recover interrupted file receiving when direct and node routes coexist.

- Release stalled direct receive ownership after 30 seconds without progress
  when the same accepted file is queued on a node. Keep committing writers
  protected, ignore stale direct callbacks, and preserve the node copy.
- Keep an established HTTPS attachment reader when the same courier repeats
  a WebSocket notification, including when a later status refresh fails.
- Copy temporary-session file data before the caller clears decrypted scratch
  buffers. Saved profiles continue using encrypted local storage.
- Show a bounded download stage and safe error code in delivery diagnostics.
  Do not expose message content, file names, identifiers or secret material.

Existing accounts, queued files, cryptography and node 0.5.3 remain compatible.
No account reset or home-node reinstall is required for these client fixes.

Validation: 158 subsystem/integration tests, Svelte diagnostics, core type checks
and translation validation passed locally. The real-node test covers two V2
accounts on one node, a 344,110-byte file spanning 11 encrypted parts, encrypted
persistent storage and a signed receipt. Regression coverage also exercises
temporary buffers, duplicate socket delivery, restart and stale receive leases.
Official CI and release validation must pass before publication.

The exact physical-device failure has not been reproduced. These tests do not
establish that every provider/VPN/browser failure is resolved. If receiving still
fails after updating both clients, use the new stage/error diagnostic to narrow
the remaining cause. Existing release security limitations are unchanged.
