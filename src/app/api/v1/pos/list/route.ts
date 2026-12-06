import { NextResponse } from 'next/server';

import { posScope } from '@/lib/roles';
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
import { listPos } from '@/server/pos';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  return handle(async () => {
    const { items, pagination } = await listPos(p.tenantId, { ...listParams(request, 10), posIds: posScope(p) });
    return NextResponse.json({ posList: items, pagination });
  });
}
