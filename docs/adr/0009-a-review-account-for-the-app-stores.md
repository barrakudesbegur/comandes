# App store reviewers sign in with a password, as one external member invited only to a demo event

Apple's Beta App Review rejected the first TestFlight build (Guideline 2.1(a), 1 Dec 2026): reviewers need a username and a password, and members sign in only through Cloudflare Access (ADR 0005). So comandes has one more way in, for one account only: the review account (`revisio@comandes.invalid`) signs in with a password the Worker holds as a secret (`REVIEW_SIGN_IN_PASSWORD`). Past the password it's an ordinary external member, invited only to the demo event «Demostració». Decided on 2 Dec 2026.

- **Off unless the secret is set.** Without it the route answers 404 and the app hides «Accés de revisió». Set it while Apple or Google is reviewing; it can stay set between reviews, since the account can reach nothing real.
- **Contained.** Its address isn't @barrakudesbegur.org, so it works only at the events it's invited to, never at the real ones. It's refused if anyone makes it an admin. It's a member at the demo event, not a manager, because a manager's member picker lists everyone comandes knows.
- **The demo event stays open** with customer ordering paused. The release guards don't count it as open (`GET /health` › `openEvents`, `scripts/deploy.ts`).

## Considered options

- **A Google account for the reviewer**, through Access. An @barrakudesbegur.org account would be a barrakudes member, who works at every event, real ones included. A Gmail account invited as an external member would work, but Google asks for "verify it's you" on a sign-in from a new device in another country, and the reviewer can't answer it. Each failed review costs a day or more, and Apple is slower from 18 to 25 Dec.
- **Access's one-time email code.** Reviewers ask for a password and can't read a code sent to our inbox.
- **A demonstration mode with fake data in the app.** It would need a second, offline version of every screen, and Apple reviews the real app better with a real server behind it.
