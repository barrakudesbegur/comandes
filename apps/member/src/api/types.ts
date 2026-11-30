import type { z } from 'zod';

import type {
  AuthConfig as AuthConfigSchema,
  Category as CategorySchema,
  DeviceInput as DeviceInputSchema,
  Event as EventSchema,
  Me as MeSchema,
  MeEvent as MeEventSchema,
  MemberProfile as MemberProfileSchema,
  Menu as MenuSchema,
  MenuEntry as MenuEntrySchema,
  Order as OrderSchema,
  PublicEvent as PublicEventSchema,
  Session as SessionSchema,
  StockItem as StockItemSchema,
  Collaborator as CollaboratorSchema,
  Tables as TablesSchema,
} from '@comandes/contract';

/** The API's resources as the app sees them (parsed, with the domain's branded ids and cents). */
export type AuthConfig = z.output<typeof AuthConfigSchema>;
export type Category = z.output<typeof CategorySchema>;
export type DeviceInput = z.input<typeof DeviceInputSchema>;
export type Event = z.output<typeof EventSchema>;
export type Me = z.output<typeof MeSchema>;
export type MeEvent = z.output<typeof MeEventSchema>;
export type MemberProfile = z.output<typeof MemberProfileSchema>;
export type Menu = z.output<typeof MenuSchema>;
export type MenuEntry = z.output<typeof MenuEntrySchema>;
export type Order = z.output<typeof OrderSchema>;
export type PublicEvent = z.output<typeof PublicEventSchema>;
export type Session = z.output<typeof SessionSchema>;
export type StockItem = z.output<typeof StockItemSchema>;
export type Collaborator = z.output<typeof CollaboratorSchema>;
export type Tables = z.output<typeof TablesSchema>;

export type { MemberPushData, MemberSocketMessage, Problem } from '@comandes/contract';
