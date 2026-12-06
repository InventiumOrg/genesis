/**
 * Inventory import and export.
 *
 * Unlike an order, a transaction moves real stock, so each one writes its
 * movement in the same transaction that records it: an import adds, an export
 * takes away. The list is cursor-paginated by id, which is what the existing
 * transaction screens expect.
 */

import { and, desc, eq, lt, sql } from 'drizzle-orm';

import { db } from '@/db';
import { inventoryItems, inventoryTransactions, stockMovements } from '@/db/schema';

import { q } from './shared';

export type BackendTransactionRow = {
  id: string;
  type: 'IMPORT' | 'EXPORT';
  source: string;
  destination: string;
  createdAt: string;
  inventoryId: string;
  inventoryMeasure: string;
  inventoryCategory: string;
  inventoryUnit: string;
  quantity: number;
  status: string;
};

export type TransactionInput = {
  type: 'IMPORT' | 'EXPORT';
  inventoryId: number | string;
  quantity: number;
  source?: string;
  destination?: string;
  status?: string;
};

const selection = {
  id: inventoryTransactions.id,
  type: inventoryTransactions.type,
  source: inventoryTransactions.source,
  destination: inventoryTransactions.destination,
  createdAt: inventoryTransactions.createdAt,
  inventoryId: inventoryTransactions.inventoryItemId,
  quantity: inventoryTransactions.quantity,
  status: inventoryTransactions.status,
  inventoryMeasure: inventoryItems.measure,
  inventoryCategory: inventoryItems.category,
  inventoryUnit: inventoryItems.unit,
};

function row(r: Record<string, unknown>): BackendTransactionRow {
  return {
    id: String(r.id),
    type: String(r.type).toUpperCase() === 'EXPORT' ? 'EXPORT' : 'IMPORT',
    source: String(r.source ?? ''),
    destination: String(r.destination ?? ''),
    createdAt: (r.createdAt instanceof Date ? r.createdAt : new Date()).toISOString(),
    inventoryId: String(r.inventoryId ?? ''),
    inventoryMeasure: String(r.inventoryMeasure ?? ''),
    inventoryCategory: String(r.inventoryCategory ?? ''),
    inventoryUnit: String(r.inventoryUnit ?? ''),
    quantity: q(Number(r.quantity ?? 0)),
    status: String(r.status ?? ''),
  };
}

/** The join to the item, scoped: a movement may only name this tenant's item. */
const joinItem = (tenantId: number) =>
  and(
    eq(inventoryTransactions.inventoryItemId, inventoryItems.id),
    eq(inventoryItems.tenantId, tenantId),
  );

export async function listTransactions(
  tenantId: number,
  params: {
    inventoryId: number;
    type?: 'IMPORT' | 'EXPORT';
    limit?: number;
    cursor?: string;
  },
): Promise<{ transactions: BackendTransactionRow[]; count: number; nextCursor?: string }> {
  const limit = Math.min(Math.max(1, params.limit ?? 20), 100);
  const cursorId = params.cursor ? Number(params.cursor) : undefined;

  // `inventoryId` arrives from the query string, so it is a guess until the
  // tenant filter says otherwise. Filtering on the transaction's own tenant
  // column means a stranger's item id simply returns nothing.
  const base = and(
    eq(inventoryTransactions.tenantId, tenantId),
    eq(inventoryTransactions.inventoryItemId, params.inventoryId),
    params.type ? eq(inventoryTransactions.type, params.type) : undefined,
  );
  const where = and(base, cursorId ? lt(inventoryTransactions.id, cursorId) : undefined);

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryTransactions)
    .where(base);

  const rows = await db
    .select(selection)
    .from(inventoryTransactions)
    .leftJoin(inventoryItems, joinItem(tenantId))
    .where(where)
    .orderBy(desc(inventoryTransactions.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit).map(row);
  const nextCursor = rows.length > limit ? String(rows[limit - 1].id) : undefined;

  return { transactions: page, count: Number(count), nextCursor };
}

export async function createTransaction(
  tenantId: number,
  input: TransactionInput,
): Promise<BackendTransactionRow | null> {
  const inventoryItemId = Number(input.inventoryId);
  const type = String(input.type).toUpperCase() === 'EXPORT' ? 'EXPORT' : 'IMPORT';
  const quantity = Math.abs(Number(input.quantity));

  // The item has to be this tenant's before anything is written. Both rows
  // below carry its stock, and a movement against a stranger's item would
  // change a number on someone else's screen.
  const [item] = await db
    .select({ id: inventoryItems.id })
    .from(inventoryItems)
    .where(
      and(eq(inventoryItems.id, inventoryItemId), eq(inventoryItems.tenantId, tenantId)),
    );
  if (!item) return null;

  const id = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(inventoryTransactions)
      .values({
        tenantId,
        type,
        inventoryItemId,
        source: input.source ?? '',
        destination: input.destination ?? '',
        quantity,
        status: input.status ?? 'COMPLETED',
      })
      .returning();

    await tx.insert(stockMovements).values({
      tenantId,
      inventoryItemId,
      delta: q(type === 'IMPORT' ? quantity : -quantity),
      reason: type.toLowerCase(),
      refType: 'transaction',
      refId: created.id,
      note: `${type === 'IMPORT' ? 'Imported from' : 'Exported to'} ${
        (type === 'IMPORT' ? input.source : input.destination) || 'unspecified'
      }`,
      occurredAt: created.createdAt,
    });

    return created.id;
  });

  return getTransaction(tenantId, id);
}

export async function getTransaction(
  tenantId: number,
  id: number,
): Promise<BackendTransactionRow | null> {
  const [found] = await db
    .select(selection)
    .from(inventoryTransactions)
    .leftJoin(inventoryItems, joinItem(tenantId))
    .where(
      and(eq(inventoryTransactions.id, id), eq(inventoryTransactions.tenantId, tenantId)),
    );
  return found ? row(found) : null;
}
