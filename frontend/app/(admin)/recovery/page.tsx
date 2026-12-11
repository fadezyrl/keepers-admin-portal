"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import { useAdminQuery } from "@/lib/useAdminQuery";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";

type RecoveryItem = {
  id: string;
  problemType: string;
  status: string;
  description?: string | null;
  createdAt: string;
  disclaimer: string;
};

export default function RecoveryAssistAdminPage() {
  const [status, setStatus] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const qs = useMemo(() => {
    const params = new URLSearchParams();
    params.set("limit", "100");
    if (status) params.set("status", status);
    return params.toString();
  }, [status]);

  const { data, error: loadError, loading, refreshing, reload } = useAdminQuery(
    ["recovery", qs],
    (signal) =>
      api.get<{ items: RecoveryItem[] }>(`/adventure/recovery?${qs}`, {
        signal,
      }),
    { staleTime: 8_000 },
  );

  const rows = data?.items || [];

  async function setStatusFor(id: string, next: string) {
    setBusyId(id);
    setError(null);
    try {
      await api.post(`/adventure/recovery/${id}/status`, { status: next });
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  }

  const columns: DataColumn<RecoveryItem>[] = [
    { key: "problem", header: "Problem", cell: (r) => r.problemType },
    { key: "status", header: "Status", cell: (r) => r.status },
    {
      key: "description",
      header: "Details",
      cell: (r) => r.description || "—",
    },
    {
      key: "createdAt",
      header: "Created",
      cell: (r) => formatDateTime(r.createdAt),
    },
    {
      key: "actions",
      header: "Workflow",
      cell: (r) => (
        <div className="flex flex-wrap gap-2">
          {["acknowledged", "assigned", "in_progress", "resolved", "cancelled"].map(
            (s) => (
              <button
                key={s}
                type="button"
                className="btn btn-ghost text-xs"
                disabled={busyId === r.id || r.status === s}
                onClick={() => setStatusFor(r.id, s)}
              >
                {s}
              </button>
            ),
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recovery Assist"
        subtitle="Community vehicle assistance workflow — not emergency dispatch. Audited status changes."
      />
      <p className="text-sm text-keepers-stone">
        For life-threatening emergencies, members must contact local emergency
        services. This console manages Keepers community assistance only.
      </p>
      <FormField label="Status filter">
        <select
          className="admin-input max-w-xs"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">All</option>
          {[
            "requested",
            "acknowledged",
            "assigned",
            "in_progress",
            "resolved",
            "cancelled",
          ].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </FormField>
      {error || loadError ? (
        <p className="text-sm text-red-400">{String(error || loadError)}</p>
      ) : null}
      <DataTable
        columns={columns}
        rows={rows}
        loading={loading || refreshing}
        emptyTitle="No recovery requests."
      />
    </div>
  );
}
