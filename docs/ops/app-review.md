# App review: the review account and the demo event

Apple's and Google's reviewers need a username and a password, and can't sign in through Cloudflare Access. comandes gives them one account (ADR 0009). Set up on 2 Dec 2026, after Apple rejected TestFlight build `0.1.0 (2)` under Guideline 2.1(a).

## What exists

| What | Where |
|---|---|
| The review account | `revisio@comandes.invalid`, an external member named «Revisió». The address can't receive mail. Fixed in `apps/api/src/auth/review.ts` |
| Its password | the production Worker's `REVIEW_SIGN_IN_PASSWORD` (secrets.md), and `.secrets/review-sign-in-production` (gitignored). Never in git |
| How a reviewer signs in | the member app's sign-in screen › «Accés de revisió» › «Usuari», «Contrasenya» › «Entra» (`POST /v1/auth/review-session`). The link shows only while the API has the password (`GET /v1/auth/config` › `reviewSignIn`) |
| The demo event | production «Demostració», slug `demostracio`, id `evt_01m8w5sd8nna5a5apnk7g9tygr`. Menu, stations and venue map copied from «Assaig» (no collaborators); the venue address, and with it a Stripe Location for Tap to Pay, since 10 Dec. Open, with customer ordering paused. The account is invited to it as a member, not a manager |
| App Store Connect | TestFlight › Test Information › Beta App Review Information: «Sign-in required» on, User Name `revisio@comandes.invalid`, the password, and notes in English that walk through the demo event and Tap to Pay on iPhone (set through the API on 2 Dec and 10 Dec; the user types the password) |

## Rules

- **Keep «Demostració» open.** Closing it ends the account's invitation, and the review sign-in then answers 403. To reopen: an admin reopens the event and invites `revisio@comandes.invalid` again (Persones › Convidar algú).
- **The guards don't count it.** `scripts/deploy.ts` (which `npm run update:production` runs too) and `GET /v1/health` › `openEvents` (which `.github/workflows/member-release.yml` reads) leave out the slug `demostracio`, so a deploy or a phone update only reconnects or reloads a reviewer.
- **It's not real.** Its sales go to its own Google Sheet (like any open event), not to a real event's. Reviewers are asked to pay in cash, since card payments go to the live Stripe account.
- **Never make the account a manager or an admin.** A manager's member picker lists everyone comandes knows, with their photos; the sign-in refuses an admin outright.
- **Off:** set `REVIEW_SIGN_IN_PASSWORD` to `disabled` (secrets.md). The link disappears from the app the next time it loads the sign-in config.

## Tap to Pay in the review notes

Apple's grant (9 Dec, Case-ID 23842431) asks that the first App Store Connect submission with the entitlement say how it's used and how to review it. Added to the Beta App Review notes on 10 Dec, through the API (`PATCH /v1/betaAppReviewDetails/6841124800`):
- **How it's used:** general availability for every member, on an iPhone XS or later, at events that take cards, with Stripe Terminal as the PSP and the association as the one merchant. Apple's terms are already accepted for the association, so members go straight to the setup.
- **How to review it:** the demo account (the recommended way): the announcement's «Activa-ho ara», the permission pre-alerts, Apple's configuration, then «Nova» › products › «Cobrar ara» › «Tap to Pay en iPhone». A completed payment in «Demostració» charges a real card (live mode), so the notes say cancelling on Apple's screen charges nothing, and offer the walkthrough videos that the entitlement team reviewed.
- «Demostració» offers Tap to Pay since 10 Dec: it has a venue address (the same as «Quina Musical»'s), from which the API made its Stripe Location. Checked as the review account: `GET /v1/events/{eventId}/terminal?platform=ios` says `enabled` (before, `noLocation`). If it ever says `noLocation` again, set the address in Administració › Esdeveniments › «Demostració» › «Adreça del recinte».
- **The App Store, later:** the same two points go in the App Review notes of the first App Store submission.

## For Google Play

Play Console › App content › Sign in details can use the same account: the username `revisio@comandes.invalid`, the password from `.secrets/review-sign-in-production`, and the same instructions as Apple's notes. Fill it in if Google's review of «Comandes Barrakudes» asks for access (mobile.md › 6).
