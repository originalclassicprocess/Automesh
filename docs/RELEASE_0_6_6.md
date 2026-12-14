# Automesh 0.6.6

An Android device with a clock approximately one minute out of sync could
receive an attachment offer but repeatedly fail to fetch its first part with
`invalid_courier_job`. Short attachment proofs used device time, whereas the node
requires expiry to be within the next 60 seconds. Each proof lasts 30 seconds.
Correcting device time restored both previously queued files and a new file in
the reported case.

- Learn a short-lived time estimate from the existing 30-second HTTPS challenge
  for the expected node ID. Scope it to the exact HTTPS origin and node ID.
- Advance this estimate using monotonic elapsed time for HTTPS attachment
  requests. Bound storage to 128 samples and discard samples after five minutes;
  ignore malformed or excessively delayed clock samples. Old nodes without the
  optional expiry field keep the existing behavior. A cold session can retry
  once after learning its node's time.
- Preserve strict node-side request expiry, both hybrid signatures, recipient
  checks, authenticated receipts and replay protection. Do not change device
  time, peer timestamps, key lifetimes or validation for another node.
- Describe `invalid_courier_job` as rejected format/expiry, separately from an
  invalid signature. Recommend automatic device date and time.

No account reset, cryptographic migration or node 0.5.3 reinstall is required.
Automatic date and time remain important for long-lived keys and messages;
this change only makes short HTTPS attachment requests resilient to clock skew.

Validation: clock isolation, stale/malformed sample and rejected-operation tests;
real V2 node rejection of otherwise valid proofs skewed by +/-60 seconds; then
complete encrypted persistent receiving and a signed receipt. Svelte, core type
and translation checks passed locally. Official CI and release validation must
pass before publication. The new build itself has not been tested on the
reporter's physical Android device.
