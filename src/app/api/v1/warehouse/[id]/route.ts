import { NextResponse } from 'next/server';

import { canSeeWarehouse, canWrite } from '@/lib/roles';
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
import { getWarehouse, updateWarehouse, deleteWarehouse } from '@/server/warehouses';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function idFrom(ctx: Ctx): Promise<number | null> {
  const { id } = await ctx.params;
  const n = Number.parseInt(id, 10);
  return Number.isFinite(n) ? n : null;
}

export async function GET(_request: Request, ctx: Ctx) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  return handle(async () => {
    const id = await idFrom(ctx);
    if (id === null) return badRequest('Invalid id');
    // IM-44: a warehouse role sees the warehouses it is assigned. One outside
    // that list reads as not found, which is what it is from here.
    if (!canSeeWarehouse(p, id)) return notFound('Warehouse');
    const found = await getWarehouse(p.tenantId, id);
    return found ? data(found) : notFound('Warehouse');
  });
}

export async function PUT(request: Request, ctx: Ctx) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  if (!canWrite(p)) return forbidden();
  return handle(async () => {
    const id = await idFrom(ctx);
    if (id === null) return badRequest('Invalid id');
    // IM-44: a warehouse role sees the warehouses it is assigned. One outside
    // that list reads as not found, which is what it is from here.
    if (!canSeeWarehouse(p, id)) return notFound('Warehouse');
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
    const updated = await updateWarehouse(p.tenantId, id, payload);
    return updated ? data(updated) : notFound('Warehouse');
  });
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  if (!canWrite(p)) return forbidden();
  return handle(async () => {
    const id = await idFrom(ctx);
    if (id === null) return badRequest('Invalid id');
    // IM-44: a warehouse role sees the warehouses it is assigned. One outside
    // that list reads as not found, which is what it is from here.
    if (!canSeeWarehouse(p, id)) return notFound('Warehouse');
    const gone = await deleteWarehouse(p.tenantId, id);
    return gone ? NextResponse.json({ data: { id } }) : notFound('Warehouse');
  });
}
