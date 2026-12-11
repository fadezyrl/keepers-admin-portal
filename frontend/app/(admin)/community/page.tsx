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
import { Drawer } from "@/components/ui/Drawer";
import { RowActions } from "@/components/ui/RowActions";

type CommunityReport = {
  id: string;
  reporterId: string;
  targetType: string;
  targetId: string;
  reason: string;
  details?: string | null;
  status: string;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  resolutionNotes?: string | null;
  createdAt: string;
};

type ReviewStatus = "under_review" | "action_taken" | "rejected" | "closed";

export default function CommunityModerationPage() {
  const toast = useToast();
  const [status, setStatus] = useState("pending");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [activeReport, setActiveReport] = useState<CommunityReport | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState("");
  const [hidePost, setHidePost] = useState(false);

  const qs = useMemo(() => {
    const params = new URLSearchParams();
    params.set("limit", "100");
    if (status) params.set("status", status);
    return params.toString();
  }, [status]);

  const { data, error, loading, refreshing, reload } = useAdminQuery(
    ["community", "reports", qs],
    (signal) =>
      api.get<{ items: CommunityReport[] }>(`/community/reports?${qs}`, {
        signal,
      }),
    { staleTime: 8_000 },
  );

  const rows = data?.items || [];

  function openReview(report: CommunityReport) {
    setActiveReport(report);
    setResolutionNotes(report.resolutionNotes || "");
    setHidePost(report.targetType === "post");
  }

  async function submitReview(nextStatus: ReviewStatus) {
    if (!activeReport) return;
    setBusyId(activeReport.id);
    try {
      await api.post(`/community/reports/${activeReport.id}/review`, {
        status: nextStatus,
        resolutionNotes: resolutionNotes.trim() || null,
        ...(nextStatus === "action_taken" && hidePost && activeReport.targetType === "post"
          ? { hidePostId: activeReport.targetId }
          : {}),
      });
      toast.success("Report updated");
      setActiveReport(null);
      reload();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Review failed");
    } finally {
      setBusyId(null);
    }
  }

  const columns: DataColumn<CommunityReport>[] = [
    {
      key: "target",
      header: "Target",
      cell: (r) => (
        <div>
          <div className="font-medium capitalize">{r.targetType}</div>
          <div className="text-xs text-[var(--keepers-muted)]">{r.targetId}</div>
        </div>
      ),
    },
    {
      key: "reason",
      header: "Reason",
      cell: (r) => <span className="capitalize">{r.reason}</span>,
    },
    {
      key: "details",
      header: "Details",
      cell: (r) => r.details || "—",
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: "createdAt",
      header: "Reported",
      cell: (r) => formatDateTime(r.createdAt),
    },
    {
      key: "actions",
      header: "Actions",
      cell: (r) => (
        <RowActions
          actions={[
            {
              label: "Review",
              onClick: () => openReview(r),
              disabled: busyId === r.id,
            },
          ]}
        />
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Community moderation"
        subtitle="Review member reports on posts, comments, profiles, and marketplace content."
      />

      <FormField label="Status filter">
        <select
          className="admin-input max-w-xs"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          {[
            "pending",
            "under_review",
            "action_taken",
            "rejected",
            "closed",
          ].map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, " ")}
            </option>
          ))}
        </select>
      </FormField>

      <DataTable
        columns={columns}
        rows={rows}
        loading={loading}
        refreshing={refreshing}
        error={error}
        emptyTitle="No reports for this filter"
        emptyDescription="Reports from the community feed appear here when members flag content."
      />

      <Drawer
        open={Boolean(activeReport)}
        onClose={() => setActiveReport(null)}
        title="Review report"
      >
        {activeReport ? (
          <div className="space-y-4">
            <dl className="m-0 grid gap-2 text-sm">
              <div>
                <dt className="text-[var(--keepers-muted)]">Target</dt>
                <dd className="mt-0.5 capitalize">
                  {activeReport.targetType} · {activeReport.targetId}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--keepers-muted)]">Reason</dt>
                <dd className="mt-0.5 capitalize">{activeReport.reason}</dd>
              </div>
              {activeReport.details ? (
                <div>
                  <dt className="text-[var(--keepers-muted)]">Member notes</dt>
                  <dd className="mt-0.5">{activeReport.details}</dd>
                </div>
              ) : null}
            </dl>

            <FormField label="Resolution notes">
              <textarea
                className="admin-input min-h-[88px] w-full"
                value={resolutionNotes}
                onChange={(e) => setResolutionNotes(e.target.value)}
                placeholder="Optional notes for the audit trail"
              />
            </FormField>

            {activeReport.targetType === "post" ? (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={hidePost}
                  onChange={(e) => setHidePost(e.target.checked)}
                />
                Hide post when taking action
              </label>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busyId === activeReport.id}
                onClick={() => void submitReview("under_review")}
              >
                Mark under review
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busyId === activeReport.id}
                onClick={() => void submitReview("action_taken")}
              >
                Action taken
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busyId === activeReport.id}
                onClick={() => void submitReview("rejected")}
              >
                Reject report
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busyId === activeReport.id}
                onClick={() => void submitReview("closed")}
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