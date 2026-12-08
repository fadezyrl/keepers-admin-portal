"use client";

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, getApiBase } from "@/lib/api";
import { useAdminQuery } from "@/lib/useAdminQuery";
import { queryKeys, stale } from "@/lib/queryKeys";
import { afterAcademyMutation } from "@/lib/invalidate";
import { useToast } from "@/lib/toast";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { RowActions } from "@/components/ui/RowActions";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Drawer } from "@/components/ui/Drawer";

type AcademyManual = {
  id: string;
  slug: string;
  title: string;
  subtitle?: string;
  volumeLabel?: string;
  tagline?: string;
  brandName?: string;
  disclaimer?: string;
  vehicleGuidance?: string;
  lessonCount: number;
  isPublished: boolean;
  publishedAt?: string | null;
  coverImageUrl?: string | null;
  pdfUrl?: string | null;
  updatedAt?: string;
};

type AcademyLesson = {
  id: string;
  lessonNumber: number;
  slug: string;
  title: string;
  subtitle?: string;
  status: string;
  isPublished?: boolean;
  discussionPrompt?: string;
};

type AcademyOverview = {
  manuals: AcademyManual[];
  stats: {
    learners: number;
    completed_lesson_rows: number;
    in_progress_lesson_rows: number;
  };
};

type AcademyProgressApiRow = {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  manualSlug: string;
  manualTitle: string;
  lessonCount: number;
  completedLessons: number;
  inProgressLessons: number;
  percentComplete: number;
  overallStatus: string;
  resumeLessonNumber?: number | null;
  lastAccessedAt?: string | null;
};

type AcademyProgressRow = AcademyProgressApiRow & { id: string };

type ManualPack = {
  manual: AcademyManual;
  lessons: AcademyLesson[];
  progress: {
    totalLessons: number;
    completedLessons: number;
    percentComplete: number;
    overallStatus: string;
  };
};

function assetUrl(path?: string | null): string {
  if (!path) return "";
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiBase().replace(/\/$/, "");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

export default function AcademyPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const overviewQuery = useAdminQuery(
    queryKeys.academy.overview(),
    (signal) => api.get<AcademyOverview>("/academy/admin/overview", { signal }),
    { staleTime: stale.content },
  );
  const progressQuery = useAdminQuery(
    queryKeys.academy.progress(),
    (signal) =>
      api.get<{ items: AcademyProgressApiRow[] }>("/academy/admin/progress", {
        signal,
      }),
    { staleTime: stale.list },
  );

  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [busyLessonId, setBusyLessonId] = useState<string | null>(null);
  const [activeManualSlug, setActiveManualSlug] = useState<string | null>(null);
  const [manualPack, setManualPack] = useState<ManualPack | null>(null);
  const [loadingManual, setLoadingManual] = useState(false);

  const manuals = overviewQuery.data?.manuals || [];
  const stats = overviewQuery.data?.stats;
  const progressRows = useMemo(
    () =>
      (progressQuery.data?.items || []).map((row) => ({
        ...row,
        id: `${row.userId}-${row.manualSlug}`,
      })),
    [progressQuery.data?.items],
  );

  const primaryManual = manuals[0] || null;

  async function openManual(slug: string) {
    setActiveManualSlug(slug);
    setLoadingManual(true);
    try {
      const pack = await api.get<ManualPack>(`/academy/manuals/${slug}`);
      setManualPack(pack);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to load manual");
      setActiveManualSlug(null);
    } finally {
      setLoadingManual(false);
    }
  }

  async function toggleManualPublish(manual: AcademyManual) {
    setBusySlug(manual.slug);
    try {
      await api.post(`/academy/admin/manuals/${manual.slug}/publish`, {
        isPublished: !manual.isPublished,
      });
      toast.success(manual.isPublished ? "Manual unpublished" : "Manual published");
      await afterAcademyMutation(queryClient);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to update manual");
    } finally {
      setBusySlug(null);
    }
  }

  async function toggleLessonPublish(lesson: AcademyLesson) {
    setBusyLessonId(lesson.id);
    try {
      const next = lesson.isPublished === false;
      await api.post(`/academy/admin/lessons/${lesson.id}/publish`, {
        isPublished: next,
      });
      setManualPack((prev) =>
        prev
          ? {
              ...prev,
              lessons: prev.lessons.map((item) =>
                item.id === lesson.id ? { ...item, isPublished: next } : item,
              ),
            }
          : prev,
      );
      toast.success(next ? "Lesson published" : "Lesson unpublished");
      await afterAcademyMutation(queryClient);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to update lesson");
    } finally {
      setBusyLessonId(null);
    }
  }

  const manualColumns: DataColumn<AcademyManual>[] = useMemo(
    () => [
      {
        key: "title",
        header: "Manual",
        cell: (m) => (
          <div>
            <div className="font-medium">
              {m.title} {m.volumeLabel ? `– ${m.volumeLabel}` : ""}
            </div>
            <div className="text-sm text-[var(--keepers-muted)]">
              {m.brandName || "Keepers Adventure Academy"}
            </div>
          </div>
        ),
      },
      {
        key: "lessons",
        header: "Lessons",
        cell: (m) => m.lessonCount,
      },
      {
        key: "status",
        header: "Status",
        cell: (m) => (
          <StatusBadge status={m.isPublished ? "published" : "draft"} />
        ),
      },
      {
        key: "updated",
        header: "Updated",
        cell: (m) => formatDateTime(m.updatedAt || m.publishedAt || null),
      },
      {
        key: "actions",
        header: "Actions",
        cell: (m) => (
          <RowActions
            actions={[
              { label: "Manage", onClick: () => void openManual(m.slug) },
              {
                label: m.isPublished ? "Unpublish" : "Publish",
                onClick: () => void toggleManualPublish(m),
                disabled: busySlug === m.slug,
              },
              {
                label: "Open PDF",
                onClick: () => {
                  const url = assetUrl(m.pdfUrl);
                  if (url) window.open(url, "_blank", "noopener,noreferrer");
                },
                hidden: !m.pdfUrl,
              },
            ]}
          />
        ),
      },
    ],
    [busySlug],
  );

  const progressColumns: DataColumn<AcademyProgressRow>[] = [
    {
      key: "member",
      header: "Member",
      cell: (row) => (
        <div>
          <div className="font-medium">
            {[row.firstName, row.lastName].filter(Boolean).join(" ") || "Member"}
          </div>
          <div className="text-sm text-[var(--keepers-muted)]">{row.email}</div>
        </div>
      ),
    },
    {
      key: "manual",
      header: "Manual",
      cell: (row) => row.manualTitle,
    },
    {
      key: "progress",
      header: "Progress",
      cell: (row) =>
        `${row.completedLessons}/${row.lessonCount} (${row.percentComplete}%)`,
    },
    {
      key: "status",
      header: "Status",
      cell: (row) => <StatusBadge status={row.overallStatus} />,
    },
    {
      key: "resume",
      header: "Resume",
      cell: (row) =>
        row.resumeLessonNumber
          ? `Lesson ${String(row.resumeLessonNumber).padStart(2, "0")}`
          : "—",
    },
    {
      key: "accessed",
      header: "Last accessed",
      cell: (row) => formatDateTime(row.lastAccessedAt || null),
    },
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        title="Adventure Academy"
        subtitle="Keepers Adventure Academy — Off-Road Essentials Vol. 01. Publish learning content and monitor member progress."
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="glass-panel p-5">
          <p className="text-[0.65rem] uppercase tracking-[0.16em] text-[var(--keepers-muted)]">
            Learners
          </p>
          <p className="mt-2 text-2xl text-[var(--keepers-ink)]">
            {stats?.learners ?? 0}
          </p>
        </div>
        <div className="glass-panel p-5">
          <p className="text-[0.65rem] uppercase tracking-[0.16em] text-[var(--keepers-muted)]">
            Lessons in progress
          </p>
          <p className="mt-2 text-2xl text-[var(--keepers-ink)]">
            {stats?.in_progress_lesson_rows ?? 0}
          </p>
        </div>
        <div className="glass-panel p-5">
          <p className="text-[0.65rem] uppercase tracking-[0.16em] text-[var(--keepers-muted)]">
            Lessons completed
          </p>
          <p className="mt-2 text-2xl text-[var(--keepers-ink)]">
            {stats?.completed_lesson_rows ?? 0}
          </p>
        </div>
      </div>

      {primaryManual?.disclaimer ? (
        <div className="glass-panel p-5">
          <p className="text-[0.65rem] uppercase tracking-[0.16em] text-[var(--keepers-muted)]">
            Safety disclaimer
          </p>
          <p className="mt-2 text-sm text-[var(--keepers-ink)]">
            {primaryManual.disclaimer}
          </p>
          {primaryManual.vehicleGuidance ? (
            <p className="mt-2 text-sm text-[var(--keepers-muted)]">
              {primaryManual.vehicleGuidance}
            </p>
          ) : null}
        </div>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-sm uppercase tracking-[0.14em] text-[var(--keepers-muted)]">
          Manuals
        </h2>
        <DataTable
          columns={manualColumns}
          rows={manuals}
          loading={overviewQuery.loading}
          error={overviewQuery.error}
          refreshing={overviewQuery.refreshing}
          emptyTitle="No Academy manuals"
          emptyDescription="Run the Academy migration to seed Volume 01."
        />
      </section>

      <section className="space-y-3">
        <h2 className="text-sm uppercase tracking-[0.14em] text-[var(--keepers-muted)]">
          Member learning progress
        </h2>
        <DataTable
          columns={progressColumns}
          rows={progressRows}
          loading={progressQuery.loading}
          error={progressQuery.error}
          refreshing={progressQuery.refreshing}
          emptyTitle="No learning activity yet"
          emptyDescription="Progress appears when members start Academy lessons in the app."
        />
      </section>

      <Drawer
        open={Boolean(activeManualSlug)}
        onClose={() => {
          setActiveManualSlug(null);
          setManualPack(null);
        }}
        title={manualPack?.manual.title || "Academy manual"}
        wide
      >
        {loadingManual || !manualPack ? (
          <p className="text-sm text-[var(--keepers-muted)]">Loading lessons…</p>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-[var(--keepers-muted)]">
              {manualPack.manual.tagline}
            </p>
            {manualPack.manual.coverImageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={assetUrl(manualPack.manual.coverImageUrl)}
                alt="Academy manual cover"
                className="w-full rounded-xl border border-[var(--keepers-line)]"
              />
            ) : null}
            <div className="flex flex-wrap gap-2">
              <a
                className="btn btn-secondary"
                href={assetUrl(manualPack.manual.pdfUrl)}
                target="_blank"
                rel="noreferrer"
              >
                View full PDF
              </a>
            </div>
            <ul className="m-0 list-none space-y-2 p-0">
              {manualPack.lessons.map((lesson) => (
                <li
                  key={lesson.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-[var(--keepers-line)] bg-[var(--keepers-elevated)] p-3 shadow-[var(--keepers-shadow-soft)]"
                >
                  <div>
                    <p className="font-medium">
                      {String(lesson.lessonNumber).padStart(2, "0")}.{" "}
                      {lesson.title}
                    </p>
                    <p className="mt-1 text-sm text-[var(--keepers-muted)]">
                      {lesson.subtitle}
                    </p>
                    <p className="mt-2 text-xs uppercase tracking-[0.12em] text-[var(--keepers-muted)]">
                      {lesson.isPublished === false ? "Unpublished" : "Published"}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busyLessonId === lesson.id}
                    onClick={() => void toggleLessonPublish(lesson)}
                  >
                    {lesson.isPublished === false ? "Publish" : "Unpublish"}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Drawer>
    </div>
  );
}
