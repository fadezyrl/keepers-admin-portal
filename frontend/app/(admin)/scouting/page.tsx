"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import { useAdminQuery } from "@/lib/useAdminQuery";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";

type ScoutItem = {
  id: string;
  title: string;
  observationType: string;
  status: string;
  verificationLabel: string;
  isOfficialSafetyFact: boolean;
  createdAt: string;
};

export default function ScoutingModerationPage() {
  const [status, setStatus] = useState("pending");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const qs = useMemo(() => {
    const params = new URLSearchParams();
    params.set("limit", "100");
    if (status) params.set("status", status);
    return params.toString();
  }, [status]);

  const { data, error: loadError, loading, refreshing, reload } = useAdminQuery(
    ["scouting", qs],
    (signal) =>
      api.get<{ items: ScoutItem[] }>(`/adventure/scouting?${qs}`, { signal }),
    { staleTime: 8_000 },
  );

  const rows = data?.items || [];

  async function review(
    id: string,
    next: "approved" | "rejected",
    verificationLabel: string,
  ) {
    setBusyId(id);
    setError(null);
    try {
      await api.post(`/adventure/scouting/${id}/review`, {
        status: next,
        verificationLabel,
      });
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review failed");
    } finally {
      setBusyId(null);
    }
  }

  const columns: DataColumn<ScoutItem>[] = [
    { key: "title", header: "Title", cell: (r) => r.title },
    { key: "type", header: "Type", cell: (r) => r.observationType },
    { key: "status", header: "Status", cell: (r) => r.status },
    {
      key: "verification",
      header: "Label",
      cell: (r) =>
        r.isOfficialSafetyFact
          ? "verified (safety fact)"
          : r.verificationLabel,
    },
    {
      key: "createdAt",
      header: "Submitted",
      cell: (r) => formatDateTime(r.createdAt),
    },
    {
      key: "actions",
      header: "Actions",
      cell: (r) => (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-ghost text-xs"
            disabled={busyId === r.id}
            onClick={() => review(r.id, "approved", "admin_reviewed")}
          >
            Approve (reviewed)
          </button>
          <button
            type="button"
            className="btn btn-ghost text-xs"
            disabled={busyId === r.id}
            onClick={() => review(r.id, "approved", "verified")}
          >
            Approve + verify
          </button>
          <button
            type="button"
            className="btn btn-ghost text-xs"
            disabled={busyId === r.id}
            onClick={() => review(r.id, "rejected", "unverified")}
          >
            Reject
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Scouting review"
        subtitle="Unverified community reports must never be shown as official safety facts."
      />
      <FormField label="Status filter">
        <select
          className="admin-input max-w-xs"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          {["pending", "approved", "rejected", "needs_info"].map((s) => (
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
        emptyTitle="No scouting reports for this filter."
      />
    </div>
  );
}
