# Group chat completion plan

## Next package — prepared 0.5.43 / node 0.4.24, not deployed

The user accepted the five remaining implementation items together. Their
clarification supersedes attempt-style group notifications: only full durable
node storage triggers a remote delivery wake, for recipients still waiting.

- [x] P2P-first behavior for online peers; immediate node backup for offline peers.
- [x] Preserve the signed send-time audience; record independent signed full-copy
  receipts from P2P instead of duplicating node delivery for those recipients.
- [x] Queue signed group wakes after full node commit, with pending-receipt checks
  before retry. Match client fallback to the same storage/connection rules.
- [x] Upgrade legacy attempt notifications to full-ready notifications and cancel
  both phases, without letting the earlier phase suppress actual availability.
- [x] Remove permanent header refresh; retain initial key-recovery retry.
- [x] Owner-controlled title/group photo and participant photo synchronization.
- [x] Reuse personal voice recorder, preview, cancellation and send.
- [x] Reuse one attachments browser in personal/group chats, including links.
- [x] Local full app/server suite (1651 passed, one platform skip), node suite
  (97 passed, 22 platform skips), type checks, translations, audit, provenance,
  production/PWA/package checks and 320/390 px browser fixtures.
- [ ] Complete final CI, signed publication/deployment and record their evidence.
- [ ] Physical iPhone/iPad push, installed home-node and remaining acceptance
  matrix below. Automated Chromium/HTTP tests are not physical acceptance.

Node PR: https://github.com/originalclassicprocess/automesh-nodes/pull/19 (merged;
its Windows/Linux/macOS checks passed).
Settings/photos synchronize through authenticated member connections and persist
locally; this package does not add node-archived group settings or membership.
No deletion on other users' devices or archive implementation has been added.
Release preparation must include the versioned release-notes file in both
canonical repositories before dispatching their publication workflows.

## Current checklist — deployed 0.5.42, 2026-12-02

This is the active checklist. The sections below retain the stage history and
earlier evidence. Implemented does not mean physically accepted on every device.
0.5.42 is deployed on automesh.online, with node runtime 0.4.23. PR #55, release
run 46893335608 and deployment run 46894279598 succeeded. Independent verification
matched the release attestation and 174 immutable client asset hashes.

### Implemented and released; retain in regression coverage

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

### Next coherent packages, in priority order

1. **Delivery and notification acceptance.** Exercise several files with the
   sender offline, home/server nodes independently and together, partial upload,
   restart, retry/stop, quotas and expiry. Exercise group push on physical iPhone
   and iPad: foreground/background/closed app, all/mentions/mute, removed members,
   repeated events and history replay. Fix any reproduction before closing this
   package. Add authenticated group wake notifications after durable node commit,
   with recipient authorization, deduplication and no plaintext message data.
   This remains an implementation gap: current sender-side wakes are not atomic
   notifications after a relayed node commit.
2. **Participants and group settings.** Add synchronized title editing and group
   avatar; add authenticated participant avatar propagation through groups (the
   current group profile protocol carries nickname/revision, not photo data).
   Recheck existing nickname display and account-card actions for non-contacts.
   Verify admission/exclusion/leave/owner succession during offline operation,
   missed membership changes and long absences. These existing mechanisms are
   not a request to rewrite them; close missing behavior and verification gaps.
3. **Media parity.** Connect the existing voice recorder to the group composer,
   including preview/cancel/send/retry and player behavior. Add a group-wide
   attachments browser with photos/video/audio/files/links using existing chat
   components. Individual media viewing/navigation already exists; do not rebuild
   it. Audit remaining menus, attachment actions and mobile keyboard/Back behavior
   against personal chats and reuse the exact components where applicable.
4. **Combined acceptance and polish.** Validate unread counts/mention badges,
   first-unread navigation, long-history search, pins/edited/replied/forwarded
   targets, backup/restore and group isolation. Cover iPhone/iPad/Android/PC,
   narrow layouts, tall media, scroll anchoring, focus/background and network
   changes. Do not equate unit or Chromium fixtures with physical acceptance.

Every package must preserve prior incomplete items and include its related tests.
User additions extend the package; they never silently replace the checklist.

### Deliberately outside the current authorized implementation

- Deleting messages from other recipients' devices remains excluded.
- Archive was explicitly deferred; do not show a non-working archive action.
- Group calls, expanded roles and higher group/member limits require a separate
  product decision; they have not been implemented or promised as complete here.
- Current limits: 10 members, 12 groups per account and 2048 UTF-8 bytes per text
  post. A 128-item sync page is not a history-retention limit. Long-absence
  membership recovery must account for the bounded 24-change replay window.

### Evidence and remaining physical checks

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
