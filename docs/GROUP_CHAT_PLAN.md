# Group chat completion plan

## Current checklist — deployed 0.5.43 / node 0.4.24, 2026-12-02

This is the active checklist. Earlier sections below retain historical evidence.
Implemented and automated tests do not mean physically accepted on every device.
App PR #56 is merged; final CI 46923565848 and signed release 46924279641 passed.
Hosting deployment 46924876906 passed HTTPS/WSS checks. Independent verification
matched the release attestation and 172 immutable client asset hashes against
0608ea3280b7da2d6368ef72aad31a8542eeeec9. Two rollback snapshots remain: 0.5.42
and 0.5.40. Server node update 46922115131 preserved node identity/profiles/data.
Installed home nodes were not modified or automatically updated.

### Prepared 0.5.44 / node 0.4.25 — not deployed (2026-12-03)

User testing accepted the general group experience after all members converged,
but reported a missing group after long absence and repeated 0/100% file work.
The current package addresses those reports together; the deployed version above
remains unchanged until the release checks and node review complete.

- Persist current participant/settings controls, owner-signed discovery rosters,
  signed exit/recovery intents and account-private encrypted state checkpoints.
  Relay authenticated changes through peers and reachable participant nodes.
- Recover a missing local group from its own checkpoint without replacing local
  history. An old account without such a checkpoint gets an owner-signed recovery
  offer and must accept it; permanently lost keys cannot be reconstructed.
- Detect divergent MLS state, establish fresh owner-authorized sender keys and
  preserve the local history. This does not claim plaintext merging of messages
  encrypted exclusively for another cryptographic branch.
- Fence restored sender state as receive-only until fresh keys exist; old owner
  devices stay receive-only instead of reusing copied sender keys. Compatibility
  gates require new clients before owner epoch rotation.
- Keep signed leave intents valid across unrelated epochs, reject old exits after
  explicit re-admission, preserve local deletion tombstones, and retain signed
  settings notices across later snapshots (48 recent events in state replay;
  the local event timeline is retained).
- Exchange verified full-file receipts across the complete history and node
  terminal metadata. Finish partial uploads after all original recipients save;
  do not infer file completion from card/read ACKs. Coordinate P2P/node downloads
  so the same client does not fetch the same file concurrently by both routes.
- Personal/group header actions now share one anchored right-hand block with
  compact rows at narrow pane widths. Chromium/WebKit checks cover
  320/375/390/480/768 px, notification menus, preserved touch targets, system
  rename notices and receive-only recovery layout.
- Recovery metadata uses a separate bounded quota, displayed in the node queue.
  Payload deadlines and independent per-node copies remain unchanged. Current
  state checkpoints have no time expiry; revoking their custodian removes them.
- Local full app/server suite: 252 files, 1669 passed / one skipped. Default
  unrestricted local parallelism exposed timing-sensitive legacy checks; the
  complete rerun with two workers passed. Local canonical Windows node suite:
  103 passed / 22 platform skips; types/core/translations passed. Real signed HTTP
  recovery with every other member offline, two-node receipt reconciliation,
  interrupted upload/restart and fresh-key branch repair are covered. Native
  Canonical node PR #20 Windows/Linux/macOS CI passed. Final app artifacts and
  physical acceptance remain separate gates. Node #20 still requires manual
  review/merge; the current website has not been changed.

### Added in 0.5.43; retain in regression coverage

- P2P-first delivery for online peers; immediate single-copy node storage for
  offline recipients. Preserve the signed send-time audience; independently
  signed full-copy receipts exclude verified P2P recipients from node delivery.
- Node 0.4.24 queues signed group wakes after complete message/file commit,
  rechecks pending receipts on retry and survives sender closure. Client fallback
  follows full-storage rules. Legacy attempt notifications upgrade to the ready
  phase; cancellation covers both phases and asynchronous completion is fenced.
- Removed permanent header refresh; retained failed-initial-key recovery.
- Current owner can change title/group photo; signed participant photos propagate
  through authenticated members, including noncontacts. Personal avatar state
  takes precedence over group fallback. Settings/photos persist locally; this
  does not add node-archived settings or membership operations.
- Group composer reuses the personal voice recorder, preview, cancellation and
  confirmed send. One shared personal/group attachments browser covers photos,
  video, audio, stickers, files and links with navigation to the original message.
- Final Linux app/server CI: 250 files, 1653 passed, two platform skips. Node local
  Windows suite: 97 passed, 22 platform skips; canonical PR Windows/Linux/macOS
  checks passed. Type checks, translations, audits, source provenance,
  production/PWA/package checks and 320/390 px browser fixtures passed.
- Node publication builds/attestations passed; its final workflow metadata step
  failed because the versioned release notes were missing. The same three
  archives were independently reverified and published without overwrite;
  the public release body discloses this. Include versioned release notes in
  both repositories before future publication workflows.

### Previously released features; retain in regression coverage

- History beyond 128 messages, loading older entries, drafts with replies and
  mentions, restoration after reload. Causal message ordering records what the
  author had seen; concurrent messages use sender time and ID as the tie-break,
  which does not establish their true wall-clock order across devices.
- Shared scroll controller, retained reading position and preview geometry,
  compact selection bar, search by text/date/content, unread/latest navigation.
- Shared message tools and selection actions: reply, copy, internal forwarding
  to contacts/groups, downloads, details/routes, local deletion, retry and stop.
- Reactions, editing own eligible text messages, one pin per participant and a
  single expandable pin row with a counter and navigation to the original.
- Files and batch autoload, bounded media layout, common transfer progress rings,
  percentages and short color statuses with detailed confirmations on demand.
- One encrypted group message/file object per node, frozen send-time recipients,
  individual access checks, own/relayed quota accounting, final-recipient cleanup
  after complete receipt; fallback expiry seven days, idle uploads one hour.
- Node queue entries grouped by conversation; own objects separated from relays.
  Cancellation reconciles node responses and warns that received copies remain.
- Signed nickname propagation, member profile links, @nickname suggestions with
  avatars/short IDs to distinguish duplicate names, unread mention badge.
- Admission/removal/leave and owner succession on leave; durable centered
  membership notices with profile links, signed replay and deduplication.
- Shared emoji/sticker/GIF picker and viewer, collection-aware Add actions,
  installed pack preview/send, missing pack request/reply in personal/groups.
  Audio/video file playback already uses shared players.
- Group notification policy: all messages/mentions-only, timed/permanent mute,
  focused-chat suppression, signed routes, durable provider queues and separate
  group permissions. Mention escalation bypasses regular-message throttling.
- Local chat-list pin/unpin and deletion for personal/group/LoRa/AI chats;
  group deletion includes leave and local cleanup.

### Remaining coherent acceptance work, in priority order

1. **Delivery and notification acceptance.** Exercise several files with the
   sender offline, home/server nodes independently and together, partial upload,
   restart, retry/stop, quotas and expiry. Exercise real iPhone/iPad push in
   foreground/background/closed app, all/mentions/mute, removed members, repeated
   events and history replay. Autonomous full-storage wakes are implemented;
   physical device/network acceptance remains open. Installed home nodes need
   an explicit 0.4.24 update to gain the new autonomous behavior.
2. **Participants and group continuity.** Verify title/photos/nicknames and
   noncontact account actions across physical devices. Verify offline admission,
   exclusion, leave, owner succession and long absences, including the bounded
   24-change replay window. Node-archived controls and private recovery are
   implemented in prepared 0.5.44 / node 0.4.25; verify long absence, mixed old
   clients, explicit re-admission and loss of local history on physical devices.
3. **Media and interface parity acceptance.** Exercise actual iPhone/iPad
   microphone permissions, recording/preview/cancel/send/retry, player behavior,
   tall media, the shared inventory, mobile keyboard/Back and focus/network
   changes against personal chats. Automated Chromium fake-device tests are
   complete; these physical cases remain open.
4. **Combined regression acceptance.** Validate unread/mention counts,
   first-unread navigation, long-history search, pins/edited/replied/forwarded
   targets, backup/restore and group isolation on iPhone/iPad/Android/PC. Preserve
   scroll position and all earlier unfinished cases below. Fix reproducible
   failures before closing an acceptance item.

User additions extend the package; they never replace unfinished checklist items.

### Deliberately outside the current authorized implementation

- Deleting messages from other recipients' devices remains excluded.
- Archive was explicitly deferred; do not show a non-working archive action.
- Group calls, expanded roles and higher group/member limits require a separate
  product decision; they have not been implemented or promised as complete here.
- Current limits: 10 members, 12 groups per account and 2048 UTF-8 bytes per text
  post. A 128-item sync page is not a history-retention limit. Long-absence
  membership recovery must account for the bounded 24-change replay window.

### Earlier 0.5.42 evidence (historical)

0.5.42 local app/server tests: 249 files, 1646 passed/one Windows skip. Linux CI:
1645 passed/two conditional skips. Node tests: Windows 94 passed/22 platform skips;
Linux 114 passed/two platform skips. Type/Svelte checks reported zero errors and
warnings. Audit, provenance, translations, production/PWA/package gates passed.
Chromium fixtures at 320/390 px cover the affected sticker/member/notification
controls, overflow and runtime errors. Actual iPhone/iPad push, original home-node
file reports and the full physical acceptance matrix remain open.

Release details: [0.5.42](RELEASE_0_5_42.md),
[0.5.40](RELEASE_0_5_40.md), [0.5.38](RELEASE_0_5_38.md).

## Earlier stage history

New requests extend this plan. They do not replace unfinished work. Release
packages should contain a coherent user flow and its regression checks, rather
than publishing each small part separately. Never describe a whole stage as
complete because only one of its additions is implemented.

## Verified boundary before preparing 0.5.40

- Before this package, read-only inspection confirmed web app 0.5.38 and node 0.4.22 running.
- 0.5.39 is published: shared progress rings, intermediate transfer progress,
  retry/waiting status fixes, shared group transfer badges. PR #52 and release
  checks passed. The hosting update failed validation before switching the live
  app; read-only inspection confirmed 0.5.38 remained started, without a lock.
- The 0.5.40 package includes those changes **plus stage 4 below**.
  Do not publish/deploy separate retry/cancel/delete micro releases.
- No deletion of messages already received on other devices is requested.

## Stages and evidence

1. History and drafts: 128-entry retention removed, old-history loading and
   drafts/replies/mentions shipped in 0.5.37. Automated history/anchor/reload
   checks exist. Physical-device backup/restore acceptance is still separate.
2. Reliable delivery: offline-author, multiple files, interruption, node/client
   restart and custody recovery have automated coverage. Original reports from
   the installed home node and iPhone/iPad still need real-device acceptance.
3. One node copy and quotas: shipped in 0.5.38 with runtime 0.4.22; automated real
   disk/HTTP + MLS coverage. Frozen recipient audience, individual authorization,
   own/relayed quotas, final-recipient cleanup and bounded expiry are covered.
4. **Implemented for 0.5.40 — message and transfer controls; full release checks gate deployment:**
   - Shared personal/group progress indicators and honest waiting states (0.5.39).
   - Retry outgoing text/files, resume stopped downloads and handle terminal
     node expiry/cancellation without reusing a terminal object incorrectly.
   - Stop local direct transfers and request cancellation of the authenticated
     uploader's shared node copy. Persist/reconcile cancellation during outage.
   - Show how many recipients already received the complete message/file before
     cancellation. Explain that received copies and copies on other nodes may
     remain; another custodian's copy cannot be silently removed.
   - Use the existing message menu and selection bar for individual/bulk actions.
   - Delete only locally: remove local plaintext/file keys and full/partial file
     data together, retain deduplication metadata, prevent sync/autoload revival.
   - Verify transfer/cancel/retry/delete races and narrow-screen confirmation UI.
   - Hosting validation cause reproduced and fixed with bounded asset retention;
     operator regressions passed. Run one release/deployment for this finished
     package after the full gates. Record checked and unchecked scenarios explicitly.
5. Participants/settings: included in 0.5.41 — durable centered notices for
   confirmed admission/removal/leave, with account links and signed leave replay.
   Review rename/avatar, participant cards, invitation,
   exclusion, leave/owner transfer while offline, nickname/avatar propagation.
   Some mechanics already exist; do not mark the entire stage verified yet.
6. Notifications/unread: group alerts, mentions-only, per-group mute and signed
   route exchange prepared in 0.5.41 with provider authorization/replay coverage.
   Physical iOS push acceptance remains pending. Review counters,
   first-unread navigation and idempotent notifications.
7. Media parity: included in 0.5.41 — shared sticker ownership checks,
   installed-pack viewing/sending and in-group pack requests/responses.
   Gallery/files/links, voice messages through the existing
   recorder, identical sticker/GIF/player/menu behavior. Reuse shared components.
8. Combined physical acceptance: iPhone, iPad, Android, PC; home/server node,
   offline sender, several files, network changes, background/lock, restored
   history and group membership changes. This has not been completed.

## Required stage 4 checks

- Stop before a route is found, during partial upload, and after some/all
  recipients saved the file. Counts must use full-file receipts, not card ACKs.
- Lose a node cancellation response, restart, and reconcile without reporting
  successful cancellation prematurely. Preserve already received confirmations.
- Verify a non-custodian cannot cancel another uploader's node copy.
- Retry a paused transfer without duplicates; retry a terminal object with a new
  signed object/audience; report unavailable source bytes as actionable.
- Mixed bulk selections: received, pending, incoming downloads, paused, deleted.
- Delete during download/hash/storage commit, restart and resync: no local file,
  partial chunks, autoload revival or false durable acknowledgement.
- At 320/390 px: shared menu, action counters, cancellation warning, progress,
  scrolling and tall media. Keep component fixtures distinct from device tests.

## 0.5.41 / 0.5.42 package and verification boundary

The 0.5.41 package combines sticker viewer actions, membership notices and
group notifications. The node runtime remains 0.4.23. Shared viewer/pack components
serve personal and group chats. Group pack requests use signed encrypted posts
inside the group, including when participants are not personal contacts.

Checks: 87 group/media tests passed; the 11 directly affected tests were rerun
successfully after final validation changes. Svelte check: zero errors/warnings;
translation catalogs/references passed. Chromium browser fixtures at 320/390 px
exercise both chats, ownership vs byte cache, both viewer action areas,
request/add, installed-pack preview and sending, group request/pack reply,
standalone stickers, membership account links, and overflow/runtime errors.
Membership replay tests include missed commits, removals, voluntary exits,
reload and duplicate prevention. Physical iPhone/iPad acceptance remains unverified. Full local application/server
tests passed (1644 plus one Windows skip before the final worker case), as did
node tests, production/PWA/package checks, source provenance and the release
dependency audit. Final CI and the signed release pipeline gate deployment.

0.5.41 was published but not deployed: final review found a regular message
could throttle an immediately following mention. A regression test reproduced
the missed wake before the fix. 0.5.42 includes the same combined package and
lets mention escalation bypass that throttle without resending the same event.
The complete local app/server rerun passed: 249 files, 1646 tests and one Windows
skip. Svelte/type checks reported zero errors/warnings. A separate 0.5.42 release
and deployment completed; published packages are never overwritten. Physical
iPhone/iPad acceptance and the remaining stage items above are still pending.
