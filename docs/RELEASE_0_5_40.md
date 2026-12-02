# Automesh 0.5.40

This package combines the 0.5.39 personal/group progress rings and intermediate
byte progress with group message controls: stop, retry, individual/bulk actions
and deletion only on this device. Existing shared menus and selection controls
are reused. Includes node runtime 0.4.23 and the ws 8.23.1 security update.

Before stopping, the dialog shows how many original recipients already saved
the complete text/file and how many still have a node copy. Card-only receipts
do not count as a received file. It warns explicitly when some or all recipients
already have the message. Cancellation cannot retrieve those copies.

Stopping prevents new local sends/downloads and requests cancellation of the
configured node copy when the authenticated uploader controls it. A different
custodian's copy and copies on other nodes remain available. Requests awaiting
node confirmation stay yellow and survive a connection failure or restart.
The legacy personal/group node queues also persist pending cancellation now.
Already delivered acknowledgements remain delivered after cancellation.

Retry resumes a stopped, unfinished transfer using its existing message. A
terminal node object or expired key epoch is resent as a new signed message,
with a new ID and current audience. Missing local source bytes prevent the retry
instead of claiming success. Bulk actions use the same permission/count rules.

Local deletion commits history cleanup with deletion of the matching full file,
saved partial chunks and attachment keys in pending queues. It stops autoload
and rejects a late queued write. Captions and direct attachment keys are cleared
from the local message; encrypted packets and causal IDs/hashes remain for
deduplication and chronology. Requested cancellations retain only their proof
and key-free state until confirmation. Other participants' copies are unchanged.

Hosting validation previously stopped 0.5.39 before switching the live site:
historic client assets produced 12,026 installed files against a 12,000 limit.
Fresh archives still have the 10,000-file bound. Installation has a bounded
legacy transition and new releases declare their own source assets, so future
updates keep the previous release assets without accumulating every old build.
Rollback and the two-backup policy remain in place; node data is untouched.

Validation includes real disk/HTTP node + MLS cancellation after a lost response,
restart, already received copy, denied foreign cancellation and recovery from
history without a client outbox index. Host-function tests cover full/partial
file deletion, a competing late write and storage failure. Direct tests cover a
partial stop, ignored late chunks and resume. Successive hosting updates,
rollback, over 12,000 legacy files and unsafe asset metadata have regression
coverage. Full automated release checks gate publication/deployment.

Chromium at 320/390 px exercises the actual app with disposable MLS accounts:
shared menu, partial/all-received cancellation warnings, stop/retry, a new object
after terminal cancellation, bulk stop, deleted local file and reload persistence.
These are browser fixtures, not physical iPhone/iPad or installed home-node
acceptance. Those device checks remain unverified. The remaining group work is
tracked in `docs/GROUP_CHAT_PLAN.md`.
