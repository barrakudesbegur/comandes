# Where comandes stands

Written on 30 Nov 2026, at the end of the second session (the first one built everything), as the handover to the next one. `docs/plan.md` holds the decisions, and `docs/ops/` the infrastructure, the secrets, the runbook and the rehearsal script.

## Live

| What | Where | State |
|---|---|---|
| API and customer app | comandes.barrakudesbegur.org | Deployed at fabd651. **«Assaig» is open on production**, so the deploy guard refused this session's work (bb45aaa) there: deploy it once the event is closed (below) |
| Member app, web | equip-comandes.barrakudesbegur.org | Deployed at fabd651, same as above |
| Staging, both | comandes-staging… and equip-comandes-staging… | Deployed at bb45aaa (the member picker), with Stripe in test mode |
| Android | Play, «Comandes Barrakudes» | Published. «Comandes Barrakudes (prova)» is on internal testing, pointing at staging |
| iPhone, production | TestFlight app «Comandes Barrakudes» (`org.barrakudesbegur.comandes.personal`, personal Apple team), public link https://testflight.apple.com/join/3SDTK6Nu | Build `0.1.0 (2)` built from c602cb0 and submitted to TestFlight. The link works once Beta App Review passes, which **waits on the review contact's phone** (below) |
| iPhone, prova | TestFlight app «Comandes Barrakudes (prova)», internal testing only | `0.1.0 (1)`. 18 team invitations still pending (none accepted), to withdraw once the link works |
| CI | EAS Workflows, `apps/member/.eas/workflows/` | Running. Prova's first run sent updates to both platforms; the App Store Connect key is on EAS for both iPhone apps |

- **Secrets set:** both peppers, VAPID, Access, Google Sheets, the Zero Trust token, and Stripe in test mode on staging.
- **Not set:** the Stripe live keys. Card payments in production stay off until the user adds them (`docs/ops/secrets.md`).

## Done in the second session

- **iPhones (plan.md › 2026-11-30 · iPhone):** production has its own TestFlight app, «Comandes Barrakudes», apart from prova, so a phone never mixes staging and production builds. It has an external group «Membres Barrakudes» with a public link, test information in Catalan, Spanish and English, and review notes answered like Play's. docs/ops/mobile.md › 5b has every id.
- **The member picker (plan.md › 2026-11-30 · people):** wherever a person is added («Fer responsable» and «Convidar algú» in «Persones», «Algú altre» in assigned tables, the admin's «Afegir un membre» and invitations). It shows everyone comandes knows, with photos, searched on the phone without accents, plus «Convidar …» for a new email. `GET /events/{eventId}/known-members` serves it to managers and admins. An invitation for someone already known takes effect at once. Checked in the browser against the local API.
- **The sticker crossfade** on the product sheet (customer app and member app), asked by the user through quina's session. quina's next session changes quina's player.
- docs/ops/infra.md and production.md now say Tap to Pay is on for Android in the Workers.

## First tasks for the next session

1. **Beta App Review for the public link.** It needs the review contact's phone, from the user, never in git. Then, with the App Store Connect API (the key and how to sign a request are in `~/.config/comandes/invite-testers.mjs`):
   - `PATCH /v1/betaAppReviewDetails/6841124800` with `contactFirstName`, `contactLastName`, `contactEmail` (the account holder's, from `/v1/users`) and `contactPhone`. Apple refuses the contact without the phone.
   - Once the build `0.1.0 (2)` shows `processingState: VALID` (`/v1/builds?filter[app]=6841124800`): `POST /v1/betaBuildLocalizations` (ca, «What to Test»), add it to the group `dedd0612-60a6-40ed-b53f-6af13786ae11` (`POST /v1/betaGroups/{id}/relationships/builds`), then `POST /v1/betaAppReviewSubmissions`.
   - When it's approved: share the link in the group chat, then `node ~/.config/comandes/invite-testers.mjs --withdraw` withdraws the 18 team invitations.
2. **Deploy bb45aaa to production once «Assaig» is closed** (it was open on 30 Nov in the evening): `npm run deploy:production`, then `npm run deploy:member-web:production`. Then a production phone release (a `v*` tag, deploy.md), so the iPhone and Android production apps get the picker and the crossfade as an update.
3. **Tell quina** (session `Quina app support comandes`, which had closed): the crossfade is done in comandes; nothing changed in quina's contract subset (`members.read` is a new action, but quina sees actions only as strings). And production's «Assaig» is open (below, «What quina needs» › 3), if that was meant.

Still to check, from the first session:
- **The director's manager role** was written straight into D1, and each event's room caches the manager list. Edit both production events once in the app (save the venue address or a start time) to re-sync them, then check that she has manager rights there. The venue address was written the same way, so check it too.

## Next

1. Re-sync both production events (above).
2. Tell quina the new menu ids and the give-away enum values it will see.
3. Real devices: Tap to Pay on an unrooted Android phone with the Play build (Stripe refuses rooted phones), and «Comandes Barrakudes» from the TestFlight link on an iPhone.
4. The 22 Dec rehearsal, following `docs/ops/rehearsal.md`, then the night, following `docs/ops/runbook.md`.

## Waiting on the user

- The Stripe **live** restricted key and the publishable key (`docs/ops/secrets.md`), then the live webhook and the live payment-method configuration.
- The review contact's phone for TestFlight's Beta App Review (above).
- Apple's organization account, then the Tap to Pay entitlement for iPhone.
- The organizers' answers: Red Bull alone at 2,00 € but +1,00 € in a combinat? Vermut? Any more spirits? The Nutella bikini at 3,50 €?
- Real prices confirmed, the venue map drawn, and the members invited.

## What quina needs from comandes

quina's ordering app is live in production, switched off until an event is linked in quina's Admin. It was verified on staging's «prova»: pay at handover, card 4242 with 3-D Secure, refunds, and the quick picks. Both environments' keys are set on quina's cloud. Tell the quina session (`Quina app support comandes`):
1. when production card payments are on, meaning the live Stripe keys and the live `pmc_`, before 22 Dec;
2. before adding any enum value or union member in quina's subset (`x-comandes-quina` operations), as agreed;
3. when production's «Assaig» and «Quina Musical» are opened. quina links them from Admin, after re-reading `.secrets/quina-production.json` for the ids.
