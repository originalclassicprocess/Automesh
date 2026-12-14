# Automesh 0.6.4

Reliable V2 group recovery, direct session replacement and node queue startup.

- Answer fresh sender-key requests even if public group context matches.
  Preserve a pending repair through the intermediate remove/re-add commit,
  retain receiving history, and explicitly deliver the verified fresh Welcome.
  Do not enable sending with old restored keys. Reject applied/obsolete requests.
- Release obsolete responder guards on a route drop; old asynchronous key
  generation cannot block or clear a newer handshake (V1 and V2).
- Distinguish network/proxy failures and group synchronization from envelope
  verification. Clear recovered group errors and deduplicate diagnostics.
- Embed Automesh Nodes 0.5.3 with V2 group-record restart support, stateless
  authentication admission, private peer presence and fair courier delivery.
- Restrict unsolicited incoming offers/candidates and revoke blocked peers.
- Strengthen new backup password creation and show the password helper;
  continue reading existing backups with their original password policy.

Upgrade clients and nodes together: private presence requires explicit grants
from updated clients. Existing identities, backups and pairings are preserved.
No new cryptographic algorithm or account-address version is introduced.

Validation: local subsystem checks and native Chromium V2 transport regression;
full official CI and release validation required. Physical iPhone/iPad/Android
and provider/VPN validation remains necessary after deployment. Windows node
installers remain unsigned; the documented SvelteKit advisory exception remains.
