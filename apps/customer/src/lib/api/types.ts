import type { z } from 'zod';

import type * as C from '@comandes/contract';

/** The API's resources as the app sees them: the output types of @comandes/contract's schemas. */
export type PublicEvent = z.output<typeof C.PublicEvent>;
export type EventSummary = z.output<typeof C.EventSummary>;
export type Menu = z.output<typeof C.Menu>;
export type MenuEntry = z.output<typeof C.MenuEntry>;
export type MenuSuggestion = z.output<typeof C.MenuSuggestion>;
export type Category = z.output<typeof C.Category>;
export type Illustration = z.output<typeof C.Illustration>;
export type Tables = z.output<typeof C.Tables>;
export type TableSummary = z.output<typeof C.TableSummary>;
export type Order = z.output<typeof C.Order>;
export type HandoverPayment = z.output<typeof C.HandoverPayment>;
export type OrderLine = z.output<typeof C.OrderLine>;
export type OrderCreated = z.output<typeof C.OrderCreated>;
export type OrderCreateInput = z.input<typeof C.OrderCreateInput>;
/** The same, once checked: ids branded. */
export type OrderCreateBody = z.output<typeof C.OrderCreateInput>;
export type OnlinePayment = z.output<typeof C.OnlinePayment>;
export type PaymentRedirect = z.output<typeof C.PaymentRedirect>;
export type BizumRequest = z.output<typeof C.BizumRequest>;
export type SavedCard = z.output<typeof C.SavedCard>;
export type SavedCardState = z.output<typeof C.SavedCardState>;
export type CardForm = z.output<typeof C.CardForm>;
export type CardFormPayment = z.output<typeof C.CardFormPayment>;
export type CardFormPaymentInput = z.input<typeof C.CardFormPaymentInput>;
export type PayLinkCardFormInput = z.input<typeof C.PayLinkCardFormInput>;
export type SavedCardPayment = z.output<typeof C.SavedCardPayment>;
export type SavedCardPaymentInput = z.input<typeof C.SavedCardPaymentInput>;
export type BrowserInfo = z.input<typeof C.BrowserInfo>;
export type PayLink = z.output<typeof C.PayLink>;
export type PushSubscriptionInput = z.input<typeof C.PushSubscriptionInput>;
export type PushSubscription = z.output<typeof C.PushSubscription>;
export type CustomerStreamEvent = z.output<typeof C.CustomerStreamEvent>;
export type PublicStreamEvent = z.output<typeof C.PublicStreamEvent>;
export type ReadyBoard = z.output<typeof C.ReadyBoard>;
export type Seller = PublicEvent['seller'];
/** Who's responsible: the same as every event's `seller`. */
export type Organization = z.output<typeof C.Organization>;
