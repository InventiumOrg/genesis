/**
 * Inventory reads and writes for Server Components.
 *
 * These used to call a REST service over HTTP. They now query Postgres in the
 * same process; the signatures and the shapes the screens read are unchanged,
 * which is the whole point of keeping this module as the seam. When inventory
 * becomes its own service again, only the bodies go back to `fetch`.
 *
 * This is also where the tenant is resolved. These functions run inside a
 * request, so they can read the session; everything in `src/server` cannot and
 * demands a `tenantId` instead. That split is deliberate: the layer that
 * touches the database can never answer without being told who is asking, and
 * the screens above do not have to carry the id through every prop.
 */

import { requirePrincipal } from '@/server/session';

import {
  createInventoryItem,
  deleteInventoryItem as deleteItem,
  getInventoryItem,
  inventoryByLocation,
  inventoryStatusCounts,
  listInventory,
  movementsByReason,
  updateInventoryItem as updateItem,
  type LocationStock,
  type MovementReason,
} from '@/server/inventory';

import { InventoryItem, InventoryFilters, ITEMS_PER_PAGE, mapBackendItem } from './inventory';
import { uiPagination, type UiPagination } from './pagination';

export type { LocationStock, MovementReason };

/** Everything the inventory screen reads, in one call. */
export async function fetchInventoryOverviewServer(days = 14): Promise<{
  days: number;
  counts: { total: number; inStock: number; lowStock: number; outOfStock: number };
  byLocation: LocationStock[];
  movements: MovementReason[];
  attention: InventoryItem[];
}> {
  const { tenantId } = await requirePrincipal();
  const [counts, byLocation, movements, lowStock, outOfStock] = await Promise.all([
    inventoryStatusCounts(tenantId),
    inventoryByLocation(tenantId),
    movementsByReason(tenantId, days),
    // The two worst states are read as lists, not just counted, because the
    // screen names the lines rather than reporting how many there are.
    listInventory(tenantId, { status: 'Low Stock', page: 1, limit: 50 }),
    listInventory(tenantId, { status: 'Out of Stock', page: 1, limit: 50 }),
  ]);

  // Empty before low: a line at zero stops a sale, a line running down does not.
  const attention = [...outOfStock.items, ...lowStock.items]
    .map(mapBackendItem)
    .slice(0, 12);

  return { days, counts, byLocation, movements, attention };
}

export async function fetchInventoryItemsServer(filters: InventoryFilters = {}): Promise<{
  items: InventoryItem[];
  pagination: UiPagination;
}> {
  const { tenantId } = await requirePrincipal();
  const { search = '', status = 'All', page = 1, limit = ITEMS_PER_PAGE } = filters;
  const { items, pagination } = await listInventory(tenantId, { search, status, page, limit });
  return { items: items.map(mapBackendItem), pagination: uiPagination(pagination) };
}

export async function fetchInventoryItemServer(id: number): Promise<InventoryItem> {
  const { tenantId } = await requirePrincipal();
  const found = await getInventoryItem(tenantId, id);
  // Another tenant's item reads as not found, which is what it is from here.
  if (!found) throw new Error(`Inventory item ${id} not found`);
  return mapBackendItem(found);
}

export async function createInventoryItemServer(
  item: Omit<InventoryItem, 'id'>,
): Promise<InventoryItem> {
  const { tenantId } = await requirePrincipal();
  const created = await createInventoryItem(tenantId, {
    name: item.name,
    unit: item.unit,
    measure: item.measure,
    category: item.category,
    location: item.location ?? item.supplier,
    quantity: item.quantity,
  });
  return mapBackendItem(created);
}

export async function updateInventoryItemServer(
  id: number,
  item: Partial<InventoryItem>,
): Promise<InventoryItem> {
  const { tenantId } = await requirePrincipal();
  const updated = await updateItem(tenantId, id, {
    name: item.name,
    unit: item.unit,
    measure: item.measure,
    category: item.category,
    location: item.location ?? item.supplier,
    quantity: item.quantity,
  });
  if (!updated) throw new Error(`Inventory item ${id} not found`);
  return mapBackendItem(updated);
}

export async function deleteInventoryItemServer(id: number): Promise<void> {
  const { tenantId } = await requirePrincipal();
  const gone = await deleteItem(tenantId, id);
  if (!gone) throw new Error(`Inventory item ${id} not found`);
}
