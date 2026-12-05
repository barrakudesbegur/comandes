# Expo's cloud: what to keep and what to run ourselves (5 Dec 2026)

**Update, later on 5 Dec:** the user asked for everything now, not in January. The plan that replaces this recommendation's timing is `docs/plan-expo-cloud.md`.

Asked by the user, as an exploration, not a decision to leave: how much of Expo's cloud we could run ourselves, on the Mac and in GitHub Actions. Staying is fine where it's the better choice. The worry is being trapped. The Expo framework itself (SDK, Expo Router, the native modules, `expo-updates`) isn't in question: it's open source, and every option below keeps it.

The detailed reports, with commands, designs and sources:
- `2026-12-05-expo/builds.md`: builds, store submissions, workflows, environment variables, credentials, build numbers, the fingerprint;
- `2026-12-05-expo/updates.md`: over-the-air updates, EAS Update against a server of our own;
- `2026-12-05-expo/push.md`: Expo Push against sending to Apple and Google from our Worker.

## In short

**A hybrid now, and most of the rest in January.** Through the rehearsal (22 Dec) and the Quina (27 Dec), keep what works and costs nothing. Before then, do only what removes lock-in at no risk. After the event, move the build and release pipeline to the Mac and GitHub Actions. Updates and push can follow at the next native release, if you still want them out.

| Area | Today | Recommendation | When | Effort |
|---|---|---|---|---|
| **Credentials** | Android upload keys and the iOS distribution certificate's private key exist **only on Expo** | Download them (a backup, nothing changes) | **Now** | 30 min, you |
| **Store uploads** | `eas submit` (queued 40 min on 2 Dec) | Apple's `altool` (already used on 2 Dec) and a small Play API script | Now, whenever a build is needed | Hours |
| **Builds** | Expo's cloud | December: Expo's cloud from the laptop if a native change is needed. Rehearse our own laptop build on prova. January: our own builds by default, `eas build --local` as a fallback | Rehearse this week, switch in January | About 1 day |
| **Workflows** | `.eas/workflows`, dead until 1 Jan (CI minutes spent) | GitHub Actions: free on a public repo, with an Xcode 27 Mac runner | January | 1–2 days |
| **Environment variables** | Expo's environments | Committed per-variant files for the switches, `.secrets/` and GitHub secrets for the secrets | January | Half a day |
| **Build numbers** | Expo's counter | Minutes since 1 Jan 2026: no state, safe from any machine | With the first own build | 1 hour |
| **Updates** | EAS Update, free | Keep through 27 Dec. Then, if you want out: a small update Worker of our own on Cloudflare | Next native release | 2–4 days |
| **Push** | Expo Push, free | Keep through 27 Dec. Then send to Apple and Google from our Worker, with Expo as a standby | January | About 2.5 days, plus one borrowed-iPhone session |

## Cost

- **Staying on the free plan:** €0. Its limits:
  - 60 CI minutes a month, which prova alone burns in a few days;
  - 30 builds a month, with one iOS build at a time, at low priority;
  - no code signing for updates.
- **Expo's paid plans:**
  - Starter is $19/month plus usage. It isn't needed for December: 10 iOS and 12 Android builds are left, and updates use no CI minutes.
  - Code signing for updates needs Production, at $199/month.
- **Leaving:** €0 to run:
  - GitHub's standard runners, the Mac one included, are free on public repos;
  - an update Worker and push from our Worker fit in Cloudflare's free allowances.

  The cost is our time, as in the table, plus keeping the scripts working across SDK upgrades.

## Is staying a trap?

Mostly not. The real ties, and what loosens each:

| Tie | How hard to undo | What to do |
|---|---|---|
| Credentials stored only on Expo | Hard if Expo went away: Play's upload-key reset takes about 48 h, and a new iOS certificate breaks ad hoc installs | **Download them now** |
| The update server's URL is fixed inside each installed app | One native release, as costly later as now | Nothing now. Switch at a native release we need anyway |
| Expo push tokens can't be exported | One JavaScript update, so each phone also sends its own token | Optional hedge: collect both tokens |
| Builds, uploads, workflows and variables | Scripts and config we can rewrite at any time. The native projects are standard, generated from our config | Move in January |

What would make it a trap: paying for EAS's update code signing, building on EAS-only features (Insights, channel-to-branch mapping), or keeping build settings only in Expo's environments.

The fingerprint, which decides which update fits which build, is computed locally with no Expo login. Today's run on the Mac matches the live builds: Android `73f0a584…`, iOS `6db7a362…`.

## Before the event (to 27 Dec)

1. **You:** download the credentials. Run `npm run eas -- credentials` in your own terminal; it's interactive. Detailed steps: `builds.md` › Q4.
   - Don't revoke Expo's iOS distribution certificate before the event: that would break the ad hoc build on the organizer's iPhone.
   - Check that the Expo account has two-factor sign-in, and that few people have access. On the free plan, updates aren't signed: whoever controls the account can ship code to members' phones.
2. **Hotfix reach in the member app**, independent of Expo:
   - Today an emergency update needs **two** full restarts: the first reopen still runs the old version and only downloads the fix. `docs/ops/deploy.md` said one; it's corrected.
   - A JavaScript-only change fixes this: right after a cold start, if nobody has touched the app yet and nothing is unsent, the app starts the new version at once. One reopen is then enough.
   - It ships through EAS Update to prova, then production.
   - Optional, larger: after publishing, the API tells open apps on the event streams to check for the update now. EAS has no webhook for updates, so the publish script would make that call.
3. **Rehearse our own build on prova** from the laptop, one per platform. Check four things:
   - the build's runtime equals the fingerprint;
   - an `update:preview` reaches it;
   - push arrives on both platforms;
   - the TestFlight and Play internal installs work.

   This gives a tested route that doesn't depend on Expo before the rehearsal. Production doesn't change.
4. **At the rehearsal:** drill an emergency update and time how long it takes to reach every phone.
5. **Freeze:**
   - JavaScript goes out as updates from the laptop, as now.
   - A production native change, if one is unavoidable, builds on Expo's cloud from the CLI and keeps today's fingerprint inputs.
   - No Play production release in the days before an event: Apple warns reviews are slower from 18 to 25 Dec, and Play's can take days.

## After the event (January), if you want out

1. **Builds and releases:**
   - GitHub Actions builds prova on each push and production on a `v*` tag, with the open-event guard first. Android runs on Linux, iOS on the `xcode-27` runner.
   - In CI, iOS uses manual signing with the downloaded certificate. Automatic signing would mint a new Apple certificate on every run.
   - Committed variant files replace Expo's environments, and timestamps replace Expo's build numbers.
   - A git tag per build fingerprint replaces Expo's "is there a build for this?" lookup.
   - Then empty Expo's environments, unlink GitHub from the Expo project, and remove the store keys from Expo.
   - Before 1 Jan, turn off `prova.yml`'s push trigger, or prova uses up the new month's 60 minutes in days.
2. **Push:**
   - First, a smoke test from the staging room's alarm. Our probe proved Cloudflare reaches Apple's push service over HTTP/2 from a Worker, but not yet from a Durable Object alarm.
   - Then the app registers its own token too, and the API sends to Apple and Google directly, with `PUSH_SENDER=expo|direct` as the switch.
   - A device checklist on staging, then production.
3. **Updates**, at the next native release (the organization-account iPhone build, or the next SDK upgrade):
   - an `apps/updates` Worker with one R2 bucket, speaking Expo's open update protocol to the unchanged `expo-updates`;
   - updates signed on the laptop;
   - every update published to both servers until every phone has moved;
   - phones simply keep what they have if our server fails.

## What needs you

- **Now:**
  - download the credentials;
  - check the Expo account's two-factor sign-in.
- **January:**
  - GitHub environments with a required reviewer, and their secrets (`builds.md` › What needs the user);
  - optionally, a separate App Manager key in App Store Connect for CI;
  - a Firebase service account limited to sending messages;
  - the `APNS_PRIVATE_KEY` and `FCM_SERVICE_ACCOUNT` Worker secrets on staging and production;
  - a borrowed iPhone for one push session.
- **Your choice:** which of the January steps to do at all. Each is independent, and stopping after any of them leaves a working setup.

## Side findings

- `docs/ops/mobile.md` said a native change in December needed a paid plan. It doesn't: build quota is separate from the CI minutes. Corrected.
- The silent `order.taken` push, meant to clear other members' «a punt» notices, does nothing:
  - the iPhone builds aren't set up for background pushes;
  - the app has no code that clears a notice.

  The notice stays until tapped, and Per portar then shows the order as taken. Minor; fix it after the event, either by replacing the notice (Expo's `collapseId`/`tag`) or by dropping the push.
- mobile.md says Expo's pushes don't reach the development-signed Tap to Pay iPhone. That may be wrong, since Expo registers that build as development. Worth one test on that phone.
