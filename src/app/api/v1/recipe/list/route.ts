import { NextResponse } from 'next/server';

import { handle, listParams, apiPrincipal, unauthorized } from '@/server/http';
import { listRecipes } from '@/server/recipes';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  return handle(async () => {
    const { items, pagination } = await listRecipes(p.tenantId, listParams(request, 10));
    return NextResponse.json({ items, recipes: items, pagination });
  });
}
