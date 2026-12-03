# Automesh 0.5.44

Prepared group-continuity, completed-transfer and compact-header package, paired with canonical
node 0.4.25. It is not marked deployed by this document.

Personal and group chats use the same anchored header action layout. Search and
selection remain together on the right at narrow pane widths; long names
truncate instead of pushing individual buttons onto a separate left-hand row.
Browser checks cover 320/375/390/480/768 px in Chromium and WebKit, including
notification menus, touch target size and read-only recovery layout.

Group controls and signed changes persist on reachable participant nodes. An
account-private encrypted checkpoint can restore a missing group for receiving;
fresh sender keys are established before sending. With no earlier checkpoint,
an authenticated owner roster offers explicit recovery instead of silently
reusing another member's private state. Signed plans/Commits reconcile divergent
membership, preserve local messages and do not resurrect a local deletion.

The owner and returning member need not be online simultaneously: signed public
recovery intents, KeyPackages and encrypted Welcomes can travel through a node.
A restored owner rotates sender keys only after capability checks; its prior
device remains receive-only. Current state and private checkpoints replace older
versions monotonically. Owners, public-key signatures, recipients and epochs are
checked separately from transport identity. Guest node access permits only its
own bounded exit/recovery intent against an existing signed roster.

Signed centered rename/photo notices remain visible after subsequent settings
snapshots. Leave intents survive unrelated membership changes and cannot remove
an explicitly re-admitted member. State replay carries 48 recent settings notices;
local event history is retained. Recovery is bounded by the existing 24-change
window. Read-only catch-up retains bounded receiver-only old states for at most
seven days so node backlog can arrive after more than four missed key epochs.
These states are never used for sending or shared with other accounts.

File-card delivery no longer starts a file-upload ring. Existing durable files
are hash-checked before repairing missing saved proofs, including entries outside
the latest sync page. Original recipients exchange independently signed full
proofs through peers and nodes, including terminal metadata. A partial node upload
stops after every original recipient has saved the file and stays stopped after
restart. Read/card receipts are not full-file receipt. Each client serializes P2P
and node downloads of the same file; different files retain bounded parallelism.

Nodes keep one payload per node for the frozen send-time recipients, delete it
after all complete receipts, and otherwise retain the original seven-day expiry.
Metadata recovery storage has separate byte/object budgets and UI accounting;
private checkpoints have no automatic expiry. It is neither an unlimited remote
history archive nor a torrent. Already lost private keys and already expired or
deleted payloads cannot be recreated.

Verified locally: full app/server suite 1669 passed / one skipped; canonical node
103 passed / 22 platform skips; types/core/translations and dependency audit.
Signed HTTP tests cover offline group restoration, scoped/private/guest access,
several files, partial upload, restart and cross-node receipt reconciliation.
Browser, package and publication outcomes are tracked separately in the PR; physical
home-node, iPhone and iPad acceptance must not be inferred from local tests.
