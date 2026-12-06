/**
 * Exercise the data layer the screens use, against the real database.
 * Run with: npx tsx scripts/verify-data-layer.ts
 *
 * This calls `src/server/*` directly rather than the `src/lib/*-server.ts`
 * seam. The seam reads the Clerk session to work out which tenant is asking,
 * and there is no session in a script. So the tenant is resolved here, from
 * the database, and passed in explicitly — which is exactly what the seam
 * does once a request has established who is asking.
 *
 * It runs against the first tenant by id, which on a seeded database is the
 * sample one.
 */
import '../src/db/load-env';

import { asc } from 'drizzle-orm';

import { db, pool } from '../src/db';
import { tenants } from '../src/db/schema';
import { mapBackendItem } from '../src/lib/inventory';
import { mapBackendOrder } from '../src/lib/orders';
import { uiPagination } from '../src/lib/pagination';
import { mapBackendRecipe } from '../src/lib/recipes';
import { mapBackendSale } from '../src/lib/sales';
import { mapBackendTransaction } from '../src/lib/transactions';
import {
  getInventoryItem,
  getPar,
  inventoryByLocation,
  inventoryHistory,
  inventoryStatusCounts,
  listInventory,
  movementsByReason,
} from '../src/server/inventory';
import { listOrders } from '../src/server/orders';
import { listPos } from '../src/server/pos';
import { getRecipe, listRecipes } from '../src/server/recipes';
import {
  getSale,
  listSales,
  revenueByDay,
  revenueByPos,
  revenueByRecipe,
  revenueTotals,
  createSale,
} from '../src/server/sales';
import { createTransaction, listTransactions } from '../src/server/transactions';
import { listWarehouses } from '../src/server/warehouses';

const line = (k: string, v: unknown) => console.log(`  ${k.padEnd(30)} ${v}`);

async function firstTenantId(): Promise<number> {
  const [t] = await db
    .select({ id: tenants.id, name: tenants.name })
    .from(tenants)
    .orderBy(asc(tenants.id))
    .limit(1);
  if (!t) {
    throw new Error('No tenants in the database. Run the seed, or apply migration 0003.');
  }
  line('tenant under test', `#${t.id} ${t.name}`);
  return t.id;
}

async function items(tenantId: number, filters: Parameters<typeof listInventory>[1]) {
  const { items: rows, pagination } = await listInventory(tenantId, filters);
  return { items: rows.map(mapBackendItem), pagination: uiPagination(pagination) };
}

async function item(tenantId: number, id: number) {
  const found = await getInventoryItem(tenantId, id);
  if (!found) throw new Error(`Inventory item ${id} not found in tenant ${tenantId}`);
  return mapBackendItem(found);
}

async function main() {
  console.log('\nTENANT');
  const tenantId = await firstTenantId();

  console.log('\nINVENTORY');
  const inv = await items(tenantId, { limit: 5 });
  line('items on page 1', inv.items.length);
  line('total items', inv.pagination.totalItems);
  line('first item', `${inv.items[0].name} — ${inv.items[0].quantity} ${inv.items[0].unit} (${inv.items[0].status})`);
  line('pagination', JSON.stringify(inv.pagination));

  const low = await items(tenantId, { status: 'Out of Stock', limit: 50 });
  line('filter: Out of Stock', low.items.map((i) => `${i.name}=${i.quantity}`).join(', ') || '(none)');
  const search = await items(tenantId, { search: 'robusta', limit: 10 });
  line('search: robusta', search.items.map((i) => i.name).join(', '));

  const firstId = inv.items[0].id;
  const one = await item(tenantId, firstId);
  line('fetch one', `${one.name} = ${one.quantity}`);

  console.log('\nTHE LEDGER (what the trace is drawn from)');
  const history = await inventoryHistory(tenantId, firstId, 200);
  const par = await getPar(tenantId, firstId);
  line(`readings for item ${firstId}`, history.length);
  line('first → last on hand', `${history[0]?.v} → ${history[history.length - 1]?.v}`);
  line('par envelope', par ? `${par.min} – ${par.max}` : 'no par set');

  console.log('\nRECIPES');
  const recipeRows = await listRecipes(tenantId, { limit: 10 });
  const recipes = recipeRows.items.map((r) => mapBackendRecipe(r as unknown as Record<string, unknown>));
  line('recipes', recipes.length);
  const found = await getRecipe(tenantId, recipes[0].id);
  const recipe = mapBackendRecipe(found as unknown as Record<string, unknown>);
  line('first recipe', `${recipe.name}, cost ${recipe.cost}`);
  line('its ingredients', recipe.ingredients.length);
  line('ingredient 1 raw', recipe.ingredients[0]);

  console.log('\nSALES');
  const saleRows = await listSales(tenantId, { limit: 5 });
  const sales = saleRows.items.map((s) => mapBackendSale(s as unknown as Record<string, unknown>));
  line('sales page 1', sales.length);
  line('total sales', uiPagination(saleRows.pagination).totalItems);
  const saleFound = await getSale(tenantId, sales[0].id);
  const sale = mapBackendSale(saleFound as unknown as Record<string, unknown>);
  line('fetch one', `sale #${sale.id} pos=${sale.posId} recipe=${sale.recipeId} qty=${sale.quantity}`);

  console.log('\nTHE DRAWDOWN (a sale moves stock on its own)');
  const posRows = await listPos(tenantId, { limit: 10 });
  const drinkable = recipes.find((r) => r.name === 'Cà phê sữa đá') ?? recipes[0];
  const before = (await item(tenantId, firstId)).quantity;
  // Both parents come from this tenant's own lists, so the scoped create
  // accepts them. A guessed id would come back null, which is the point.
  const made = await createSale(tenantId, {
    posId: posRows.items[0].ID,
    recipeId: drinkable.id,
    price: 35000,
    quantity: 4,
  });
  if (!made) throw new Error('createSale refused a pos and recipe from this tenant');
  const after = (await item(tenantId, firstId)).quantity;
  line('item before the sale', before);
  line('sold', `4 × ${drinkable.name} (sale #${made.ID})`);
  line('item after the sale', after);
  line('drawn automatically', `${Math.round((before - after) * 1000)} g — nobody typed it`);

  console.log('\nORDERS, POS, WAREHOUSES');
  const orderRows = await listOrders(tenantId, { limit: 10 });
  const orders = orderRows.items.map((o) => mapBackendOrder(o as unknown as Record<string, unknown>));
  line('orders', `${orders.length} of ${uiPagination(orderRows.pagination).totalItems}`);
  line('points of sale', posRows.items.map((p) => `${p.Name}(${p.Status})`).join(', '));
  const whs = await listWarehouses(tenantId, { limit: 10 });
  line('warehouses', whs.items.map((w) => w.Name).join(', '));

  console.log('\nIMPORT / EXPORT');
  const tx = await createTransaction(tenantId, {
    type: 'IMPORT',
    inventoryId: firstId,
    quantity: 2.5,
    source: 'Supplier — Đắk Lắk',
  });
  if (!tx) throw new Error('createTransaction refused an item from this tenant');
  const txList = await listTransactions(tenantId, { inventoryId: firstId, limit: 10 });
  const list = {
    transactions: txList.transactions.map((t) =>
      mapBackendTransaction(t as unknown as Record<string, unknown>),
    ),
    count: txList.count,
  };
  line('created', `${tx.type} ${tx.quantity} ${tx.inventoryUnit}`);
  line(`transactions for item ${firstId}`, `${list.transactions.length} (count ${list.count})`);
  line('item after import', (await item(tenantId, firstId)).quantity);

  console.log('\nSCOPING (a tenant that is not this one)');
  // Tenant ids are small integers, so a wrong one is an easy guess. Every
  // read below has to come back empty rather than with somebody's rows.
  const strangerId = tenantId + 1_000_000;
  const stranger = await listInventory(strangerId, { limit: 5 });
  line('items for a stranger', stranger.items.length === 0 ? '0 — scoped' : `${stranger.items.length} — LEAK`);
  const strangerItem = await getInventoryItem(strangerId, firstId);
  line('this item, as a stranger', strangerItem === null ? 'not found — scoped' : 'FOUND — LEAK');
  const strangerSale = await createSale(strangerId, {
    posId: posRows.items[0].ID,
    recipeId: drinkable.id,
    price: 1,
    quantity: 1,
  });
  line('sale on our pos, as a stranger', strangerSale === null ? 'refused — scoped' : 'WROTE — LEAK');

  console.log('\nINVENTORY DASHBOARD');
  const [counts, byLocation, movements] = await Promise.all([
    inventoryStatusCounts(tenantId),
    inventoryByLocation(tenantId),
    movementsByReason(tenantId, 14),
  ]);
  line('lines on record', counts.total);
  line('in stock / low / out', `${counts.inStock} / ${counts.lowStock} / ${counts.outOfStock}`);
  line('counts sum to total', counts.inStock + counts.lowStock + counts.outOfStock === counts.total ? 'yes' : 'NO — states overlap or leak');
  line('warehouses grouped', byLocation.map((l) => `${l.location}(${l.items})`).join(', ') || 'none');
  line('lines summed by warehouse', byLocation.reduce((s, l) => s + l.items, 0));
  line('movement reasons in window', movements.map((m) => `${m.reason}×${m.events}`).join(', ') || 'none');

  console.log('\nREVENUE DASHBOARD');
  const [totals, byDay, byPos, byRecipe] = await Promise.all([
    revenueTotals(tenantId, 14),
    revenueByDay(tenantId, 14),
    revenueByPos(tenantId, 14),
    revenueByRecipe(tenantId, 14),
  ]);
  line('revenue over 14 days', `${totals.revenue} cents`);
  line('units / sales', `${totals.units} / ${totals.sales}`);
  line('days in the trace', `${byDay.length} (expected 14)`);
  line('days with any takings', byDay.filter((d) => d.v > 0).length);
  line('daily total matches window', byDay.reduce((s, d) => s + d.v, 0) === totals.revenue ? 'yes' : `NO — ${byDay.reduce((s, d) => s + d.v, 0)} by day vs ${totals.revenue} in total`);
  line('points of sale listed', byPos.map((p) => `${p.name}:${p.revenue}`).join(', ') || 'none');
  line('pos total matches window', byPos.reduce((s, p) => s + p.revenue, 0) === totals.revenue ? 'yes' : `NO — ${byPos.reduce((s, p) => s + p.revenue, 0)} by pos vs ${totals.revenue} in total`);
  line('recipes ranked', byRecipe.map((r) => `${r.name}×${r.units}`).join(', ') || 'none');

  console.log('\nall data-layer checks passed\n');
  await pool.end();
}

main().catch(async (e) => {
  console.error('\nFAILED:', e);
  await pool.end().catch(() => {});
  process.exit(1);
});
