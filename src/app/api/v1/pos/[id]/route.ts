import { NextResponse } from 'next/server';

import { canSeePos, canWrite } from '@/lib/roles';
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
import { getPos, updatePos, deletePos } from '@/server/pos';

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
    // IM-44: an outlet role sees the tills it is assigned, not every till in
    // the tenant. A till outside that list reads as not found, the same answer
    // a stranger's till gives, so the response does not reveal that it exists.
    if (!canSeePos(p, id)) return notFound('Point of sale');
    const found = await getPos(p.tenantId, id);
    return found ? data(found) : notFound('Point of sale');
  });
}

export async function PUT(request: Request, ctx: Ctx) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  if (!canWrite(p)) return forbidden();
  return handle(async () => {
    const id = await idFrom(ctx);
    if (id === null) return badRequest('Invalid id');
    // IM-44: an outlet role sees the tills it is assigned, not every till in
    // the tenant. A till outside that list reads as not found, the same answer
    // a stranger's till gives, so the response does not reveal that it exists.
    if (!canSeePos(p, id)) return notFound('Point of sale');
    const body = await readBody(request);
    const payload = {
      name: one(body, 'name', 'Name') ?? '',
      location: one(body, 'location', 'Location'),
      status: one(body, 'status', 'Status'),
      warehouseId: num(one(body, 'warehouseId', 'WarehouseID', 'warehouse_id')) ?? null,
      latitude: nullableNum(body, 'latitude', 'Latitude'),
      longitude: nullableNum(body, 'longitude', 'Longitude'),
    };
    const updated = await updatePos(p.tenantId, id, payload);
    return updated ? data(updated) : notFound('Point of sale');
  });
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  if (!canWrite(p)) return forbidden();
  return handle(async () => {
    const id = await idFrom(ctx);
    if (id === null) return badRequest('Invalid id');
    // IM-44: an outlet role sees the tills it is assigned, not every till in
    // the tenant. A till outside that list reads as not found, the same answer
    // a stranger's till gives, so the response does not reveal that it exists.
    if (!canSeePos(p, id)) return notFound('Point of sale');
    const gone = await deletePos(p.tenantId, id);
    return gone ? NextResponse.json({ data: { id } }) : notFound('Point of sale');
  });
}
