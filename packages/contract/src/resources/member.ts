import { z } from 'zod';

import {
  ACTIONS,
  DEVICE_KINDS,
  DEVICE_PLATFORMS,
  IDENTIFICATIONS,
  INVITATION_STATUSES,
  MEMBER_KINDS,
  MEMBER_STATUSES,
} from '@comandes/domain';

import {
  AccessToken,
  ApprovalToken,
  AuditEntryId,
  DeviceId,
  EventId,
  InvitationId,
  MemberId,
  RefreshToken,
  StationId,
  StreamTicket,
  text,
  Timestamp,
  Url,
} from '../primitives.ts';
import { component } from '../registry.ts';
import { EventStatus, Slug } from './event.ts';

export const DevicePlatform = component('DevicePlatform', z.enum(DEVICE_PLATFORMS));
export const DeviceKind = component('DeviceKind', z.enum(DEVICE_KINDS), {
  description: '`personal`: a member’s own phone. `shared`: used by several members in turn, such as the bar’s tablet.',
});
export const Identification = component('Identification', z.enum(IDENTIFICATIONS), {
  description:
    'How the member behind an action was identified: `session` (their own device), `selected` (picked on a shared ' +
    'device, not verified) or `pin`.',
});
export const MemberKind = component('MemberKind', z.enum(MEMBER_KINDS), {
  description:
    '`barrakudes`: an @barrakudesbegur.org account. `external`: invited for the events the invitation names.',
});
export const MemberStatus = component('MemberStatus', z.enum(MEMBER_STATUSES));

/** Every permission action, for approvals and the audit log. */
export const Action = component('Action', z.enum(ACTIONS), {
  description: 'A permission action, as `approvalRequired` names it.',
});

// Sign-in ----------------------------------------------------------------------------------------------------------

export const AuthConfig = component(
  'AuthConfig',
  z.object({
    issuer: Url.meta({
      description: 'The Cloudflare Access OIDC issuer: discovery is at `/.well-known/openid-configuration`.',
    }),
    clientId: z.string(),
    reviewSignIn: z.boolean().meta({
      description:
        'Whether `POST /auth/review-session` is on: the app stores’ reviewer sign-in (ADR 0009). Offer it only then.',
    }),
  }),
  { description: 'What the member app needs to sign in through Cloudflare Access (OIDC with PKCE).' },
);

export const DeviceInput = component(
  'DeviceInput',
  z.object({
    platform: DevicePlatform,
    name: text(60).exactOptional().meta({ description: 'E.g. «iPhone de la Laia».' }),
    appVersion: text(40).exactOptional(),
  }),
  { strategy: 'input' },
);

export const SessionCreateInput = component(
  'SessionCreateInput',
  z.object({
    code: z.string().min(1).max(2048).meta({ description: 'The authorization code Access returned.' }),
    codeVerifier: z.string().min(43).max(128).meta({ description: 'The PKCE verifier the code was asked with.' }),
    redirectUri: z.url({ protocol: /^(https?|comandes)$/u }).meta({
      description:
        'The redirect URI the authorization request used: `comandes://auth` in the native app, `<origin>/auth` on the web.',
    }),
    nonce: z.string().min(1).max(256).exactOptional().meta({ description: 'The OIDC nonce, if the request sent one.' }),
    device: DeviceInput,
  }),
  { strategy: 'input' },
);

export const ReviewSessionInput = component(
  'ReviewSessionInput',
  z.object({
    username: z.string().trim().min(1).max(254).meta({ description: 'The review account’s email address.' }),
    password: z.string().min(1).max(256),
    device: DeviceInput,
  }),
  { strategy: 'input' },
);

export const RefreshInput = component(
  'RefreshInput',
  z.object({ refreshToken: RefreshToken.exactOptional().meta({ description: 'Left out with the cookie transport.' }) }),
  { strategy: 'input' },
);

/** A member's photo, from their last Google sign-in. */
const AvatarUrl = z.url({ protocol: /^https$/u }).meta({
  description:
    'The member’s Google profile photo (https, a Google photo host), from their last Google sign-in. Left out for ' +
    'members who sign in with an email code.',
});

export const MemberProfile = component(
  'MemberProfile',
  z.object({
    id: MemberId,
    email: z.email(),
    name: z.string(),
    shortName: z.string().meta({ description: 'The name shown on a shared device’s name picker.' }),
    kind: MemberKind,
    admin: z.boolean(),
    status: MemberStatus,
    hasPin: z.boolean(),
    pinLocked: z.boolean().meta({ description: 'After five wrong PINs, until they sign in again on their own phone.' }),
    avatarUrl: AvatarUrl.exactOptional(),
  }),
  { description: 'A member, as they see themselves.' },
);

export const SessionDevice = component(
  'SessionDevice',
  z.object({
    id: DeviceId,
    kind: DeviceKind,
    eventId: EventId.exactOptional().meta({ description: 'A shared device’s event.' }),
    stationId: StationId.exactOptional().meta({ description: 'A shared device’s station.' }),
  }),
  { description: 'The device a session is bound to.' },
);

const sessionTimes = {
  accessExpiresAt: Timestamp,
  refreshExpiresAt: Timestamp.meta({ description: 'About 30 days, renewed whenever the app is used.' }),
  member: MemberProfile,
  device: SessionDevice,
};

export const Session = component(
  'Session',
  z.discriminatedUnion('transport', [
    z.object({
      transport: z.literal('bearer'),
      accessToken: AccessToken,
      refreshToken: RefreshToken.meta({
        description: 'Keep it in secure storage and send it to `POST /auth/refresh`. It rotates on every use.',
      }),
      ...sessionTimes,
    }),
    z.object({ transport: z.literal('cookie'), ...sessionTimes }),
  ]),
  {
    description:
      'A member session, bound to one device. `bearer` (native apps, shared devices): the tokens are in the body. ' +
      '`cookie` (the web build): they’re httpOnly cookies, and the body has none.',
  },
);

export const MeEvent = component(
  'MeEvent',
  z.object({
    id: EventId,
    slug: Slug,
    name: z.string(),
    status: EventStatus,
    startsAt: Timestamp.exactOptional(),
    manager: z.boolean(),
  }),
  { description: 'An event this member can work at.' },
);

export const Me = component(
  'Me',
  z.object({
    member: MemberProfile,
    device: SessionDevice,
    events: z.array(MeEvent).meta({ description: 'The events I can work at, open ones first.' }),
  }),
  { description: 'The signed-in member, this device, and the events they can work at.' },
);

export const PinInput = component(
  'PinInput',
  z.object({
    pin: z
      .string()
      .regex(/^\d{4}$/u)
      .meta({ description: '4 digits, not trivial (0000, 1234…).' }),
  }),
  { strategy: 'input' },
);

export const DevicePushToken = component(
  'DevicePushToken',
  z.object({
    provider: z
      .enum(['apns', 'fcm'])
      .meta({ description: '`apns`: Apple’s push service. `fcm`: Firebase Cloud Messaging.' }),
    token: z
      .string()
      .min(32)
      .max(4096)
      .meta({ description: 'The token the phone’s own push service gave it. APNs: hex. FCM: opaque.' }),
    appId: z
      .string()
      .regex(/^[A-Za-z][\w.]*$/u)
      .max(255)
      .meta({
        description: 'The app’s bundle id or package name: the APNs topic.',
        examples: ['org.barrakudesbegur.comandes'],
      }),
    apnsEnvironment: z.enum(['production', 'development']).exactOptional().meta({
      description: 'APNs only: `development` for development-signed builds, which push through Apple’s sandbox.',
    }),
  }),
  {
    strategy: 'input',
    description: 'This device’s own push token: the API pushes to it straight through Apple or Google (ADR 0016).',
  },
);

export const PushTokenInput = component(
  'PushTokenInput',
  z.object({
    platform: DevicePlatform,
    device: DevicePushToken,
  }),
  { strategy: 'input', description: 'This device’s own push token, from APNs or FCM.' },
);

export const PUSH_TEST_OUTCOMES = ['sent', 'noToken', 'notConfigured', 'tokenGone', 'failed'] as const;

export const PushTestResult = component(
  'PushTestResult',
  z.object({
    outcome: z.enum(PUSH_TEST_OUTCOMES).meta({
      description:
        '`sent`: Apple or Google took it, so it shows within seconds (if the phone allows notifications). ' +
        '`noToken`: this device has no push token: register one with `PUT /me/push-token`. `notConfigured`: this ' +
        'API has no credentials for the token’s provider. `tokenGone`: the provider called the token dead, and it ' +
        'was deleted: register again. `failed`: the provider refused it for another reason, or couldn’t be reached.',
    }),
    provider: z
      .enum(['apns', 'fcm'])
      .exactOptional()
      .meta({ description: 'The provider of this device’s token. Absent with `noToken`.' }),
  }),
  { description: 'What came of a test push to this device.' },
);

export const ActivityEntry = component(
  'ActivityEntry',
  z.object({
    id: AuditEntryId,
    at: Timestamp,
    eventId: EventId.exactOptional(),
    action: z.string().meta({ description: 'E.g. `order.handOver`, `payment.take`.' }),
    target: z.object({ kind: z.string(), id: z.string() }).exactOptional(),
    summary: z.string().meta({ description: 'A short description, in Catalan.' }),
    deviceId: DeviceId.exactOptional(),
    deviceName: z.string().exactOptional(),
    identification: Identification,
  }),
  { description: 'Something done in my name on a shared device («Fet al teu nom»).' },
);

// Streams, approvals, devices ---------------------------------------------------------------------------------------

export const StreamTicketInput = component(
  'StreamTicketInput',
  z.object({
    eventId: EventId,
    stream: z.enum(['event', 'customerOrders', 'live']).meta({
      description:
        '`event`: the public stream. `customerOrders`: a customer’s own stream (customer token), or one order’s (pay ' +
        'token). `live`: the member WebSocket.',
    }),
  }),
  { strategy: 'input' },
);

export const StreamTicketIssued = component(
  'StreamTicketIssued',
  z.object({ ticket: StreamTicket, expiresAt: Timestamp }),
  {
    description:
      'Open the stream with `?ticket=` within 60 s. It can be used again until then (so `EventSource`’s own ' +
      'reconnects work), and only for that subject, event and stream.',
  },
);

export const ApprovalInput = component(
  'ApprovalInput',
  z.object({
    memberId: MemberId.meta({ description: 'The manager approving: whose PIN this is.' }),
    pin: z.string().regex(/^\d{4}$/u),
    action: Action,
    eventId: EventId.exactOptional(),
    targetId: z.string().min(1).max(64).exactOptional().meta({
      description: 'What it’s for (an order id, a menu entry id…). The approval then works only for it.',
    }),
  }),
  { strategy: 'input' },
);

export const ApprovalIssued = component(
  'ApprovalIssued',
  z.object({ approval: ApprovalToken, approverId: MemberId, action: Action, expiresAt: Timestamp }),
  { description: 'Send `approval` as `Comandes-Approval` with the action, before `expiresAt`. One use.' },
);

export const Device = component(
  'Device',
  z.object({
    id: DeviceId,
    kind: DeviceKind,
    platform: DevicePlatform,
    name: z.string().exactOptional(),
    memberId: MemberId.exactOptional().meta({ description: 'A personal device’s member.' }),
    eventId: EventId.exactOptional().meta({ description: 'A shared device’s event.' }),
    stationId: StationId.exactOptional().meta({ description: 'A shared device’s station.' }),
    createdAt: Timestamp,
    lastSeenAt: Timestamp.exactOptional(),
    expiresAt: Timestamp.exactOptional().meta({ description: 'A shared device expires when its event closes.' }),
    revokedAt: Timestamp.exactOptional(),
  }),
);

export const SharedDeviceInput = component(
  'SharedDeviceInput',
  z.object({ stationId: StationId, name: text(60).meta({ description: 'E.g. «Tauleta barra».' }) }),
  { strategy: 'input' },
);

export const SharedDeviceEnrolled = component('SharedDeviceEnrolled', z.object({ device: Device, session: Session }), {
  description:
    'The calling device is now a shared device for that station. From now on it uses `session` (the enrolling ' +
    'manager’s own session on it ends), and sends `Comandes-Acting-Member` with each action.',
});

// Members and invitations ---------------------------------------------------------------------------------------------

export const Member = component(
  'Member',
  z.object({
    id: MemberId,
    email: z.email(),
    name: z.string(),
    shortName: z.string(),
    kind: MemberKind,
    admin: z.boolean(),
    status: MemberStatus,
    hasPin: z.boolean(),
    pinLocked: z.boolean(),
    createdAt: Timestamp,
    lastSeenAt: Timestamp.exactOptional(),
    avatarUrl: AvatarUrl.exactOptional(),
  }),
);

export const MemberPatch = component(
  'MemberPatch',
  z.object({
    name: text(80).exactOptional(),
    shortName: text(16).exactOptional(),
    admin: z.boolean().exactOptional(),
    status: MemberStatus.exactOptional().meta({ description: '`disabled` ends their sessions at once.' }),
  }),
  { strategy: 'input' },
);

export const MemberInput = component(
  'MemberInput',
  z.object({
    email: z
      .email()
      .meta({ description: 'An @barrakudesbegur.org address. External members come through invitations.' }),
    name: text(80),
    shortName: text(16),
    admin: z.boolean().exactOptional(),
  }),
  { strategy: 'input' },
);

export const RosterMember = component(
  'RosterMember',
  z.object({
    id: MemberId,
    shortName: z.string(),
    name: z.string(),
    manager: z.boolean(),
    hasPin: z.boolean(),
    avatarUrl: AvatarUrl.exactOptional(),
  }),
  { description: 'A member who can work at the event, for a shared device’s name picker.' },
);

export const KnownMember = component(
  'KnownMember',
  z.object({
    id: MemberId,
    email: z.email(),
    name: z.string(),
    shortName: z.string(),
    kind: MemberKind,
    admin: z.boolean(),
    canWork: z.boolean().meta({
      description:
        'Whether they can already work at this event: a Barrakudes account, an admin, permanent access, or an ' +
        'accepted invitation that names it. An external member who can’t is added with an invitation.',
    }),
    manager: z.boolean().meta({ description: 'Named a manager of this event (admins are left out unless named).' }),
    lastSeenAt: Timestamp.exactOptional().meta({ description: 'Their last sign-in.' }),
    avatarUrl: AvatarUrl.exactOptional(),
  }),
  {
    description:
      'A member comandes knows (they’ve signed in, or an admin added them), for the picker a manager adds people ' +
      'to an event with.',
  },
);

export const InvitationAccess = component(
  'InvitationAccess',
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('events'), eventIds: z.array(EventId).min(1).max(20) }),
    z.object({ kind: z.literal('permanent') }),
  ]),
  { description: 'The events it names (it expires when the last one closes), or permanent (admins only).' },
);

export const Invitation = component(
  'Invitation',
  z.object({
    id: InvitationId,
    email: z.email(),
    invitedBy: MemberId,
    access: InvitationAccess,
    status: z.enum(INVITATION_STATUSES),
    createdAt: Timestamp,
    acceptedAt: Timestamp.exactOptional(),
    memberId: MemberId.exactOptional().meta({ description: 'The member it became, once accepted.' }),
  }),
  { description: 'An invitation for an external member. Accepting it adds the email to the Access list (ADR 0005).' },
);

export const InvitationInput = component(
  'InvitationInput',
  z.object({ email: z.email(), name: text(80).exactOptional(), access: InvitationAccess }),
  { strategy: 'input' },
);
