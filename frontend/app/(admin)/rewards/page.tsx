"use client";

import { useMemo, useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";
import { useAdminQuery } from "@/lib/useAdminQuery";
import { useToast } from "@/lib/toast";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { RowActions } from "@/components/ui/RowActions";

type RewardItem = {
  id: string;
  code: string;
  title: string;
  description?: string | null;
  category?: string | null;
  pointsCost: number;
  inventory?: number | null;
  status: string;
  terms?: string | null;
  expiresAt?: string | null;
};

type RedemptionItem = {
  id: string;
  userId: string;
  rewardId: string;
  rewardTitle: string;
  rewardCode: string;
  pointsSpent: number;
  status: string;
  createdAt: string;
  fulfilledAt?: string | null;
};

const REDEMPTION_STATUSES = ["requested", "approved", "fulfilled", "rejected", "cancelled"] as const;

export default function RewardsAdminPage() {
  const toast = useToast();
  const [redemptionStatus, setRedemptionStatus] = useState("requested");
  const [busyRedemptionId, setBusyRedemptionId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("merchandise");
  const [pointsCost, setPointsCost] = useState("0");
  const [inventory, setInventory] = useState("");
  const [rewardStatus, setRewardStatus] = useState<"draft" | "active">("draft");

  const catalogQuery = useAdminQuery(
    ["rewards", "catalog"],
    (signal) => api.get<{ items: RewardItem[] }>("/rewards/catalog", { signal }),
    { staleTime: 45_000 },
  );

  const redemptionQs = useMemo(() => {
    const params = new URLSearchParams();
    if (redemptionStatus) params.set("status", redemptionStatus);
    return params.toString();
  }, [redemptionStatus]);

  const redemptionsQuery = useAdminQuery(
    ["rewards", "redemptions", redemptionQs],
    (signal) =>
      api.get<{ items: RedemptionItem[] }>(
        `/rewards/redemptions${redemptionQs ? `?${redemptionQs}` : ""}`,
        { signal },
      ),
    { staleTime: 8_000 },
  );

  const catalog = catalogQuery.data?.items || [];
  const redemptions = redemptionsQuery.data?.items || [];

  async function createReward(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      await api.post("/rewards/catalog", {
        code: code.trim(),
        title: title.trim(),
        description: description.trim() || null,
        category,
        pointsCost: Number(pointsCost) || 0,
        inventory: inventory.trim() ? Number(inventory) : null,
        status: rewardStatus,
      });
      toast.success("Reward created");
      setCode("");
      setTitle("");
      setDescription("");
      setPointsCost("0");
      setInventory("");
      await catalogQuery.reload();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Create failed");
    } finally {
      setCreating(false);
    }
  }

  async function updateRedemption(id: string, status: (typeof REDEMPTION_STATUSES)[number]) {
    setBusyRedemptionId(id);
    try {
      await api.post(`/rewards/redemptions/${id}/status`, { status });
      toast.success("Redemption updated");
      await redemptionsQuery.reload();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Update failed");
    } finally {
      setBusyRedemptionId(null);
    }
  }

  const catalogColumns: DataColumn<RewardItem>[] = [
    { key: "title", header: "Reward", cell: (r) => r.title },
    { key: "code", header: "Code", cell: (r) => r.code },
    {
      key: "points",
      header: "Points",
      cell: (r) => r.pointsCost,
    },
    {
      key: "inventory",
      header: "Inventory",
      cell: (r) => (r.inventory != null ? r.inventory : "Unlimited"),
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: "expires",
      header: "Expires",
      cell: (r) => formatDateTime(r.expiresAt || null),
    },
  ];

  const redemptionColumns: DataColumn<RedemptionItem>[] = [
    {
      key: "reward",
      header: "Reward",
      cell: (r) => (
        <div>
          <div className="font-medium">{r.rewardTitle}</div>
          <div className="text-xs text-[var(--keepers-muted)]">{r.rewardCode}</div>
        </div>
      ),
    },
    {
      key: "member",
      header: "Member",
      cell: (r) => r.userId,
    },
    {
      key: "points",
      header: "Points",
      cell: (r) => r.pointsSpent,
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: "created",
      header: "Requested",
      cell: (r) => formatDateTime(r.createdAt),
    },
    {
      key: "actions",
      header: "Fulfillment",
      cell: (r) => (
        <RowActions
          actions={[
            {
              label: "Approve",
              onClick: () => void updateRedemption(r.id, "approved"),
              disabled: busyRedemptionId === r.id,
              hidden: r.status !== "requested",
            },
            {
              label: "Mark fulfilled",
              onClick: () => void updateRedemption(r.id, "fulfilled"),
              disabled: busyRedemptionId === r.id,
              hidden: !["requested", "approved"].includes(r.status),
            },
            {
              label: "Reject",
              onClick: () => void updateRedemption(r.id, "rejected"),
              disabled: busyRedemptionId === r.id,
              tone: "danger",
              hidden: ["fulfilled", "rejected", "cancelled"].includes(r.status),
            },
            {
              label: "Cancel",
              onClick: () => void updateRedemption(r.id, "cancelled"),
              disabled: busyRedemptionId === r.id,
              hidden: ["fulfilled", "cancelled"].includes(r.status),
            },
          ]}
        />
      ),
    },
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        title="Rewards & loyalty"
        subtitle="Catalog rewards, track redemptions, and fulfill member requests."
      />

      <section className="glass-panel space-y-4 p-5">
        <h2 className="text-sm uppercase tracking-[0.14em] text-[var(--keepers-muted)]">
          Create reward
        </h2>
        <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => void createReward(e)}>
          <FormField label="Title">
            <input
              className="admin-input w-full"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </FormField>
          <FormField label="Code">
            <input
              className="admin-input w-full"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="snake_case"
              required
            />
          </FormField>
          <FormField label="Category">
            <select
              className="admin-input w-full"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {["merchandise", "experience", "partner", "digital"].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Points cost">
            <input
              type="number"
              min={0}
              className="admin-input w-full"
              value={pointsCost}
              onChange={(e) => setPointsCost(e.target.value)}
            />
          </FormField>
          <FormField label="Inventory (optional)">
            <input
              type="number"
              min={0}
              className="admin-input w-full"
              value={inventory}
              onChange={(e) => setInventory(e.target.value)}
              placeholder="Leave empty for unlimited"
            />
          </FormField>
          <FormField label="Initial status">
            <select
              className="admin-input w-full"
              value={rewardStatus}
              onChange={(e) => setRewardStatus(e.target.value as "draft" | "active")}
            >
              <option value="draft">draft</option>
              <option value="active">active</option>
            </select>
          </FormField>
          <FormField label="Description" className="md:col-span-2">
            <textarea
              className="admin-input min-h-[72px] w-full"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </FormField>
          <div className="md:col-span-2">
            <button type="submit" className="btn btn-primary" disabled={creating}>
              {creating ? "Saving…" : "Add to catalog"}
            </button>
          </div>
        </form>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm uppercase tracking-[0.14em] text-[var(--keepers-muted)]">
          Catalog
        </h2>
        <DataTable
          columns={catalogColumns}
          rows={catalog}
          loading={catalogQuery.loading}
          refreshing={catalogQuery.refreshing}
          error={catalogQuery.error}
          emptyTitle="No rewards in catalog"
          emptyDescription="Create a reward definition to make it available in the app."
        />
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-sm uppercase tracking-[0.14em] text-[var(--keepers-muted)]">
            Redemptions
          </h2>
          <FormField label="Status filter">
            <select
              className="admin-input max-w-xs"
              value={redemptionStatus}
              onChange={(e) => setRedemptionStatus(e.target.value)}
            >
              <option value="">All</option>
              {REDEMPTION_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </FormField>
        </div>
        <DataTable
          columns={redemptionColumns}
          rows={redemptions}
          loading={redemptionsQuery.loading}
          refreshing={redemptionsQuery.refreshing}
          error={redemptionsQuery.error}
          emptyTitle="No redemptions for this filter"
          emptyDescription="Member redemptions appear here when rewards are claimed in the app."
        />
      </section>
    </div>
  );
}