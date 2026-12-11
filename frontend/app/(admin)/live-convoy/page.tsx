"use client";

import { api } from "@/lib/api";
import { useAdminQuery } from "@/lib/useAdminQuery";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";

type SessionItem = {
  id: string;
  tripId: string;
  status: string;
  startedAt: string;
  tripTitle?: string;
  staleAfterSeconds: number;
};

export default function LiveConvoyMonitorPage() {
  const { data, error, loading, refreshing } = useAdminQuery(
    ["live-convoy-sessions"],
    (signal) =>
      api.get<{ items: SessionItem[] }>("/adventure/convoy/sessions/active", {
        signal,
      }),
    { staleTime: 5_000 },
  );

  const rows = data?.items || [];

  const columns: DataColumn<SessionItem>[] = [
    {
      key: "trip",
      header: "Trip",
      cell: (r) => r.tripTitle || r.tripId,
    },
    { key: "status", header: "Status", cell: (r) => r.status },
    {
      key: "startedAt",
      header: "Started",
      cell: (r) => formatDateTime(r.startedAt),
    },
    {
      key: "stale",
      header: "Stale after",
      cell: (r) => `${r.staleAfterSeconds}s`,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Live convoy monitor"
        subtitle="Active sessions only. Member coordinates are not listed here — open a session with operational need and participant authorization."
      />
      <p className="text-sm text-keepers-stone">
        Location sharing is opt-in. This page does not expose live coordinates to
        prevent unauthorized location access.
      </p>
      {error ? <p className="text-sm text-red-400">{String(error)}</p> : null}
      <DataTable
        columns={columns}
        rows={rows}
        loading={loading || refreshing}
        emptyTitle="No active live convoy sessions."
      />
    </div>
  );
}
