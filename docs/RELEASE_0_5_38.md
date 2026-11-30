# Automesh 0.5.38

Updated groups and node 0.4.22 use a single encrypted message and a single
encrypted file copy per node for the members present when the message was sent.
Text messages are uploaded once too. Recipient signatures and receipts remain
individual; plaintext and file keys stay inside the existing MLS encryption.
Later members cannot fetch earlier objects using the group delivery API.

The first uploader pays one message slot and, for attachments, one file slot.
Relaying another member's object is counted separately from your own objects.
Repeated uploads by another profile on the same node reuse the existing object.
Different nodes retain independent copies and quotas.

The node deletes content after every original recipient confirms saving the
complete message/file, without waiting for reading. The fallback deadline is
seven days from sending. Unfinished uploads expire after one idle hour. Bounded
no-payload receipt metadata remains for up to seven days to reconcile statuses.
The status detail shows the shared copy's deadline and deletion confirmation.

The protocol freezes the original audience, ciphertext digest, file descriptor,
expiry, network scope and sender sequence with the author's identity signature.
Each recipient authenticates separately. Group guest delivery grants neither
node membership nor private inbox access. Files are decrypted, hash-checked and
saved before acknowledgement. Temporary parts resume after client/node restart.
Upload work rotates between files in bounded batches. A changed local source is
rejected before encryption and does not prevent the next valid file uploading.
Existing MLS epoch/key retention is unchanged: the queue is temporary delivery,
not an unlimited history archive. Older queued envelopes are not retroactively
combined. Older node versions retain their existing delivery format.

Disposable-account integration tests run the real disk node and authenticated
HTTP boundary with real MLS clients. They cover text and consecutive files,
offline author delivery, guest recipients, another member backing up a file,
quota accounting, partial upload/download restart, corrupt chunks, retry, and
deletion on the last receipt. Additional regressions cover a lost relay
self-receipt and replacement custody: an already saved file is acknowledged to
the new custodian without downloading it twice. Node tests cover nine recipients, forged audience,
cross-recipient ACK/access, signed expiry/scope, ordered pagination after ACK,
route-based delivery, and retention cleanup. The route test exercises runtime
dispatch with captured frames; it is not a physical home-node network test.

Physical iPhone/iPad and Windows home-node acceptance remains unverified.

Validation covers the full client/server suite and focused custody-recovery
regressions; 94 node tests passed, 22 platform-specific tests skipped on this
Windows host. Type/Svelte and
translation checks, release dependency audit, canonical-source verification,
client and server-node builds, PWA shell and production-wrapper checks passed.
Chromium at 320 and 390 px verified separate own/relayed message/file quotas,
the shared-copy explanation and no horizontal overflow or runtime errors.
`scripts/test-shared-group-quota-ui.mjs` repeats the browser check using an
external Playwright installation and an optional Chromium executable path.
