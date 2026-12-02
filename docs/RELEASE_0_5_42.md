# Automesh 0.5.42

Combined deployment of sticker improvements, group membership notices and group
notifications from 0.5.41, with a notification priority correction. Version
0.5.41 was published but was not deployed to automesh.online. The node runtime
stays at 0.4.23; no node data/protocol migration is required.

The shared personal/group sticker viewer checks the user's collection rather
than just the byte cache. Saved stickers have no duplicate Add action. Installed
packs open the existing preview, which can send a selected sticker to the current
chat. Missing packs can be requested inside the chat; standalone stickers offer
Add without a pack request. Group pack requests carry an independent author proof
and do not require a personal contact relationship.

Confirmed admissions, removals and voluntary exits appear as centered muted
system rows with account links. Notices persist across restart and replay, using
MLS epoch boundaries rather than sender wall clocks. Older history without
recorded membership notices is not retroactively reconstructed.

Group notifications share the personal notification controller, provider and
service worker. Each group offers All messages / Mentions only and timed or
permanent mute controls. A focused open group suppresses alerts. A new mention
immediately after a regular message now bypasses the regular-message throttle,
so mentions-only recipients do not lose that alert if the sender closes the app.
Repeated notifications for the same event remain suppressed.

Group permissions are separate from personal contact grants. Route announcements
are signed and scoped to the current group/epoch. Provider membership, mute and
mention rules persist in SQLite and are checked again before queued delivery.
Leaving/removal revokes a device's group policy on its next authenticated update.
Push contains no sender/group names, text, file descriptors or encryption keys.
The provider sees opaque group IDs and account permissions.

Notification retries do not block encrypted delivery or confirm receipt. Closed
app push depends on browser/OS permissions. Sender-side group wakes are not an
atomic shared-node commit capability; this release adds no node-level group wake
protocol for relayed uploads.

Local validation: 249 app/server test files, 1646 passed and one Windows skip;
node suite 94 passed and 22 platform skips; type/Svelte checks reported zero
errors/warnings. The earlier combined-package checks also covered dependency
audit, node source provenance, translations, production/PWA packaging and
Chromium fixtures at 320/390 px. Required CI and the signed release pipeline
gate deployment. Physical iPhone/iPad Web Push acceptance remains unverified.
