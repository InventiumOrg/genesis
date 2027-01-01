-- Which plan a customer is on, and when we last checked.
--
-- Clerk holds the subscription; this is a copy. It exists because Clerk bills
-- the owner's user account, and every other member of the tenant signs in with
-- no subscription of their own. Reading the plan off the session in front of
-- you would report Free for a till worker inside a paying tenant.
--
-- The default is the slug Clerk creates for its own free plan, `free_user`,
-- so every existing tenant lands on Free rather than on nothing.
--
-- To undo: drop both columns from `tenants`.

ALTER TABLE "tenants" ADD COLUMN "plan" text NOT NULL DEFAULT 'free_user';
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "plan_checked_at" timestamp with time zone NOT NULL DEFAULT now();
