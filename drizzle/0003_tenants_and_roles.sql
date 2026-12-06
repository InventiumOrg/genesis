-- Tenants, memberships, assignments — and a tenant on every existing table.
--
-- IM-44. A customer registers, that creates a tenant, and the person who
-- registered owns it and is its first admin.
--
-- ## The existing rows have no owner
--
-- Every row already in this database predates tenants, so none of them names a
-- customer. They cannot be left without one: `tenant_id` has to be NOT NULL or
-- a forgotten filter silently matches rows belonging to nobody.
--
-- So one tenant is created to hold them, with `owner_user_id = 'unclaimed'`.
-- That is deliberately not a Clerk user id and cannot be mistaken for one: no
-- real sign-in will ever match it, so nobody is accidentally given ownership of
-- another customer's data. Claim it by setting `owner_user_id` to a real Clerk
-- id and inserting the matching admin membership, or drop the rows and reseed.
--
-- ## Order matters
--
-- The column is added nullable, backfilled, then made NOT NULL. Adding it NOT
-- NULL in one step fails on any table that already has rows.
--
-- To undo: drop the four new tables, then drop `tenant_id` from the eleven.

CREATE TABLE "tenants" (
  "id" serial PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "owner_user_id" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "memberships" (
  "id" serial PRIMARY KEY NOT NULL,
  "tenant_id" integer NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL,
  "role" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "memberships_tenant_user_idx" ON "memberships" ("tenant_id", "user_id");
--> statement-breakpoint
CREATE INDEX "memberships_user_idx" ON "memberships" ("user_id");
--> statement-breakpoint
CREATE TABLE "membership_pos" (
  "membership_id" integer NOT NULL REFERENCES "memberships"("id") ON DELETE CASCADE,
  "pos_id" integer NOT NULL REFERENCES "points_of_sale"("id") ON DELETE CASCADE,
  CONSTRAINT "membership_pos_pkey" PRIMARY KEY ("membership_id", "pos_id")
);
--> statement-breakpoint
CREATE INDEX "membership_pos_pos_idx" ON "membership_pos" ("pos_id");
--> statement-breakpoint
CREATE TABLE "membership_warehouses" (
  "membership_id" integer NOT NULL REFERENCES "memberships"("id") ON DELETE CASCADE,
  "warehouse_id" integer NOT NULL REFERENCES "warehouses"("id") ON DELETE CASCADE,
  CONSTRAINT "membership_warehouses_pkey" PRIMARY KEY ("membership_id", "warehouse_id")
);
--> statement-breakpoint
CREATE INDEX "membership_warehouses_warehouse_idx" ON "membership_warehouses" ("warehouse_id");
--> statement-breakpoint

-- The holding tenant for rows that predate tenants. Created only when there is
-- something to hold, so a fresh database does not get a stray row.
INSERT INTO "tenants" ("name", "owner_user_id")
SELECT 'Pre-tenant data (unclaimed)', 'unclaimed'
WHERE EXISTS (SELECT 1 FROM "warehouses")
   OR EXISTS (SELECT 1 FROM "inventory_items")
   OR EXISTS (SELECT 1 FROM "recipes")
   OR EXISTS (SELECT 1 FROM "points_of_sale");
--> statement-breakpoint

ALTER TABLE "warehouses" ADD COLUMN "tenant_id" integer;
--> statement-breakpoint
ALTER TABLE "storage_rooms" ADD COLUMN "tenant_id" integer;
--> statement-breakpoint
ALTER TABLE "points_of_sale" ADD COLUMN "tenant_id" integer;
--> statement-breakpoint
ALTER TABLE "inventory_items" ADD COLUMN "tenant_id" integer;
--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "tenant_id" integer;
--> statement-breakpoint
ALTER TABLE "par_levels" ADD COLUMN "tenant_id" integer;
--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "tenant_id" integer;
--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD COLUMN "tenant_id" integer;
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "tenant_id" integer;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tenant_id" integer;
--> statement-breakpoint
ALTER TABLE "inventory_transactions" ADD COLUMN "tenant_id" integer;
--> statement-breakpoint

-- Backfill every existing row to the holding tenant. `LIMIT 1` over a table
-- with at most one unclaimed row; the subquery yields NULL on a fresh database,
-- where there is nothing to update anyway.
UPDATE "warehouses" SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "owner_user_id" = 'unclaimed' LIMIT 1) WHERE "tenant_id" IS NULL;
--> statement-breakpoint
UPDATE "storage_rooms" SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "owner_user_id" = 'unclaimed' LIMIT 1) WHERE "tenant_id" IS NULL;
--> statement-breakpoint
UPDATE "points_of_sale" SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "owner_user_id" = 'unclaimed' LIMIT 1) WHERE "tenant_id" IS NULL;
--> statement-breakpoint
UPDATE "inventory_items" SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "owner_user_id" = 'unclaimed' LIMIT 1) WHERE "tenant_id" IS NULL;
--> statement-breakpoint
UPDATE "stock_movements" SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "owner_user_id" = 'unclaimed' LIMIT 1) WHERE "tenant_id" IS NULL;
--> statement-breakpoint
UPDATE "par_levels" SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "owner_user_id" = 'unclaimed' LIMIT 1) WHERE "tenant_id" IS NULL;
--> statement-breakpoint
UPDATE "recipes" SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "owner_user_id" = 'unclaimed' LIMIT 1) WHERE "tenant_id" IS NULL;
--> statement-breakpoint
UPDATE "recipe_ingredients" SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "owner_user_id" = 'unclaimed' LIMIT 1) WHERE "tenant_id" IS NULL;
--> statement-breakpoint
UPDATE "sales" SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "owner_user_id" = 'unclaimed' LIMIT 1) WHERE "tenant_id" IS NULL;
--> statement-breakpoint
UPDATE "orders" SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "owner_user_id" = 'unclaimed' LIMIT 1) WHERE "tenant_id" IS NULL;
--> statement-breakpoint
UPDATE "inventory_transactions" SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "owner_user_id" = 'unclaimed' LIMIT 1) WHERE "tenant_id" IS NULL;
--> statement-breakpoint

ALTER TABLE "warehouses" ALTER COLUMN "tenant_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "storage_rooms" ALTER COLUMN "tenant_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "storage_rooms" ADD CONSTRAINT "storage_rooms_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "points_of_sale" ALTER COLUMN "tenant_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "points_of_sale" ADD CONSTRAINT "points_of_sale_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "inventory_items" ALTER COLUMN "tenant_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "stock_movements" ALTER COLUMN "tenant_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "par_levels" ALTER COLUMN "tenant_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "par_levels" ADD CONSTRAINT "par_levels_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "recipes" ALTER COLUMN "tenant_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ALTER COLUMN "tenant_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "sales" ALTER COLUMN "tenant_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "tenant_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "inventory_transactions" ALTER COLUMN "tenant_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint

-- Every tenant-scoped read filters on this column, so each table gets an index
-- on it. Composite with the column each table is most often ordered or joined
-- by, so the index serves the filter and the sort together.
CREATE INDEX "warehouses_tenant_idx" ON "warehouses" ("tenant_id");
--> statement-breakpoint
CREATE INDEX "storage_rooms_tenant_idx" ON "storage_rooms" ("tenant_id");
--> statement-breakpoint
CREATE INDEX "points_of_sale_tenant_idx" ON "points_of_sale" ("tenant_id");
--> statement-breakpoint
CREATE INDEX "inventory_items_tenant_idx" ON "inventory_items" ("tenant_id");
--> statement-breakpoint
CREATE INDEX "stock_movements_tenant_item_idx" ON "stock_movements" ("tenant_id", "inventory_item_id");
--> statement-breakpoint
CREATE INDEX "par_levels_tenant_idx" ON "par_levels" ("tenant_id");
--> statement-breakpoint
CREATE INDEX "recipes_tenant_idx" ON "recipes" ("tenant_id");
--> statement-breakpoint
CREATE INDEX "recipe_ingredients_tenant_idx" ON "recipe_ingredients" ("tenant_id");
--> statement-breakpoint
CREATE INDEX "sales_tenant_created_idx" ON "sales" ("tenant_id", "created_at");
--> statement-breakpoint
CREATE INDEX "orders_tenant_created_idx" ON "orders" ("tenant_id", "created_at");
--> statement-breakpoint
CREATE INDEX "inventory_transactions_tenant_idx" ON "inventory_transactions" ("tenant_id");
