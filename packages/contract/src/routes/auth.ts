import { z } from 'zod';

import { operation } from '../base.ts';
import { idempotencyHeaders, memberHeaders, page, pageQuery } from '../http.ts';
import { EventId } from '../primitives.ts';
import { Organization, OrganizationInput } from '../resources/event.ts';
import {
  ActivityEntry,
  ApprovalInput,
  ApprovalIssued,
  AuthConfig,
  Device,
  Me,
  PinInput,
  PushTestResult,
  PushTokenInput,
  RefreshInput,
  ReviewSessionInput,
  Session,
  SessionCreateInput,
  SharedDeviceEnrolled,
  SharedDeviceInput,
  StreamTicketInput,
  StreamTicketIssued,
} from '../resources/member.ts';
import { deviceParams, eventParams } from './params.ts';

/**
 * Sign-in, the signed-in member, stream tickets, approvals, devices and the organization. Not here, because the Worker
 * serves them outside oRPC: `/auth/dev-session` (local only), the `/events/{eventId}/live` WebSocket upgrade,
 * `/illustrations/{key}` and `/stripe/webhook`.
 */

const COOKIE_TRANSPORT =
  'The web build gets the `cookie` transport: the session is set as httpOnly, Secure cookies ' +
  '(`__Secure-comandes-session`, and the refresh cookie scoped to `/v1/auth`), the body carries no tokens, and every ' +
  'cookie-authenticated request must send `Comandes-CSRF: 1`. Native apps and shared devices get `bearer`.';

export const getAuthConfig = operation({
  method: 'GET',
  path: '/auth/config',
  operationId: 'getAuthConfig',
  summary: 'Get the sign-in configuration',
  description: 'Cloudflare Access’s OIDC issuer and the client id, for the member app’s PKCE sign-in (ADR 0005).',
  tag: 'Auth',
  auth: ['public'],
  problems: [],
})
  .input(z.object({}))
  .output(AuthConfig);

export const createSession = operation({
  method: 'POST',
  path: '/auth/session',
  operationId: 'createSession',
  summary: 'Sign in',
  description:
    'Exchanges the authorization code from Cloudflare Access (with its PKCE verifier) for comandes’ own session, and ' +
    'registers the device. Refused (`forbidden`) unless the email is an active member’s or has an accepted ' +
    `invitation. Signing in on my own phone unlocks a locked PIN. ${COOKIE_TRANSPORT}`,
  tag: 'Auth',
  auth: ['public'],
  successStatus: 201,
  problems: [],
})
  .input(z.object({ body: SessionCreateInput }))
  .output(Session);

export const createReviewSession = operation({
  method: 'POST',
  path: '/auth/review-session',
  operationId: 'createReviewSession',
  summary: 'Sign in as the app stores’ reviewer',
  description:
    'The one review account, with a password, for Apple’s and Google’s app reviewers, who can’t use Cloudflare ' +
    'Access (ADR 0009). It works only while the Worker has a review password (`GET /auth/config` › `reviewSignIn`), ' +
    `and only at the events the account is invited to. A wrong username or password is \`unauthorized\`. ${COOKIE_TRANSPORT}`,
  tag: 'Auth',
  auth: ['public'],
  successStatus: 201,
  problems: [],
})
  .input(z.object({ body: ReviewSessionInput }))
  .output(Session);

export const refreshSession = operation({
  method: 'POST',
  path: '/auth/refresh',
  operationId: 'refreshSession',
  summary: 'Refresh the session',
  description:
    'A new access token, and a new refresh token: the old one stops working. A refresh token used twice ends the ' +
    `session, since it was copied. ${COOKIE_TRANSPORT}`,
  tag: 'Auth',
  auth: ['public'],
  problems: [],
})
  .input(z.object({ body: RefreshInput.optional() }))
  .output(Session);

export const logout = operation({
  method: 'POST',
  path: '/auth/logout',
  operationId: 'logout',
  summary: 'Sign out',
  description: 'Ends this device’s session, and clears the cookies.',
  tag: 'Auth',
  auth: ['member'],
  successStatus: 204,
  problems: [],
})
  .input(z.object({ headers: z.object(memberHeaders) }))
  .output(z.void());

export const createStreamTicket = operation({
  method: 'POST',
  path: '/stream-tickets',
  operationId: 'createStreamTicket',
  summary: 'Get a stream ticket',
  description:
    'A ticket for opening a stream or the member WebSocket with `?ticket=`, where headers can’t be set ' +
    '(`EventSource`, `WebSocket`). It lasts 60 s and can be reused until then, bound to the caller, the event and the ' +
    'stream: a customer token gets `customerOrders` and `event` tickets, a pay token a `customerOrders` ticket for its ' +
    'one order, a member `live` and `event` ones.',
  tag: 'Auth',
  auth: ['member', 'customer', 'pay'],
  successStatus: 201,
  problems: [],
})
  .input(z.object({ headers: z.object(memberHeaders), body: StreamTicketInput }))
  .output(StreamTicketIssued);

export const createApproval = operation({
  method: 'POST',
  path: '/approvals',
  operationId: 'createApproval',
  summary: 'Approve an action with a manager’s PIN',
  description:
    'A manager types their PIN on the pad; this returns a one-use approval for that action (and that target, if one ' +
    'is given), to send as `Comandes-Approval`. The approver is recorded in the audit log. Five wrong PINs lock that ' +
    'member’s PIN until they sign in again on their own phone.',
  tag: 'Approvals',
  auth: ['member'],
  access: 'everyday',
  successStatus: 201,
  problems: [
    'pinIncorrect',
    'pinLocked',
    'pinNotSet',
    'idempotencyKeyMissing',
    'idempotencyKeyReused',
    'idempotencyKeyInUse',
  ],
})
  .input(z.object({ headers: z.object({ ...idempotencyHeaders, ...memberHeaders }), body: ApprovalInput }))
  .output(ApprovalIssued);

export const getMe = operation({
  method: 'GET',
  path: '/me',
  operationId: 'getMe',
  summary: 'Get me',
  description: 'My profile, this device, and the events I can work at.',
  tag: 'Me',
  auth: ['member'],
  problems: [],
})
  .input(z.object({}))
  .output(Me);

export const setPin = operation({
  method: 'PUT',
  path: '/me/pin',
  operationId: 'setPin',
  summary: 'Set my PIN',
  description:
    'The 4-digit PIN that approves manager actions on shared devices. Only from my own device. Trivial PINs (0000, ' +
    '1234…) are refused.',
  tag: 'Me',
  auth: ['member'],
  successStatus: 204,
  problems: [],
})
  .input(z.object({ headers: z.object(memberHeaders), body: PinInput }))
  .output(z.void());

export const setPushToken = operation({
  method: 'PUT',
  path: '/me/push-token',
  operationId: 'setPushToken',
  summary: 'Register this device’s push token',
  description:
    'This device’s own APNs or FCM token. A new one replaces the old. Pushes carry `MemberPushData`; a device ' +
    'that never sent one gets no pushes.',
  tag: 'Me',
  auth: ['member'],
  successStatus: 204,
  problems: [],
})
  .input(z.object({ headers: z.object(memberHeaders), body: PushTokenInput }))
  .output(z.void());

export const sendTestPush = operation({
  method: 'POST',
  path: '/me/push-test',
  operationId: 'sendTestPush',
  summary: 'Send a test push to this device',
  description:
    'One visible push («Avís de prova») to the calling device’s own token, through APNs or FCM as every member push ' +
    'goes (ADR 0016), so a member can check that pushes reach their phone. Its data is `MemberPushData` `test`. The ' +
    'answer says what came of it. Only this device gets it, at most once every 10 s (more is `rateLimited`).',
  tag: 'Me',
  auth: ['member'],
  successStatus: 202,
  successDescription: 'What came of it. `sent` means Apple or Google took it: the phone shows it within seconds.',
  problems: ['idempotencyKeyMissing', 'idempotencyKeyReused', 'idempotencyKeyInUse'],
})
  .input(z.object({ headers: z.object({ ...idempotencyHeaders, ...memberHeaders }) }))
  .output(PushTestResult);

export const listMyActivity = operation({
  method: 'GET',
  path: '/me/activity',
  operationId: 'listMyActivity',
  summary: 'What was done in my name',
  description:
    'Actions done in my name on shared devices, where I was picked but not verified («Fet al teu nom»), newest ' +
    'first. So I notice if someone used my name.',
  tag: 'Me',
  auth: ['member'],
  problems: [],
})
  .input(z.object({ query: z.object({ eventId: EventId.exactOptional(), ...pageQuery }) }))
  .output(page(ActivityEntry));

export const enrollSharedDevice = operation({
  method: 'POST',
  path: '/events/{eventId}/shared-devices',
  operationId: 'enrollSharedDevice',
  summary: 'Make this device a shared device',
  description:
    'Enrolls the calling device as a shared device for one station of the event, such as the bar’s tablet. It gets a ' +
    'session of its own, which expires when the event closes and can be revoked at any time.',
  tag: 'Devices',
  auth: ['member'],
  access: 'everyday',
  successStatus: 201,
  problems: ['approvalRequired', 'eventNotOpen'],
})
  .input(z.object({ params: eventParams, headers: z.object(memberHeaders), body: SharedDeviceInput }))
  .output(SharedDeviceEnrolled);

export const listDevices = operation({
  method: 'GET',
  path: '/devices',
  operationId: 'listDevices',
  summary: 'List devices',
  description: 'An event’s shared devices (managers of it), or every device (admins).',
  tag: 'Devices',
  auth: ['member'],
  access: 'manager',
  problems: [],
})
  .input(z.object({ query: z.object({ eventId: EventId.exactOptional(), ...pageQuery }) }))
  .output(page(Device));

export const revokeDevice = operation({
  method: 'DELETE',
  path: '/devices/{deviceId}',
  operationId: 'revokeDevice',
  summary: 'Revoke a device',
  description: 'Ends the device’s session at once. A manager can revoke their event’s shared devices; an admin any.',
  tag: 'Devices',
  auth: ['member'],
  access: 'manager',
  successStatus: 204,
  problems: ['approvalRequired'],
})
  .input(z.object({ params: deviceParams, headers: z.object(memberHeaders) }))
  .output(z.void());

export const getOrganization = operation({
  method: 'GET',
  path: '/organization',
  operationId: 'getOrganization',
  summary: 'Get the organization',
  description: 'Who sells: every event’s `seller`. `notFound` until an admin fills it in.',
  tag: 'Events',
  auth: ['public'],
  problems: [],
})
  .input(z.object({}))
  .output(Organization);

export const updateOrganization = operation({
  method: 'PUT',
  path: '/organization',
  operationId: 'updateOrganization',
  summary: 'Change the organization',
  tag: 'Events',
  auth: ['member'],
  access: 'admin',
  problems: ['approvalRequired'],
})
  .input(z.object({ headers: z.object(memberHeaders), body: OrganizationInput }))
  .output(Organization);
