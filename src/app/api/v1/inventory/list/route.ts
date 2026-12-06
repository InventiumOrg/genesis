import { NextResponse } from 'next/server';

import {
  badRequest,
  data,
  handle,
  listParams,
  notFound,
  num,
  one,
  readBody,
  apiPrincipal,
  unauthorized,
} from '@/server/http';
import { listInventory } from '@/server/inventory';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  return handle(async () => {
    const { items, pagination } = await listInventory(p.tenantId, listParams(request, 5));
    return NextResponse.json({ items: items, pagination });
  });
}
