import { canWrite } from '@/lib/roles';
import { badRequest, data, handle, num, one, readBody, apiPrincipal, forbidden, unauthorized } from '@/server/http';
import { createTransaction } from '@/server/transactions';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const p = await apiPrincipal();
  if (!p) return unauthorized();
  if (!canWrite(p)) return forbidden();
  return handle(async () => {
    const body = await readBody(request);
    const inventoryId = num(one(body, 'inventoryId', 'InventoryId', 'inventory_id'));
    const quantity = num(one(body, 'quantity', 'Quantity'));
    const type = (one(body, 'type', 'Type') ?? 'IMPORT').toUpperCase();

    if (!inventoryId) return badRequest('A transaction needs an inventory item');
    if (!quantity || quantity <= 0) return badRequest('Quantity must be greater than zero');
    if (type !== 'IMPORT' && type !== 'EXPORT') return badRequest('Type must be IMPORT or EXPORT');

    // A `null` here means an id in the body named a row this tenant does not
    // own. It reads as a bad request rather than a 404: the caller sent a
    // reference that is not theirs to use, and saying which id was rejected
    // would confirm that it exists somewhere.
    const created = await createTransaction(p.tenantId, {
      type,
      inventoryId,
      quantity,
      source: one(body, 'source', 'Source'),
      destination: one(body, 'destination', 'Destination'),
      status: one(body, 'status', 'Status'),
    });
    if (!created) return badRequest('That inventory item is not available to you');
    return data(created, 201);
  });
}
