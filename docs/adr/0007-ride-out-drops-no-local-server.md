# comandes rides out brief connection drops, but has no local fallback server

The apps keep working through short connection drops.
- They keep what is on screen.
- They queue what members and customers do (orders, cash payments, status taps) and send it when the connection comes back, each with an idempotency key so nothing is recorded twice.
- Live streams reconnect and catch up on what they missed.

The server still gives out order numbers and stock, so a queued order gets its number once it reaches the server. Tap to Pay and online payments need a connection, and say so while it's missing.

What comandes does not have is a setup that keeps everything running through a real outage: no local server, no LAN mode, no device-to-device sync. quina-musical needs that for its show laptop. For comandes it would be overkill. If the venue loses its connection for longer, members switch to the bank's card terminals and cash, and note sales by hand.

Decided by the user on 29 Nov 2026.
