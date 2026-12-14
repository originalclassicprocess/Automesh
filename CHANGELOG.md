# Changelog

## 0.6.6 — node file requests and device clock skew (2026-12-14)

Use a bounded, node-scoped monotonic time estimate for short HTTPS file requests.
Keep the node's strict expiry and signature checks unchanged. Diagnose rejected
request format/expiry separately from failed signatures. Automatic device time
remains recommended for key and message lifetimes. See docs/RELEASE_0_6_6.md.

## 0.6.5 — file receive recovery (2026-12-14)

Release stalled direct receive ownership when an authenticated node copy is
available. Preserve an established HTTPS file reader across duplicate socket
notifications. Retain independent temporary file buffers and report the safe
stage/error code of interrupted downloads. Node 0.5.3 remains compatible.
See docs/RELEASE_0_6_5.md for validation and limits.

## 0.6.4 — V2 group recovery and node reliability (2026-12-14)

Restore blocked group senders, replace interrupted direct handshakes, distinguish
network failures from verification errors, and embed node 0.5.3 restart/admission
fixes. Add private peer presence and improved new-backup password controls.
See docs/RELEASE_0_6_4.md for compatibility and validation.

## 0.6.3 — compact chat headers and automatic search (2026-12-11)

Keep transfer/node summaries within the chat title column, bounded by two rows
of chat actions. Details and reminder actions open only on demand. Global and
in-chat search filters open explicitly. Empty queries do not activate global
search; leaving the search surface or opening a result dismisses it. Show only
nonempty result categories. No transport or cryptographic protocol changes.
See docs/RELEASE_0_6_3.md for verification.

## 0.6.2 — paced P2P files, route recovery and approved branding

Accept bounded hybrid node hop proofs and recipient receipts on the signaling
channel, fixing silently dropped home-node V2 deliveries. Exchange full hybrid
prekey bundles with bounded, accepted-contact-only service fragmentation.
Negotiate bounded receiver-acknowledged file windows, keep text/control sends
independent of chunk acknowledgements, and retire stalled channels/routes.
Use the approved D logo for PWA, favicon, notifications and app identity; pin
public node 0.5.2 source. This does not add TURN or guarantee VPN traversal.
See docs/RELEASE_0_6_2.md for validation boundaries.

## 0.6.1 — node key continuity and visible protection (2026-12-08)

Verified node V1-to-V2 transitions, durable pin adoption, receipt reconciliation
and re-signing of pending routing wrappers without changing encrypted content.
Device directory continuity and expiring recipient grants survive a key change.
Account, group, node and active direct-session protection labels. Requires node
0.5.1; see docs/RELEASE_0_6_1.md for compatibility and validation boundaries.

## 0.6.0 — versioned hybrid post-quantum messaging (2026-12-07)

New identity v2 accounts, direct sessions, offline HPKE, production MLS groups,
linked devices, profiles and backups. Bounded control fragmentation, short
encrypted pairing QR and compact node authorization. Requires node 0.5.0 and
runtime dependency maintenance. LoRa and native WebRTC media remain classical;
experimental integration, not independently audited. See docs/RELEASE_0_6_0.md.

## 0.5.46 — transfer status, shared music and voice messages (2026-12-06)

Reconcile P2P/node progress and terminal receipts, use one music queue in personal
and group chats, add card pause and compact mute, and show measured voice
waveforms in preview/history with localized sender names. Observe background
group synchronization failures during account shutdown.
See docs/RELEASE_0_5_46.md.

## 0.5.45 — backup selection, restore and global search (2026-12-04)

Three backup actions, real content selection, read-only group history archives,
verified section states and safe restore previews; global local-profile search.
No cloud or automatic backup creation. See docs/RELEASE_0_5_45.md.


## 0.5.13 — chat navigation, preparation and message updates (2026-11-19)

Stable media-aware scrolling, compact new-message counts, touch selection, local
attachment previews/order, typed search, reactions and author-only text edits.
Existing delivery queues and file hashes are preserved; nodes are unchanged.
See docs/RELEASE_0_5_13.md.

## 0.5.12 — lock and file queue recovery (2026-11-18)

Protect locked-session recovery, resume interrupted file queues, add manual sender
reminders without nodes, compact chat indicators and mute controls, accept full
contact links, and show image aspect/color placeholders. Index history-media
lookups and report build sizes. No node update. See docs/RELEASE_0_5_12.md.

## 0.5.11 — shared stickers and mobile composer (2026-11-17)

Deduplicate sticker bytes across packs/messages and reuse verified recipient
content by hash. Preview and edit packs, use favorites and pack selection inside
the composer, and switch phones between keyboard and persistent media panel.
No node update required. See docs/RELEASE_0_5_11.md.

## 0.5.10 — notification timing and selection actions (2026-11-16)

Notify after durable node upload; keep immediate attempt alerts without a node.
Per-device chat mute and foreground suppression work through the optional push
provider. Cancel obsolete queued wakes. Mixed selections support ZIP download,
retry and cancellation; failed LoRa sends support a confirmed bulk retry.
See docs/RELEASE_0_5_10.md.

## 0.5.9 — browser notifications (2026-11-16)

Optional generic Web Push with the built-in app provider, replaceable provider,
signed accepted-contact permissions, and bounded reverse reminders without nodes.
Server Node 0.4.19 can retain a signed wake after courier storage. Existing message
delivery, receipts and status colors remain independent. See docs/RELEASE_0_5_9.md.

## 0.5.3 — public release sources (2026-11-09)

Public node downloads, About project, pinned source compatibility and verifiable release/deployment pipeline. See docs/RELEASE_0_5_3.md. No delivery protocol changes.


## Public source preview — November 2026

Source baseline: app 0.5.2, with compatible dependency/security updates,
contributor documentation and isolated builds. This publication does not
deploy the hosted messenger or replace installed nodes.

## 0.5.2 — 3 November 2026 (pre-publication release)

- Native Meshtastic channel text alongside private Automesh conversations.
- USB/Bluetooth radio integration, radio contact cards and routing per contact.
- Bluetooth reconnection and late receipt/status handling improvements.
- Optional Automesh contact link in channel send options; UTF-8 byte counter.

## Earlier development

See [HISTORY](HISTORY.md) for verified dates and version milestones since
30 April 2026. Pre-publication operational logs remain private.
