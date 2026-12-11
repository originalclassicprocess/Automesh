# Automesh 0.6.3

Compact direct/group chat headers: transfer and node queue summaries share the
middle title column, without a separate status strip beneath the chat actions.
Detailed queue information and reminders remain available on demand.

Global search starts from text input, with optional type/date filters behind a
button next to QR. Focusing an empty field does not show search mode. Opening
a chat/result, leaving the search surface or pressing Escape dismisses it.
Only result categories with matches appear. Search remains local to the unlocked
profile and covers personal/group/AI/LoRa history and filenames.

The mini-player speaker opens a popup below the player with a volume slider
and explicit mute/unmute, usable from the chat list. Outside clicks and Escape
dismiss it; the queue remains available from the track area. A silent capability
probe disables a volume slider ignored by the browser (notably iOS Safari),
explaining physical volume buttons while preserving mute/unmute. This does not
add a Web Audio gain graph or claim software volume control on physical iOS.

In-chat filters open explicitly; clicking the transcript/composer dismisses
search without moving focus back to its toggle. Existing result navigation is
preserved. No network, queue scheduling or cryptographic profile changes.

Validation: full CI checks and verified official release workflow are required
before publication. Browser regression covers Chrome at 320/390/1280 px and
WebKit at 390 px, automatic dismissal, explicit filters and all four chat kinds.
Physical iPhone/iPad validation remains with the user after deployment.
