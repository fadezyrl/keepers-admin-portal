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
import { FormField } from "@/components/ui/FormField";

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

type QuestionType = "single" | "multi";

type QuizQuestionDraft = {
  clientKey: string;
  prompt: string;
  questionType: QuestionType;
  options: string[];
  correct: string[];
  points: number;
};

type QuizAssessmentDraft = {
  title: string;
  passingScore: number;
  maxAttempts: number;
  isPublished: boolean;
  questions: QuizQuestionDraft[];
  hasSavedAssessment: boolean;
};

type AssessmentApiPack = {
  assessment: {
    id: string;
    manualId: string;
    title: string;
    passingScore: number;
    maxAttempts: number;
    isPublished: boolean;
  } | null;
  questions: {
    id: string;
    prompt: string;
    questionType: string;
    options: unknown;
    correct?: string[];
    points: number;
  }[];
};

function newClientKey(): string {
  return `q-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function blankQuestion(): QuizQuestionDraft {
  return {
    clientKey: newClientKey(),
    prompt: "",
    questionType: "single",
    options: ["", ""],
    correct: [],
    points: 1,
  };
}

function defaultQuizDraft(manualTitle: string): QuizAssessmentDraft {
  return {
    title: manualTitle ? `${manualTitle} quiz` : "Manual assessment",
    passingScore: 70,
    maxAttempts: 5,
    isPublished: false,
    questions: [blankQuestion()],
    hasSavedAssessment: false,
  };
}

function coerceOptions(options: unknown): string[] {
  if (!Array.isArray(options)) return ["", ""];
  const list = options.map((o) => String(o));
  return list.length >= 2 ? list : [...list, "", ""].slice(0, 2);
}

function packToQuizDraft(
  data: AssessmentApiPack,
  manualTitle: string,
): QuizAssessmentDraft {
  if (!data.assessment) {
    return defaultQuizDraft(manualTitle);
  }
  return {
    title: data.assessment.title,
    passingScore: data.assessment.passingScore,
    maxAttempts: data.assessment.maxAttempts,
    isPublished: data.assessment.isPublished,
    hasSavedAssessment: true,
    questions:
      data.questions.length > 0
        ? data.questions.map((q) => ({
            clientKey: q.id,
            prompt: q.prompt,
            questionType: q.questionType === "multi" ? "multi" : "single",
            options: coerceOptions(q.options),
            correct: Array.isArray(q.correct) ? q.correct.map(String) : [],
            points: q.points,
          }))
        : [blankQuestion()],
  };
}

function remapCorrectAfterOptionChange(
  correct: string[],
  oldValue: string,
  newValue: string,
): string[] {
  return correct.map((c) => (c === oldValue ? newValue : c));
}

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
  const [quizDraft, setQuizDraft] = useState<QuizAssessmentDraft | null>(null);
  const [loadingQuiz, setLoadingQuiz] = useState(false);
  const [savingQuiz, setSavingQuiz] = useState(false);
  const [quizEditorOpen, setQuizEditorOpen] = useState(false);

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

  async function loadQuizAssessment(manualId: string, manualTitle: string) {
    setLoadingQuiz(true);
    try {
      const data = await api.get<AssessmentApiPack>(
        `/academy/manuals/${manualId}/assessment`,
      );
      setQuizDraft(packToQuizDraft(data, manualTitle));
      setQuizEditorOpen(true);
    } catch (err) {
      setQuizDraft(null);
      toast.error(err instanceof ApiError ? err.message : "Failed to load quiz");
    } finally {
      setLoadingQuiz(false);
    }
  }

  async function openManual(slug: string) {
    setActiveManualSlug(slug);
    setLoadingManual(true);
    setQuizDraft(null);
    setQuizEditorOpen(false);
    try {
      const pack = await api.get<ManualPack>(`/academy/manuals/${slug}`);
      setManualPack(pack);
      await loadQuizAssessment(pack.manual.id, pack.manual.title);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to load manual");
      setActiveManualSlug(null);
    } finally {
      setLoadingManual(false);
    }
  }

  function updateQuiz(patch: Partial<QuizAssessmentDraft>) {
    setQuizDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  }

  function updateQuestion(
    clientKey: string,
    updater: (q: QuizQuestionDraft) => QuizQuestionDraft,
  ) {
    setQuizDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        questions: prev.questions.map((q) =>
          q.clientKey === clientKey ? updater(q) : q,
        ),
      };
    });
  }

  function moveQuestion(index: number, direction: -1 | 1) {
    setQuizDraft((prev) => {
      if (!prev) return prev;
      const target = index + direction;
      if (target < 0 || target >= prev.questions.length) return prev;
      const questions = [...prev.questions];
      [questions[index], questions[target]] = [questions[target], questions[index]];
      return { ...prev, questions };
    });
  }

  function toggleCorrectOption(question: QuizQuestionDraft, optionValue: string) {
    const value = optionValue.trim();
    if (!value) return;
    if (question.questionType === "single") {
      updateQuestion(question.clientKey, (q) => ({ ...q, correct: [value] }));
      return;
    }
    updateQuestion(question.clientKey, (q) => {
      const has = q.correct.includes(value);
      return {
        ...q,
        correct: has ? q.correct.filter((c) => c !== value) : [...q.correct, value],
      };
    });
  }

  function validateForPublish(draft: QuizAssessmentDraft): string | null {
    if (draft.questions.length === 0) {
      return "Add at least one question before publishing.";
    }
    for (let i = 0; i < draft.questions.length; i += 1) {
      const q = draft.questions[i];
      if (!q.prompt.trim()) {
        return `Question ${i + 1} needs a prompt.`;
      }
      if (q.correct.length === 0) {
        return `Question ${i + 1} needs at least one correct answer.`;
      }
      if (q.questionType === "single" && q.correct.length !== 1) {
        return `Question ${i + 1} (single choice) must have exactly one correct answer.`;
      }
    }
    return null;
  }

  async function saveQuiz(publish: boolean) {
    const manualId = manualPack?.manual.id;
    const manualTitle = manualPack?.manual.title || "Manual";
    if (!manualId || !quizDraft) return;

    if (publish) {
      const validationError = validateForPublish(quizDraft);
      if (validationError) {
        toast.error(validationError);
        return;
      }
      if (
        !window.confirm(
          "Publish this quiz for members? Every question must have a prompt and correct answer(s). You can save as draft instead to keep editing.",
        )
      ) {
        return;
      }
    }

    setSavingQuiz(true);
    try {
      const data = await api.put<AssessmentApiPack>(
        `/academy/admin/manuals/${manualId}/assessment`,
        {
          title: quizDraft.title.trim() || "Manual assessment",
          passingScore: quizDraft.passingScore,
          maxAttempts: quizDraft.maxAttempts,
          isPublished: publish,
          questions: quizDraft.questions.map((q) => ({
            prompt: q.prompt,
            questionType: q.questionType,
            options: q.options,
            correct: q.correct,
            points: q.points,
          })),
        },
      );
      setQuizDraft(packToQuizDraft(data, manualTitle));
      toast.success(publish ? "Quiz published" : "Quiz draft saved");
      await afterAcademyMutation(queryClient);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to save quiz");
    } finally {
      setSavingQuiz(false);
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
        subtitle="Keepers Adventure Academy — Off-Road Essentials Vol. 01. Publish learning content and monitor member progress. Manual assessments are maintained via PUT /academy/admin/manuals/:manualId/assessment."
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
          setQuizDraft(null);
          setQuizEditorOpen(false);
        }}
        title={manualPack?.manual.title || "Academy manual"}
        wide
      >
        {loadingManual || !manualPack ? (
          <p className="text-sm text-[var(--keepers-muted)]">Loading lessons…</p>
        ) : (
          <div className="space-y-6">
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
              <button
                type="button"
                className="btn btn-ghost"
                disabled={loadingQuiz}
                onClick={() => {
                  if (quizDraft && quizEditorOpen) {
                    setQuizEditorOpen(false);
                    return;
                  }
                  if (quizDraft) {
                    setQuizEditorOpen(true);
                    return;
                  }
                  void loadQuizAssessment(
                    manualPack.manual.id,
                    manualPack.manual.title,
                  );
                }}
              >
                {loadingQuiz
                  ? "Loading quiz…"
                  : quizEditorOpen
                    ? "Hide quiz editor"
                    : "Edit quiz"}
              </button>
            </div>

            {quizEditorOpen && loadingQuiz ? (
              <p className="text-sm text-[var(--keepers-muted)]">Loading quiz…</p>
            ) : null}

            {quizEditorOpen && quizDraft && !loadingQuiz ? (
              <section className="space-y-4 rounded-xl border border-[var(--keepers-line)] bg-[var(--keepers-elevated)] p-4 shadow-[var(--keepers-shadow-soft)]">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-medium uppercase tracking-[0.12em] text-[var(--keepers-muted)]">
                      Assessment quiz
                    </h3>
                    <p className="mt-1 text-xs text-[var(--keepers-muted)]">
                      {quizDraft.hasSavedAssessment
                        ? `${quizDraft.questions.length} questions · pass ${quizDraft.passingScore}% · ${quizDraft.isPublished ? "published" : "draft"}`
                        : "No quiz saved yet — add questions and save draft."}
                    </p>
                  </div>
                  <StatusBadge
                    status={quizDraft.isPublished ? "published" : "draft"}
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField label="Quiz title" className="sm:col-span-2">
                    <input
                      className="admin-input w-full"
                      value={quizDraft.title}
                      onChange={(e) => updateQuiz({ title: e.target.value })}
                      placeholder="Manual assessment"
                    />
                  </FormField>
                  <FormField label="Passing score (%)">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      className="admin-input w-full"
                      value={quizDraft.passingScore}
                      onChange={(e) =>
                        updateQuiz({
                          passingScore: Math.min(
                            100,
                            Math.max(0, Number(e.target.value) || 0),
                          ),
                        })
                      }
                    />
                  </FormField>
                  <FormField label="Max attempts">
                    <input
                      type="number"
                      min={1}
                      max={50}
                      className="admin-input w-full"
                      value={quizDraft.maxAttempts}
                      onChange={(e) =>
                        updateQuiz({
                          maxAttempts: Math.min(
                            50,
                            Math.max(1, Number(e.target.value) || 1),
                          ),
                        })
                      }
                    />
                  </FormField>
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--keepers-ink)] sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={quizDraft.isPublished}
                      onChange={(e) =>
                        updateQuiz({ isPublished: e.target.checked })
                      }
                    />
                    Published (members see quiz when true)
                  </label>
                </div>

                <QuizQuestionsEditor
                  questions={quizDraft.questions}
                  onAdd={() =>
                    updateQuiz({
                      questions: [...quizDraft.questions, blankQuestion()],
                    })
                  }
                  onRemove={(clientKey) =>
                    updateQuiz({
                      questions: quizDraft.questions.filter(
                        (q) => q.clientKey !== clientKey,
                      ),
                    })
                  }
                  onMove={moveQuestion}
                  onUpdate={updateQuestion}
                  onToggleCorrect={toggleCorrectOption}
                />

                <div className="flex flex-wrap gap-2 border-t border-[var(--keepers-line)] pt-4">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={savingQuiz}
                    onClick={() => void saveQuiz(false)}
                  >
                    {savingQuiz ? "Saving…" : "Save draft"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={savingQuiz}
                    onClick={() => void saveQuiz(true)}
                  >
                    {savingQuiz ? "Publishing…" : "Publish quiz"}
                  </button>
                </div>
              </section>
            ) : null}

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

type QuizQuestionsEditorProps = {
  questions: QuizQuestionDraft[];
  onAdd: () => void;
  onRemove: (clientKey: string) => void;
  onMove: (index: number, direction: -1 | 1) => void;
  onUpdate: (
    clientKey: string,
    updater: (q: QuizQuestionDraft) => QuizQuestionDraft,
  ) => void;
  onToggleCorrect: (question: QuizQuestionDraft, optionValue: string) => void;
};

function QuizQuestionsEditor({
  questions,
  onAdd,
  onRemove,
  onMove,
  onUpdate,
  onToggleCorrect,
}: QuizQuestionsEditorProps) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs uppercase tracking-[0.12em] text-[var(--keepers-muted)]">
          Questions
        </p>
        <button type="button" className="btn btn-ghost text-sm" onClick={onAdd}>
          Add question
        </button>
      </div>

      {questions.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--keepers-line)] p-4 text-center text-sm text-[var(--keepers-muted)]">
          No questions yet.{" "}
          <button type="button" className="btn btn-ghost text-sm" onClick={onAdd}>
            Add first question
          </button>
        </div>
      ) : null}

      {questions.map((question, index) => (
        <div
          key={question.clientKey}
          className="space-y-3 rounded-lg border border-[var(--keepers-line)] bg-[var(--keepers-surface)] p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-[var(--keepers-ink)]">
              Question {index + 1}
            </p>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                className="btn btn-ghost text-xs"
                disabled={index === 0}
                onClick={() => onMove(index, -1)}
                aria-label={`Move question ${index + 1} up`}
              >
                Up
              </button>
              <button
                type="button"
                className="btn btn-ghost text-xs"
                disabled={index === questions.length - 1}
                onClick={() => onMove(index, 1)}
                aria-label={`Move question ${index + 1} down`}
              >
                Down
              </button>
              <button
                type="button"
                className="btn btn-ghost text-xs text-red-400"
                onClick={() => onRemove(question.clientKey)}
              >
                Remove
              </button>
            </div>
          </div>

          <FormField label="Prompt">
            <textarea
              className="admin-input min-h-[72px] w-full"
              value={question.prompt}
              onChange={(e) =>
                onUpdate(question.clientKey, (q) => ({
                  ...q,
                  prompt: e.target.value,
                }))
              }
              placeholder="What should members answer?"
            />
          </FormField>

          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Points">
              <input
                type="number"
                min={1}
                className="admin-input w-full"
                value={question.points}
                onChange={(e) =>
                  onUpdate(question.clientKey, (q) => ({
                    ...q,
                    points: Math.max(1, Number(e.target.value) || 1),
                  }))
                }
              />
            </FormField>
            <FormField label="Answer type">
              <select
                className="admin-input w-full"
                value={question.questionType}
                onChange={(e) => {
                  const questionType = e.target.value as QuestionType;
                  onUpdate(question.clientKey, (q) => ({
                    ...q,
                    questionType,
                    correct:
                      questionType === "single" && q.correct.length > 1
                        ? q.correct.slice(0, 1)
                        : q.correct,
                  }));
                }}
              >
                <option value="single">Single choice</option>
                <option value="multi">Multiple choice</option>
              </select>
            </FormField>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs uppercase tracking-[0.12em] text-[var(--keepers-muted)]">
                Options · mark correct
              </p>
              <button
                type="button"
                className="btn btn-ghost text-xs"
                onClick={() =>
                  onUpdate(question.clientKey, (q) => ({
                    ...q,
                    options: [...q.options, ""],
                  }))
                }
              >
                Add option
              </button>
            </div>
            {question.options.map((option, optIndex) => {
              const optionKey = `${question.clientKey}-opt-${optIndex}`;
              const trimmed = option.trim();
              const isCorrect = trimmed
                ? question.correct.includes(trimmed) ||
                  question.correct.includes(option)
                : false;
              return (
                <div key={optionKey} className="flex items-center gap-2">
                  <input
                    type={question.questionType === "single" ? "radio" : "checkbox"}
                    name={`correct-${question.clientKey}`}
                    checked={isCorrect}
                    disabled={!trimmed}
                    onChange={() => onToggleCorrect(question, option)}
                    aria-label={`Mark option ${optIndex + 1} correct`}
                  />
                  <input
                    className="admin-input min-w-0 flex-1"
                    value={option}
                    onChange={(e) => {
                      const newValue = e.target.value;
                      onUpdate(question.clientKey, (q) => {
                        const options = [...q.options];
                        const oldValue = options[optIndex];
                        options[optIndex] = newValue;
                        let correct = remapCorrectAfterOptionChange(
                          q.correct,
                          oldValue,
                          newValue,
                        );
                        if (oldValue.trim() && oldValue !== newValue) {
                          correct = correct.filter(
                            (c) =>
                              c === newValue ||
                              options.some((o) => o === c || o.trim() === c),
                          );
                        }
                        return { ...q, options, correct };
                      });
                    }}
                    placeholder={`Option ${optIndex + 1}`}
                  />
                  <button
                    type="button"
                    className="btn btn-ghost text-xs"
                    disabled={question.options.length <= 2}
                    onClick={() =>
                      onUpdate(question.clientKey, (q) => {
                        const removed = q.options[optIndex];
                        const options = q.options.filter((_, i) => i !== optIndex);
                        const correct = q.correct.filter(
                          (c) => c !== removed && c !== removed.trim(),
                        );
                        return {
                          ...q,
                          options: options.length >= 2 ? options : ["", ""],
                          correct,
                        };
                      })
                    }
                    aria-label={`Remove option ${optIndex + 1}`}
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}