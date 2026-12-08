"use client";

import { useMemo, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useAdminQuery } from "@/lib/useAdminQuery";
import { queryKeys } from "@/lib/queryKeys";
import { PageHeader } from "@/components/ui/PageHeader";
import { ErrorBlock } from "@/components/ui/StateBlock";
import { TableSkeleton } from "@/components/ui/Skeleton";
import { Drawer } from "@/components/ui/Drawer";
import { FormField } from "@/components/ui/FormField";
import { MediaPicker } from "@/components/ui/MediaPicker";
import { useQueryClient } from "@tanstack/react-query";

type TripCategoryItem = {
  id: string | null;
  code: string;
  name: string;
  description: string;
  eyebrow: string;
  imageUrl: string | null;
  displayOrder: number;
  isActive: boolean;
};

type CatalogResponse = { items: TripCategoryItem[] };

export default function CategoriesPage() {
  const queryClient = useQueryClient();
  const catalog = useAdminQuery(queryKeys.trips.categories(), (signal) =>
    api.get<CatalogResponse>("/trips/categories?includeInactive=true", {
      signal,
    }),
  );
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    name: "",
    eyebrow: "",
    description: "",
    imageUrl: "",
    displayOrder: 0,
  });

  const items = catalog.data?.items || [];
  const selected = useMemo(
    () => items.find((item) => item.code === selectedCode) || null,
    [items, selectedCode],
  );

  function openEdit(item: TripCategoryItem) {
    setSelectedCode(item.code);
    setMessage(null);
    setError(null);
    setDraft({
      name: item.name || "",
      eyebrow: item.eyebrow || "",
      description: item.description || "",
      imageUrl: item.imageUrl || "",
      displayOrder: item.displayOrder || 0,
    });
  }

  async function save() {
    if (!selectedCode) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api.patch(`/trips/categories/${selectedCode}`, {
        name: draft.name.trim(),
        eyebrow: draft.eyebrow.trim(),
        description: draft.description,
        imageUrl: draft.imageUrl.trim() || null,
        displayOrder: Number(draft.displayOrder) || 0,
      });
      setMessage("Category updated. Mobile Discover tiles will use the new name and image.");
      await queryClient.invalidateQueries({ queryKey: queryKeys.trips.categories() });
      catalog.reload?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save category");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Trip categories"
        subtitle="Change Discover tile names and background images. Stable codes stay the same so filters and trip assignments keep working."
      />

      {catalog.loading && !catalog.data ? <TableSkeleton rows={6} cols={3} /> : null}
      {catalog.error ? <ErrorBlock message={catalog.error} /> : null}

      {!catalog.loading && !catalog.error ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => (
            <button
              key={item.code}
              type="button"
              className="glass-panel overflow-hidden text-left transition hover:opacity-95"
              onClick={() => openEdit(item)}
            >
              <div className="relative h-40 bg-[var(--keepers-ink)]">
                {item.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.imageUrl}
                    alt=""
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                ) : (
                  <div className="absolute inset-0 bg-[linear-gradient(135deg,#1a1a18,#3a3732)]" />
                )}
                <div className="absolute inset-0 bg-[rgba(17,17,16,0.42)]" />
                <div className="absolute bottom-0 left-0 right-0 p-4 text-[var(--keepers-ivory,#F3F0EA)]">
                  <p className="m-0 text-[0.68rem] uppercase tracking-[0.16em] opacity-80">
                    {item.eyebrow || item.code}
                  </p>
                  <p className="mt-1 mb-0 font-display text-xl">{item.name}</p>
                </div>
              </div>
              <div className="space-y-1 px-4 py-3">
                <p className="m-0 text-xs text-[var(--keepers-muted)]">
                  Code <span className="font-mono">{item.code}</span> · order{" "}
                  {item.displayOrder}
                </p>
                <p className="m-0 text-sm text-[var(--keepers-muted)] line-clamp-2">
                  {item.description || "No description"}
                </p>
              </div>
            </button>
          ))}
        </div>
      ) : null}

      <Drawer
        open={Boolean(selected)}
        onClose={() => setSelectedCode(null)}
        title={selected?.name || "Edit category"}
        subtitle={
          selected
            ? `Stable code: ${selected.code}. Renaming updates trip labels; filters keep working.`
            : undefined
        }
      >
        {selected ? (
          <div className="space-y-4">
            {message ? (
              <p className="m-0 text-sm text-[var(--keepers-success,#2f6b4f)]">{message}</p>
            ) : null}
            {error ? <ErrorBlock message={error} /> : null}

            <FormField label="Display name">
              <input
                className="admin-input"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </FormField>

            <FormField label="Eyebrow / short label">
              <input
                className="admin-input"
                value={draft.eyebrow}
                onChange={(e) => setDraft({ ...draft, eyebrow: e.target.value })}
                placeholder="Sand & dunes"
              />
            </FormField>

            <FormField label="Description">
              <textarea
                className="admin-textarea"
                rows={3}
                value={draft.description}
                onChange={(e) =>
                  setDraft({ ...draft, description: e.target.value })
                }
              />
            </FormField>

            <FormField label="Display order">
              <input
                className="admin-input"
                type="number"
                value={draft.displayOrder}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    displayOrder: Number(e.target.value) || 0,
                  })
                }
              />
            </FormField>

            <MediaPicker
              label="Discover tile image"
              bucket="gallery"
              value={draft.imageUrl}
              onChange={(url) => setDraft({ ...draft, imageUrl: url })}
            />

            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !draft.name.trim()}
                onClick={() => void save()}
              >
                {busy ? "Saving…" : "Save category"}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => setSelectedCode(null)}
              >
                Close
              </button>
            </div>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
