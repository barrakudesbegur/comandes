import type { z } from 'zod';

import type {
  ApiClient as ApiClientSchema,
  ApiClientScope as ApiClientScopeSchema,
  ApiClientWithSecret as ApiClientWithSecretSchema,
  Area as AreaSchema,
  Assignments as AssignmentsSchema,
  AuditEntry as AuditEntrySchema,
  CashBox as CashBoxSchema,
  Customer as CustomerSchema,
  Device as DeviceSchema,
  Invitation as InvitationSchema,
  KnownMember as KnownMemberSchema,
  Landmark as LandmarkSchema,
  Member as MemberSchema,
  Metrics as MetricsSchema,
  Organization as OrganizationSchema,
  PriceChange as PriceChangeSchema,
  Product as ProductSchema,
  ProductInput as ProductInputSchema,
  PurchasePrice as PurchasePriceSchema,
  Report as ReportSchema,
  RosterMember as RosterMemberSchema,
  Station as StationSchema,
  UnmatchedPayment as UnmatchedPaymentSchema,
  VenueMap as VenueMapSchema,
  VenueMapInput as VenueMapInputSchema,
  VenueTable as VenueTableSchema,
  WebhookDelivery as WebhookDeliverySchema,
  WebhookEndpoint as WebhookEndpointSchema,
  WebhookEndpointWithSecret as WebhookEndpointWithSecretSchema,
} from '@comandes/contract';

/** The W9 resources, as the app sees them (parsed: branded ids and cents). */
export type ApiClient = z.output<typeof ApiClientSchema>;
export type ApiClientScope = z.output<typeof ApiClientScopeSchema>;
export type ApiClientWithSecret = z.output<typeof ApiClientWithSecretSchema>;
export type Area = z.output<typeof AreaSchema>;
export type Assignments = z.output<typeof AssignmentsSchema>;
export type AuditEntry = z.output<typeof AuditEntrySchema>;
export type CashBox = z.output<typeof CashBoxSchema>;
export type Customer = z.output<typeof CustomerSchema>;
export type Device = z.output<typeof DeviceSchema>;
export type Invitation = z.output<typeof InvitationSchema>;
export type KnownMember = z.output<typeof KnownMemberSchema>;
export type Landmark = z.output<typeof LandmarkSchema>;
export type Member = z.output<typeof MemberSchema>;
export type Metrics = z.output<typeof MetricsSchema>;
export type Organization = z.output<typeof OrganizationSchema>;
export type PriceChange = z.output<typeof PriceChangeSchema>;
export type Product = z.output<typeof ProductSchema>;
export type ProductInput = z.input<typeof ProductInputSchema>;
export type PurchasePrice = z.output<typeof PurchasePriceSchema>;
export type Report = z.output<typeof ReportSchema>;
export type RosterMember = z.output<typeof RosterMemberSchema>;
export type Station = z.output<typeof StationSchema>;
export type UnmatchedPayment = z.output<typeof UnmatchedPaymentSchema>;
export type VenueMap = z.output<typeof VenueMapSchema>;
export type VenueMapInput = z.output<typeof VenueMapInputSchema>;
export type VenueTable = z.output<typeof VenueTableSchema>;
export type WebhookDelivery = z.output<typeof WebhookDeliverySchema>;
export type WebhookEndpoint = z.output<typeof WebhookEndpointSchema>;
export type WebhookEndpointWithSecret = z.output<typeof WebhookEndpointWithSecretSchema>;
