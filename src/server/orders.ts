/**
 * Orders.
 *
 * An order records what a point of sale asked for. It does not move stock:
 * only a recorded sale, a transfer, logged waste or an import/export does.
 * Keeping orders out of the ledger means on-hand never double-counts an
 * order that later became a sale.
 */

import { and, desc, eq, sql } from 'drizzle-orm';

import { db } from '@/db';
import { orders, pointsOfSale, recipes } from '@/db/schema';

import { paginate, type Pagination } from './shared';

export type BackendOrderRow = {
  ID: number;
  PosID: number;
  RecipeID: number;
  Price: number;
  CreatedAt: string;
};

export type OrderInput = { posId: number; recipeId: number; price?: number };

const selection = {
  ID: orders.id,
  PosID: orders.posId,
  RecipeID: orders.recipeId,
  Price: orders.price,
  CreatedAt: orders.createdAt,
};

function row(r: Record<string, unknown>): BackendOrderRow {
  return {
    ID: Number(r.ID),
    PosID: Number(r.PosID),
    RecipeID: Number(r.RecipeID),
    Price: Number(r.Price ?? 0),
    CreatedAt: (r.CreatedAt instanceof Date ? r.CreatedAt : new Date()).toISOString(),
  };
}

export async function listOrders(
  tenantId: number,
  filters: { search?: string; page?: number; limit?: number } = {},
): Promise<{ items: BackendOrderRow[]; pagination: Pagination }> {
  const page = Math.max(1, filters.page ?? 1);
  const limit = Math.max(1, filters.limit ?? 10);
  const needle = filters.search?.trim();
  // The subqueries carry the tenant filter as well. The outer filter already
  // settles which orders are visible; repeating it inside means a recipe or
  // till name from another tenant can never decide whether a row matches.
  const where = needle
    ? and(
        eq(orders.tenantId, tenantId),
        sql`(exists (
          select 1 from ${recipes} r where r.id = ${orders.recipeId} and r.tenant_id = ${tenantId} and r.name ilike ${'%' + needle + '%'}
        ) or exists (
          select 1 from ${pointsOfSale} p where p.id = ${orders.posId} and p.tenant_id = ${tenantId} and (p.name ilike ${'%' + needle + '%'} or p.location ilike ${'%' + needle + '%'})
        ))`,
      )
    : eq(orders.tenantId, tenantId);

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(orders)
    .where(where);

  const rows = await db
    .select(selection)
    .from(orders)
    .where(where)
    .orderBy(desc(orders.createdAt), desc(orders.id))
    .limit(limit)
    .offset((page - 1) * limit);

  return { items: rows.map(row), pagination: paginate(Number(count), page, limit) };
}

export async function getOrder(
  tenantId: number,
  id: number,
): Promise<BackendOrderRow | null> {
  const [found] = await db
    .select(selection)
    .from(orders)
    .where(and(eq(orders.id, id), eq(orders.tenantId, tenantId)));
  return found ? row(found) : null;
}

/**
 * Both ids an order points at must be this tenant's.
 *
 * An order carries a till and a recipe. Without this check a caller could
 * post a guessed recipe id and have one tenant's order quote another
 * tenant's recipe.
 */
async function orderParentsInTenant(
  tenantId: number,
  posId: number,
  recipeId: number,
): Promise<boolean> {
  const [[pos], [recipe]] = await Promise.all([
    db
      .select({ id: pointsOfSale.id })
      .from(pointsOfSale)
      .where(and(eq(pointsOfSale.id, posId), eq(pointsOfSale.tenantId, tenantId))),
    db
      .select({ id: recipes.id })
      .from(recipes)
      .where(and(eq(recipes.id, recipeId), eq(recipes.tenantId, tenantId))),
  ]);
  return Boolean(pos && recipe);
}

export async function createOrder(
  tenantId: number,
  input: OrderInput,
): Promise<BackendOrderRow | null> {
  const posId = Number(input.posId);
  const recipeId = Number(input.recipeId);
  if (!(await orderParentsInTenant(tenantId, posId, recipeId))) return null;

  const [created] = await db
    .insert(orders)
    .values({
      tenantId,
      posId,
      recipeId,
      price: Math.round(Number(input.price ?? 0)),
    })
    .returning();
  return row({ ID: created.id, PosID: created.posId, RecipeID: created.recipeId, Price: created.price, CreatedAt: created.createdAt });
}

export async function updateOrder(
  tenantId: number,
  id: number,
  input: Partial<OrderInput>,
): Promise<BackendOrderRow | null> {
  const [existing] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, id), eq(orders.tenantId, tenantId)));
  if (!existing) return null;

  const posId = input.posId !== undefined ? Number(input.posId) : existing.posId;
  const recipeId =
    input.recipeId !== undefined ? Number(input.recipeId) : existing.recipeId;
  if (!(await orderParentsInTenant(tenantId, posId, recipeId))) return null;

  await db
    .update(orders)
    .set({
      posId,
      recipeId,
      price: input.price !== undefined ? Math.round(Number(input.price)) : existing.price,
    })
    .where(and(eq(orders.id, id), eq(orders.tenantId, tenantId)));
  return getOrder(tenantId, id);
}

export async function deleteOrder(tenantId: number, id: number): Promise<boolean> {
  const gone = await db
    .delete(orders)
    .where(and(eq(orders.id, id), eq(orders.tenantId, tenantId)))
    .returning({ id: orders.id });
  return gone.length > 0;
}
