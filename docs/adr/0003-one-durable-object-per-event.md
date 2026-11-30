# Each event's orders live in its own Durable Object; shared data lives in D1

During an event, one Cloudflare Durable Object with SQLite is the only writer for that event's orders, payments, stock counters, order numbers and live feed.
- It handles one request at a time, so "check the stock, take the next order number, record the order" happens as one step with no locks.
- It is also the hub for the live WebSocket and SSE streams.

Data that outlives an event goes elsewhere:
- **D1:** members, roles, the catalog, events, devices and API clients.
- **R2:** files (photos, invoices, exports).

All of it is created in the EU jurisdiction.

It runs on the same Cloudflare account as quina-musical, on Workers Paid. The free plan's daily limits apply to the whole account and reset at 01:00 in Catalonia, in the middle of the night, and quina alone uses about half of them. Decided by the user on 29 Nov 2026.
