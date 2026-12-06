"use client";

/**
 * The order pad: a menu you tap, not a form you fill.
 *
 * The form it replaces asked for a POS id and a recipe id as numbers, which
 * only works if the person already knows both. Behind a counter nobody does,
 * so this screen shows the till once and the recipes as tiles: tap a tile to
 * add one, tap "Place" to commit the lot.
 *
 * Orders carry no quantity column — one order row is one item — so a tile
 * tapped three times sends three creates. That is the schema's shape rather
 * than a choice made here; see `orders` in `src/db/schema.ts`.
 *
 * The price of a line is the recipe's own cost, in US cents. A price that
 * needs to differ is an edit on the order afterwards, because asking for one
 * per tap would put the form back.
 */

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

import Money from "@/components/common/Money";
import { Modal } from "@/components/ui/modal";
import { useOrdersClient } from "@/lib/orders-client";
import type { POS } from "@/lib/pos";
import type { Recipe } from "@/lib/recipes";

/** Remembers the till across visits: one device usually stands at one till. */
const TILL_KEY = "inventium.orderPad.posId";

export default function OrderPad({
  posList,
  menu,
}: {
  posList: POS[];
  menu: Recipe[];
}) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="inline-flex h-10 items-center justify-center rounded-sm bg-brand-900 px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-800 dark:bg-brand-500 dark:hover:bg-brand-400"
      >
        New order
      </button>
      <Modal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        className="m-4 max-w-[920px]"
      >
        <OrderPadBody
          posList={posList}
          menu={menu}
          onDone={() => setIsOpen(false)}
        />
      </Modal>
    </>
  );
}

function OrderPadBody({
  posList,
  menu,
  onDone,
}: {
  posList: POS[];
  menu: Recipe[];
  onDone: () => void;
}) {
  const router = useRouter();
  const { createOrder } = useOrdersClient();

  const tills = useMemo(
    () => posList.filter((p) => p.status !== "inactive"),
    [posList],
  );

  const [posId, setPosId] = useState<number>(0);
  const [search, setSearch] = useState("");
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [isPlacing, setIsPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Pick up the remembered till, but never one that has since gone away.
  useEffect(() => {
    if (tills.length === 0) return;
    const stored = Number(
      typeof window === "undefined" ? 0 : window.localStorage.getItem(TILL_KEY),
    );
    const known = tills.some((t) => t.id === stored);
    setPosId(known ? stored : tills[0].id);
  }, [tills]);

  const chooseTill = (id: number) => {
    setPosId(id);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(TILL_KEY, String(id));
    }
  };

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return menu;
    return menu.filter((r) => r.name.toLowerCase().includes(needle));
  }, [menu, search]);

  const add = (id: number) =>
    setCounts((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));

  const remove = (id: number) =>
    setCounts((prev) => {
      const next = (prev[id] ?? 0) - 1;
      const copy = { ...prev };
      if (next > 0) copy[id] = next;
      else delete copy[id];
      return copy;
    });

  const lines = useMemo(
    () =>
      menu
        .filter((r) => (counts[r.id] ?? 0) > 0)
        .map((r) => ({ recipe: r, quantity: counts[r.id] })),
    [menu, counts],
  );

  const itemCount = lines.reduce((sum, l) => sum + l.quantity, 0);
  const totalCents = lines.reduce(
    (sum, l) => sum + l.recipe.cost * l.quantity,
    0,
  );

  const place = async () => {
    if (!posId || itemCount === 0) return;
    setIsPlacing(true);
    setError(null);

    // One create per item, because an order row holds no quantity.
    const units = lines.flatMap((l) =>
      Array.from({ length: l.quantity }, () => l.recipe),
    );

    const results = await Promise.allSettled(
      units.map((r) =>
        createOrder({ posId, recipeId: r.id, price: r.cost }),
      ),
    );

    const failed = results.filter((r) => r.status === "rejected");
    setIsPlacing(false);

    if (failed.length > 0) {
      const first = failed[0] as PromiseRejectedResult;
      const reason =
        first.reason instanceof Error ? first.reason.message : "Unknown error";
      setError(
        `${units.length - failed.length} of ${units.length} placed. ${reason}`,
      );
      // Keep only what did not land, so a retry does not double-charge.
      const placedPerRecipe = new Map<number, number>();
      results.forEach((r, i) => {
        if (r.status !== "fulfilled") return;
        const id = units[i].id;
        placedPerRecipe.set(id, (placedPerRecipe.get(id) ?? 0) + 1);
      });
      setCounts((prev) => {
        const next: Record<number, number> = {};
        for (const [key, value] of Object.entries(prev)) {
          const left = value - (placedPerRecipe.get(Number(key)) ?? 0);
          if (left > 0) next[Number(key)] = left;
        }
        return next;
      });
      router.refresh();
      return;
    }

    setCounts({});
    router.refresh();
    onDone();
  };

  if (tills.length === 0 || menu.length === 0) {
    return (
      <div className="p-6 lg:p-8">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
          Nothing to order yet
        </h2>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
          {tills.length === 0
            ? "Add a till first. An order has to belong to one."
            : "Add a recipe first. The menu is your recipe list."}
        </p>
        <Link
          href={tills.length === 0 ? "/pos" : "/recipes/add"}
          className="mt-5 inline-flex h-10 items-center justify-center rounded-sm bg-brand-900 px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-800 dark:bg-brand-500 dark:hover:bg-brand-400"
        >
          {tills.length === 0 ? "Go to tills" : "Add a recipe"}
        </Link>
      </div>
    );
  }

  return (
    <div className="flex max-h-[85vh] flex-col">
      <div className="border-b border-gray-200 p-5 pr-16 dark:border-gray-800 lg:p-6 lg:pr-20">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
          Tap to order
        </h2>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-[180px] flex-1">
            <label
              htmlFor="order-pad-till"
              className="label-cap mb-1.5 block"
            >
              Till
            </label>
            <select
              id="order-pad-till"
              value={posId || ""}
              onChange={(e) => chooseTill(Number(e.target.value))}
              className="h-10 w-full rounded-sm border border-gray-300 bg-white px-3 text-sm text-gray-800 focus:border-success-500 dark:border-gray-700 dark:bg-white/[0.03] dark:text-white"
            >
              {tills.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.location ? ` — ${t.location}` : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-[180px] flex-1">
            <label
              htmlFor="order-pad-search"
              className="label-cap mb-1.5 block"
            >
              Find an item
            </label>
            <input
              id="order-pad-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Type a name"
              className="h-10 w-full rounded-sm border border-gray-300 bg-white px-3 text-sm text-gray-800 focus:border-success-500 dark:border-gray-700 dark:bg-white/[0.03] dark:text-white"
            />
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-5 lg:p-6">
        {shown.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400">
            No item matches “{search.trim()}”.
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {shown.map((r) => {
              const quantity = counts[r.id] ?? 0;
              return (
                <li key={r.id} className="relative">
                  <button
                    type="button"
                    onClick={() => add(r.id)}
                    aria-label={`Add one ${r.name}`}
                    className={`flex h-full min-h-[96px] w-full flex-col justify-between rounded-sm border p-3 text-left transition-colors ${
                      quantity > 0
                        ? "border-brand-500 bg-brand-50 dark:border-brand-400 dark:bg-brand-500/10"
                        : "border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50 dark:border-gray-800 dark:bg-white/[0.03] dark:hover:bg-white/[0.06]"
                    }`}
                  >
                    <span className="pr-8 text-sm font-semibold leading-snug text-gray-900 dark:text-white">
                      {r.name}
                    </span>
                    <Money
                      cents={r.cost}
                      className="mt-2 text-sm text-gray-600 dark:text-gray-400"
                    />
                  </button>

                  {quantity > 0 && (
                    <>
                      <span className="pointer-events-none absolute right-2 top-2 inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-brand-900 px-1.5 text-xs font-bold text-white dark:bg-brand-500">
                        {quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => remove(r.id)}
                        aria-label={`Remove one ${r.name}`}
                        className="absolute bottom-2 right-2 inline-flex h-7 w-7 items-center justify-center rounded-full border border-gray-300 bg-white text-base leading-none text-gray-700 transition-colors hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-gray-800"
                      >
                        −
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="border-t border-gray-200 p-5 dark:border-gray-800 lg:p-6">
        {error && (
          <p className="mb-3 rounded-sm bg-error-50 p-3 text-sm text-error-700 dark:bg-error-900/20 dark:text-error-300">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {itemCount === 0 ? (
              "Nothing added yet."
            ) : (
              <>
                {itemCount} {itemCount === 1 ? "item" : "items"} ·{" "}
                <Money
                  cents={totalCents}
                  className="font-semibold text-gray-900 dark:text-white"
                />
              </>
            )}
          </p>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setCounts({})}
              disabled={itemCount === 0 || isPlacing}
              className="inline-flex h-10 items-center justify-center rounded-sm bg-white px-4 text-sm font-medium text-gray-700 ring-1 ring-inset ring-gray-300 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-gray-800 dark:text-gray-400 dark:ring-gray-700 dark:hover:bg-white/[0.03]"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={place}
              disabled={itemCount === 0 || !posId || isPlacing}
              className="inline-flex h-10 min-w-[140px] items-center justify-center rounded-sm bg-brand-900 px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-brand-500 dark:hover:bg-brand-400"
            >
              {isPlacing
                ? "Placing..."
                : `Place ${itemCount || ""} ${itemCount === 1 ? "order" : "orders"}`.replace(
                    /\s+/g,
                    " ",
                  )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
