"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { useAdminQuery } from "@/lib/useAdminQuery";
import { queryKeys, stale } from "@/lib/queryKeys";
import { useToast } from "@/lib/toast";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { Drawer } from "@/components/ui/Drawer";
import { FormField } from "@/components/ui/FormField";
import { RowActions } from "@/components/ui/RowActions";

type TripReviewRow = {
  id: string;
  tripId: string;
  tripTitle?: string;
  overallRating: number;
  comment?: string | null;
  highlights?: string | null;
  status: string;
  hideReason?: string | null;
  createdAt: string;
  reviewer: { id: string; name: string; username?: string | null };
};

type RangerReviewRow = {
  id: string;
  tripId: string;
  tripTitle?: string;
  marshallId: string;
  marshallName?: string | null;
  overallScore: number | null;
  comment?: string | null;
  status: string;
  hideReason?: string | null;
  createdAt: string;
  reviewer: { id: string; name: string };
  scores: {
    leadership: number;
    communication: number;
    safetyManagement: number;
    drivingGuidance: number;
    overallPerformance: number;
  };
};

type ListResponse<T> = { items: T[]; page: number; limit: number };

export default function ReviewsPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("all");
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [activeTrip, setActiveTrip] = useState<TripReviewRow | null>(null);
  const [activeMarshall, setActiveMarshall] = useState<RangerReviewRow | null>(
    null,
  );
  const [history, setHistory] = useState<
    Array<{ id: string; action: string; reason?: string; createdAt: string; changedBy: string }>
  >([]);

  const tripReviews = useAdminQuery(
    queryKeys.reviews.trip(status),
    (signal) =>
      api.get<ListResponse<TripReviewRow>>(
        `/reviews/admin/trip?status=${encodeURIComponent(status)}`,
        { signal },
      ),
    { staleTime: stale.list },
  );

  const marshallReviews = useAdminQuery(
    queryKeys.reviews.marshall(status),
    (signal) =>
      api.get<ListResponse<RangerReviewRow>>(
        `/reviews/admin/marshall?status=${encodeURIComponent(status)}`,
        { signal },
      ),
    { staleTime: stale.list },
  );

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.reviews.all }),
      tripReviews.reload(),
      marshallReviews.reload(),
    ]);
  }

  async function moderate(
    kind: "trip" | "marshall",
    id: string,
    action: "hide" | "restore",
  ) {
    if (reason.trim().length < 3) {
      toast.error("Moderation reason is required");
      return;
    }
    setBusy(true);
    try {
      await api.post(`/reviews/admin/${kind}/${id}/moderate`, {
        action,
        reason: reason.trim(),
      });
      toast.success(action === "hide" ? "Review hidden" : "Review restored");
      setReason("");
      setActiveTrip(null);
      setActiveMarshall(null);
      await refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Moderation failed");
    } finally {
      setBusy(false);
    }
  }

  async function openTrip(row: TripReviewRow) {
    setActiveTrip(row);
    setActiveMarshall(null);
    setReason("");
    try {
      const data = await api.get<{ items: typeof history }>(
        `/reviews/admin/trip/${row.id}/history`,
      );
      setHistory(data.items || []);
    } catch {
      setHistory([]);
    }
  }

  async function openRanger(row: RangerReviewRow) {
    setActiveMarshall(row);
    setActiveTrip(null);
    setReason("");
    try {
      const data = await api.get<{ items: typeof history }>(
        `/reviews/admin/marshall/${row.id}/history`,
      );
      setHistory(data.items || []);
    } catch {
      setHistory([]);
    }
  }

  const tripColumns: DataColumn<TripReviewRow>[] = [
    {
      key: "trip",
      header: "Adventure",
      cell: (r) => (
        <div>
          <div className="font-medium">{r.tripTitle || r.tripId}</div>
          <div className="text-sm text-[var(--keepers-muted)]">
            {r.reviewer.name}
          </div>
        </div>
      ),
    },
    {
      key: "rating",
      header: "Rating",
      cell: (r) => r.overallRating.toFixed(1),
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: "when",
      header: "Submitted",
      cell: (r) => formatDateTime(r.createdAt),
    },
    {
      key: "actions",
      header: "",
      cell: (r) => (
        <RowActions
          actions={[{ label: "Open", onClick: () => void openTrip(r) }]}
        />
      ),
    },
  ];

  const marshallColumns: DataColumn<RangerReviewRow>[] = [
    {
      key: "marshall",
      header: "Ranger",
      cell: (r) => (
        <div>
          <div className="font-medium">{r.marshallName || r.marshallId}</div>
          <div className="text-sm text-[var(--keepers-muted)]">
            {r.tripTitle || r.tripId} · by {r.reviewer.name}
          </div>
        </div>
      ),
    },
    {
      key: "score",
      header: "Score",
      cell: (r) => (r.overallScore == null ? "—" : r.overallScore.toFixed(1)),
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: "when",
      header: "Submitted",
      cell: (r) => formatDateTime(r.createdAt),
    },
    {
      key: "actions",
      header: "",
      cell: (r) => (
        <RowActions
          actions={[{ label: "Open", onClick: () => void openRanger(r) }]}
        />
      ),
    },
  ];

  const selected = activeTrip || activeMarshall;

  return (
    <div>
      <PageHeader
        title="Adventure reviews"
        subtitle="Moderate member trip reviews and Ranger feedback. Separate from Ranger→member performance ratings."
        actions={
          <select
            className="input"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="all">All statuses</option>
            <option value="published">Published</option>
            <option value="hidden">Hidden</option>
          </select>
        }
      />

      <section className="mb-10">
        <h2 className="font-display mb-4 text-2xl">Trip reviews</h2>
        <DataTable
          columns={tripColumns}
          rows={tripReviews.data?.items || []}
          loading={tripReviews.loading}
          refreshing={tripReviews.refreshing}
          error={tripReviews.error}
          emptyTitle="No trip reviews"
          emptyDescription="Member adventure reviews appear after completed trips."
          onRowClick={(r) => void openTrip(r)}
        />
      </section>

      <section>
        <h2 className="font-display mb-4 text-2xl">Ranger reviews</h2>
        <DataTable
          columns={marshallColumns}
          rows={marshallReviews.data?.items || []}
          loading={marshallReviews.loading}
          refreshing={marshallReviews.refreshing}
          error={marshallReviews.error}
          emptyTitle="No Ranger reviews"
          emptyDescription="Member reviews of trip Rangers appear here."
          onRowClick={(r) => void openRanger(r)}
        />
      </section>

      <Drawer
        open={Boolean(selected)}
        onClose={() => {
          setActiveTrip(null);
          setActiveMarshall(null);
        }}
        title={activeTrip ? "Trip review" : "Ranger review"}
        subtitle={
          activeTrip
            ? activeTrip.tripTitle
            : activeMarshall?.marshallName || undefined
        }
        footer={
          selected ? (
            <>
              {selected.status === "published" ? (
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={busy}
                  onClick={() =>
                    void moderate(
                      activeTrip ? "trip" : "marshall",
                      selected.id,
                      "hide",
                    )
                  }
                >
                  Hide
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() =>
                    void moderate(
                      activeTrip ? "trip" : "marshall",
                      selected.id,
                      "restore",
                    )
                  }
                >
                  Restore
                </button>
              )}
            </>
          ) : null
        }
      >
        {activeTrip ? (
          <div className="space-y-4">
            <dl className="detail-grid">
              <div>
                <dt>Reviewer</dt>
                <dd>{activeTrip.reviewer.name}</dd>
              </div>
              <div>
                <dt>Rating</dt>
                <dd>{activeTrip.overallRating}/5</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <StatusBadge status={activeTrip.status} />
                </dd>
              </div>
              <div>
                <dt>Submitted</dt>
                <dd>{formatDateTime(activeTrip.createdAt)}</dd>
              </div>
            </dl>
            {activeTrip.comment ? (
              <p className="m-0 text-sm leading-relaxed">{activeTrip.comment}</p>
            ) : null}
            {activeTrip.highlights ? (
              <p className="m-0 text-sm text-[var(--keepers-muted)]">
                Highlights: {activeTrip.highlights}
              </p>
            ) : null}
          </div>
        ) : null}

        {activeMarshall ? (
          <div className="space-y-4">
            <dl className="detail-grid">
              <div>
                <dt>Reviewer</dt>
                <dd>{activeMarshall.reviewer.name}</dd>
              </div>
              <div>
                <dt>Overall</dt>
                <dd>
                  {activeMarshall.overallScore == null
                    ? "—"
                    : activeMarshall.overallScore.toFixed(1)}
                </dd>
              </div>
              <div>
                <dt>Trip</dt>
                <dd>{activeMarshall.tripTitle || "—"}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <StatusBadge status={activeMarshall.status} />
                </dd>
              </div>
            </dl>
            <ul className="m-0 list-none space-y-1 p-0 text-sm">
              {(
                [
                  ["Leadership", activeMarshall.scores.leadership],
                  ["Communication", activeMarshall.scores.communication],
                  ["Safety", activeMarshall.scores.safetyManagement],
                  ["Guidance", activeMarshall.scores.drivingGuidance],
                  ["Overall", activeMarshall.scores.overallPerformance],
                ] as Array<[string, number]>
              ).map(([label, value]) => (
                <li key={label} className="flex justify-between gap-3">
                  <span>{label}</span>
                  <span>{value}/5</span>
                </li>
              ))}
            </ul>
            {activeMarshall.comment ? (
              <p className="m-0 text-sm leading-relaxed">
                {activeMarshall.comment}
              </p>
            ) : null}
          </div>
        ) : null}

        {selected ? (
          <div className="mt-6 space-y-4">
            <FormField label="Moderation reason">
              <textarea
                className="admin-textarea"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Required for hide/restore"
              />
            </FormField>
            {history.length > 0 ? (
              <div>
                <p className="mb-2 text-[0.68rem] tracking-[0.14em] uppercase text-[var(--keepers-muted)]">
                  History
                </p>
                <ul className="m-0 list-none space-y-2 p-0">
                  {history.map((h) => (
                    <li
                      key={h.id}
                      className="rounded-xl border border-[var(--keepers-line)] bg-[var(--keepers-elevated)] px-3 py-2 text-sm shadow-[var(--keepers-shadow-soft)]"
                    >
                      <div>
                        {h.action} · {h.changedBy}
                      </div>
                      {h.reason ? (
                        <div className="text-[var(--keepers-muted)]">{h.reason}</div>
                      ) : null}
                      <div className="text-[var(--keepers-muted)]">
                        {formatDateTime(h.createdAt)}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
