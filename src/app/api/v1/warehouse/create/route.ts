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
import { createWarehouse } from '@/server/warehouses';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  if (!canWrite(p)) return forbidden();
  return handle(async () => {
    const body = await readBody(request);
    const payload = {
      name: one(body, 'name', 'Name') ?? '',
      address: one(body, 'address', 'Address'),
      ward: one(body, 'ward', 'Ward'),
      district: one(body, 'district', 'District'),
      city: one(body, 'city', 'City'),
      country: one(body, 'country', 'Country'),
      latitude: nullableNum(body, 'latitude', 'Latitude'),
      longitude: nullableNum(body, 'longitude', 'Longitude'),
    };
    if (!payload.name.trim()) return badRequest('A name is required');
    return data(await createWarehouse(p.tenantId, payload), 201);
  });
}
