# Automesh 0.5.37

Group history no longer drops older messages when sending, receiving or reopening
the encrypted local store. The conversation initially renders 64 recent messages.
Load earlier pages with the button above the history or by scrolling upward with
a mouse. Search, pins, replies and node-queue jumps can reveal older saved posts.
Existing scroll anchors are preserved while a page is prepended.

Group composer drafts now persist locally with their reply and selected mentions.
Sending clears the corresponding draft. Failed draft writes are reported and can
be retried before locking. Pending file selections are not saved across reloads.
Drafts are not transmitted to group members or nodes.

Group inventories use negotiated, bounded pages. Updated peers assemble the
inventory before replaying missing packets and receipts, including old edits and
reactions. Older clients retain their existing sync behavior. History retention
is independent of the MLS key-generation retention and the wire packet limit.
Messages already removed by older versions cannot be recovered from this device.

Incoming node files resume before outgoing work. A failing outgoing upload no
longer prevents an accepted incoming file from downloading. A poll still attempts
at most two files with eight chunks each, including files offered during that poll.
Saved chunks survive interruptions and restarts. Node authorization, encryption,
recipient binding and hash verification are unchanged.

Validation uses disposable accounts and data. The MLS integration test retains
360 posts, repairs a 180-post gap, restores drafts and an old edit, and validates
bounded sync frames. A separate storage test retains 3,000 posts and edits. Node
tests exercise automatic multi-file downloads with the author offline, the
recipient's node offline, an interrupted chunk response, restart/resume and a
failing outgoing queue. The failing-outgoing-queue regression also fails against
the previous client implementation.

The mobile browser acceptance fixture uses 400 synthetic saved presentation
records following real MLS setup. It checks pagination, anchors, old pins/replies,
draft text/reply/mention restoration and send clearing. These browser fixtures do
not replace acceptance on physical iPhones, iPads or a Windows home node. Those
physical-device paths were not exercised for this release.

Chromium at 320 px and WebKit at 390 px passed this fixture. To repeat it, install
Playwright and its browsers in a separate test environment, set
`AUTOMESH_PLAYWRIGHT_MODULE` to that environment's Playwright module URL, and run
`node scripts/test-group-history-ui.mjs` from the app root. An installed Chromium
can be selected with `AUTOMESH_CHROMIUM_EXECUTABLE`. The script blocks external
network access and uses disposable accounts on a local Vite server.
