"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { useAdminQuery } from "@/lib/useAdminQuery";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";

type PackItem = {
  id: string;
  slug: string;
  title: string;
  version: number;
  status: string;
  byteSize?: number | null;
  containsMapTiles: boolean;
};

export default function OfflinePacksAdminPage() {
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data, error: loadError, loading, refreshing, reload } = useAdminQuery(
    ["offline-packs"],
    (signal) =>
      api.get<{ items: PackItem[] }>("/adventure/packs?limit=100", { signal }),
    { staleTime: 10_000 },
  );

  const rows = data?.items || [];

  const columns: DataColumn<PackItem>[] = [
    { key: "title", header: "Title", cell: (r) => r.title },
    { key: "slug", header: "Slug", cell: (r) => r.slug },
    { key: "version", header: "Version", cell: (r) => String(r.version) },
    { key: "status", header: "Status", cell: (r) => r.status },
    {
      key: "size",
      header: "Size",
      cell: (r) =>
        r.byteSize != null ? `${(r.byteSize / 1024).toFixed(1)} KB` : "—",
    },
    {
      key: "tiles",
      header: "Map tiles",
      cell: (r) => (r.containsMapTiles ? "YES (invalid)" : "No — route data"),
    },
  ];

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      await api.post("/adventure/packs", {
        title: title.trim(),
        slug: slug.trim(),
        status: "published",
        payload: {
          routes: [],
          meetingPoints: [],
          emergencyExits: [],
          itinerary: [],
          emergencyContacts: [],
          equipmentChecklist: ["Recovery board", "Spare tire"],
          safetyInstructions: [
            "Contact local emergency services for life-threatening emergencies.",
          ],
          fuelStations: [],
        },
      });
      setTitle("");
      setSlug("");
      setMessage("Pack published (route data only — no map tiles).");
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Create failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Offline adventure packs"
        subtitle="Publish route-data packs. Proprietary map tiles are not allowed."
      />
      <form
        onSubmit={onCreate}
        className="grid gap-3 rounded-lg border border-white/10 bg-black/40 p-4 sm:grid-cols-2"
      >
        <FormField label="Title">
          <input
            className="admin-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </FormField>
        <FormField label="Slug">
          <input
            className="admin-input"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            required
          />
        </FormField>
        <div className="sm:col-span-2">
          <button className="btn btn-primary" type="submit" disabled={saving}>
            {saving ? "Publishing…" : "Publish pack"}
          </button>
          {message ? (
            <p className="mt-2 text-sm text-emerald-400">{message}</p>
          ) : null}
          {error ? <p className="mt-2 text-sm text-red-400">{error}</p> : null}
        </div>
      </form>
      {loadError ? (
        <p className="text-sm text-red-400">{String(loadError)}</p>
      ) : null}
      <DataTable
        columns={columns}
        rows={rows}
        loading={loading || refreshing}
        emptyTitle="No offline packs yet."
      />
    </div>
  );
}
