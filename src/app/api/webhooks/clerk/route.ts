/**
 * Clerk's billing webhook.
 *
 * Clerk tells us a subscription changed. We do not trust the body to say what
 * the new plan is: we take the user id out of it and ask Clerk's API what that
 * user is paying for now, then write the answer onto their tenant.
 *
 * That extra round trip is the point. Webhooks arrive out of order and can be
 * replayed, so a body saying "now on Business" may land after a later one
 * saying "cancelled". Re-reading the subscription makes every delivery settle
 * on the same answer, whatever order they come in.
 *
 * Needs `CLERK_WEBHOOK_SIGNING_SECRET`, from the endpoint you create in the
 * Clerk dashboard. Without it `verifyWebhook` refuses every delivery, which is
 * the correct failure: an unverified billing event must never change a plan.
 */

import { verifyWebhook } from '@clerk/nextjs/webhooks';
import { NextResponse, type NextRequest } from 'next/server';

import { syncTenantPlanForOwner } from '@/server/billing';

export const dynamic = 'force-dynamic';

/** Events that can change what a customer is paying for. */
function isBillingEvent(type: string): boolean {
  return type.startsWith('subscription.') || type.startsWith('subscriptionItem.');
}

/**
 * Dig the Clerk user id out of a billing payload.
 *
 * Clerk's billing payloads are in public beta and the docs do not publish the
 * field path, so this reads the handful of places the id is actually carried
 * and accepts only a value shaped like a Clerk user id. Anything else is
 * treated as "no user in this event" rather than guessed at — a wrong id here
 * would write one customer's plan onto another's tenant.
 */
function payerUserId(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;

  const payer = d.payer as Record<string, unknown> | undefined;
  const candidates: unknown[] = [
    d.payer_id,
    d.user_id,
    payer?.user_id,
    payer?.id,
    (d.subscription as Record<string, unknown> | undefined)?.payer_id,
  ];

  for (const c of candidates) {
    if (typeof c === 'string' && c.startsWith('user_')) return c;
  }
  return null;
}

export async function POST(request: NextRequest) {
  let event;
  try {
    event = await verifyWebhook(request);
  } catch (error) {
    console.error('[clerk-webhook] signature rejected', error);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  const type = String((event as { type?: unknown }).type ?? '');

  if (!isBillingEvent(type)) {
    // Not ours. A 200 keeps Clerk from retrying an event we simply ignore.
    return NextResponse.json({ ignored: type }, { status: 200 });
  }

  const userId = payerUserId((event as { data?: unknown }).data);

  if (!userId) {
    // Loud, because it means the payload shape moved and plans have quietly
    // stopped updating. A 200 still, since retrying will not find an id either.
    console.error('[clerk-webhook] no payer user id on', type);
    return NextResponse.json({ error: 'No payer on event', type }, { status: 200 });
  }

  try {
    const synced = await syncTenantPlanForOwner(userId);

    if (!synced) {
      // Somebody can hold a Clerk subscription while owning no tenant here —
      // they paid before registering, or their tenant is gone. Not an error.
      return NextResponse.json({ type, tenant: null }, { status: 200 });
    }

    return NextResponse.json(
      { type, tenantId: synced.tenantId, plan: synced.plan },
      { status: 200 },
    );
  } catch (error) {
    // A 500 asks Clerk to deliver again, which is what we want when our own
    // database was the thing that failed.
    console.error('[clerk-webhook] sync failed', error);
    return NextResponse.json({ error: 'Sync failed' }, { status: 500 });
  }
}
