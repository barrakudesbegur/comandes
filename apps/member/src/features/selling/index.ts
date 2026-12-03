/**
 * Selling's public pieces, for the bar view's «Venda» panel (W8) and «Cobrar» on an order (W7):
 *
 *     <MenuGrid eventId={eventId} columns={3} search={false} onPick={(entry) => …} />
 *     <ProductSheet entry={entry} open={open} onClose={…} onAdd={(line) => cart.add(line)} />
 *     const cart = useCart(`bar:${stationId}`);
 *     <ChargeSheet open sale={newSale({ eventId, lines: cart.lines, handover, totalCents, newKey })} onClose={…} />
 *     <ChargeSheet open order={order} onClose={…} onCharged={({ settled }) => …} />
 *
 * Everything reads and writes through selling's queries and mutations, so the dev fake and the real API look alike.
 */
export { CartBar, type CartBarProps } from './cart/CartBar.tsx';
export {
  cartCount,
  cartLineDetail,
  cartLineName,
  cartLineTitle,
  cartToOrderLines,
  priceCart,
  quantitiesByEntry,
  type CartLine,
  type CustomCartLine,
  type MenuCartLine,
  type PricedCart,
} from './cart/cart.ts';
export { useCart, type Cart } from './cart/cart-store.ts';
export { ChargeSheet, type ChargeResult, type ChargeSheetProps } from './charge/ChargeSheet.tsx';
export type { ChargeMethod } from './charge/charge-machine.ts';
export { newSale, type NewSaleInput, type Sale } from './charge/sale.ts';
export { useCartFollowsMenu, usePricedCart, usePricing, useSheetEntry } from './data/hooks.ts';
export { CustomAmountSheet, type CustomAmountSheetProps } from './menu/CustomAmountSheet.tsx';
export { MenuGrid, type MenuGridProps } from './menu/MenuGrid.tsx';
export { needsChoices } from './menu/menu-view.ts';
export { ProductCard } from './menu/ProductCard.tsx';
export { PickerBody, ProductSheet, type ProductSheetProps } from './menu/ProductSheet.tsx';
export { initialPick, quickLine, type ProductPick } from './menu/product-pick.ts';
export { placeOrder, type PlaceOrderInput } from './mutations.ts';
export { TapToPayProvider } from './tap-to-pay/TapToPayProvider';
export { useTapToPay } from './tap-to-pay/context.ts';
export { TAP_TO_PAY_NAME } from './tap-to-pay/tap-name.ts';
