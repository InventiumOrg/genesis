/**
 * The bridge from Clerk's subscription to `tenants.plan`.
 *
 * Clerk owns the subscription. This file asks Clerk what the owner of a tenant
 * is paying for, and writes the answer onto the tenant row, which is what every
 * query and every screen then reads.
 *
 * Why copy it at all: Clerk bills a *user*. Inventium sells to a *tenant*, and
 * a tenant has several people in it. A till worker's own Clerk session carries
 * no subscription, so `has({ plan })` on that session answers Free however much
 * the business pays. The subscription therefore has to be resolved for the
 * owner and stored where the tenant is.
 *
 * Nothing here throws on a Clerk outage. A billing lookup that fails leaves the
 * cached plan exactly as it was: losing a paid feature because a third party
 * was briefly unreachable is worse than being a few minutes stale.
 */

import { clerkClient } from '@clerk/nextjs/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { tenants } from '@/db/schema';
import { DEFAULT_PLAN, PLAN_SLUGS, isPlanSlug, type PlanSlug } from '@/lib/plans';

/**
 * Highest plan first.
 *
 * A subscription can carry more than one item — Clerk keeps the default free
 * item alongside a paid one — so "which plan is this person on" is a pick, not
 * a lookup. Taking the best active item is the reading that cannot under-serve
 * someone who has paid.
 */
const BEST_FIRST: PlanSlug[] = ['enterprise', 'business', 'free_user'];

/** Item states that mean the customer may use the plan right now. */
const LIVE_STATUSES = new Set(['active', 'free_trial', 'past_due']);

type SubscriptionItemish = {
  status?: unknown;
  plan?: { slug?: unknown } | null;
};

/**
 * Ask Clerk which plan a user is paying for.
 *
 * Returns `null` when Clerk could not be reached or answered with something
 * unrecognisable, so a caller can tell "they are on Free" apart from "we do
 * not know". The two deserve different handling and one of them must never
 * overwrite a paid plan.
 */
export async function planForUser(userId: string): Promise<PlanSlug | null> {
  try {
    const client = await clerkClient();

    // Experimental in @clerk/backend: Billing is in public beta and this method
    // is marked as subject to change. Reached through a cast rather than being
    // spread across call sites, so a rename lands in exactly one place.
    const billing = (client as unknown as {
      billing?: {
        getUserBillingSubscription?: (id: string) => Promise<unknown>;
      };
    }).billing;

    if (!billing?.getUserBillingSubscription) return null;

    const subscription = (await billing.getUserBillingSubscription(userId)) as {
      subscriptionItems?: SubscriptionItemish[];
      subscription_items?: SubscriptionItemish[];
    } | null;

    const items = subscription?.subscriptionItems ?? subscription?.subscription_items ?? [];

    const live = new Set<string>();
    for (const item of items) {
      const status = typeof item?.status === 'string' ? item.status : '';
      const slug = typeof item?.plan?.slug === 'string' ? item.plan.slug : '';
      if (slug && LIVE_STATUSES.has(status)) live.add(slug);
    }

    const best = BEST_FIRST.find((slug) => live.has(slug));
    if (best) return best;

    // A subscription we could read, carrying nothing live, is a real answer:
    // this person is on Free. Only an unreadable one returns null.
    return subscription ? DEFAULT_PLAN : null;
  } catch {
    return null;
  }
}

/**
 * Re-read the owner's plan and store it on the tenant.
 *
 * Returns the plan now on the row. A lookup that failed leaves the stored plan
 * untouched and returns it unchanged, so the caller cannot tell a refresh from
 * a no-op — which is correct, because to everything downstream there is no
 * difference.
 */
export async function syncTenantPlan(tenantId: number): Promise<PlanSlug> {
  const [tenant] = await db
    .select({ id: tenants.id, ownerUserId: tenants.ownerUserId, plan: tenants.plan })
    .from(tenants)
    .where(eq(tenants.id, tenantId));

  if (!tenant) throw new Error(`No tenant ${tenantId}`);

  const current = isPlanSlug(tenant.plan) ? tenant.plan : DEFAULT_PLAN;
  const fresh = await planForUser(tenant.ownerUserId);
  if (fresh === null) return current;

  await db
    .update(tenants)
    .set({ plan: fresh, planCheckedAt: new Date() })
    .where(eq(tenants.id, tenantId));

  return fresh;
}

/**
 * Re-read the plan for whichever tenant this user owns.
 *
 * The webhook knows a Clerk user id and nothing else, so it needs the lookup in
 * this direction. A user who owns no tenant is not an error: somebody can hold
 * a Clerk subscription before, or after, owning anything here.
 */
export async function syncTenantPlanForOwner(ownerUserId: string): Promise<{
  tenantId: number;
  plan: PlanSlug;
} | null> {
  const [tenant] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.ownerUserId, ownerUserId));

  if (!tenant) return null;

  return { tenantId: tenant.id, plan: await syncTenantPlan(tenant.id) };
}

/** Every slug we know, for a dashboard or a debug screen. */
export const KNOWN_PLANS = PLAN_SLUGS;
