"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import { useAdminQuery } from "@/lib/useAdminQuery";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";

type RouteItem = {
  id: string;
  title: string;
  category: string;
  difficulty: string;
  status: string;
  verificationStatus: string;
  region?: string | null;
  distanceKm?: number | null;
};

export default function AdventureRoutesAdminPage() {
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("desert");
  const [difficulty, setDifficulty] = useState("moderate");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data, error: loadError, loading, refreshing, reload } = useAdminQuery(
    ["adventure-routes"],
    (signal) =>
      api.get<{ items: RouteItem[] }>("/adventure/routes?limit=100", { signal }),
    { staleTime: 10_000 },
  );

  const rows = data?.items || [];

  const columns: DataColumn<RouteItem>[] = useMemo(
    () => [
      { key: "title", header: "Title", cell: (r) => r.title },
      { key: "category", header: "Category", cell: (r) => r.category },
      { key: "difficulty", header: "Difficulty", cell: (r) => r.difficulty },
      { key: "status", header: "Status", cell: (r) => r.status },
      {
        key: "verification",
        header: "Verification",
        cell: (r) => r.verificationStatus,
      },
      {
        key: "distance",
        header: "Distance",
        cell: (r) => (r.distanceKm != null ? `${r.distanceKm} km` : "—"),
      },
    ],
    [],
  );

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      await api.post("/adventure/routes", {
        title: title.trim(),
        category,
        difficulty,
        status: "published",
        verificationStatus: "admin_reviewed",
        centerLatitude: lat ? Number(lat) : undefined,
        centerLongitude: lng ? Number(lng) : undefined,
      });
      setTitle("");
      setLat("");
      setLng("");
      setMessage("Route created and published.");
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
        title="Adventure routes"
        subtitle="Explorer Map catalog. Do not invent unverified coordinates."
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
        <FormField label="Category">
          <select
            className="admin-input"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            {["desert", "mountain", "wadi", "beach", "camping", "other"].map(
              (c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ),
            )}
          </select>
        </FormField>
        <FormField label="Difficulty">
          <select
            className="admin-input"
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value)}
          >
            {["easy", "moderate", "challenging", "expert"].map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Center latitude (optional)">
          <input
            className="admin-input"
            value={lat}
            onChange={(e) => setLat(e.target.value)}
            placeholder="24.45"
          />
        </FormField>
        <FormField label="Center longitude (optional)">
          <input
            className="admin-input"
            value={lng}
            onChange={(e) => setLng(e.target.value)}
            placeholder="54.37"
          />
        </FormField>
        <div className="sm:col-span-2">
          <button className="btn btn-primary" type="submit" disabled={saving}>
            {saving ? "Saving…" : "Publish route"}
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
        emptyTitle="No adventure routes yet."
      />
    </div>
  );
}
