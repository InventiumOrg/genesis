/**
 * What a customer has paid for.
 *
 * Clerk holds the subscription and the prices. This file holds the two things
 * Clerk cannot answer for us:
 *
 * 1. **Which features belong to which plan**, as a plain map. Clerk knows this
 *    too, and `has({ feature })` reads it off the session — but the session in
 *    front of us belongs to whoever is signed in, and only the tenant *owner*
 *    carries the subscription. Every other member would read as Free. So the
 *    plan is cached on `tenants` and matched against this map instead.
 *
 *    That makes this map a second copy of a fact Clerk owns. The copy is
 *    deliberate and it is small; if you add a feature in the Clerk dashboard,
 *    add it here in the same change or the product will not honour it.
 *
 * 2. **The numeric bounds of Free.** Clerk features are on or off. "150 tracked
 *    items" and "90 days of history" are neither, so they live here and are
 *    enforced in our own code.
 */

/** Plan slugs exactly as they are spelled in the Clerk dashboard. */
export const PLAN_SLUGS = ['free_user', 'business', 'enterprise'] as const;

export type PlanSlug = (typeof PLAN_SLUGS)[number];

/** The plan a tenant falls back to: Clerk's own default free plan. */
export const DEFAULT_PLAN: PlanSlug = 'free_user';

export function isPlanSlug(value: unknown): value is PlanSlug {
  return typeof value === 'string' && (PLAN_SLUGS as readonly string[]).includes(value);
}

/** How a plan reads on screen. */
export const PLAN_LABEL: Record<PlanSlug, string> = {
  free_user: 'Free',
  business: 'Business',
  enterprise: 'Enterprise',
};

/** Feature slugs exactly as they are spelled in the Clerk dashboard. */
export const FEATURES = [
  'transfers',
  'orders',
  'storage_rooms',
  'par_levels',
  'full_history',
] as const;

export type Feature = (typeof FEATURES)[number];

/** How a feature reads when we have to name it in a refusal. */
export const FEATURE_LABEL: Record<Feature, string> = {
  transfers: 'Transfers between outlets',
  orders: 'Orders and restocking',
  storage_rooms: 'Storage rooms',
  par_levels: 'Par levels',
  full_history: 'Full history',
};

/** Mirror of the Clerk dashboard. Change both together. */
export const PLAN_FEATURES: Record<PlanSlug, readonly Feature[]> = {
  free_user: [],
  business: FEATURES,
  enterprise: FEATURES,
};

export function planHas(plan: PlanSlug, feature: Feature): boolean {
  return PLAN_FEATURES[plan].includes(feature);
}

/**
 * The bounds on Free, as the pricing page publishes them.
 *
 * A bound is a number, not a switch, so Clerk cannot hold it. `null` means no
 * bound at all. These are checked in our own code, at the point of creation.
 */
export type PlanLimits = {
  warehouses: number | null;
  pointsOfSale: number | null;
  inventoryItems: number | null;
  recipes: number | null;
  seats: number | null;
  /** How far back the ledger stays readable, in days. `null` keeps everything. */
  historyDays: number | null;
};

export const PLAN_LIMITS: Record<PlanSlug, PlanLimits> = {
  free_user: {
    warehouses: 1,
    pointsOfSale: 1,
    inventoryItems: 150,
    recipes: 10,
    seats: 2,
    historyDays: 90,
  },
  business: {
    warehouses: 10,
    pointsOfSale: null,
    inventoryItems: null,
    recipes: null,
    seats: 25,
    historyDays: null,
  },
  enterprise: {
    warehouses: null,
    pointsOfSale: null,
    inventoryItems: null,
    recipes: null,
    seats: null,
    historyDays: null,
  },
};

export function limitsFor(plan: PlanSlug): PlanLimits {
  return PLAN_LIMITS[plan];
}

/**
 * Whether one more row fits.
 *
 * Takes the count that exists now, so the caller reads its own table and this
 * function stays free of the database.
 */
export function withinLimit(
  plan: PlanSlug,
  key: keyof Omit<PlanLimits, 'historyDays'>,
  current: number,
): boolean {
  const bound = PLAN_LIMITS[plan][key];
  return bound === null || current < bound;
}
