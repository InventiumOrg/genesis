import { NextResponse } from 'next/server';

import { canWrite } from '@/lib/roles';
import {
  apiPrincipal,
  badRequest,
  data,
  forbidden,
  handle,
  listParams,
  notFound,
  nullableNum,
  num,
  one,
  readBody,
  unauthorized,
} from '@/server/http';
import { createPos } from '@/server/pos';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  if (!canWrite(p)) return forbidden();
  return handle(async () => {
    const body = await readBody(request);
    const payload = {
      name: one(body, 'name', 'Name') ?? '',
      location: one(body, 'location', 'Location'),
      status: one(body, 'status', 'Status'),
      warehouseId: num(one(body, 'warehouseId', 'WarehouseID', 'warehouse_id')) ?? null,
      latitude: nullableNum(body, 'latitude', 'Latitude'),
      longitude: nullableNum(body, 'longitude', 'Longitude'),
    };
    if (!payload.name.trim()) return badRequest('A name is required');
    // A `null` here means an id in the body named a row this tenant does not
    // own. It reads as a bad request rather than a 404: the caller sent a
    // reference that is not theirs to use, and saying which id was rejected
    // would confirm that it exists somewhere.
    const created = await createPos(p.tenantId, payload);
    if (!created) return badRequest('That warehouse is not available to you');
    return data(created, 201);
  });
}
