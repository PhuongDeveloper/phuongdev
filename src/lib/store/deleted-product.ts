// Keep the product row for orders and fulfilment while removing it from the catalog.
export const DELETED_PRODUCT_SLUG_PREFIX = 'deleted--';

export function deletedProductSlug(id: string) {
  return `${DELETED_PRODUCT_SLUG_PREFIX}${id}`;
}

export function isDeletedProductSlug(slug: string | null | undefined) {
  return Boolean(slug?.startsWith(DELETED_PRODUCT_SLUG_PREFIX));
}
