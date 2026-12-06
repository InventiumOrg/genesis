/**
 * Points of sale. An inactive terminal is out of play, never an alarm.
 *
 * Every function takes `tenantId` first and every query filters by it, the
 * same shape as `warehouses.ts`. The join to `warehouses` is scoped too: a
 * till may only ever name a warehouse its own tenant owns.
 */

import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { pointsOfSale, warehouses } from '@/db/schema';

import { paginate, type Pagination } from './shared';

export type BackendPosRow = {
  ID: number;
  Name: string;
  Location: string;
  Status: string;
  WarehouseID: number | null;
  WarehouseName: string;
  /** Null when nobody recorded them; never defaulted to 0, which is a place. */
  Latitude: number | null;
  Longitude: number | null;
  CreatedAt: string;
};

export type PosInput = {
  name: string;
  location?: string;
  status?: string;
  warehouseId?: number | null;
  latitude?: number | null;
  longitude?: number | null;
};

const selection = {
  ID: pointsOfSale.id,
  Name: pointsOfSale.name,
  Location: pointsOfSale.location,
  Status: pointsOfSale.status,
  WarehouseID: pointsOfSale.warehouseId,
  WarehouseName: sql<string>`coalesce(${warehouses.name}, '')`,
  Latitude: pointsOfSale.latitude,
  Longitude: pointsOfSale.longitude,
  CreatedAt: pointsOfSale.createdAt,
};

function row(r: Record<string, unknown>): BackendPosRow {
  return {
    ID: Number(r.ID),
    Name: String(r.Name ?? ''),
    Location: String(r.Location ?? ''),
    Status: String(r.Status ?? 'active'),
    WarehouseID: r.WarehouseID == null ? null : Number(r.WarehouseID),
    WarehouseName: String(r.WarehouseName ?? ''),
    Latitude: r.Latitude == null ? null : Number(r.Latitude),
    Longitude: r.Longitude == null ? null : Number(r.Longitude),
    CreatedAt: (r.CreatedAt instanceof Date ? r.CreatedAt : new Date()).toISOString(),
  };
}

/** The join condition, scoped so a till cannot show another tenant's warehouse. */
const joinWarehouse = (tenantId: number) =>
  and(eq(pointsOfSale.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId));

export async function listPos(
  tenantId: number,
  filters: {
    search?: string;
    page?: number;
    limit?: number;
    /**
     * The tills this person is assigned, or `null` for no limit.
     *
     * `null` is the admin's answer and `[]` is a real one: a till worker with
     * no till assigned yet sees nothing, which is why absent and empty must
     * not be treated the same.
     */
    posIds?: number[] | null;
  } = {},
): Promise<{ items: BackendPosRow[]; pagination: Pagination }> {
  const page = Math.max(1, filters.page ?? 1);
  const limit = Math.max(1, filters.limit ?? 10);
  const needle = filters.search?.trim();
  const assigned =
    filters.posIds === undefined || filters.posIds === null
      ? undefined
      : filters.posIds.length === 0
        ? sql`false`
        : inArray(pointsOfSale.id, filters.posIds);
  const where = and(
    eq(pointsOfSale.tenantId, tenantId),
    assigned,
    needle
      ? or(
          ilike(pointsOfSale.name, `%${needle}%`),
          ilike(pointsOfSale.location, `%${needle}%`),
        )
      : undefined,
  );

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(pointsOfSale)
    .where(where);

  const rows = await db
    .select(selection)
    .from(pointsOfSale)
    .leftJoin(warehouses, joinWarehouse(tenantId))
    .where(where)
    .orderBy(desc(pointsOfSale.id))
    .limit(limit)
    .offset((page - 1) * limit);

  return { items: rows.map(row), pagination: paginate(Number(count), page, limit) };
}

export async function getPos(tenantId: number, id: number): Promise<BackendPosRow | null> {
  const [found] = await db
    .select(selection)
    .from(pointsOfSale)
    .leftJoin(warehouses, joinWarehouse(tenantId))
    .where(and(eq(pointsOfSale.id, id), eq(pointsOfSale.tenantId, tenantId)));
  return found ? row(found) : null;
}

/**
 * Whether a warehouse id may be attached to a till in this tenant.
 *
 * `null` clears the link and is always allowed. Any other id has to belong
 * here, or a guessed number would point a till at a stranger's warehouse.
 */
async function warehouseInTenant(
  tenantId: number,
  warehouseId: number | null,
): Promise<boolean> {
  if (warehouseId == null) return true;
  const [found] = await db
    .select({ id: warehouses.id })
    .from(warehouses)
    .where(and(eq(warehouses.id, warehouseId), eq(warehouses.tenantId, tenantId)));
  return Boolean(found);
}

export async function createPos(
  tenantId: number,
  input: PosInput,
): Promise<BackendPosRow | null> {
  const warehouseId = input.warehouseId ?? null;
  if (!(await warehouseInTenant(tenantId, warehouseId))) return null;

  const [created] = await db
    .insert(pointsOfSale)
    .values({
      tenantId,
      name: input.name,
      location: input.location ?? '',
      status: input.status ?? 'active',
      warehouseId,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
    })
    .returning({ id: pointsOfSale.id });
  return getPos(tenantId, created.id);
}

export async function updatePos(
  tenantId: number,
  id: number,
  input: Partial<PosInput>,
): Promise<BackendPosRow | null> {
  const [existing] = await db
    .select()
    .from(pointsOfSale)
    .where(and(eq(pointsOfSale.id, id), eq(pointsOfSale.tenantId, tenantId)));
  if (!existing) return null;

  const warehouseId =
    input.warehouseId === undefined ? existing.warehouseId : input.warehouseId;
  if (!(await warehouseInTenant(tenantId, warehouseId))) return null;

  await db
    .update(pointsOfSale)
    .set({
      name: input.name ?? existing.name,
      location: input.location ?? existing.location,
      status: input.status ?? existing.status,
      warehouseId,
      latitude: input.latitude === undefined ? existing.latitude : input.latitude,
      longitude: input.longitude === undefined ? existing.longitude : input.longitude,
    })
    .where(and(eq(pointsOfSale.id, id), eq(pointsOfSale.tenantId, tenantId)));
  return getPos(tenantId, id);
}

export async function deletePos(tenantId: number, id: number): Promise<boolean> {
  const gone = await db
    .delete(pointsOfSale)
    .where(and(eq(pointsOfSale.id, id), eq(pointsOfSale.tenantId, tenantId)))
    .returning({ id: pointsOfSale.id });
  return gone.length > 0;
}
