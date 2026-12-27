import { z } from 'zod';

import { operation } from '../base.ts';
import { ETag, idempotencyHeaders, IfMatch, memberHeaders } from '../http.ts';
import { EventId, OrderId } from '../primitives.ts';
import { Collaborator, CollaboratorInput, CollaboratorPatch } from '../resources/collaborator.ts';
import { BoardChange, BoardLayout, MenuEntry, MenuEntryInput, PriceChange } from '../resources/menu.ts';
import {
  CashBox,
  CashCountInput,
  ConnectionToken,
  FloatInput,
  Metrics,
  PayLinkIssued,
  Report,
  SheetSync,
  Station,
  StationInput,
  TerminalInfo,
  TerminalQuery,
  UnmatchedPayment,
} from '../resources/operations.ts';
import {
  BringInput,
  ChangeHandoverInput,
  GiveAwayInput,
  LinesInput,
  Order,
  RejectInput,
  RemoveLineInput,
  TakeInput,
} from '../resources/order.ts';
import { CardIntent, CardIntentInput, PaymentInput, PaymentResult, Refund, RefundInput } from '../resources/payment.ts';
import { StockAdjustInput, StockItem, StockItemInput, StockItemPatch } from '../resources/stock.ts';
import { AssignmentInput, Assignments, VenueMap, VenueMapInput } from '../resources/venue.ts';
import {
  cardIntentParams,
  cashBoxParams,
  collaboratorParams,
  entryParams,
  eventParams,
  lineParams,
  orderParams,
  stationParams,
  stockItemParams,
  ticketParams,
  unmatchedParams,
} from './params.ts';

/** What happens at an event: menu management, stations, the venue, order commands, payments, cash and reports. */

const headers = z.object(memberHeaders);
const creating = z.object({ ...idempotencyHeaders, ...memberHeaders });
const guarded = z.object({ 'if-match': IfMatch, ...memberHeaders });
const optionallyGuarded = z.object({
  'if-match': IfMatch.exactOptional().meta({ description: 'Send it to refuse the change if the order changed since.' }),
  ...memberHeaders,
});
const optionallyGuardedCreating = z.object({
  'if-match': IfMatch.exactOptional().meta({
    description: 'Send it to refuse the change if the item changed since (a sale included).',
  }),
  ...idempotencyHeaders,
  ...memberHeaders,
});
const IDEMPOTENCY = ['idempotencyKeyMissing', 'idempotencyKeyReused', 'idempotencyKeyInUse'] as const;
const GUARD = ['versionConflict', 'preconditionRequired'] as const;

// Menu --------------------------------------------------------------------------------------------------------------

export const setMenuBoard = operation({
  method: 'PUT',
  path: '/events/{eventId}/menu/board',
  operationId: 'setMenuBoard',
  summary: 'Arrange the member quick-sell board for phones or tablets',
  tag: 'Menu',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired', 'versionConflict', ...IDEMPOTENCY],
})
  .input(z.object({ params: eventParams, headers: creating, body: BoardChange }))
  .output(BoardLayout);

export const listMenuEntries = operation({
  method: 'GET',
  path: '/events/{eventId}/menu/entries',
  operationId: 'listMenuEntries',
  summary: 'List the menu entries',
  description: 'Every entry, hidden ones included, in display order: the manager’s menu editor.',
  tag: 'Menu',
  auth: ['member'],
  access: 'everyday',
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(z.object({ items: z.array(MenuEntry) }));

export const createMenuEntry = operation({
  method: 'POST',
  path: '/events/{eventId}/menu/entries',
  operationId: 'createMenuEntry',
  summary: 'Add a product to the menu',
  description: '«Afegir del catàleg»: its prices, VAT rate and alcohol flag start as the catalog’s.',
  tag: 'Menu',
  auth: ['member'],
  access: 'manager',
  successStatus: 201,
  problems: ['approvalRequired', 'conflict', ...IDEMPOTENCY],
})
  .input(z.object({ params: eventParams, headers: creating, body: MenuEntryInput }))
  .output(MenuEntry);

export const deleteMenuEntry = operation({
  method: 'DELETE',
  path: '/events/{eventId}/menu/entries/{entryId}',
  operationId: 'deleteMenuEntry',
  summary: 'Take an entry off the menu',
  description: 'Orders keep their snapshot of it. To stop selling it for a while, set it `unavailable` instead.',
  tag: 'Menu',
  auth: ['member'],
  access: 'manager',
  successStatus: 204,
  problems: ['approvalRequired'],
})
  .input(z.object({ params: entryParams, headers }))
  .output(z.void());

export const listPriceHistory = operation({
  method: 'GET',
  path: '/events/{eventId}/menu/entries/{entryId}/price-history',
  operationId: 'listPriceHistory',
  summary: 'List an entry’s price changes',
  description: 'Every price change, newest first, with who made it (a member, or an API client) and when.',
  tag: 'Menu',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired'],
})
  .input(z.object({ params: entryParams }))
  .output(z.object({ items: z.array(PriceChange) }));

// Stock items ----------------------------------------------------------------------------------------------------------

export const listStockItems = operation({
  method: 'GET',
  path: '/events/{eventId}/stock-items',
  operationId: 'listStockItems',
  summary: 'List the stock items',
  description: 'Every stock item of the event, by name. The menu entries link to them from their variants and options.',
  tag: 'Stock',
  auth: ['member'],
  access: 'everyday',
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(z.object({ items: z.array(StockItem) }));

export const createStockItem = operation({
  method: 'POST',
  path: '/events/{eventId}/stock-items',
  operationId: 'createStockItem',
  summary: 'Add a stock item',
  description:
    'With `links`, the variants and options that take from it are linked in the same change (one linked to another ' +
    'item moves here). Links can also be set later, here with `PATCH`, or one by one with `stockLinks` on ' +
    '`PATCH …/menu/entries/{entryId}`.',
  tag: 'Stock',
  auth: ['member'],
  access: 'manager',
  successStatus: 201,
  problems: ['approvalRequired', 'conflict', 'invalidSelection', ...IDEMPOTENCY],
})
  .input(z.object({ params: eventParams, headers: creating, body: StockItemInput }))
  .output(StockItem);

export const updateStockItem = operation({
  method: 'PATCH',
  path: '/events/{eventId}/stock-items/{stockItemId}',
  operationId: 'updateStockItem',
  summary: 'Set a stock item’s count, name or links',
  description:
    'During an open event any event member may send a numeric `remaining` alone for an already counted item. ' +
    'Starting or stopping a count, names, links and changes outside service require a manager. ' +
    'Absolute values, such as the count after counting the cans. `If-Match` is the version it was counted against: ' +
    'a sale meanwhile gets `versionConflict`, so look again and send the count again. Linked variants and options ' +
    'sell out, or come back, at once. `links` sets everything that takes from it, in one change; links don’t ' +
    'depend on the count, so `If-Match` only guards the name and the count.',
  tag: 'Stock',
  auth: ['member'],
  access: 'everyday',
  problems: ['approvalRequired', 'conflict', 'invalidSelection', ...GUARD],
})
  .input(z.object({ params: stockItemParams, headers: guarded, body: StockItemPatch }))
  .output(StockItem);

export const adjustStockItem = operation({
  method: 'POST',
  path: '/events/{eventId}/stock-items/{stockItemId}/adjust',
  operationId: 'adjustStockItem',
  summary: 'Add to or take from a stock item',
  description:
    'Any event member during an open event, otherwise a manager. Adds `delta` to the count (never below 0): a box arrived, a can broke. Sales don’t change what a ± means, so ' +
    '`If-Match` is optional; each Idempotency-Key applies once. An item that isn’t counted gets `conflict`: set its ' +
    'count first.',
  tag: 'Stock',
  auth: ['member'],
  access: 'everyday',
  problems: ['approvalRequired', 'conflict', ...GUARD, ...IDEMPOTENCY],
})
  .input(z.object({ params: stockItemParams, headers: optionallyGuardedCreating, body: StockAdjustInput }))
  .output(StockItem);

// Collaborators --------------------------------------------------------------------------------------------------------

export const listCollaborators = operation({
  method: 'GET',
  path: '/events/{eventId}/collaborators',
  operationId: 'listCollaborators',
  summary: 'List the collaborators',
  description:
    'Every collaborator of the event, by name, with their allowance and what they were given so far (`used`). ' +
    'Members follow changes on the live socket (`collaborator.updated`, `collaborator.removed`).',
  tag: 'Collaborators',
  auth: ['member'],
  access: 'everyday',
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(z.object({ items: z.array(Collaborator) }));

export const createCollaborator = operation({
  method: 'POST',
  path: '/events/{eventId}/collaborators',
  operationId: 'createCollaborator',
  summary: 'Add a collaborator',
  description:
    'A name and a kind are everyday work, so the charge sheet can add one while giving a drink away («+ Nou»); an ' +
    '`allowance` needs a manager. A name already on the list (case and accents aside) gets `conflict`.',
  tag: 'Collaborators',
  auth: ['member'],
  access: 'everyday',
  successStatus: 201,
  problems: ['approvalRequired', 'conflict', ...IDEMPOTENCY],
})
  .input(z.object({ params: eventParams, headers: creating, body: CollaboratorInput }))
  .output(Collaborator);

export const updateCollaborator = operation({
  method: 'PATCH',
  path: '/events/{eventId}/collaborators/{collaboratorId}',
  operationId: 'updateCollaborator',
  summary: 'Change a collaborator',
  description:
    'Name, kind, note or allowance, as absolute values. Give-aways don’t change a collaborator’s version, so ' +
    '`If-Match` is optional: send it to refuse the change if another manager changed them since.',
  tag: 'Collaborators',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired', 'conflict', ...GUARD],
})
  .input(
    z.object({
      params: collaboratorParams,
      headers: z.object({
        'if-match': IfMatch.exactOptional().meta({
          description: 'Send it to refuse the change if someone changed them since.',
        }),
        ...memberHeaders,
      }),
      body: CollaboratorPatch,
    }),
  )
  .output(Collaborator);

export const deleteCollaborator = operation({
  method: 'DELETE',
  path: '/events/{eventId}/collaborators/{collaboratorId}',
  operationId: 'deleteCollaborator',
  summary: 'Remove a collaborator',
  description: 'Only one nothing was given to (`conflict` otherwise), so the report keeps everyone who got something.',
  tag: 'Collaborators',
  auth: ['member'],
  access: 'manager',
  successStatus: 204,
  problems: ['approvalRequired', 'conflict'],
})
  .input(z.object({ params: collaboratorParams, headers }))
  .output(z.void());

// Stations -------------------------------------------------------------------------------------------------------------

export const listStations = operation({
  method: 'GET',
  path: '/events/{eventId}/stations',
  operationId: 'listStations',
  summary: 'List the stations',
  tag: 'Stations',
  auth: ['member'],
  access: 'everyday',
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(z.object({ items: z.array(Station) }));

export const createStation = operation({
  method: 'POST',
  path: '/events/{eventId}/stations',
  operationId: 'createStation',
  summary: 'Add a station',
  description: 'It gets a cash box of its own.',
  tag: 'Stations',
  auth: ['member'],
  access: 'manager',
  successStatus: 201,
  problems: ['approvalRequired', ...IDEMPOTENCY],
})
  .input(z.object({ params: eventParams, headers: creating, body: StationInput }))
  .output(Station);

export const updateStation = operation({
  method: 'PATCH',
  path: '/events/{eventId}/stations/{stationId}',
  operationId: 'updateStation',
  summary: 'Change a station',
  tag: 'Stations',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired'],
})
  .input(z.object({ params: stationParams, headers, body: StationInput.partial() }))
  .output(Station);

export const deleteStation = operation({
  method: 'DELETE',
  path: '/events/{eventId}/stations/{stationId}',
  operationId: 'deleteStation',
  summary: 'Remove a station',
  description: 'Only when no menu entry goes to it and no order was prepared there (`conflict` otherwise).',
  tag: 'Stations',
  auth: ['member'],
  access: 'manager',
  successStatus: 204,
  problems: ['approvalRequired', 'conflict'],
})
  .input(z.object({ params: stationParams, headers }))
  .output(z.void());

// Venue ---------------------------------------------------------------------------------------------------------------

export const getVenueMap = operation({
  method: 'GET',
  path: '/events/{eventId}/venue-map',
  operationId: 'getVenueMap',
  summary: 'Get the venue map',
  description: 'The whole document. `ETag` is its version: send it back as `If-Match` to save.',
  tag: 'Venue',
  auth: ['member'],
  access: 'everyday',
  outputStructure: 'detailed',
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(z.object({ headers: z.object({ etag: ETag }), body: VenueMap }));

export const putVenueMap = operation({
  method: 'PUT',
  path: '/events/{eventId}/venue-map',
  operationId: 'putVenueMap',
  summary: 'Save the venue map',
  description:
    'Saves the whole map. A stale `If-Match` gets `versionConflict`, so two editors never overwrite each other. Table ' +
    'ids never change and are never reused; labels must stay unique.',
  tag: 'Venue',
  auth: ['member'],
  access: 'manager',
  outputStructure: 'detailed',
  problems: ['approvalRequired', ...GUARD],
})
  .input(z.object({ params: eventParams, headers: guarded, body: VenueMapInput }))
  .output(z.object({ headers: z.object({ etag: ETag }), body: VenueMap }));

export const getAssignments = operation({
  method: 'GET',
  path: '/events/{eventId}/assignments',
  operationId: 'getAssignments',
  summary: 'Get the assigned tables',
  tag: 'Venue',
  auth: ['member'],
  access: 'everyday',
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(Assignments);

export const putAssignment = operation({
  method: 'PUT',
  path: '/events/{eventId}/assignments',
  operationId: 'putAssignment',
  summary: 'Set a member’s assigned tables',
  description: 'Replaces that member’s tables. Ready deliveries for them are announced to that member.',
  tag: 'Venue',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired', 'unknownTable'],
})
  .input(z.object({ params: eventParams, headers, body: AssignmentInput }))
  .output(Assignments);

// Order commands -------------------------------------------------------------------------------------------------------

const orderCommand = (
  name: string,
  path: string,
  summary: string,
  description: string,
  access: 'everyday' | 'manager' = 'everyday',
) => ({
  method: 'POST' as const,
  path: `/events/{eventId}/orders/{orderId}/${path}` as const,
  operationId: name,
  summary,
  description,
  tag: 'Orders' as const,
  auth: ['member'] as const,
  access,
});

export const markTicketReady = operation({
  ...orderCommand(
    'markTicketReady',
    'tickets/{stationId}/ready',
    'Mark a station’s ticket ready',
    '«Llest». The order is ready once every ticket is; an on-the-spot order is then handed over by itself, since ' +
      'its member is waiting for it. With `lineIds`, only those lines: part of the ticket is ready, the rest is ' +
      'still prepared. Marking ready lines again is harmless.',
  ),
  path: '/events/{eventId}/orders/{orderId}/tickets/{stationId}/ready',
  problems: ['invalidTransition', 'eventNotOpen', ...GUARD],
})
  .input(z.object({ params: ticketParams, headers: optionallyGuarded, body: LinesInput.optional() }))
  .output(Order);

export const undoTicketReady = operation({
  ...orderCommand(
    'undoTicketReady',
    'tickets/{stationId}/unready',
    'Undo «Llest»',
    'The ticket’s ready lines that aren’t handed over yet (or only `lineIds` of them) are being prepared again; a ' +
      'ready order goes back to placed. A part handed over stays handed over.',
  ),
  path: '/events/{eventId}/orders/{orderId}/tickets/{stationId}/unready',
  problems: ['invalidTransition', 'eventNotOpen', ...GUARD],
})
  .input(z.object({ params: ticketParams, headers: optionallyGuarded, body: LinesInput.optional() }))
  .output(Order);

export const takeOrders = operation({
  method: 'POST',
  path: '/events/{eventId}/orders/take',
  operationId: 'takeOrders',
  summary: 'Take ready deliveries',
  description:
    '«M’ho emporto»: marks with you each order’s ready lines that nobody carries (`taken` on the line). They show as ' +
    'taken for everyone else, and the customer sees those lines «De camí»; a line that gets ready later isn’t, until ' +
    'it’s taken too. A delivery can be taken as soon as part of it is ready to bring. Taking again adds what got ' +
    'ready since. When everything ready is carried by others, taking moves it to you. All or nothing: if one can’t ' +
    'be taken (`invalidTransition`), none is.',
  tag: 'Orders',
  auth: ['member'],
  access: 'everyday',
  problems: ['invalidTransition', 'eventNotOpen'],
})
  .input(z.object({ params: eventParams, headers, body: TakeInput }))
  .output(z.object({ orders: z.array(Order) }));

export const dispatchOrder = operation({
  ...orderCommand(
    'dispatchOrder',
    'dispatch',
    'Send a ready delivery from the bar',
    'Marks an unclaimed, fully ready delivery on its way. After two minutes the room hands it over and assumes ' +
      'the unchanged balance was collected in cash or by external terminal if specified, unless payment is pending. ' +
      'No bank charge is initiated. Shared tablets can dispatch without naming a runner. The same device can undo an unchanged dispatch before completion.',
  ),
  problems: ['invalidTransition', 'eventNotOpen', ...GUARD, ...IDEMPOTENCY],
})
  .input(
    z.object({
      params: orderParams,
      body: z.object({ undo: z.literal(true) }).optional(),
      headers: z.object({ ...idempotencyHeaders, 'if-match': IfMatch, ...memberHeaders }),
    }),
  )
  .output(Order);

export const bringOrder = operation({
  ...orderCommand(
    'bringOrder',
    'bring',
    'Bring a pickup to the customer',
    '«Portar-la» (ADR 0014): a pickup becomes a delivery to where the customer said they’d be, or to the table or ' +
      'place given (which replaces it); a pickup with neither is refused with `validation` on `destination`. Before ' +
      'it’s ready («bring it straight away») or after it waited. It keeps its number, payment choice, lines and marks, ' +
      'leaves the ready board, and `handover.fromPickup` says who switched it and when. Webhooks and the customer’s ' +
      'stream get `order.updated` with `change.type` `order.handover_changed`, then the usual delivery events. With ' +
      '`take`, what’s ready is taken in the same step (`order.taken` follows). Bringing one already brought changes ' +
      'nothing; any other delivery, or an order on the spot, is `invalidTransition`.',
  ),
  problems: ['invalidTransition', 'unknownTable', 'eventNotOpen', ...GUARD],
})
  .input(z.object({ params: orderParams, headers: optionallyGuarded, body: BringInput.optional() }))
  .output(Order);

export const changeOrderHandover = operation({
  ...orderCommand(
    'changeOrderHandover',
    'handover',
    'Change where an order goes',
    '«Canviar destí»: the customer sat down, moved to another table, or will collect it after all. An open pickup or ' +
      'delivery goes to the table or place given, or becomes a pickup; it keeps its number, lines and payments. What a ' +
      'member had taken waits at the bar again when it becomes a pickup. Webhooks and the customer’s stream get ' +
      '`order.updated` with `change.type` `order.handover_changed`. The same one again changes nothing; an order on ' +
      'the spot is `invalidTransition`.',
  ),
  problems: ['invalidTransition', 'unknownTable', 'eventNotOpen', ...GUARD],
})
  .input(z.object({ params: orderParams, headers: optionallyGuarded, body: ChangeHandoverInput }))
  .output(Order);

export const holdOrder = operation({
  ...orderCommand(
    'holdOrder',
    'hold',
    'Collect before preparing',
    '«Cobrar abans» (ADR 0018): a placed order that still owes leaves its stations’ queues and counts until it’s paid ' +
      'or let through (`POST …/release`), and the members on the floor are told to collect. Holding it again changes ' +
      'nothing. One that’s paid, with nothing to prepare, or on the spot is `invalidTransition`.',
  ),
  problems: ['invalidTransition', 'eventNotOpen', ...GUARD],
})
  .input(z.object({ params: orderParams, headers: optionallyGuarded }))
  .output(Order);

export const goCollectOrder = operation({
  ...orderCommand(
    'goCollectOrder',
    'go-collect',
    'Go to collect an order on hold',
    '«Hi vaig» (ADR 0018): the others see who goes, so two members don’t walk to the same table. It counts for 5 ' +
      'minutes; another member saying it takes over. An order that isn’t on hold is `invalidTransition`.',
  ),
  problems: ['invalidTransition', 'eventNotOpen', ...GUARD],
})
  .input(z.object({ params: orderParams, headers: optionallyGuarded }))
  .output(Order);

export const releaseOrder = operation({
  ...orderCommand(
    'releaseOrder',
    'release',
    'Prepare without collecting first',
    '«Preparar igualment» (ADR 0018): the stations get an order on hold now, unpaid. A payment that settles it does the ' +
      'same by itself. One that isn’t on hold changes nothing.',
  ),
  problems: ['invalidTransition', 'eventNotOpen', ...GUARD],
})
  .input(z.object({ params: orderParams, headers: optionallyGuarded }))
  .output(Order);

export const handOverOrder = operation({
  ...orderCommand(
    'handOverOrder',
    'hand-over',
    'Hand over an order, or part of it',
    '«Recollida» (pickup) or «Lliurat» (delivery). With `lineIds`, exactly those lines (what the member carries, ' +
      'ready or not); left out, everything that is ready. The order stays open, keeping its number, until every line ' +
      'is handed over, and then it’s `handedOver`. For lines with alcohol, ask for ID first; if it fails, remove ' +
      'them with `idCheckFailed`.',
  ),
  problems: ['invalidTransition', 'eventNotOpen', ...GUARD],
})
  .input(z.object({ params: orderParams, headers: optionallyGuarded, body: LinesInput.optional() }))
  .output(Order);

export const rejectOrder = operation({
  ...orderCommand(
    'rejectOrder',
    'reject',
    'Reject an order',
    'A cancellation by the bar, with a reason the customer sees. An unpaid order before it’s ready is everyday work; ' +
      'a paid or ready one needs a manager, and its payments are refunded.',
  ),
  problems: ['invalidTransition', 'approvalRequired', 'eventNotOpen', ...GUARD],
})
  .input(z.object({ params: orderParams, headers: guarded, body: RejectInput }))
  .output(Order);

export const removeOrderLine = operation({
  ...orderCommand(
    'removeOrderLine',
    'lines/{lineId}/remove',
    'Remove a line',
    '«Treure línia». The line counts for nothing and gives its stock back. With `idCheckFailed` (alcohol lines, at ' +
      'handover) no approval is needed and what was paid for it goes back by the method it was paid with; otherwise, ' +
      'a line that was paid for needs a manager.',
  ),
  path: '/events/{eventId}/orders/{orderId}/lines/{lineId}/remove',
  problems: ['invalidTransition', 'approvalRequired', 'eventNotOpen', ...GUARD],
})
  .input(z.object({ params: lineParams, headers: guarded, body: RemoveLineInput }))
  .output(z.object({ order: Order, refunds: z.array(Refund) }));

export const giveAwayOrderLine = operation({
  ...orderCommand(
    'giveAwayOrderLine',
    'lines/{lineId}/give-away',
    'Give a line away',
    '«Invitar línia»: hand it over for free, with a reason. A line already paid for needs a manager, and is refunded.',
  ),
  path: '/events/{eventId}/orders/{orderId}/lines/{lineId}/give-away',
  problems: ['invalidTransition', 'approvalRequired', 'eventNotOpen', ...GUARD],
})
  .input(z.object({ params: lineParams, headers: guarded, body: GiveAwayInput }))
  .output(z.object({ order: Order, refunds: z.array(Refund) }));

export const createPayLink = operation({
  ...orderCommand(
    'createPayLink',
    'pay-link',
    'Show a pay QR',
    '«QR per pagar»: a link for what the order still owes, paid on the customer’s phone. It expires after 15 minutes, ' +
      'and once that balance is paid. A balance under Stripe’s minimum (0,50 €) is refused with `amountTooLow`.',
  ),
  successStatus: 201,
  problems: ['invalidTransition', 'amountTooLow', 'eventNotOpen', 'featureDisabled'],
})
  .input(z.object({ params: orderParams, headers }))
  .output(PayLinkIssued);

// Payments ---------------------------------------------------------------------------------------------------------------

export const createPayment = operation({
  ...orderCommand(
    'createPayment',
    'payments',
    'Take a payment',
    'Cash and external-terminal payments succeed at once; cash returns its change, with which notes and coins to hand ' +
      'back. Tap to Pay creates a `card_present` PaymentIntent for the Stripe Terminal SDK to confirm on the device. ' +
      'Split payments are just several payments; paying more than is owed is refused (`amountTooHigh`), except cash ' +
      'tendered above the amount. A payment that settles a ready delivery whose lines members all carry hands it over.',
  ),
  successStatus: 201,
  problems: [
    'invalidTransition',
    'amountTooHigh',
    'amountTooLow',
    'eventNotOpen',
    'featureDisabled',
    'paymentFailed',
    'paymentProviderUnavailable',
    'conflict',
    ...IDEMPOTENCY,
  ],
})
  .input(z.object({ params: orderParams, headers: creating, body: PaymentInput }))
  .output(PaymentResult);

export const prepareCardIntent = operation({
  method: 'POST',
  path: '/events/{eventId}/card-intents',
  operationId: 'prepareCardIntent',
  summary: 'Prepare a Tap to Pay card intent',
  description:
    'A `card_present` PaymentIntent for this amount, for no order yet, made while the charge sheet shows the ' +
    'methods: the device retrieves it ahead, and the press only attaches it (`createPayment` with ' +
    '`paymentIntentId`) while Tap to Pay’s screen is already up. Cancel it when the amount changes or the sheet ' +
    'closes; one not attached within about 15 minutes is cancelled by itself.',
  tag: 'Payments',
  auth: ['member'],
  access: 'everyday',
  successStatus: 201,
  problems: ['amountTooLow', 'eventNotOpen', 'featureDisabled', 'paymentProviderUnavailable', ...IDEMPOTENCY],
})
  .input(z.object({ params: eventParams, headers: creating, body: CardIntentInput }))
  .output(CardIntent);

export const cancelCardIntent = operation({
  method: 'POST',
  path: '/events/{eventId}/card-intents/{paymentIntentId}/cancel',
  operationId: 'cancelCardIntent',
  summary: 'Cancel a prepared card intent',
  description:
    'This member’s prepared intent, not attached to a payment: cancelled here, and at Stripe right after. ' +
    '`cancelled: false` when it was attached meanwhile (cancel the payment instead). Cancelling again is harmless.',
  tag: 'Payments',
  auth: ['member'],
  access: 'everyday',
  problems: [],
})
  .input(z.object({ params: cardIntentParams, headers }))
  .output(z.object({ cancelled: z.boolean() }));

export const cancelPayment = operation({
  method: 'POST',
  path: '/events/{eventId}/orders/{orderId}/payments/{paymentId}/cancel',
  operationId: 'cancelPayment',
  summary: 'Cancel a pending payment',
  description:
    'A Tap to Pay the customer walked away from. Succeeded payments are refunded instead. A phone payment whose card is ' +
    'being charged (`confirming`) can’t be cancelled: `conflict`.',
  tag: 'Payments',
  auth: ['member'],
  access: 'everyday',
  problems: ['invalidTransition', 'conflict', 'paymentProviderUnavailable'],
})
  .input(z.object({ params: orderParams.extend({ paymentId: unmatchedParams.shape.paymentId }), headers }))
  .output(Order);

export const createRefund = operation({
  ...orderCommand(
    'createRefund',
    'refunds',
    'Refund an order',
    'Some lines, or an amount, by the methods they were paid with, newest payment first: through Stripe, from this ' +
      'device’s cash box, or by hand on the external terminal (recorded here).',
    'manager',
  ),
  successStatus: 201,
  problems: ['approvalRequired', 'refundTooHigh', 'paymentProviderUnavailable', ...IDEMPOTENCY, ...GUARD],
})
  .input(
    z.object({
      params: orderParams,
      headers: z.object({ ...idempotencyHeaders, 'if-match': IfMatch, ...memberHeaders }),
      body: RefundInput,
    }),
  )
  .output(z.object({ order: Order, refunds: z.array(Refund) }));

export const createConnectionToken = operation({
  method: 'POST',
  path: '/terminal/connection-token',
  operationId: 'createConnectionToken',
  summary: 'Get a Stripe Terminal connection token',
  description: 'For the Stripe Terminal SDK, scoped to the event’s Location.',
  tag: 'Payments',
  auth: ['member'],
  access: 'everyday',
  problems: ['featureDisabled', 'paymentProviderUnavailable'],
})
  .input(z.object({ headers, body: z.object({ eventId: EventId }) }))
  .output(ConnectionToken);

export const getTerminal = operation({
  method: 'GET',
  path: '/events/{eventId}/terminal',
  operationId: 'getTerminal',
  summary: 'Get the event’s Tap to Pay setup',
  description: 'The Stripe Location, and whether Tap to Pay is enabled for this platform and build.',
  tag: 'Payments',
  auth: ['member'],
  access: 'everyday',
  problems: [],
})
  .input(z.object({ params: eventParams, query: TerminalQuery }))
  .output(TerminalInfo);

export const listUnmatchedPayments = operation({
  method: 'GET',
  path: '/events/{eventId}/unmatched-payments',
  operationId: 'listUnmatchedPayments',
  summary: 'List unmatched card payments',
  description: 'Payments taken in Stripe’s own Terminal app whose note didn’t match an order number.',
  tag: 'Payments',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired'],
})
  .input(z.object({ params: eventParams }))
  .output(z.object({ items: z.array(UnmatchedPayment) }));

export const attachUnmatchedPayment = operation({
  method: 'POST',
  path: '/events/{eventId}/unmatched-payments/{paymentId}/attach',
  operationId: 'attachUnmatchedPayment',
  summary: 'Attach a card payment to an order',
  description: 'It becomes a `tapToPay` payment (source `stripeTerminalApp`) of that order.',
  tag: 'Payments',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired', 'amountTooHigh', 'invalidTransition'],
})
  .input(z.object({ params: unmatchedParams, headers, body: z.object({ orderId: OrderId }) }))
  .output(Order);

// Cash ----------------------------------------------------------------------------------------------------------------

export const listCashBoxes = operation({
  method: 'GET',
  path: '/events/{eventId}/cash-boxes',
  operationId: 'listCashBoxes',
  summary: 'List the cash boxes',
  description: 'Managers see every box; other members their own («La meva caixa»).',
  tag: 'Cash',
  auth: ['member'],
  access: 'everyday',
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(z.object({ items: z.array(CashBox) }));

export const setCashBoxFloat = operation({
  method: 'POST',
  path: '/events/{eventId}/cash-boxes/{boxId}/float',
  operationId: 'setCashBoxFloat',
  summary: 'Set a box’s float',
  description: 'The cash it starts with.',
  tag: 'Cash',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired', 'eventNotOpen'],
})
  .input(z.object({ params: cashBoxParams, headers, body: FloatInput }))
  .output(CashBox);

export const countCashBox = operation({
  method: 'POST',
  path: '/events/{eventId}/cash-boxes/{boxId}/count',
  operationId: 'countCashBox',
  summary: 'Record a box’s count',
  description:
    'What it holds. The difference from what’s expected is recorded, with the note. Counting again replaces it.',
  tag: 'Cash',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired', 'eventNotOpen'],
})
  .input(z.object({ params: cashBoxParams, headers, body: CashCountInput }))
  .output(CashBox);

// Reports --------------------------------------------------------------------------------------------------------------

export const getMetrics = operation({
  method: 'GET',
  path: '/events/{eventId}/metrics',
  operationId: 'getMetrics',
  summary: 'Get live metrics',
  description: 'Orders waiting, time to ready, top entries, stock left, channels; income only for managers and admins.',
  tag: 'Reports',
  auth: ['member'],
  access: 'everyday',
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(Metrics);

export const getReport = operation({
  method: 'GET',
  path: '/events/{eventId}/report',
  operationId: 'getReport',
  summary: 'Get the event report',
  tag: 'Reports',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired'],
})
  .input(z.object({ params: eventParams }))
  .output(Report);

export const getReportCsv = operation({
  method: 'GET',
  path: '/events/{eventId}/report.csv',
  operationId: 'getReportCsv',
  summary: 'Download the report as CSV',
  description: 'One row per order line, with its order, payments and refunds, for the treasurer.',
  tag: 'Reports',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired'],
})
  .input(z.object({ params: eventParams }))
  .output(z.file().mime('text/csv'));

export const syncSheet = operation({
  method: 'POST',
  path: '/events/{eventId}/sheet/sync',
  operationId: 'syncSheet',
  summary: 'Update the Google Sheet now',
  description: 'It also refreshes by itself every 5 minutes while the event is open, and once more at close.',
  tag: 'Reports',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired', 'featureDisabled'],
})
  .input(z.object({ params: eventParams, headers }))
  .output(SheetSync);
