"use client";

import { useMemo, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useAdminQuery } from "@/lib/useAdminQuery";
import { useToast } from "@/lib/toast";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { RowActions } from "@/components/ui/RowActions";

type MarketplaceListing = {
  id: string;
  sellerId: string;
  categoryId?: string | null;
  title: string;
  description?: string | null;
  listingType: string;
  priceCents: number;
  currency: string;
  inventory: number;
  status: string;
  isFeatured?: boolean;
  publishedAt?: string | null;
  createdAt: string;
};

type MarketplaceOrder = {
  id: string;
  buyerId: string;
  status: string;
  totalCents: number;
  currency: string;
  createdAt: string;
};

type CategoryItem = {
  id: string;
  slug: string;
  name: string;
};

function formatMoney(cents: number, currency: string): string {
  const amount = cents / 100;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currency || "AED",
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export default function MarketplaceAdminPage() {
  const toast = useToast();
  const [listingStatus, setListingStatus] = useState("pending_review");
  const [busyListingId, setBusyListingId] = useState<string | null>(null);

  const categoriesQuery = useAdminQuery(
    ["marketplace", "categories"],
    (signal) =>
      api.get<{ items: CategoryItem[] }>("/marketplace/categories", { signal }),
    { staleTime: 5 * 60_000 },
  );

  const listingQs = useMemo(() => {
    const params = new URLSearchParams();
    params.set("limit", "50");
    if (listingStatus) params.set("status", listingStatus);
    return params.toString();
  }, [listingStatus]);

  const listingsQuery = useAdminQuery(
    ["marketplace", "listings", listingQs],
    (signal) =>
      api.get<{ items: MarketplaceListing[] }>(
        `/marketplace/listings?${listingQs}`,
        { signal },
      ),
    { staleTime: 8_000 },
  );

  const ordersQuery = useAdminQuery(
    ["marketplace", "orders"],
    (signal) =>
      api.get<{ items: MarketplaceOrder[] }>("/marketplace/orders", { signal }),
    { staleTime: 8_000 },
  );

  const categoriesById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categoriesQuery.data?.items || []) {
      map.set(c.id, c.name);
    }
    return map;
  }, [categoriesQuery.data?.items]);

  const listings = listingsQuery.data?.items || [];
  const orders = ordersQuery.data?.items || [];

  async function moderateListing(
    id: string,
    status: "published" | "rejected" | "archived" | "pending_review",
    isFeatured?: boolean,
  ) {
    setBusyListingId(id);
    try {
      await api.post(`/marketplace/listings/${id}/moderate`, {
        status,
        ...(isFeatured != null ? { isFeatured } : {}),
      });
      toast.success("Listing updated");
      await listingsQuery.reload();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Moderation failed");
    } finally {
      setBusyListingId(null);
    }
  }

  const listingColumns: DataColumn<MarketplaceListing>[] = [
    {
      key: "title",
      header: "Listing",
      cell: (r) => (
        <div>
          <div className="font-medium">{r.title}</div>
          <div className="text-xs text-[var(--keepers-muted)]">
            {r.listingType}
            {r.isFeatured ? " · featured" : ""}
          </div>
        </div>
      ),
    },
    {
      key: "seller",
      header: "Seller",
      cell: (r) => r.sellerId,
    },
    {
      key: "category",
      header: "Category",
      cell: (r) =>
        r.categoryId ? categoriesById.get(r.categoryId) || r.categoryId : "—",
    },
    {
      key: "price",
      header: "Price",
      cell: (r) => formatMoney(r.priceCents, r.currency),
    },
    {
      key: "inventory",
      header: "Stock",
      cell: (r) => r.inventory,
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: "created",
      header: "Created",
      cell: (r) => formatDateTime(r.createdAt),
    },
    {
      key: "actions",
      header: "Moderate",
      cell: (r) => (
        <RowActions
          actions={[
            {
              label: "Publish",
              onClick: () => void moderateListing(r.id, "published"),
              disabled: busyListingId === r.id,
              hidden: r.status === "published",
            },
            {
              label: "Feature & publish",
              onClick: () => void moderateListing(r.id, "published", true),
              disabled: busyListingId === r.id,
              hidden: r.status === "published" && r.isFeatured,
            },
            {
              label: "Reject",
              onClick: () => void moderateListing(r.id, "rejected"),
              disabled: busyListingId === r.id,
              tone: "danger",
              hidden: r.status === "rejected",
            },
            {
              label: "Archive",
              onClick: () => void moderateListing(r.id, "archived"),
              disabled: busyListingId === r.id,
              hidden: r.status === "archived",
            },
            {
              label: "Return to review",
              onClick: () => void moderateListing(r.id, "pending_review"),
              disabled: busyListingId === r.id,
              hidden: r.status === "pending_review",
            },
          ]}
        />
      ),
    },
  ];

  const orderColumns: DataColumn<MarketplaceOrder>[] = [
    {
      key: "id",
      header: "Order",
      cell: (r) => r.id,
    },
    {
      key: "buyer",
      header: "Buyer",
      cell: (r) => r.buyerId,
    },
    {
      key: "total",
      header: "Total",
      cell: (r) => formatMoney(r.totalCents, r.currency),
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: "created",
      header: "Placed",
      cell: (r) => formatDateTime(r.createdAt),
    },
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        title="Marketplace"
        subtitle="Moderate seller listings and review recent orders."
      />

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-sm uppercase tracking-[0.14em] text-[var(--keepers-muted)]">
            Listings
          </h2>
          <FormField label="Status filter">
            <select
              className="admin-input max-w-xs"
              value={listingStatus}
              onChange={(e) => setListingStatus(e.target.value)}
            >
              <option value="">All</option>
              {["pending_review", "published", "rejected", "archived", "draft"].map(
                (s) => (
                  <option key={s} value={s}>
                    {s.replace(/_/g, " ")}
                  </option>
                ),
              )}
            </select>
          </FormField>
        </div>
        <DataTable
          columns={listingColumns}
          rows={listings}
          loading={listingsQuery.loading}
          refreshing={listingsQuery.refreshing}
          error={listingsQuery.error}
          emptyTitle="No listings for this filter"
          emptyDescription="Seller submissions appear here for review."
        />
      </section>

      <section className="space-y-3">
        <h2 className="text-sm uppercase tracking-[0.14em] text-[var(--keepers-muted)]">
          Recent orders
        </h2>
        <DataTable
          columns={orderColumns}
          rows={orders}
          loading={ordersQuery.loading}
          refreshing={ordersQuery.refreshing}
          error={ordersQuery.error}
          emptyTitle="No marketplace orders yet"
          emptyDescription="Orders are listed when members complete checkout in the app."
        />
      </section>
    </div>
  );
}