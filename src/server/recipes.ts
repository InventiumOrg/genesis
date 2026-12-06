/**
 * Recipes: the hinge between a sale and the stock it consumes.
 *
 * Ingredients are returned as objects; `mapBackendRecipe` stringifies each one
 * and `parseRecipeIngredient` reads it back, so the existing screens get the
 * structured name/unit/measure/quantity they already know how to render.
 */

import { and, asc, desc, eq, ilike, inArray, sql } from 'drizzle-orm';

import { db } from '@/db';
import { inventoryItems, recipeIngredients, recipes } from '@/db/schema';

import { paginate, type Pagination } from './shared';

export type BackendIngredient = {
  Name: string;
  Unit: string;
  Measure: string;
  Quantity: number;
  InventoryItemID: number | null;
};

export type BackendRecipeRow = {
  ID: number;
  Name: string;
  Cost: number;
  Ingredients: BackendIngredient[];
  CreatedAt: string;
};

export type RecipeInput = {
  name: string;
  cost?: number;
  ingredients?: { name: string; unit?: string; measure?: string; quantity?: number }[];
};

async function ingredientsFor(
  tenantId: number,
  recipeIds: number[],
): Promise<Map<number, BackendIngredient[]>> {
  const map = new Map<number, BackendIngredient[]>();
  if (recipeIds.length === 0) return map;

  const rows = await db
    .select()
    .from(recipeIngredients)
    .where(
      and(
        inArray(recipeIngredients.recipeId, recipeIds),
        eq(recipeIngredients.tenantId, tenantId),
      ),
    )
    .orderBy(asc(recipeIngredients.id));

  for (const r of rows) {
    const list = map.get(r.recipeId) ?? [];
    list.push({
      Name: r.name,
      Unit: r.unit,
      Measure: r.measure,
      Quantity: r.quantity,
      InventoryItemID: r.inventoryItemId,
    });
    map.set(r.recipeId, list);
  }
  return map;
}

export async function listRecipes(
  tenantId: number,
  filters: { search?: string; page?: number; limit?: number } = {},
): Promise<{ items: BackendRecipeRow[]; pagination: Pagination }> {
  const page = Math.max(1, filters.page ?? 1);
  const limit = Math.max(1, filters.limit ?? 10);
  const where = filters.search?.trim()
    ? and(
        eq(recipes.tenantId, tenantId),
        ilike(recipes.name, `%${filters.search.trim()}%`),
      )
    : eq(recipes.tenantId, tenantId);

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(recipes)
    .where(where);

  const rows = await db
    .select()
    .from(recipes)
    .where(where)
    .orderBy(desc(recipes.id))
    .limit(limit)
    .offset((page - 1) * limit);

  const ing = await ingredientsFor(tenantId, rows.map((r) => r.id));

  return {
    items: rows.map((r) => ({
      ID: r.id,
      Name: r.name,
      Cost: r.cost,
      Ingredients: ing.get(r.id) ?? [],
      CreatedAt: r.createdAt.toISOString(),
    })),
    pagination: paginate(Number(count), page, limit),
  };
}

export async function getRecipe(
  tenantId: number,
  id: number,
): Promise<BackendRecipeRow | null> {
  const [found] = await db
    .select()
    .from(recipes)
    .where(and(eq(recipes.id, id), eq(recipes.tenantId, tenantId)));
  if (!found) return null;
  const ing = await ingredientsFor(tenantId, [id]);
  return {
    ID: found.id,
    Name: found.name,
    Cost: found.cost,
    Ingredients: ing.get(id) ?? [],
    CreatedAt: found.createdAt.toISOString(),
  };
}

/**
 * Link an ingredient line to a stock item by name, so a sale can draw it down.
 *
 * The tenant filter matters more here than anywhere else in this file: two
 * customers will both have an item called "Milk", and without it a recipe
 * could be wired to draw down a stranger's stock.
 */
async function resolveInventoryId(
  tenantId: number,
  name: string,
): Promise<number | null> {
  if (!name.trim()) return null;
  const [match] = await db
    .select({ id: inventoryItems.id })
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.tenantId, tenantId),
        ilike(inventoryItems.name, name.trim()),
      ),
    )
    .limit(1);
  return match?.id ?? null;
}

export async function createRecipe(
  tenantId: number,
  input: RecipeInput,
): Promise<BackendRecipeRow> {
  const id = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(recipes)
      .values({ tenantId, name: input.name, cost: Math.round(Number(input.cost ?? 0)) })
      .returning();

    for (const line of input.ingredients ?? []) {
      await tx.insert(recipeIngredients).values({
        tenantId,
        recipeId: created.id,
        inventoryItemId: await resolveInventoryId(tenantId, line.name),
        name: line.name,
        unit: line.unit ?? '',
        measure: line.measure ?? '',
        quantity: Number(line.quantity ?? 0),
      });
    }
    return created.id;
  });

  return (await getRecipe(tenantId, id))!;
}

export async function updateRecipe(
  tenantId: number,
  id: number,
  input: Partial<RecipeInput>,
): Promise<BackendRecipeRow | null> {
  const exists = await db
    .select({ id: recipes.id })
    .from(recipes)
    .where(and(eq(recipes.id, id), eq(recipes.tenantId, tenantId)));
  if (exists.length === 0) return null;

  await db.transaction(async (tx) => {
    await tx
      .update(recipes)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.cost !== undefined ? { cost: Math.round(Number(input.cost)) } : {}),
      })
      .where(and(eq(recipes.id, id), eq(recipes.tenantId, tenantId)));

    if (input.ingredients) {
      await tx
        .delete(recipeIngredients)
        .where(
          and(
            eq(recipeIngredients.recipeId, id),
            eq(recipeIngredients.tenantId, tenantId),
          ),
        );
      for (const line of input.ingredients) {
        await tx.insert(recipeIngredients).values({
          tenantId,
          recipeId: id,
          inventoryItemId: await resolveInventoryId(tenantId, line.name),
          name: line.name,
          unit: line.unit ?? '',
          measure: line.measure ?? '',
          quantity: Number(line.quantity ?? 0),
        });
      }
    }
  });

  return getRecipe(tenantId, id);
}

export async function deleteRecipe(tenantId: number, id: number): Promise<boolean> {
  const gone = await db
    .delete(recipes)
    .where(and(eq(recipes.id, id), eq(recipes.tenantId, tenantId)))
    .returning({ id: recipes.id });
  return gone.length > 0;
}
