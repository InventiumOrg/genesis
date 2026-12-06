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
  num,
  one,
  readBody,
  unauthorized,
} from '@/server/http';
import { createSale } from '@/server/sales';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  if (!canWrite(p)) return forbidden();
  return handle(async () => {
    const body = await readBody(request);
    const payload = {
      posId: num(one(body, 'posId', 'PosID', 'pos_id'), 0) as number,
      recipeId: num(one(body, 'recipeId', 'RecipeID', 'recipe_id'), 0) as number,
      price: num(one(body, 'price', 'Price'), 0),
      quantity: num(one(body, 'quantity', 'Quantity'), 1),
    };
    if (!payload.posId || !payload.recipeId) return badRequest('A sale needs a point of sale and a recipe');
    // A `null` here means an id in the body named a row this tenant does not
    // own. It reads as a bad request rather than a 404: the caller sent a
    // reference that is not theirs to use, and saying which id was rejected
    // would confirm that it exists somewhere.
    const created = await createSale(p.tenantId, payload);
    if (!created) return badRequest('That point of sale or recipe is not available to you');
    return data(created, 201);
  });
}
