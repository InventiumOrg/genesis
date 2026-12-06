import { NextResponse } from 'next/server';

import { warehouseScope } from '@/lib/roles';
import {
  apiPrincipal,
  badRequest,
  data,
  handle,
  listParams,
  notFound,
  num,
  one,
  readBody,
  unauthorized,
} from '@/server/http';
import { listWarehouses } from '@/server/warehouses';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  return handle(async () => {
    const { items, pagination } = await listWarehouses(p.tenantId, { ...listParams(request, 10), warehouseIds: warehouseScope(p) });
    return NextResponse.json({ warehouses: items, pagination });
  });
}
