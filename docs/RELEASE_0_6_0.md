# Automesh 0.6.0 — versioned hybrid post-quantum messaging

New accounts use identity v2 and 24-word recovery. Both P-256 and ML-DSA-65
signatures are required; X-Wing (ML-KEM-768 + X25519) and AES-256-GCM protect
new direct sessions and offline HPKE. The production group controller uses
MLS 2 with X-Wing/AES-256/ML-DSA-65, bound account credentials and a complete
signed post. Groups, devices, profiles and selected/full backups follow the
same explicit identity version. Mixed-version sessions are rejected.

Large authenticated control messages have bounded fragmentation, complete
hash verification and serialized per-peer sending. Device pairing uses a
short digest-bound encrypted rendezvous QR. Node proofs fit an 8 KiB proxy
header; node queues, shared group storage, quota accounting, receipts and
cleanup understand the larger keys and signatures. Requires node 0.5.0.

Create new test accounts and groups after updating all participating clients
and nodes. Old accounts remain explicit legacy accounts; they are not silently
upgraded under the same address. Existing node pins are preserved, not rotated
by installing the binary. Hosting runtime dependencies changed and require
verified maintenance before deployment; never run npm ci over a managed
cPanel node_modules symlink.

LoRa remains explicitly classical P-256/AES-256 with a root-signed radio-key
delegation. TLS, WebRTC call media, Web Push and OS storage protection are not
converted by this release. The composite Automesh signature and private MLS
suite 61463 are experimental and have not received an independent security
audit. Physical iPhone/iPad acceptance is separate from Chromium/WebKit tests.

See POST_QUANTUM_IMPLEMENTATION.md for measured sizes, verification and pending
release/deployment evidence. No user-data reset is performed by this package.
