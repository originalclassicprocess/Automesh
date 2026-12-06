# Automesh 0.5.46

File status now follows the active route and verified receipt. A node quota
error cannot override P2P progress or completed delivery. Late node progress
cannot replace an active direct transfer; fallback after disconnect remains
available. Policy and local-storage failures remain visible. A receipt for an
attachment card alone never means the file bytes were received.

Personal, saved and group chats use the same persistent music queue and track
card, including play/pause from the card. Clicking the bar title, time or free
area opens the queue; seeking and transport controls keep their own actions.
A compact mute control is available directly on the bar, with volume in the
queue. Queue download/share/forward/show-in-chat also work for groups.

Voice recordings have measured waveforms in recording/review and sent/received
cards, independent playback/seek, bounded duration and localized sender labels.
Legacy voice filenames remain recognized and excluded from music queues.
Voice hints are cosmetic, bounded metadata; group MLS posts carry them apart
from the unchanged legacy file offer. Forwarding and selected-file backups
preserve the hints. An older receiver can still accept the file.

Background group synchronization observes promise failures during account
closure rather than leaking an unhandled rejection. Explicit user operations
still reject on failure; delivery and access checks are not bypassed.

App-only release; embedded and hosted nodes remain 0.4.25. No dependency changes
in the app package. Validation results and deployment are recorded separately.
Windows WebKit cannot decode the baseline WAV in the installed test build;
its local result covers layout only. Physical iPhone/iPad acceptance is not
claimed by browser-engine tests.
