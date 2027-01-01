/**
 * Who is asking — resolved once per request, from the session alone.
 *
 * Every tenant-scoped read takes a `Principal` rather than reading the session
 * itself. That is on purpose: a function that fetches its own identity can be
 * called from anywhere and will happily answer, while one that demands a
 * `Principal` cannot run until a caller has proved who is asking. The compiler
 * then finds the places nobody scoped.
 *
 * The role is read from `memberships`, not from Clerk. Clerk's `publicMetadata`
 * carries a copy so the browser can hide what it should not offer, but a
 * permission the database cannot check is not a permission — a forged client
 * would simply claim a better one.
 */

import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { membershipPos, membershipWarehouses, memberships, tenants } from '@/db/schema';
import { DEFAULT_PLAN, isPlanSlug } from '@/lib/plans';
import { isRole, type Principal, type Role } from '@/lib/roles';

/** Thrown when a signed-in user belongs to no tenant yet. */
export class NoMembershipError extends Error {
  constructor(readonly userId: string) {
    super(`No membership for user ${userId}`);
    this.name = 'NoMembershipError';
  }
}

/**
 * The principal for a Clerk user id, or `null` when they belong to no tenant.
 *
 * `null` and not a throw, because "signed in but not a member" is an ordinary
 * state — the moment between registering and the tenant being created — and
 * the caller decides whether that is an error or a redirect.
 */
export async function principalFor(userId: string): Promise<Principal | null> {
  const [row] = await db
    .select({
      id: memberships.id,
      tenantId: memberships.tenantId,
      role: memberships.role,
      plan: tenants.plan,
    })
    .from(memberships)
    .innerJoin(tenants, eq(memberships.tenantId, tenants.id))
    .where(eq(memberships.userId, userId))
    .limit(1);

  if (!row) return null;

  // A role that is not one of the five is a corrupt row, not a lesser role.
  // Refusing beats silently treating it as the weakest one, which would hide
  // the corruption behind a working screen.
  if (!isRole(row.role)) {
    throw new Error(
      `Membership ${row.id} has role "${row.role}", which is not a known role.`,
    );
  }

  const role: Role = row.role;

  // Only fetch the assignment list the role can actually use. An admin is
  // scoped by tenant alone, and an outlet role has no warehouse list.
  const needsPos = role === 'outlet_admin' || role === 'outlet_member';
  const needsWarehouses = role === 'warehouse_admin' || role === 'warehouse_member';

  const [posRows, warehouseRows] = await Promise.all([
    needsPos
      ? db
          .select({ posId: membershipPos.posId })
          .from(membershipPos)
          .where(eq(membershipPos.membershipId, row.id))
      : Promise.resolve([] as { posId: number }[]),
    needsWarehouses
      ? db
          .select({ warehouseId: membershipWarehouses.warehouseId })
          .from(membershipWarehouses)
          .where(eq(membershipWarehouses.membershipId, row.id))
      : Promise.resolve([] as { warehouseId: number }[]),
  ]);

  // An unknown plan slug reads as Free, and does not throw the way an unknown
  // role does. A role nobody recognises is a corrupt row; a plan nobody
  // recognises is somebody adding a plan in the Clerk dashboard, and taking
  // the whole product down for everyone on that plan would be the worse answer
  // to it. Selling a feature we cannot describe would be worse still.
  const plan = isPlanSlug(row.plan) ? row.plan : DEFAULT_PLAN;

  return {
    userId,
    tenantId: row.tenantId,
    role,
    assignedPosIds: posRows.map((r) => r.posId),
    assignedWarehouseIds: warehouseRows.map((r) => r.warehouseId),
    plan,
  };
}

/**
 * Create a tenant and make this user its owner and first admin.
 *
 * IM-44: a customer registers, that creates a tenant, and the registering user
 * owns it. Run in one transaction, because a tenant with no admin is a tenant
 * nobody can ever get into.
 *
 * Idempotent by the unique index on `(tenant_id, user_id)` only within a
 * tenant, so the membership check comes first: calling this twice for the same
 * user would otherwise leave them owning two tenants and seeing neither
 * properly.
 */
export async function createTenantForOwner(
  userId: string,
  name: string,
): Promise<Principal> {
  const existing = await principalFor(userId);
  if (existing) return existing;

  return db.transaction(async (tx) => {
    const [tenant] = await tx
      .insert(tenants)
      .values({ name: name.trim() || 'My business', ownerUserId: userId })
      .returning({ id: tenants.id });

    const [membership] = await tx
      .insert(memberships)
      .values({ tenantId: tenant.id, userId, role: 'admin' })
      .returning({ id: memberships.id });

    if (!membership) {
      throw new Error('Tenant was created without an admin; rolling back.');
    }

    return {
      userId,
      tenantId: tenant.id,
      role: 'admin' as const,
      assignedPosIds: [],
      assignedWarehouseIds: [],
      // A brand new tenant is on Free until Clerk says otherwise. The webhook
      // moves it the moment they subscribe; nothing here has to guess.
      plan: DEFAULT_PLAN,
    };
  });
}

/** The tenant's own record, for showing its name. */
export async function tenantOf(p: Principal) {
  const [row] = await db
    .select({ id: tenants.id, name: tenants.name, ownerUserId: tenants.ownerUserId })
    .from(tenants)
    .where(eq(tenants.id, p.tenantId));
  return row ?? null;
}

/** Everyone in this tenant, for the user management screen. */
export async function membersOf(p: Principal) {
  return db
    .select({
      id: memberships.id,
      userId: memberships.userId,
      role: memberships.role,
      createdAt: memberships.createdAt,
    })
    .from(memberships)
    .where(eq(memberships.tenantId, p.tenantId))
    .orderBy(memberships.createdAt);
}

/**
 * Change someone's role, within the caller's tenant only.
 *
 * The `tenantId` in the WHERE clause is not decoration: without it an admin of
 * one tenant could re-role a member of another by guessing a membership id.
 */
export async function setMemberRole(
  p: Principal,
  membershipId: number,
  role: Role,
): Promise<boolean> {
  const updated = await db
    .update(memberships)
    .set({ role })
    .where(and(eq(memberships.id, membershipId), eq(memberships.tenantId, p.tenantId)))
    .returning({ id: memberships.id });
  return updated.length > 0;
}
