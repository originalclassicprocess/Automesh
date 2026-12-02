# Group chat completion plan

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
and deployment is authorized; published packages are never overwritten. Physical
iPhone/iPad acceptance and the remaining stage items above are still pending.
