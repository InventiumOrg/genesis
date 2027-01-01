import { PricingTable } from '@clerk/nextjs';
import { Metadata } from 'next';

import ComponentCard from '@/components/common/ComponentCard';
import PageBreadcrumb from '@/components/common/PageBreadCrumb';
import { PLAN_LABEL, PLAN_LIMITS, FEATURE_LABEL, FEATURES, planHas } from '@/lib/plans';
import { syncTenantPlan } from '@/server/billing';
import { tenantOf } from '@/server/principal';
import { requirePrincipal } from '@/server/session';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Billing | Inventium',
  description: 'The plan this business is on, and how to change it',
};

export default async function BillingPage() {
  const principal = await requirePrincipal();
  const tenant = await tenantOf(principal);

  // The webhook is the fast path; this is the slow one. Opening the billing
  // screen is exactly the moment somebody expects the figure to be right, and
  // a webhook that was missed should not leave them staring at a stale plan.
  const plan = await syncTenantPlan(principal.tenantId);

  const isOwner = tenant?.ownerUserId === principal.userId;
  const limits = PLAN_LIMITS[plan];

  return (
    <div>
      <PageBreadcrumb
        pageTitle="Billing"
        section="Account"
        description="The plan this business is on. One subscription covers everyone in it."
      />

      <div className="space-y-6">
        <ComponentCard title={`On ${PLAN_LABEL[plan]}`}>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {(
              [
                ['Warehouses', limits.warehouses],
                ['Points of sale', limits.pointsOfSale],
                ['Tracked items', limits.inventoryItems],
                ['Recipes', limits.recipes],
                ['Seats', limits.seats],
                ['History kept', limits.historyDays],
              ] as [string, number | null][]
            ).map(([label, bound]) => (
              <div key={label}>
                <dt className="label-cap">{label}</dt>
                <dd className="mt-1 text-sm font-semibold text-gray-900 dark:text-white">
                  {bound === null
                    ? 'No bound'
                    : label === 'History kept'
                      ? `${bound} days`
                      : bound}
                </dd>
              </div>
            ))}
          </dl>

          <ul className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {FEATURES.map((feature) => {
              const on = planHas(plan, feature);
              return (
                <li
                  key={feature}
                  className={`flex items-center gap-2 text-sm ${
                    on
                      ? 'text-gray-900 dark:text-white'
                      : 'text-gray-400 dark:text-gray-500'
                  }`}
                >
                  <span aria-hidden="true">{on ? '●' : '—'}</span>
                  {FEATURE_LABEL[feature]}
                  <span className="sr-only">{on ? 'included' : 'not included'}</span>
                </li>
              );
            })}
          </ul>
        </ComponentCard>

        {isOwner ? (
          <ComponentCard title="Change the plan">
            {/* Clerk bills the signed-in user. Showing this table to anyone but
                the owner would let a member subscribe their own account, pay
                real money, and change nothing about the business they work
                for. So it is drawn for the owner alone. */}
            <PricingTable />
          </ComponentCard>
        ) : (
          <ComponentCard title="Change the plan">
            <p className="text-sm text-gray-600 dark:text-gray-400">
              Only the owner of {tenant?.name ?? 'this business'} can change the plan.
              Ask them, and the change reaches everyone here at once.
            </p>
          </ComponentCard>
        )}
      </div>
    </div>
  );
}
