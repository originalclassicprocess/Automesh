# Automesh 0.5.39

Personal and group file messages now share the same rotating progress ring.
The arc grows with actual transferred bytes; percentages remain in the status.
Waiting and automatic retry pauses stay yellow. A complete byte transfer still
waits for verification/storage confirmation before turning green. Reduced-motion
preferences disable rotation. No artificial progress or minimum delay is added:
small, cached or fast files can legitimately finish between rendered frames.

Group direct transfers, shared node uploads and node downloads now publish
intermediate progress to the group UI. Legacy group node transfers route it to
the group rather than a nonexistent personal message. Resumed uploads count
unique acknowledged part lengths, including a short non-contiguous final part.
Personal direct transfers publish each chunk instead of every eighth chunk.

Group retry pauses no longer alternate a red “not sent” with searching and
eventual node storage. Personal interrupted transfers stay waiting; failed
direct sends schedule an automatic retry. Missing/changed personal direct source bytes
remain an actionable storage problem, and existing quota/access errors retain
their actionable presentation. Recipient delivery and node custody are still
separate confirmations. Deletion on other devices is not part of this release.
The node runtime/protocol is unchanged (0.4.22).

Validation:

- Regression tests cover retry/search → partial bytes → 100% awaiting durable
  confirmation → confirmed storage, and retain actionable error presentation.
- Real disk/HTTP node + MLS tests assert intermediate progress for consecutive
  group uploads/downloads with the author offline. Personal courier tests assert
  intermediate progress, interrupted upload and receiver restart. A direct group
  test checks every chunk in both directions and saving after verification.
- `scripts/test-transfer-progress-ui.mjs` mounts the actual shared delivery and
  attachment components in Chromium at 320 and 390 px: ring rotation/arc length,
  retry/confirmation/storage colors, reduced motion, three tall image previews,
  no horizontal overflow or browser runtime errors. This is a component fixture,
  not a production account or a physical mobile-device test.

Physical iPhone/iPad and installed Windows home-node acceptance remain unverified.
Full automated release checks must pass before publication and deployment.
