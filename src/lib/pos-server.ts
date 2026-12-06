/** Point-of-sale reads for Server Components, straight from Postgres. */

import { listPos } from '@/server/pos';
import { requirePrincipal } from '@/server/session';

import { uiPagination, type UiPagination } from './pagination';
import { POS, POSFilters, POS_PER_PAGE, mapBackendPOS } from './pos';

export async function fetchPosListServer(
  filters: POSFilters = {},
): Promise<{ posList: POS[]; pagination: UiPagination }> {
  const { tenantId } = await requirePrincipal();
  const { search = '', page = 1, limit = POS_PER_PAGE } = filters;
  const { items, pagination } = await listPos(tenantId, { search, page, limit });
  return {
    posList: items.map((p) => mapBackendPOS(p)),
    pagination: uiPagination(pagination),
  };
}
