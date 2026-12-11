# Automesh 0.6.2

Published from accepted main after the required CI checks and verified release build.

## V2 home-node delivery

The browser discarded signed V2 courier-hop proofs and recipient receipts because
its legacy 2 KiB bounds were smaller than hybrid signatures. Align the client
with the existing bounded 16 KiB protocol proof limit, retaining peer/address
binding and cryptographic verification. A real production-transport regression
failed before the fix. Real-node integration covers LAN and internet delivery,
node restart, sender departure, file receipt and queue cleanup. This correction
is in the app; an additional home-node update is not required.
## Full hybrid key bundles

Replace legacy 12 KiB limits with a bounded 64 KiB JSON key-bundle limit.
Eight hybrid prekeys plus separately signed route/inbox grants can exceed both
that old limit and a single introduction frame. Use authenticated, hashed,
bounded fragments for large direct key controls and accepted-contact service
key exchange. Reassembly accepts keys only; it cannot inject chat requests,
messages, files or device controls into introductions. Assemblies are capped,
expire and clear when their session closes. No relay/server protocol limit is
increased. Real signed-bundle tests cover both paths and retain small packets
for existing clients.

## Direct file transfer

Peers negotiate `mesh-file-flow-v1` inside the existing authenticated encrypted
session. A capable sender waits for receiver acceptance of each chunk outside
the encryption/send queue. The application pipelines four 16 KiB chunks per
file, with at most eight outstanding chunks per peer across its two active
files. Progress advances after each acceptance. A chunk acknowledgement is not
a durable whole-file receipt: final success still requires hash verification,
file storage, chat persistence and the existing `received` control.

Receivers do not acknowledge unsolicited, unaccepted or failed chunks. Peer
departure, cancellation and account shutdown reject outstanding waits. A
60-second chunk-ack deadline retires an unresponsive attempt. Buffered channel
timeouts, native send failures and ICE failure likewise release stale routes.
The plaintext outbox retries after a new authenticated session; ciphertext is
never replayed on another session. Older clients retain the previous transfer
mode when they do not announce the capability.

An idle transfer badge says it is queued rather than implying an active upload
at 0%. A fully buffered waiting transfer is labelled as awaiting confirmation.
The help text explains that introductions and internet access alone do not
establish a direct browser connection.

## Branding and node source

Use the approved D mark on the entry/about screens, browser favicon, installable
PWA icons and notifications. The maskable icon has separate safe padding and the
notification badge is monochrome. Account avatars and cryptographic identicons
remain account-specific. The Node variant uses the same silhouette with the
central rounded square.

Embed public node 0.5.2 source pinned to accepted main
`db277deb684f8ce77e336671f44fd4b93dd7d9e1`. Source inventories hash approved
PNG/ICO brand binaries byte-for-byte; textual source retains canonical LF hashes.

## Validation boundaries

Real Windows Chrome/Chrome and Chrome/Firefox checks used two isolated contexts,
fresh V2 accounts, real WebRTC DataChannels, no nodes, synthetic 2 MiB files in
both directions simultaneously, delayed receiving handlers and interleaved text.
Both files matched SHA-256 and text arrived. The check is reproducible with
`scripts/test-p2p-file-browser.mjs` and a Playwright module directory; `--firefox`
selects the cross-browser case.

These are local direct-channel tests. They do not reproduce the user's two remote
VPN endpoints, public signaling path, NAT behavior or private browsing settings.
CI enables Firefox loopback candidates without mDNS obfuscation in its disposable
browser only, so that native DataChannel tests do not depend on runner multicast.
It does not test the default macOS network/privacy environment. No TURN service
or general WebSocket data relay has been added. Reachable web
pages and successful introduction requests do not prove that a browser-to-browser
data path is available. If VPN/NAT blocks every direct path, recovery cannot
create a working route by itself; a suitable relay or available courier node is
still needed. The user's exact VPN incident is not claimed resolved.

The home node 0.5.2 was released earlier, its official installer checksum and
GitHub build attestation verified, installed files checked, and the installed
backend started successfully with identity V2. The user confirmed that its UI
worked after a complete restart. The transient `installed_package_invalid`
screen's precise cause was not reproduced; all installed file hashes matched.
