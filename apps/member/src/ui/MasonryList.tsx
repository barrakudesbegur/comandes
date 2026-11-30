import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import type { ReactElement, ReactNode } from 'react';
import { useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

import { masonryColumns } from '@/platform/layout';

export interface MasonryListProps<T> {
  readonly data: readonly T[];
  readonly renderItem: (item: T, index: number) => ReactElement;
  readonly keyExtractor: (item: T) => string;
  /** Columns; by default as many ~340 px columns as fit the width. */
  readonly columns?: number;
  /** The space between cards, both ways. */
  readonly gap?: number;
  readonly contentPadding?: { readonly top?: number; readonly bottom?: number; readonly horizontal?: number };
  readonly ListEmptyComponent?: ReactElement;
  readonly ListHeaderComponent?: ReactElement;
  readonly style?: StyleProp<ViewStyle>;
}

/**
 * The bar view's queue (screens.md › Queue): columns where each ticket goes into the shortest column so far, so long
 * tickets leave no gaps. FlashList v2's `masonry` layout, recycled, so a busy night's queue stays smooth. Items
 * keep their order: the oldest first, reading across.
 */
export function MasonryList<T>({
  data,
  renderItem,
  keyExtractor,
  columns,
  gap = 14,
  contentPadding = {},
  ListEmptyComponent,
  ListHeaderComponent,
  style,
}: MasonryListProps<T>): ReactNode {
  const { width } = useWindowDimensions();
  const numColumns = columns ?? masonryColumns(width);
  const half = gap / 2;
  const render: ListRenderItem<T> = ({ item, index }) => (
    <View style={{ padding: half }}>{renderItem(item, index)}</View>
  );
  return (
    <FlashList
      masonry
      numColumns={numColumns}
      data={data}
      renderItem={render}
      keyExtractor={keyExtractor}
      style={style}
      contentContainerStyle={{
        // Each card is padded by half the gap, so the outer padding gives that half back.
        paddingTop: Math.max(0, (contentPadding.top ?? 0) - half),
        paddingBottom: Math.max(0, (contentPadding.bottom ?? 0) - half),
        paddingHorizontal: Math.max(0, (contentPadding.horizontal ?? 0) - half),
      }}
      {...(ListEmptyComponent === undefined ? {} : { ListEmptyComponent })}
      {...(ListHeaderComponent === undefined ? {} : { ListHeaderComponent })}
    />
  );
}
