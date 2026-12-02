# Automesh 0.5.41

Combines sticker improvements, group membership notices and group notifications.
The node runtime stays at 0.4.23; no node data/protocol migration is required.

The shared personal/group sticker viewer distinguishes the byte cache from the
user collection. Saved stickers have no duplicate Add action. Installed packs
open the existing pack preview, including sending a selected sticker to the
current chat. Unknown packs can be requested; standalone stickers have no pack
request. Group requests/replies stay in the group and work without adding the
sender as a personal contact. Pack requests carry an independent author proof.

Confirmed admissions, removals and voluntary exits appear as centered muted
system rows with account links. Notices persist across restart and replay, and
use MLS epoch boundaries for placement instead of sender wall clocks. Existing
older history without recorded notices is not retroactively reconstructed.

Group notifications reuse the personal notification controller, provider and
service worker. Each group has All messages / Mentions only and timed/permanent
mute controls. An open focused group suppresses alerts. Membership grants are
separate from personal contacts; group route announcements are signed and scoped
to the current group/epoch. Provider membership, mute and mention rules persist
in SQLite and are checked again before a queued push. Removing/leaving a group
revokes its policy on the next authenticated policy update.

Push contains no sender/group names, text, file descriptors or encryption keys.
The provider sees opaque group IDs and account permissions. Notification sends
and retries are independent of encrypted message/file delivery. Pending local
sends use an attempt notice; a notification is not a delivery confirmation.
Push arrival with a fully closed app still depends on browser/OS permissions.
Sender-side group wakes are not an atomic shared-node commit capability; this
release does not add a new node-level group wake protocol for relayed uploads.

Validation gates include the full app/server and node suites, source provenance,
dependency audit, type/Svelte/translation checks, production/PWA/package checks
and narrow-screen browser fixtures. Physical iPhone/iPad Web Push acceptance is
not claimed by automated tests; it remains a device check after deployment.
