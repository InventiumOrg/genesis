/**
 * Hand the pre-tenant data to a real person.
 *
 * Migration 0003 parked every existing row under one tenant owned by the
 * literal string `unclaimed`, deliberately not a Clerk id, so that signing in
 * could never hand somebody another customer's data by accident. That is the
 * safe state and also a useless one: nobody has a membership, so every screen
 * reads empty and the owner cannot fix it from inside the app.
 *
 * This is the one-time step that closes that gap. It makes a named Clerk user
 * the owner and first admin of that tenant, which is what registering would
 * have done had the tenant been created by a registration.
 *
 * Run with:
 *   npx tsx src/db/claim-tenant.ts <clerk-user-id | email>
 *
 * To undo, delete the membership it created and set the tenant's owner back:
 *   delete from memberships where user_id = '<id>';
 *   update tenants set owner_user_id = 'unclaimed' where id = <n>;
 */
import './load-env';

import { asc, eq } from 'drizzle-orm';

import { db, pool } from '.';
import { memberships, tenants } from './schema';

const UNCLAIMED = 'unclaimed';

/**
 * Resolve an argument to a Clerk user id.
 *
 * An id is used as given. Anything else is looked up as an email through
 * Clerk's own API, because a typo'd id would otherwise create a membership
 * nobody can ever sign in as, and that reads exactly like the bug this script
 * exists to fix.
 */
async function resolveUserId(arg: string): Promise<string> {
  if (arg.startsWith('user_')) return arg;

  const key = process.env.CLERK_SECRET_KEY;
  if (!key) {
    throw new Error(
      `"${arg}" is not a Clerk user id, and CLERK_SECRET_KEY is not set to look it up by email.`,
    );
  }

  const res = await fetch(
    `https://api.clerk.com/v1/users?email_address=${encodeURIComponent(arg)}`,
    { headers: { Authorization: `Bearer ${key}` } },
  );
  if (!res.ok) {
    throw new Error(`Clerk returned ${res.status} looking up "${arg}".`);
  }
  const found = (await res.json()) as { id: string }[];
  if (found.length === 0) throw new Error(`No Clerk user has the email "${arg}".`);
  if (found.length > 1) {
    throw new Error(`${found.length} Clerk users share "${arg}". Pass the user id instead.`);
  }
  return found[0].id;
}

async function main() {
  const arg = process.argv[2];
  if (!arg) {
    throw new Error('Usage: npx tsx src/db/claim-tenant.ts <clerk-user-id | email>');
  }

  const userId = await resolveUserId(arg);
  console.log(`user        ${userId}`);

  // Already a member of something: stop rather than leaving them in two
  // tenants, which would mean seeing one at random and neither properly.
  const [already] = await db
    .select({ tenantId: memberships.tenantId, role: memberships.role })
    .from(memberships)
    .where(eq(memberships.userId, userId))
    .limit(1);
  if (already) {
    console.log(
      `\nAlready a ${already.role} of tenant ${already.tenantId}. Nothing to do.`,
    );
    return;
  }

  const [unclaimed] = await db
    .select({ id: tenants.id, name: tenants.name })
    .from(tenants)
    .where(eq(tenants.ownerUserId, UNCLAIMED))
    .orderBy(asc(tenants.id))
    .limit(1);

  if (!unclaimed) {
    console.log('\nNo unclaimed tenant. Signing in will create a fresh, empty one.');
    return;
  }

  // One transaction: a tenant whose owner has been changed but who has no
  // admin membership is a tenant nobody can get into.
  await db.transaction(async (tx) => {
    await tx
      .update(tenants)
      .set({ ownerUserId: userId, name: 'My business' })
      .where(eq(tenants.id, unclaimed.id));
    await tx
      .insert(memberships)
      .values({ tenantId: unclaimed.id, userId, role: 'admin' });
  });

  console.log(`tenant      ${unclaimed.id} (was "${unclaimed.name}")`);
  console.log(`role        admin`);
  console.log(`\nClaimed. Its existing rows are now visible to that user.`);
}

main()
  .catch((e) => {
    console.error(`\nFAILED: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
