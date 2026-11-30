# Members log in through Cloudflare Access, and comandes issues its own sessions

Members log in through the Barrakudes Cloudflare Access organization:
- **Google** for @barrakudesbegur.org accounts;
- **a one-time email code** for external members. comandes adds their address to an Access list when someone invites them.

comandes uses Access as an OIDC provider (Access for SaaS, with PKCE) only at login. It checks the token it gets back, then issues its own sessions, so that it can:
- bind a session to a device;
- record which member is acting on a shared device;
- end a session at once when a member is removed.

Access is not put in front of the API, because anonymous customers use the API too.

Access's free plan allows 50 users, shared with quina-musical and Fitxes. About 22 members fit. Login stays behind one module, so it can move to Better Auth (self-hosted, free, no seat cap) if the count grows. Decided by the user on 29 Nov 2026.
