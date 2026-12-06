import type { Metadata } from "next";
import React from "react";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import DashboardBoard from "@/components/stock/DashboardBoard";
import { fetchInventoryItemsServer } from "@/lib/inventory-server";
import { fetchSalesServer } from "@/lib/sales-server";
import type { InventoryItem } from "@/lib/inventory";
import { dailyRevenue, type Sale } from "@/lib/sales";

/**
 * Every read on this page is tenant-scoped, so it needs the session and can
 * never be a static file. Saying so stops the build probing it statically and
 * logging the failure as if something were wrong.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sales dashboard | Inventium",
  description:
    "What you sold today, and what is running low.",
};

export default async function Dashboard() {
  // Both services are read independently: one being down must not blank the
  // other half of the board, and no figure is estimated to fill a gap.
  let items: InventoryItem[] = [];
  let totalItems = 0;
  let stockReadable = true;
  try {
    const stock = await fetchInventoryItemsServer({ page: 1 });
    items = stock.items;
    totalItems = stock.pagination.totalItems;
  } catch (error) {
    console.error("Dashboard stock read failed:", error);
    stockReadable = false;
  }

  let sales: Sale[] = [];
  let salesReadable = true;
  try {
    const result = await fetchSalesServer({ page: 1, limit: 200 });
    sales = result.sales;
  } catch (error) {
    console.error("Dashboard sales read failed:", error);
    salesReadable = false;
  }

  const revenue = dailyRevenue(sales, 14);
  const todayKey = new Date().toISOString().slice(0, 10);
  const revenueToday =
    revenue.find((p) => p.t === todayKey)?.v ??
    (revenue.length ? revenue[revenue.length - 1].v : 0);
  const posCount = new Set(sales.map((s) => s.posId).filter(Boolean)).size;
  return (
    <div>
      <PageBreadcrumb
        pageTitle="Sales dashboard"
        section="Dashboard"
        description="What you sold today, and what is running low."
      />
      <DashboardBoard
        revenue={revenue}
        revenueToday={revenueToday}
        salesCount={sales.length}
        posCount={posCount}
        items={items}
        totalItems={totalItems}
        salesReadable={salesReadable}
        stockReadable={stockReadable}
      />
    </div>
  );
}
