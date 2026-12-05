# Member push: keep Expo Push or send to APNs and FCM directly from the Worker?

Research, 5 Dec 2026. No code changed, nothing committed or installed. One throwaway probe Worker ran as a `wrangler dev --remote` preview (nothing deployed; its code is at the end). It's described in §2.1.

## TL;DR

- **Sending straight from our Worker works.** Today's probe from a Worker on Cloudflare's edge reached both APNs hosts over HTTP/2: APNs answered `403 MissingProviderToken` with an `apns-id`, which it only does over HTTP/2. FCM HTTP v1 is plain HTTPS and is no problem. Everything needed is WebCrypto plus `jose`, which `apps/api` already pins. Nothing new to install.
- **Native tokens are JS only.** `getDevicePushTokenAsync` and `expo-application` are already in every build, and `getExpoPushTokenAsync` already calls `getDevicePushTokenAsync` internally. Sending native tokens ships as an EAS Update. The Android builds already carry `google-services.json`, and the iOS builds already have `aps-environment`.
- **Leaving Expo later is easy and never a trap.** Expo tokens can't be exported or converted, so the only cost of leaving is one JS update that makes each phone send its native token. With the "collect both tokens" hedge below, even that cost goes away: leaving becomes a server-only switch.
- **Recommendation:**
  - Keep Expo Push as the sender through the rehearsal (22 Dec) and the Quina (27 Dec).
  - Don't change the push path before then. It works, it's free, and the live socket covers the app while it's open.
  - In January, do the hedge and the direct sender together:
    - the app registers both tokens;
    - the API sends direct, with Expo as a hot standby behind one wrangler var;
    - after a quiet event, drop Expo.
  - If the lead wants zero lock-in before the event, the hedge alone (no sender change) is the only safe piece to ship before 22 Dec, as part of the builds members install anyway.

## 1. What the repo does today

- **App** (`apps/member/src/platform/push.ts`):
  - creates the `orders` channel (Android);
  - asks for permission;
  - calls `Notifications.getExpoPushTokenAsync({ projectId })`;
  - calls `api.me.setPushToken({ body: { token, platform } })`.
  - Taps route on `MemberPushData.safeParse(response.notification.request.content.data)`.
  - "Off" calls `unregisterForNotificationsAsync`.
- **Contract** (`packages/contract/src/resources/member.ts` › `PushTokenInput`): `token` must match `^Expo(?:nent)?PushToken\[[\w-]+\]$`, plus `platform`. The route is `PUT /me/push-token` (`routes/auth.ts` › `setPushToken`).
- **D1** (`migrations/0001_init.sql`): `expo_push_tokens (token PK, device_id, member_id, created_at, updated_at)`, one token per device (`db/devices.ts` › `upsertExpoPushToken` deletes the device's other tokens).
- **Sender** (`apps/api/src/integrations/push/expo.ts`, called from `outbox.ts` › `sendMemberPushes`):
  - It runs in the **`EventRoom` Durable Object's alarm** and sends batches of 100.
  - Messages carry `priority: 'high'`, `ttl: 600` and `sound: 'default'`; silent ones (`order.taken`) carry `_contentAvailable` with `priority: 'normal'`.
  - Receipts are checked 15 minutes later, from memory. `DeviceNotRegistered` deletes the token.
  - `EXPO_ACCESS_TOKEN` is optional: Expo's Enhanced Security is **off** (mobile.md › 9), so anyone who learns a member's Expo token can push to them.
- **Credentials:**
  - Expo holds the APNs key `VDYG8U4D2F` («Sandbox & Production», team-scoped, personal team `QWUV9H4A3G`). Its `.p8` is in the gitignored `.secrets/apns-AuthKey_VDYG8U4D2F.p8`.
  - Expo also holds the FCM v1 service account `expo-fcm@comandes-play.iam.gserviceaccount.com`, in `.secrets/fcm-service-account.json` (mobile.md › 5, 8).
- **`apps/api` already signs ES256 JWTs with `jose` 6.2.18** for Web Push VAPID (`web-push.ts`), so APNs (ES256) and Google (RS256) JWTs need no new dependency.

## 2. Verified facts

### 2.1 Workers `fetch()` and APNs over HTTP/2: works in production, not in local workerd

- **APNs requires HTTP/2:** "Use HTTP/2 and TLS 1.2 or later…" (Apple, *Sending notification requests to APNs*). From this Mac:
  - `curl --http1.1` gets garbage frames ("Received HTTP/0.9");
  - `curl --http2` gets `403 {"reason":"MissingProviderToken"}` with `apns-id`;
  - a `GET /` gets `405 MethodNotAllowed`.
- **Cloudflare's statements:**
  - kentonv (Workers lead), workerd#4841 (Aug 2025): "`workerd` doesn't have HTTP/2 support, but in production it sends requests through Cloudflare's proxy stack". There are "no active plans" to teach workerd itself HTTP/2.
  - In workerd#6455 (Mar 2026): "our production environment supports speaking HTTP/2 to origin servers."
  - The Workers docs never state the outbound protocol, so this is real but undocumented behaviour.
- **Our probe (5 Dec 2026, a Worker `fetch` handler on Cloudflare's edge via `wrangler dev --remote`, colo LCA):**

  | Request | Result |
  |---|---|
  | `POST https://api.push.apple.com/3/device/00` | `403 MissingProviderToken`, `apns-id` set |
  | `POST https://api.sandbox.push.apple.com/3/device/00` | `403 MissingProviderToken`, `apns-id` set |
  | `POST` prod with a bogus ES256 bearer + `apns-topic` | `403 InvalidProviderToken` (the header reached APNs and was read) |
  | `GET https://api.push.apple.com/` | `405 MethodNotAllowed`, `apns-id` set |
  | `POST https://fcm.googleapis.com/v1/projects/x/messages:send` | `401` (as expected, no token) |

- **The one contrary report is explained.** On 1 Dec 2026, a comment on workerd#4841 said a deployed Cron handler's `fetch('https://api.push.apple.com/', { redirect: 'error' })` "rejected before returning any HTTP status". Our probe reproduced that exact rejection. Its cause is `TypeError: Invalid redirect value… To use "error", enable the fetch_redirect_error compatibility flag`, which has nothing to do with HTTP/2. Without `redirect: 'error'`, the same GET returned APNs's 405 over HTTP/2.
- **Not verified:** the Durable Object alarm path, where our sender runs. `wrangler dev --remote` refuses Durable Objects ("no longer supported for Durable Objects"). DO subrequests go out through the same production proxy stack, but **step 1 of any migration is a smoke test from the staging room's alarm**: an unauthenticated POST should return `403 MissingProviderToken`.
- **Local dev:** `wrangler dev` (local workerd) can't reach APNs ("Network connection lost", workerd#4841/#5266). Vitest in the Workers pool mocks `fetch` anyway. For local device tests, use staging, or put a local HTTP/2 proxy in front, as kentonv suggests.
- **Raw sockets are no way around it.** `connect()` has no ALPN option (workerd#8287 and #8605 are open), so we couldn't speak h2 to APNs ourselves.
- **Other Worker limits that matter:**
  - 6 connections waiting for headers per invocation, so send with a concurrency of 6 or less;
  - 10,000 subrequests per invocation on Paid;
  - a DO alarm may run for 15 minutes of wall time.
- **Fallbacks, if Cloudflare ever stops upgrading to HTTP/2:**
  - (a) flip back to Expo (the design keeps it as a hot standby);
  - (b) a tiny Node `http2` relay in **Cloudflare Containers** (GA 13 Apr 2026, Workers Paid, billed per 10 ms active);
  - (c) Amazon SNS, which takes APNs `.p8` token auth and FCM v1 and has an HTTP/1.1 API (another vendor, so not recommended).

### 2.2 APNs (Apple docs)

- **Hosts:** `api.push.apple.com` (production) and `api.sandbox.push.apple.com` (development), on port 443 or 2197.
- **Headers:**
  - `apns-topic` = the bundle id (required);
  - `apns-push-type` (`alert` / `background`);
  - `apns-priority`: 10 immediate, 5 power-aware, 1 lowest;
  - `apns-expiration`: epoch seconds, `0` = try once;
  - `apns-collapse-id`: at most 64 bytes, merges notifications on the device.
- **Payload:** at most 4096 bytes, never compressed.
- **Token auth:**
  - The JWT header is `{alg:"ES256", kid:<10-char key id>}` and the claims `{iss:<team id>, iat}`.
  - "Refresh your token no more than once every 20 minutes and no less than once every 60 minutes."
  - `iat` older than an hour gives `403 ExpiredProviderToken`. Refreshing too often gives `429 TooManyProviderTokenUpdates`.
- **Keys:** team-scoped keys serve every app of the team. New keys are now **environment-specific** (Sandbox *or* Production). "Existing team-scoped keys that work in both environments remain supported."
  - Our `VDYG8U4D2F` is such a dual key (mobile.md).
  - The organization account's future keys will likely be one per environment, so the design must allow a sandbox key next to the production key.
- **Responses:**
  - `410 Unregistered` / `ExpiredToken`, with a `timestamp` in ms: stop sending to that token.
  - `400 BadDeviceToken` ("…verify… that the token matches the environment"), `DeviceTokenNotForTopic`, `BadTopic`, `PayloadTooLarge`: don't retry.
  - `429 TooManyRequests` (same device): retry later.
  - `5xx`: retry after 15 minutes.
  - "APNs disconnects sooner with certain error conditions, such as `BadDeviceToken`. Note that status code `410` isn't considered an error condition."
- **Background pushes:** `aps` holds only `content-available: 1`, with `apns-push-type: background` and `apns-priority: 5`, "don't try to send more than two or three per hour", and the app needs the *remote-notification* background mode. Ours has `enableBackgroundRemoteNotifications: false`, so the silent `order.taken` push can't wake the app on iOS, with Expo or without (§10).
- **`aps-environment`:** "Xcode sets the value… based on your app's current provisioning profile":
  - development profile → `development` (sandbox);
  - distribution and prerelease (TestFlight) → `production`.
  - Our local prebuild has `aps-environment: development` (`apps/member/ios/Comandes/Comandes.entitlements`). EAS's store and ad hoc exports re-sign it as production.
  - The Mac-built, development-signed Tap to Pay iPhone build is **sandbox**.

### 2.3 FCM HTTP v1 (Firebase and Google docs)

- **Send:** `POST https://fcm.googleapis.com/v1/projects/<project_id>/messages:send`, one message per request.
  - The multi-message `/batch` endpoint was deprecated in June 2023 and removed in 2024.
  - The Admin SDKs' `sendEach` just loops over `messages:send`.
- **Auth:**
  - Scope `https://www.googleapis.com/auth/firebase.messaging`.
  - An RS256 JWT `{iss: client_email, scope, aud: "https://oauth2.googleapis.com/token", iat, exp ≤ iat+3600}` is exchanged at `https://oauth2.googleapis.com/token` with `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`.
  - The access token is reusable for `expires_in` (3600 s).
- **Errors:**
  - `UNREGISTERED` (404): remove the token.
  - `INVALID_ARGUMENT` (400): a bad token **or** a bad payload, so check the details.
  - `SENDER_ID_MISMATCH` (403).
  - `QUOTA_EXCEEDED` (429): back off at least 1 minute.
  - `UNAVAILABLE` (503) and `INTERNAL` (500): retry with backoff.
  - `THIRD_PARTY_AUTH_ERROR` (401): APNs credentials, only when FCM delivers to iOS.
- **Android fields:**
  - `android.priority` `HIGH`/`NORMAL`;
  - `android.ttl` such as `"600s"`;
  - `android.collapse_key` (only the latest survives while offline, at most 4 keys);
  - `android.notification.channel_id`, `.tag` (replaces a shown notification), `.sound`, `.icon`, `.color`.
- **2026 change: registration tokens are being replaced by Firebase Installation IDs (FIDs).**
  - firebase-messaging 25.1.0 (16 Jun 2026) "Deprecated the existing `getToken`, `deleteToken`, and `onNewToken` APIs".
  - In the send API, `Message.token` is "Deprecated: Use `fid` instead. During the transition period, this field also accepts a Firebase Installation ID".
  - The Admin SDK docs say the `token` field "is deprecated and will be removed", **with no date**.
  - Our builds use firebase-messaging **25.0.1**, through expo-notifications 58.1.10, so `getToken` is current for us.
  - This is churn that Expo would absorb server-side if we stay, and that we'd own if we leave: someday, send `fid` instead of `token`.
- **FCM for iOS too?** Only with the Firebase iOS SDK in the app: it maps the APNs token to an FCM registration or FID, by swizzling or by setting `Messaging.messaging().apnsToken`. That means a native change, new store builds and `GoogleService-Info.plist`.
  - The server-side route, the Instance ID `batchImport` of APNs tokens, is **deprecated**: "Requests to this API will start failing after September 29, 2027. Creating FCM registrations from APNs tokens on the server side won't be supported." New users are cut off after 1 Jan 2027.
  - Firebase itself says to send APNs tokens through Apple's APNs.
  - So FCM-for-both buys nothing for us: it needs a native change and new builds, while our Worker can already reach APNs.

### 2.4 Native tokens in our app (expo-notifications 58.1.10, expo-application 58.1.2, source in `node_modules`)

- **`getDevicePushTokenAsync()`** returns `{ type: 'ios', data: <lowercase hex APNs token> }`, made by `String(format: "%02hhx")` in `NotificationsAppDelegateSubscriber.swift`, or `{ type: 'android', data: <FCM registration token> }`.
  - `getExpoPushTokenAsync` itself calls it first and posts the result to `exp.host` (`getExpoPushTokenAsync.ts`), so getting both costs one shared native call.
- **JS-only, shippable as an EAS Update:**
  - Both packages are already direct dependencies (`apps/member/package.json`) and linked in every build.
  - Nothing in `app.config.ts` changes, so the fingerprint stays the same.
  - The catch: production phones currently sit on old fingerprints and take no updates until they install the new builds (status.md). Whatever ships reaches them with those builds.
- **APNs environment per build:** `Application.getIosPushNotificationServiceEnvironmentAsync()` reads `aps-environment` from `embedded.mobileprovision` (`EXProvisioningProfile.m`).
  - It returns `'development'`, `'production'`, or `null` (simulator, and App Store or TestFlight installs, which have no embedded profile).
  - Expo's own client treats only `'development'` as sandbox (`shouldUseDevelopmentNotificationService`), and so should we.
- **Topic per build:** the bundle id differs per variant: `…comandes`, `…comandes.personal`, `…comandes.preview`, `…comandes.dev`. `Application.applicationId` gives it, and it must be stored with the token as the `apns-topic`.
- **Token rotation:**
  - Expo keeps an Expo token stable by re-posting new native tokens to its server (`DevicePushTokenAutoRegistration.fx.ts`).
  - Direct, we must do that ourselves: `Notifications.addPushTokenListener` (exported) re-registers.
  - `registerForPush` already runs at each signed-in mount, which also catches rotations.
- **Android:** `google-services.json` is in the `preview` and `production` EAS environments, not `development` (mobile.md › 8). Same as today: dev builds get no FCM token.
- **iOS:** the entitlement is there in every build, added by the expo-notifications plugin, mode `development`, re-signed `production` for distribution.
- **Payload shapes the app already understands.** These were read from expo-notifications' code; mirror them and the JS needs no change:
  - **iOS:** `content.data` for a remote notification is `userInfo["body"]` (`NotificationRecords.swift` › `serializedNotificationData`), so **our `MemberPushData` goes under a top-level `body` key** next to `aps`.
  - **Android, foreground or data-only:**
    - `RemoteNotificationContent` takes the title from `notification.title ?? data.title` and the text from `notification.body ?? data.message`, and parses `data.body` as JSON into `content.data`;
    - the channel is `notification.channelId ?? data.channelId`;
    - the on-device identifier is `data.tag ?? messageId` (a same-tag push replaces the shown one).
  - **Android, tray tap from background or killed:**
    - `NotificationSerializer.toResponseBundleFromExtras`: "If the body is a JSON object string, the notification was sent by the Expo notification service": it becomes `dataString` and then `content.data`;
    - otherwise the raw extras become `data`;
    - so **`data.body` must be `JSON.stringify(MemberPushData)`**, and `data.message` carries the text.
  - **Android, background data-only messages with a title** are still presented, but the code calls that path legacy ("can not be triggered by expo push service, only when using FCM directly… we used to document this"). So send **notification messages** (a `notification` block plus the `data` above) for visible pushes, as Expo does.
    - The plugin already writes `com.google.firebase.messaging.default_notification_icon`, `_color` and the default channel `orders` into the manifest, so tray notifications look the same.

### 2.5 Expo Push (Expo docs)

- **Free:** "There is no cost associated with sending notifications through Expo push notification service." The limit is 600 notifications per second per project, 100 messages per request and 1,000 receipt ids per request. Receipts are cleared after 24 hours.
- **No SLA:** "The Expo push notification service does not have an SLA." Delivery is "best effort"; Expo stores contents "only in memory and in message queues".
- **Fields it maps for us:**
  - `priority` (default → normal on Android and high on iOS);
  - `ttl` / `expiration`;
  - `collapseId` → FCM `collapse_key` and `apns-collapse-id`;
  - `tag` → Android replacement;
  - `channelId`, `contentAvailable`, `interruptionLevel`, `threadId`, `badge`.
- **It also absorbs:**
  - per-token sandbox/production;
  - the APNs JWT and FCM OAuth lifetimes;
  - the 410/UNREGISTERED mapping into `DeviceNotRegistered`;
  - provider API churn: FCM legacy → v1 in 2024, and next FIDs.
- **Exit:** "You can use any push notification service for Expo projects… use `getDevicePushTokenAsync`". There's no export of the Expo-token → device-token mapping (none found; every migration guide re-collects native tokens from the apps).

## 3. What Expo does that we'd do ourselves (Q3)

| Concern | Expo today | Direct (our Worker) |
|---|---|---|
| Invalid tokens | `DeviceNotRegistered` in tickets, or receipts 15 min later (ours are lost if the room is evicted) | **Synchronous** in the send response: APNs `410` (`Unregistered`/`ExpiredToken`, plus `timestamp`), `400 BadDeviceToken`/`DeviceTokenNotForTopic`; FCM `404 UNREGISTERED`, `403 SENDER_ID_MISMATCH`, `400 INVALID_ARGUMENT` on the token. No receipts step at all: simpler than today |
| Batching, rate limits | 100 per request, 600/s per project | One HTTP request per device on both. Concurrency at most 6 (Workers limit). Our fan-out is tens of devices per event: negligible |
| Sandbox or production | Expo decides from `development` posted at registration | We store `apnsEnvironment` with the token; on `BadDeviceToken`, retry once on the other host and fix the row |
| Collapse | `collapseId`, `tag` | `apns-collapse-id` (≤ 64 bytes) and FCM `data.tag` / `android.notification.tag` plus `android.collapse_key` |
| Priority | `high` / `normal` | APNs 10 / 5 (5 is mandatory for background); FCM `HIGH` / `NORMAL` |
| Android channels | `channelId` | `android.notification.channel_id: 'orders'` and `data.channelId: 'orders'` (the app creates the channel; the manifest default is also `orders`) |
| Auth tokens | Expo's | APNs JWT reused for 20–60 min (persisted so isolates don't re-mint); Google access token cached for about 55 min |
| Token rotation | Expo re-maps silently | `addPushTokenListener` plus re-register at each launch |
| Provider churn | Expo | Us (FCM `token` → `fid` someday; Apple's environment-specific keys) |
| Security | Without Enhanced Security, an Expo token alone lets anyone push | Only holders of our `.p8` and service account can push |

## 4. Options

| Option | What | App change | Verdict |
|---|---|---|---|
| **A. Keep Expo Push** | As is | None | Fine through 27 Dec. Mild lock-in (§9) |
| **B. Keep Expo, also collect native tokens** (the hedge) | App registers both; API stores both; Expo still sends | JS only (EAS Update) | Makes leaving a server-only switch. Low risk if the native part can never break the Expo part |
| **C. Direct APNs + FCM from the Worker, Expo as standby** | B plus our senders, one var to choose | Same as B | **Recommended target**, in January |
| D. FCM for both platforms | Firebase iOS SDK in the app, FCM sends to iOS through our APNs key | Native: new TestFlight and Play builds, `GoogleService-Info.plist`, swizzling or `apnsToken` mapping | No: native work for nothing, since the Worker reaches APNs itself |
| E. FCM with server-side APNs token import | Instance ID `batchImport` | None | **Dead**: deprecated, fails after 29 Sep 2027, no new users after 1 Jan 2027 |
| F. Another relay (Amazon SNS, OneSignal, Pusher Beams, Knock or Novu over our creds) | Swap one vendor for another | SNS: none (it takes native tokens); OneSignal and Beams: their SDKs (native) | No: same dependency, more setup. SNS is only a fallback if Workers lose HTTP/2 |
| G. Our own HTTP/2 relay (Cloudflare Containers, Gorush or a VPS) | APNs through a sidecar | None | Only if Workers' fetch stops speaking h2 |

## 5. Recommendation

1. **Before 22 Dec: don't touch the sender.** Expo Push works and is free. A failure on the night degrades to "no banner": the member app's live socket still updates every open screen, which is how push.ts frames pushes ("pushes are a bonus"). Switching now means new code on the hot path plus a real-device test matrix (TestFlight iPhone, dev-signed iPhone, Android Play) during borrowed-device weeks, for no user-visible gain.
   - Cheap hardening that is in scope now, if wanted: turn on Expo's Enhanced Security (`EXPO_ACCESS_TOKEN`, secrets.md; set the secret, deploy, then flip the switch).
   - At the rehearsal, check that a ready order produces a banner on one iPhone and one Android.
2. **Optional before 22 Dec: the hedge (B),** only if the lead wants "not trapped" settled before the event. It's JS plus a contract field plus a D1 table, with no behaviour change. It rides in the builds members install for the rehearsal anyway. Native registration must be isolated: its own `try/catch`, after the Expo call has succeeded.
   - Otherwise, do it in January. Phones will take it as an OTA update when they next open the app.
3. **January (after 27 Dec): C,** direct with Expo as hot standby, per §7.
   - Then decide on dropping Expo after one quiet event, or simply keep both tokens forever: collecting the Expo token costs one request per launch and keeps the escape hatch the other way.

## 6. Design for our Worker (C)

**Contract** (`PushTokenInput`, backwards-compatible; quina gets the shape before the deploy and the openapi diff after):

```ts
z.object({
  token: ExpoPushToken.exactOptional(),          // today's field; optional once apps send `device`
  platform: DevicePlatform,
  device: z.object({
    provider: z.enum(['apns', 'fcm']),
    token: z.string().min(32).max(4096),          // APNs: /^[0-9a-f]{64,200}$/; FCM: opaque
    appId: z.string().regex(/^[A-Za-z][\w.]*$/u), // bundle id / package: the APNs topic
    apnsEnvironment: z.enum(['production', 'development']).exactOptional(),
  }).exactOptional(),
}).refine((b) => b.token !== undefined || b.device !== undefined)
```

**D1** (new migration; `expo_push_tokens` untouched):

```sql
CREATE TABLE device_push_tokens (
  device_id TEXT PRIMARY KEY REFERENCES devices (id),
  provider TEXT NOT NULL CHECK (provider IN ('apns', 'fcm')),
  token TEXT NOT NULL UNIQUE,
  app_id TEXT NOT NULL,
  apns_environment TEXT CHECK (apns_environment IN ('production', 'development')),
  member_id TEXT REFERENCES members (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) WITHOUT ROWID;
```

`recipients.ts` returns, per device, its Expo token and/or native row. `deleteTokens` gains a native variant. For a 410, delete only if `updated_at` is older than APNs's `timestamp`, because the app may have re-registered the same token.

**Env** (`env.ts`, zod; all optional, so environments without them keep Expo):
- `PUSH_SENDER`: a var, `expo` (default) or `direct`. With `direct`, a device with a native row goes direct and a device with only an Expo token goes to Expo. Flipping back to `expo` is the kill switch.
- `APNS_TEAM_ID` (10 chars, not secret), `APNS_KEY_ID` and `APNS_PRIVATE_KEY` (a PKCS#8 PEM, secret).
- Optional `APNS_SANDBOX_KEY_ID` and `APNS_SANDBOX_PRIVATE_KEY`, for the environment-specific keys of the future organization team. If both teams' apps coexist (`….personal` on QWUV9H4A3G and the organization's), make it a list of `{teamId, keyId, privateKey, environments, topics}` and pick by `app_id`.
- `FCM_SERVICE_ACCOUNT`: the JSON key as one secret, parsed with zod (`project_id`, `client_email`, `private_key`, `token_uri`).

**`integrations/push/apns.ts`:**
- `providerToken()`: `new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid }).setIssuer(teamId).setIssuedAt(iat).sign(await importPKCS8(pem, 'ES256'))`.
  - Reuse it while it's under 50 minutes old.
  - Persist `{jwt, iat}` in the room's storage, so a re-woken isolate reuses it instead of minting a new one (avoids `TooManyProviderTokenUpdates`).
  - On `403 ExpiredProviderToken` or `InvalidProviderToken`, mint once and retry once.
- `send(push, row)`: `POST https://{api|api.sandbox}.push.apple.com/3/device/{token}`.
  - Headers:
    - `authorization: bearer <jwt>`;
    - `apns-topic: row.app_id`;
    - `apns-push-type: alert|background`;
    - `apns-priority: 10|5`;
    - `apns-expiration: now+600`;
    - `apns-collapse-id`, optionally, for example `order:<id>`.
  - Body, visible: `{"aps":{"alert":{"title","body"},"sound":"default"},"body":<MemberPushData>}`.
  - Body, silent: `{"aps":{"content-available":1},"body":<MemberPushData>}`.
  - Timeout 10 s.
- **Outcomes:**
  - `200`: sent.
  - `410`: gone (with the timestamp check above).
  - `400 BadDeviceToken`: retry once on the other host; if that succeeds, update `apns_environment`; otherwise gone.
  - `DeviceTokenNotForTopic` / `BadTopic`: gone.
  - `429` / `5xx`: log and drop. Pushes are about now (STALE_MS = 2 min), so no 15-minute retries.

**`integrations/push/fcm.ts`:**
- `accessToken()`: an RS256 assertion via `jose` (`importPKCS8(sa.private_key, 'RS256')`), `POST token_uri` as a form. Cache until `expires_in − 300 s`, in memory and in room storage.
- `send(push, row)`: `POST https://fcm.googleapis.com/v1/projects/{project_id}/messages:send`.
  - Visible:

    ```json
    {"message":{"token":"…",
      "notification":{"title":"…","body":"…"},
      "data":{"title":"…","message":"…","body":"{\"kind\":\"order.ready\",…}","channelId":"orders","tag":"order:<id>"},
      "android":{"priority":"HIGH","ttl":"600s","collapse_key":"order:<id>",
        "notification":{"channel_id":"orders","sound":"default","tag":"order:<id>"}}}}
    ```

  - Silent: `data` only (`body`, `channelId`), with `android.priority: NORMAL` and the same TTL.
  - All `data` values are strings, which FCM requires.
- **Outcomes:**
  - `404 UNREGISTERED`, `403 SENDER_ID_MISMATCH`, or `400` whose details point at `message.token`: gone.
  - `401`: refresh the token once.
  - `429` / `5xx`: log and drop.

**`outbox.ts`:**
- `sendMemberPushes` builds one neutral `{title?, body?, data, silent, ttl, collapseId?}` per job.
- It sends per device through the chosen sender, with a concurrency of 6 or less, using a small pool shared by APNs and FCM.
- Expo receipts are kept only for messages that went through Expo.

**Tests** (Workers pool with `fetchMock`):
- JWT claims and headers, verified with `jose` against a test key pair;
- JWT reuse across calls and re-mint after 50 minutes;
- environment fallback on `BadDeviceToken`;
- every outcome mapping;
- the payload shapes, asserted against the expo-notifications rules in §2.4.

**App** (`push.ts`):
- after `setPushToken` with the Expo token, in its own `try/catch`:
  - `getDevicePushTokenAsync()`;
  - `Application.applicationId`;
  - on iOS, the environment (`'development'` → development, anything else → production);
  - `setPushToken({ body: { token, platform, device } })`;
- `addPushTokenListener` re-registers.
- `pushAvailable()` stops requiring an EAS project id once Expo is gone.
- When Expo is dropped, also call `Notifications.setAutoServerRegistrationEnabledAsync(false)`, so the library stops posting rotated tokens to `exp.host`.

**Ops:**
- secrets.md entries;
- mobile.md › 8 and 9 rewritten;
- runbook: "push down?" → `PUSH_SENDER=expo`;
- `wrangler dev` note: APNs unreachable locally, test on staging.

## 7. Migration steps (Q4)

1. **Staging smoke test from the DO alarm** (deciding check): a staging-only debug path, or a temporary log in `runPush`, POSTs to both APNs hosts without auth. Expect `403 MissingProviderToken` with `apns-id`. If it fails, stop and use G or SNS.
2. **Hedge (B):** the contract field, the D1 migration, `setPushToken` storing both, and the app change. Release: staging, preview EAS Update, check that rows appear in staging D1 from a TestFlight prova iPhone (production env), an Android preview build and, if available, a dev-signed iPhone (development env). Then production API, member web, and the production update with the next builds.
3. **Senders (C)** with tests. Secrets on staging (§8). Set `PUSH_SENDER=direct` on staging.
4. **Device checklist on staging**, per platform and build type:
   - a banner in the foreground;
   - a tray notification in the background and when killed;
   - a tap routes to Per portar or Bar (`pushDestination`);
   - a silent `order.taken` arrives (Android; iOS foreground only);
   - same-order pushes collapse;
   - after an uninstall, the next push yields 410/UNREGISTERED and the row is deleted.
5. **Production:** secrets, then `PUSH_SENDER=direct` (a var change and a deploy, outside an open event per the deploy guard). Watch the logs at the first real event. Devices without native rows still go through Expo.
6. **Drop Expo** (optional; or keep collecting both forever as a standby):
   - the app stops calling `getExpoPushTokenAsync`;
   - the API's Expo path and `expo_push_tokens` go after a grace period;
   - the APNs and FCM credentials on EAS can be deleted.
   - EAS Build and EAS Update remain Expo cloud dependencies; they're out of scope here.
- **Timing:**
  - Steps 1–6: January.
  - Step 2 alone is the only part that would be safe before 22 Dec, and only as a deliberate choice.
  - Nothing past step 2 before 27 Dec.

## 8. Credentials and console work (Q5)

- **APNs:**
  - Reuse key `VDYG8U4D2F` (Sandbox & Production, team QWUV9H4A3G). Its `.p8` is already in `.secrets/`. Token auth isn't exclusive, so Expo and we can use the same key at once.
  - The user sets `APNS_PRIVATE_KEY` per Worker with `! cat .secrets/apns-AuthKey_VDYG8U4D2F.p8 | npx wrangler secret put APNS_PRIVATE_KEY --env <staging|production> --cwd apps/api`. `APNS_KEY_ID` and `APNS_TEAM_ID` go as vars or secrets; neither is secret, and both are already in mobile.md.
  - **No Apple console work now.**
  - For the organization account later: Certificates, Identifiers & Profiles › Keys › + › Apple Push Notifications service, probably one key per environment (Apple's new default), download the `.p8` once, and set the secrets.
- **FCM:**
  - In Google Cloud project `comandes-play`, create a separate service account (for example `comandes-api-fcm`) with only **Firebase Cloud Messaging API Admin**, and create its JSON key (the same `gcloud iam service-accounts keys create …` as mobile.md › 8).
  - The user sets `FCM_SERVICE_ACCOUNT` per Worker from the file.
  - Separate from `expo-fcm` so either can be revoked alone.
  - **No Firebase console work** beyond that: the Android apps and `google-services.json` exist already.
- **Expo:** nothing until we drop it. Then optionally remove the push credentials in `eas credentials`.

## 9. Effort and risk (Q6), and how hard leaving later is

| | Keep Expo (A) | Hedge (B) | Direct with standby (C) |
|---|---|---|---|
| Effort | 0 | About half a day: app ~40 lines, contract, migration, upsert, tests | About 2 days on top of B: two senders ~300 lines, tests ~300, env, docs; plus a 1–2 hour device session |
| Risk before 22/27 Dec | Expo outage with no SLA, mitigated by the live socket. Enhanced Security is off | Low, if native registration is isolated from the Expo path | Real: new hot-path code, an undocumented Cloudflare HTTP/2 behaviour (verified for `fetch`, not yet for the DO alarm), JWT reuse, environment routing, and a device matrix needing a borrowed iPhone. **Not before the event** |
| Cost | Free | Free | Free (APNs, FCM and Workers subrequests). Containers only if Workers lose h2 |
| Ongoing upkeep | Expo absorbs provider churn | Same | Ours: FCM `fid`, Apple key changes, Google key rotation |

**How hard leaving later is:**
- **Without B:** one JS-only update that makes the app send native tokens (it reaches phones by EAS Update or the next builds), then C. Expo tokens can't be exported, so devices that never update keep needing Expo until they do. That's an inconvenience, not a trap: the app already uses expo-notifications, the *client* library, either way, and the Expo-specific server code is one 150-line file plus a table.
- **With B:** a server-only switch at any time, in either direction.

## 10. Side findings

- **iOS silent pushes can't work today.** `order.taken` is sent as a background push to "clear the notice", but the app has `enableBackgroundRemoteNotifications: false`, so iOS has no *remote-notification* mode and can't wake the app for it. Apple also caps background pushes at "two or three per hour". The reliable way to update a shown "ready" notice is a visible push with the same `apns-collapse-id`, or Expo's `collapseId`/`tag`, which **works with Expo too**.
- **The Tap to Pay development-signed iPhone uses sandbox APNs.** mobile.md › 5d says Expo's remote pushes don't reach it. Expo's client posts `development: true` for that build, so Expo should route it to the sandbox. Worth one test on that phone before treating it as a reason to migrate. A direct sender would route it explicitly by the stored `apnsEnvironment`.
- **Expo's Enhanced Security is off,** so a leaked Expo token is enough to push to a member. Turning it on is independent of this migration and cheap (secrets.md › `EXPO_ACCESS_TOKEN`).
- **Workers libraries:**
  - `@fivesheepco/cloudflare-apns2` 13.0.0 (last published Jan 2025, stale);
  - `fcm-cloudflare-workers` 2.0.3 (Oct 2026, Apache-2.0);
  - `jose` 6.2.19 (Nov 2026; the API pins 6.2.18).
  - Recommendation: no new dependency. Write both senders on `jose`, as `web-push.ts` does for VAPID.

## Sources

**Apple:**
- Sending notification requests to APNs: https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns
- Establishing a token-based connection to APNs: https://developer.apple.com/documentation/usernotifications/establishing-a-token-based-connection-to-apns
- Handling notification responses from APNs: https://developer.apple.com/documentation/usernotifications/handling-notification-responses-from-apns
- Pushing background updates: https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app
- aps-environment: https://developer.apple.com/documentation/bundleresources/entitlements/aps-environment

**Firebase and Google:**
- HTTP v1 send: https://firebase.google.com/docs/cloud-messaging/send/v1-api
- Message resource (`token` deprecated, `fid`, `android_v2`): https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages
- Error codes: https://firebase.google.com/docs/reference/fcm/rest/v1/ErrorCode
- Admin SDK send (token deprecated, FID recommended): https://firebase.google.com/docs/cloud-messaging/send/admin-sdk
- Android release notes (firebase-messaging 25.1.0, 16 Jun 2026): https://firebase.google.com/support/release-notes/android
- FAQ, server APIs deprecated Sep 2026 (`batchImport` until 29 Sep 2027): https://firebase.google.com/docs/cloud-messaging/troubleshooting
- Instance ID server reference: https://developers.google.com/instance-id/reference/server
- iOS client (APNs token mapping, FID): https://firebase.google.com/docs/cloud-messaging/ios/client
- Service-account OAuth: https://developers.google.com/identity/protocols/oauth2/service-account
- Legacy and batch shutdown: https://firebase.google.com/docs/cloud-messaging/migrate-v1

**Expo:**
- Send with FCM and APNs: https://docs.expo.dev/push-notifications/sending-notifications-custom/
- Sending notifications (limits, fields, no SLA): https://docs.expo.dev/push-notifications/sending-notifications/
- FAQ (free, switching away): https://docs.expo.dev/push-notifications/faq/
- What you need to know: https://docs.expo.dev/push-notifications/what-you-need-to-know/
- Source read locally, with the same versions as the app:
  - `node_modules/expo-notifications/src/getExpoPushTokenAsync.ts`;
  - `src/DevicePushTokenAutoRegistration.fx.ts`;
  - `ios/ExpoNotifications/Notifications/NotificationRecords.swift`;
  - `android/…/RemoteNotificationContent.kt`, `NotificationData.kt`, `FirebaseMessagingDelegate.kt`, `ExpoHandlingDelegate.kt`, `NotificationSerializer.java`;
  - `node_modules/expo-application/ios/ExpoApplication/EXProvisioningProfile.m`;
  - `plugin/build/withNotificationsIOS.js` and `withNotificationsAndroid.js`.

**Cloudflare:**
- workerd#4841 (kentonv on the production HTTP/2 upgrade; the 1 Dec 2026 report): https://github.com/cloudflare/workerd/issues/4841
- workerd#6455 ("our production environment supports speaking HTTP/2 to origin servers"): https://github.com/cloudflare/workerd/issues/6455
- workerd#5266 (local HTTP/2): https://github.com/cloudflare/workerd/issues/5266
- workerd#8287 (no ALPN in `connect()`): https://github.com/cloudflare/workerd/issues/8287
- Limits: https://developers.cloudflare.com/workers/platform/limits/
- Protocols: https://developers.cloudflare.com/workers/reference/protocols/
- Web Crypto: https://developers.cloudflare.com/workers/runtime-apis/web-crypto/
- Containers GA: https://developers.cloudflare.com/changelog/post/2026-04-13-containers-sandbox-ga/
- The probe (5 Dec 2026): its Worker is below, with a Durable Object binding `PROBE` (class `Probe`) in its wrangler config. `/probe` runs it from a Worker; `/do/arm` then `/do/result` from a Durable Object alarm, which needs a real deploy (`wrangler dev --remote` no longer runs Durable Objects).

**Other:**
- Amazon SNS with FCM v1 and APNs tokens: https://docs.aws.amazon.com/sns/latest/dg/sns-fcm-authentication-methods.html
- `@fivesheepco/cloudflare-apns2`: https://github.com/FiveSheepCo/cloudflare-apns2
- `fcm-cloudflare-workers`: https://github.com/celestifyhq/fcm-cloudflare-workers

## Appendix: the probe Worker

```js
// Throwaway probe: does Workers fetch() reach APNs over HTTP/2? APNs answers HTTP/2 only;
// over HTTP/1.1 it sends raw frames + GOAWAY. No key, no real token: a 403 MissingProviderToken
// (or 405 for GET /) with an apns-id header can only come from APNs over HTTP/2.
import { DurableObject } from 'cloudflare:workers';

const TARGETS = [
  { name: 'prod POST /3/device/00', url: 'https://api.push.apple.com/3/device/00', init: { method: 'POST', body: '{}' } },
  { name: 'sandbox POST /3/device/00', url: 'https://api.sandbox.push.apple.com/3/device/00', init: { method: 'POST', body: '{}' } },
  { name: 'prod GET / (as in workerd#4841 Dec 1)', url: 'https://api.push.apple.com/', init: { method: 'GET' } },
  { name: 'prod POST with bogus bearer', url: 'https://api.push.apple.com/3/device/00', init: { method: 'POST', body: '{}', headers: { authorization: 'bearer eyJhbGciOiJFUzI1NiIsImtpZCI6IkFCQzEyMyJ9.eyJpc3MiOiJYWVoiLCJpYXQiOjB9.c2ln', 'apns-topic': 'org.example.app' } } },
  { name: 'fcm POST no auth', url: 'https://fcm.googleapis.com/v1/projects/x/messages:send', init: { method: 'POST', body: '{}' } },
];

async function probe() {
  const out = [];
  for (const t of TARGETS) {
    const started = Date.now();
    try {
      const r = await fetch(t.url, { ...t.init, signal: AbortSignal.timeout(10000) });
      const body = (await r.text()).slice(0, 120);
      out.push({ target: t.name, status: r.status, apnsId: r.headers.get('apns-id'), body, ms: Date.now() - started });
    } catch (e) {
      out.push({ target: t.name, error: String(e), ms: Date.now() - started });
    }
  }
  return out;
}

export class Probe extends DurableObject {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/do/arm') {
      await this.ctx.storage.delete('result');
      await this.ctx.storage.setAlarm(Date.now() + 1000);
      return Response.json({ armed: true });
    }
    if (path === '/do/result') return Response.json((await this.ctx.storage.get('result')) ?? { pending: true });
    return Response.json({ context: 'durable object fetch', results: await probe() });
  }
  async alarm() {
    await this.ctx.storage.put('result', { context: 'durable object alarm', results: await probe() });
  }
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/do')) return env.PROBE.get(env.PROBE.idFromName('probe')).fetch(request);
    if (path === '/probe') return Response.json({ context: 'worker fetch', colo: request.cf?.colo, results: await probe() });
    return new Response('apns probe');
  },
};
```
