# Automesh 0.5.45

App-only package. Deployment is verified separately; no node update.

The Backups settings section has three primary actions: Save everything, Choose
what to save, and Restore from backup. Save everything includes account access
and all locally stored profiles. Selection supports account access, contacts,
personal/group/AI/LoRa history, GIF/stickers, files and portable settings. Specific
personal chats, groups and LoRa channels and image/video/audio/document bytes can
be excluded. Data-only selection targets the current profile; selecting account
access also permits all saved profiles. Required original file cards and public
names travel with file-only selections, without unrelated text history.

An authenticated encrypted selection manifest describes the actual archive.
Files outside it are not loaded, including unrelated large cached files. A
second storage snapshot detects concurrent metadata changes before combining
history and bytes. Data-only group archives contain read-only history and no
private MLS/sender keys; they never join or exchange membership/messages.
Full restoration retains receive-only sender gating until authenticated rekey.
Restored file bytes remain readable and hashes are checked.

The panel shows independent section counts, approximate bytes, age, verified,
changed, partial and missing-file states. Excluded categories are never recorded
as completely saved. Download alone does not count as verification. A partial
copy does not reset a full-copy reminder. Existing-file verification remains.

Restore checks and previews the file before confirmation. It can import data
from a data-only or full archive into the matching open profile with empty
history. Existing history is refused and left intact. Full account/profile
recovery and access-only files use the entry-screen recovery flow. No merge,
cloud storage, scheduled automatic backups or deletion on other devices.

The same package includes global search in the existing contact input: current
profile personal/group/AI/LoRa history, filenames, local-day/type filters and
exact-message jumps including older group pages. No remote plaintext index.

Local validation: 257 app/server test files passed (1683 tests, one skipped),
plus 44 backup tests after the final media-selection correction. Embedded node
tests passed (103, with 22 platform-dependent skips). Type/core/translation
checks passed. Chromium 320 px and WebKit 390 px exercised search, selection,
archive verification, empty-profile restore and overwrite refusal. Existing
full/data backup browser flows also passed. Official CI and the release workflow
repeat the app/node, build, offline-shell and production gates before publishing.
The PR and release record the final CI/deployment results.
Physical iPhone/iPad acceptance remains distinct from Chromium/WebKit tests.
