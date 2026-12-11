"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import { useAdminQuery } from "@/lib/useAdminQuery";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";

type AuditItem = {
  id: string;
  actorId?: string | null;
  actorName?: string | null;
  actorEmail?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  createdAt: string;
};

export default function AuditLogPage() {
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const qs = useMemo(() => {
    const params = new URLSearchParams();
    params.set("limit", "100");
    if (action.trim()) params.set("action", action.trim());
    if (entityType.trim()) params.set("entityType", entityType.trim());
    return params.toString();
  }, [action, entityType]);

  const { data, error, loading, refreshing } = useAdminQuery(
    ["audit-logs", qs],
    (signal) =>
      api.get<{ items: AuditItem[] }>(`/dashboard/audit-logs?${qs}`, { signal }),
    { staleTime: 15_000 },
  );

  const rows = data?.items || [];

  const columns: DataColumn<AuditItem>[] = [
    {
      key: "createdAt",
      header: "When",
      cell: (row) => formatDateTime(row.createdAt),
    },
    {
      key: "actor",
      header: "Actor",
      cell: (row) => row.actorName || row.actorEmail || row.actorId || "—",
    },
    {
      key: "action",
      header: "Action",
      cell: (row) => row.action,
    },
    {
      key: "entity",
      header: "Entity",
      cell: (row) =>
        `${row.entityType}${row.entityId ? ` · ${String(row.entityId).slice(0, 8)}` : ""}`,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        subtitle="Administrative and sensitive member actions recorded by the API."
      />

      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Filter action">
          <input
            className="admin-input"
            value={action}
            onChange={(e) => setAction(e.target.value)}
            placeholder="e.g. trip.join"
          />
        </FormField>
        <FormField label="Filter entity type">
          <input
            className="admin-input"
            value={entityType}
            onChange={(e) => setEntityType(e.target.value)}
            placeholder="e.g. vehicles"
          />
        </FormField>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        loading={loading}
        refreshing={refreshing}
        error={error}
        emptyTitle="No audit entries"
        emptyDescription="Matching audit log rows will appear here."
      />
    </div>
  );
}
