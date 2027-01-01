/**
 * Who a person is, and what that lets them see.
 *
 * Five roles, one per person. IM-44 settled that: nobody is both a warehouse
 * admin and a till worker, so there is no precedence to work out when two roles
 * disagree about the same screen. One role, one set of assignments.
 *
 * ## Where a role lives
 *
 * In Clerk's `publicMetadata` on the user, not in Clerk Organizations.
 * Organizations is the paid feature the ticket was worried about; metadata is
 * core user data on every plan. It also fits this product better: a customer
 * owns exactly one tenant, so an organization layer would add a concept nobody
 * needs. The database holds the same facts in `memberships`, which is what the
 * queries actually scope by — Clerk is the sign-in, not the source of truth for
 * who can read which row.
 *
 * ## Two scopes, not one
 *
 * These are different questions and both have to be answered:
 *
 * - **Tenant** — which customer owns this row. Without it, two customers share
 *   one set of stock.
 * - **Assignment** — which till or warehouse this person works. Without it, an
 *   outlet member reads the shop next door.
 *
 * A role alone answers neither. It says which of the two matters.
 */

import { planHas, type Feature, type PlanSlug } from './plans';

export const ROLES = [
  'admin',
  'outlet_admin',
  'outlet_member',
  'warehouse_admin',
  'warehouse_member',
] as const;

export type Role = (typeof ROLES)[number];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/** How a role reads on screen. */
export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Admin',
  outlet_admin: 'Outlet admin',
  outlet_member: 'Outlet member',
  warehouse_admin: 'Warehouse admin',
  warehouse_member: 'Warehouse member',
};

/** One line on what each role is for, for the user management screen. */
export const ROLE_NOTE: Record<Role, string> = {
  admin: 'Everything in this tenant. The only role that adds people.',
  outlet_admin: 'The tills they are assigned, and the staff on them.',
  outlet_member: 'The tills they are assigned. View only.',
  warehouse_admin: 'The warehouse they are assigned, and its staff.',
  warehouse_member: 'The warehouse they are assigned. View only.',
};

/**
 * Who a request is being made by — resolved once per request, then passed down.
 *
 * `assignedPosIds` and `assignedWarehouseIds` are the rows this person may
 * touch. For an admin they are empty and mean nothing: admin is scoped by
 * tenant alone, so an empty list must never be read as "sees nothing". Every
 * helper below checks the role before it looks at a list, for that reason.
 */
export type Principal = {
  userId: string;
  tenantId: number;
  role: Role;
  assignedPosIds: number[];
  assignedWarehouseIds: number[];
  /**
   * The tenant's plan, not this person's.
   *
   * Clerk bills the owner's user account, so a till worker's own session
   * carries no subscription. Reading the plan off the session would report
   * Free for every member of a paying tenant. It is read from `tenants`
   * alongside the tenant id, which is the only place both are true at once.
   */
  plan: PlanSlug;
};

/**
 * Whether the tenant's plan includes a feature.
 *
 * Separate from `canWrite` and the rest on purpose: a role says whether this
 * person is allowed, a plan says whether the product is bought. Both have to
 * be true, and a refusal should say which one failed.
 */
export function planAllows(p: Principal, feature: Feature): boolean {
  return planHas(p.plan, feature);
}

/** Only an admin adds, removes or re-roles people. */
export function canManageUsers(p: Principal): boolean {
  return p.role === 'admin';
}

/** An admin, or the admin of the thing in question, can change it. */
export function canWrite(p: Principal): boolean {
  return p.role === 'admin' || p.role === 'outlet_admin' || p.role === 'warehouse_admin';
}

/** Whether this person may see a given point of sale at all. */
export function canSeePos(p: Principal, posId: number): boolean {
  if (p.role === 'admin') return true;
  if (p.role === 'outlet_admin' || p.role === 'outlet_member') {
    return p.assignedPosIds.includes(posId);
  }
  // Warehouse roles have no business at a till.
  return false;
}

/** Whether this person may see a given warehouse at all. */
export function canSeeWarehouse(p: Principal, warehouseId: number): boolean {
  if (p.role === 'admin') return true;
  if (p.role === 'warehouse_admin' || p.role === 'warehouse_member') {
    return p.assignedWarehouseIds.includes(warehouseId);
  }
  // An outlet role sees the till, not the stockroom behind it.
  return false;
}

/**
 * The points of sale a query should be limited to, or `null` for no limit.
 *
 * `null` means "every row in the tenant" and is returned only for an admin.
 * An empty array means "no rows", which is the honest answer for someone with
 * a role but no assignment yet — a till worker hired this morning sees nothing
 * until somebody assigns them a till.
 */
export function posScope(p: Principal): number[] | null {
  if (p.role === 'admin') return null;
  if (p.role === 'outlet_admin' || p.role === 'outlet_member') return p.assignedPosIds;
  return [];
}

/** The warehouses a query should be limited to, or `null` for no limit. */
export function warehouseScope(p: Principal): number[] | null {
  if (p.role === 'admin') return null;
  if (p.role === 'warehouse_admin' || p.role === 'warehouse_member') {
    return p.assignedWarehouseIds;
  }
  return [];
}

/**
 * Which roles a given person may hand out.
 *
 * An admin can create any role. Nobody else can create anyone — the ticket
 * gives outlet and warehouse admins staff management, but "manage" there means
 * the people already under them, not minting new accounts, and widening that
 * without being asked would be the kind of guess this product does not make.
 */
export function assignableRoles(p: Principal): Role[] {
  return canManageUsers(p) ? [...ROLES] : [];
}
