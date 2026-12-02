# Automesh 0.5.43

This package combines group delivery notifications, settings, photos, voice
recording and a shared attachments browser. The matching canonical node change
is 0.4.24 (node PR #19). Installed home nodes require an explicit package update
to gain autonomous group notifications and portable P2P receipts.

Online peers receive through P2P. If recipients are offline, a single encrypted
copy can be uploaded to a node immediately. Active P2P transfers are given
priority when all remaining recipients are connected; a slow connected peer does
not prevent storing a copy for offline peers. The author's signed original
audience is never rewritten. Independent identity-signed receipts record full
P2P delivery separately, so a card ACK cannot stand in for a saved file.

Node 0.4.24 queues the signed group wake only after the complete message/file is
stored and skips recipients already holding a verified copy. It rechecks pending
receipt state before retrying. Client fallback wakes likewise require confirmed
storage and skip connected/already-received recipients. LAN-only objects do not
send Internet wakes. Provider permission/mute/mention checks remain independent
of encrypted delivery. Existing nodes keep working; autonomous group wakes and
portable P2P receipts require the matching node update.

For an object previously announced by an older client, the ready notification
replaces the attempt phase instead of being suppressed as a duplicate.
Cancellation suppresses both phases, including a late node retry.

Owners can change the group title and photo. Participants' own photos synchronize
through the authenticated group connections, including between non-contacts and
via other members. Claims carry independent identity signatures and revisions;
only the current owner can publish a current settings change. Photos use the
existing bounded, metadata-free JPEG format and crop editor. Settings and photo
snapshots persist locally and synchronize on reconnection with a member holding
them; this is not a new node archive for group settings or membership operations.

The group composer reuses the personal voice recorder for recording, preview,
cancellation and confirmed send. The group member dialog opens an attachments
browser with photos, video, audio, stickers, files and links. The same browser
component now serves personal chats. Selecting an item opens its message.

The permanent manual sync button is removed from the group header: discovery and
history synchronization already run automatically. An explicit recovery action
remains for a failed initial key exchange.

Checks include signed HTTP node commit/P2P access tests, node restart/retry,
cross-account/group forgery rejection, owner settings/member photo replay,
full app/server tests and Chromium fixtures at 320/390 px. Physical iPhone/iPad
push and installed home-node acceptance remain unverified.
