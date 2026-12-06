import { canWrite } from '@/lib/roles';
import { badRequest, data, handle, readBody, apiPrincipal, forbidden, unauthorized } from '@/server/http';
import { recipeInputFrom } from '@/server/recipe-input';
import { createRecipe } from '@/server/recipes';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  if (!canWrite(p)) return forbidden();
  return handle(async () => {
    const payload = recipeInputFrom(await readBody(request));
    if (!payload.name) return badRequest('A recipe needs a name');
    return data(await createRecipe(p.tenantId, payload), 201);
  });
}
