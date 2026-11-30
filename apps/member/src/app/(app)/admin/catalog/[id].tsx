import { Redirect, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';

import { CategoryId, ProductId } from '@comandes/contract';

import { ProductEditorScreen } from '@/features/admin/catalog/ProductEditorScreen';

/** `/admin/catalog/new` (optionally `?categoryId=`) or `/admin/catalog/prd_…`. */
export default function ProductRoute(): ReactNode {
  const params = useLocalSearchParams<{ id: string; categoryId?: string }>();
  const category = CategoryId.safeParse(params.categoryId);
  if (params.id === 'new') {
    return <ProductEditorScreen {...(category.success ? { categoryId: category.data } : {})} />;
  }
  const parsed = ProductId.safeParse(params.id);
  if (!parsed.success) return <Redirect href="/admin/catalog" />;
  return <ProductEditorScreen productId={parsed.data} />;
}
