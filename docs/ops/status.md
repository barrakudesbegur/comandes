# Where comandes stands

Written on 30 Nov 2026, at the end of the first build session, as the handover to the next one. `docs/plan.md` holds the decisions, and `docs/ops/` the infrastructure, the secrets, the runbook and the rehearsal script.

## Live

| What | Where | State |
|---|---|---|
| API and customer app | comandes.barrakudesbegur.org | Deployed. Both events loaded as drafts, with the real menu and shared stock |
| Member app, web | equip-comandes.barrakudesbegur.org | Deployed |
| Staging, both | comandes-staging… and equip-comandes-staging… | Deployed, with Stripe in test mode |
| Android | Play, «Comandes Barrakudes» | Published. «Comandes Barrakudes (prova)» is on internal testing, pointing at staging |
| iPhone | TestFlight, «comandes prova» | Build 0.1.0 is up. 18 members invited, waiting for them to accept |
| CI | EAS Workflows, `apps/member/.eas/workflows/` | Pushed. The first runs were queued in Expo's free tier |

- **Secrets set:** both peppers, VAPID, Access, Google Sheets, the Zero Trust token, and Stripe in test mode on staging.
- **Not set:** the Stripe live keys. Card payments in production stay off until the user adds them (`docs/ops/secrets.md`).

## Done at the very end of the session

The tree is clean. Everything is committed (fabd651) and deployed to staging and production:
- collaborators for give-aways;
- the capitalised product name;
- the health guard;
- Android Tap to Pay switched on;
- the director made a manager of both production events.

Still to check:
- **The director's manager role** was written straight into D1, and each event's room caches the manager list. Edit both production events once in the app (save the venue address or a start time) to re-sync them, then check that she has manager rights there. The venue address was written the same way, so check it too.
- **docs/ops/infra.md** may still say Tap to Pay is off in the Workers. Fix that line.

## Next

1. Re-sync both production events (above), and add TestFlight testers as they accept (below).
2. Tell quina the new menu ids and the give-away enum values it will see.
3. TestFlight testers: as members accept Apple's team invitation, add them to the «Membres Barrakudes» group with `node ~/.config/comandes/invite-testers.mjs --group`, and rerun it until everyone is in. The App Store Connect app is named «Comandes Barrakudes (prova)»; its icon only shows in the app list once a build is attached to an App Store version, so the placeholder there is expected.
4. Real devices: Tap to Pay on an unrooted Android phone with the Play build (Stripe refuses rooted phones), and TestFlight on an iPhone.
5. The 22 Dec rehearsal, following `docs/ops/rehearsal.md`, then the night, following `docs/ops/runbook.md`.

## Waiting on the user

- The Stripe **live** restricted key and the publishable key (`docs/ops/secrets.md`), then the live webhook and the live payment-method configuration.
- The App Store Connect API key uploaded to EAS, for iOS submissions (`docs/ops/mobile.md`).
- Apple's organization account, then the Tap to Pay entitlement for iPhone.
- The organizers' answers: Red Bull alone at 2,00 € but +1,00 € in a combinat? Vermut? Any more spirits? The Nutella bikini at 3,50 €?
- Real prices confirmed, the venue map drawn, and the members invited.

## What quina needs from comandes

quina's ordering app is live in production, switched off until an event is linked in quina's Admin. It was verified on staging's «prova»: pay at handover, card 4242 with 3-D Secure, refunds, and the quick picks. Both environments' keys are set on quina's cloud. Tell the quina session (`Quina app support comandes`):
1. when production card payments are on, meaning the live Stripe keys and the live `pmc_`, before 22 Dec;
2. before adding any enum value or union member in quina's subset (`x-comandes-quina` operations), as agreed;
3. when production's «Assaig» and «Quina Musical» are opened. quina links them from Admin, after re-reading `.secrets/quina-production.json` for the ids.
