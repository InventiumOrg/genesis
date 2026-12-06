/**
 * Warehouses and their storage rooms.
 *
 * Every function here takes `tenantId` first, and every query filters by it.
 * It is a required parameter rather than something the module looks up for
 * itself, so a caller that has not established who is asking cannot compile.
 */

import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { storageRooms, warehouses } from '@/db/schema';

import { paginate, type Pagination } from './shared';

export type BackendWarehouseRow = {
  ID: number;
  Name: string;
  Address: string;
  Ward: string;
  District: string;
  City: string;
  Country: string;
  /** Null when nobody recorded them; never defaulted to 0, which is a place. */
  Latitude: number | null;
  Longitude: number | null;
  CreatedAt: string;
};

export type WarehouseInput = {
  name: string;
  address?: string;
  ward?: string;
  district?: string;
  city?: string;
  country?: string;
  latitude?: number | null;
  longitude?: number | null;
};

function row(r: typeof warehouses.$inferSelect): BackendWarehouseRow {
  return {
    ID: r.id,
    Name: r.name,
    Address: r.address,
    Ward: r.ward,
    District: r.district,
    City: r.city,
    Country: r.country,
    Latitude: r.latitude,
    Longitude: r.longitude,
    CreatedAt: r.createdAt.toISOString(),
  };
}

export async function listWarehouses(
  tenantId: number,
  filters: {
    search?: string;
    page?: number;
    limit?: number;
    /**
     * The warehouses this person is assigned, or `null` for no limit.
     *
     * `null` is the admin's answer and `[]` is a real one: a warehouse member
     * with nothing assigned yet sees nothing.
     */
    warehouseIds?: number[] | null;
  } = {},
): Promise<{ items: BackendWarehouseRow[]; pagination: Pagination }> {
  const page = Math.max(1, filters.page ?? 1);
  const limit = Math.max(1, filters.limit ?? 10);
  const needle = filters.search?.trim();
  const assigned =
    filters.warehouseIds === undefined || filters.warehouseIds === null
      ? undefined
      : filters.warehouseIds.length === 0
        ? sql`false`
        : inArray(warehouses.id, filters.warehouseIds);
  // The tenant filter is first and unconditional; the rest narrows inside it.
  const where = and(
    eq(warehouses.tenantId, tenantId),
    assigned,
    needle
      ? or(
          ilike(warehouses.name, `%${needle}%`),
          ilike(warehouses.city, `%${needle}%`),
          ilike(warehouses.district, `%${needle}%`),
        )
      : undefined,
  );

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(warehouses)
    .where(where);

  const rows = await db
    .select()
    .from(warehouses)
    .where(where)
    .orderBy(desc(warehouses.id))
    .limit(limit)
    .offset((page - 1) * limit);

  return { items: rows.map(row), pagination: paginate(Number(count), page, limit) };
}

export async function getWarehouse(
  tenantId: number,
  id: number,
): Promise<BackendWarehouseRow | null> {
  const [found] = await db
    .select()
    .from(warehouses)
    .where(and(eq(warehouses.id, id), eq(warehouses.tenantId, tenantId)));
  return found ? row(found) : null;
}

export async function createWarehouse(
  tenantId: number,
  input: WarehouseInput,
): Promise<BackendWarehouseRow> {
  const [created] = await db
    .insert(warehouses)
    .values({
      tenantId,
      name: input.name,
      address: input.address ?? '',
      ward: input.ward ?? '',
      district: input.district ?? '',
      city: input.city ?? '',
      country: input.country ?? '',
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
    })
    .returning();
  return row(created);
}

export async function updateWarehouse(
  tenantId: number,
  id: number,
  input: Partial<WarehouseInput>,
): Promise<BackendWarehouseRow | null> {
  const [existing] = await db
    .select()
    .from(warehouses)
    .where(and(eq(warehouses.id, id), eq(warehouses.tenantId, tenantId)));
  if (!existing) return null;
  const [updated] = await db
    .update(warehouses)
    .set({
      name: input.name ?? existing.name,
      address: input.address ?? existing.address,
      ward: input.ward ?? existing.ward,
      district: input.district ?? existing.district,
      city: input.city ?? existing.city,
      country: input.country ?? existing.country,
      latitude: input.latitude === undefined ? existing.latitude : input.latitude,
      longitude: input.longitude === undefined ? existing.longitude : input.longitude,
    })
    .where(and(eq(warehouses.id, id), eq(warehouses.tenantId, tenantId)))
    .returning();
  return row(updated);
}

export async function deleteWarehouse(tenantId: number, id: number): Promise<boolean> {
  const gone = await db
    .delete(warehouses)
    .where(and(eq(warehouses.id, id), eq(warehouses.tenantId, tenantId)))
    .returning({ id: warehouses.id });
  return gone.length > 0;
}

export async function listStorageRooms(tenantId: number, warehouseId: number) {
  const rows = await db
    .select()
    .from(storageRooms)
    .where(
      and(eq(storageRooms.warehouseId, warehouseId), eq(storageRooms.tenantId, tenantId)),
    )
    .orderBy(storageRooms.id);
  return rows.map((r) => ({
    ID: r.id,
    WarehouseID: r.warehouseId,
    Name: r.name,
    CreatedAt: r.createdAt.toISOString(),
  }));
}

export async function createStorageRoom(
  tenantId: number,
  warehouseId: number,
  name: string,
) {
  // The parent warehouse must be in this tenant, or a guessed id would attach
  // a room to someone else's warehouse.
  const parent = await getWarehouse(tenantId, warehouseId);
  if (!parent) return null;

  const [created] = await db
    .insert(storageRooms)
    .values({ tenantId, warehouseId, name })
    .returning();
  return {
    ID: created.id,
    WarehouseID: created.warehouseId,
    Name: created.name,
    CreatedAt: created.createdAt.toISOString(),
  };
}

export async function deleteStorageRoom(tenantId: number, id: number): Promise<boolean> {
  const gone = await db
    .delete(storageRooms)
    .where(and(eq(storageRooms.id, id), eq(storageRooms.tenantId, tenantId)))
    .returning({ id: storageRooms.id });
  return gone.length > 0;
}
