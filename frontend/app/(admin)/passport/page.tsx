"use client";

import { useMemo, useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";
import { useAdminQuery } from "@/lib/useAdminQuery";
import { useToast } from "@/lib/toast";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";

type StampDefinition = {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  category?: string | null;
  iconKey?: string | null;
  issuingRule?: string | null;
};

export default function PassportAdminPage() {
  const toast = useToast();
  const [userId, setUserId] = useState("");
  const [stampCode, setStampCode] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const definitionsQuery = useAdminQuery(
    ["passport", "stamp-definitions"],
    (signal) =>
      api.get<{ items: StampDefinition[] }>("/passport/stamps/definitions", {
        signal,
      }),
    { staleTime: 5 * 60_000 },
  );

  const definitions = definitionsQuery.data?.items || [];

  const columns: DataColumn<StampDefinition>[] = useMemo(
    () => [
      { key: "code", header: "Code", cell: (d) => d.code },
      { key: "name", header: "Name", cell: (d) => d.name },
      {
        key: "category",
        header: "Category",
        cell: (d) => d.category || "—",
      },
      {
        key: "description",
        header: "Description",
        cell: (d) => d.description || "—",
      },
      {
        key: "rule",
        header: "Issuing rule",
        cell: (d) => d.issuingRule || "—",
      },
    ],
    [],
  );

  async function issueStamp(e: FormEvent) {
    e.preventDefault();
    const trimmedUser = userId.trim();
    const trimmedCode = stampCode.trim();
    if (!trimmedUser || !trimmedCode) {
      toast.error("Member ID and stamp are required");
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/passport/stamps/issue", {
        userId: trimmedUser,
        stampCode: trimmedCode,
        sourceType: "admin",
        metadata: reason.trim() ? { reason: reason.trim() } : {},
      });
      toast.success("Stamp issued");
      setReason("");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not issue stamp");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Adventure Passport"
        subtitle="Stamp definitions and manual awards for verified member achievements."
      />

      <section className="glass-panel space-y-4 p-5">
        <h2 className="text-sm uppercase tracking-[0.14em] text-[var(--keepers-muted)]">
          Issue stamp
        </h2>
        <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => void issueStamp(e)}>
          <FormField label="Member user ID">
            <input
              className="admin-input w-full"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              placeholder="UUID from member profile"
              required
            />
          </FormField>
          <FormField label="Stamp">
            <select
              className="admin-input w-full"
              value={stampCode}
              onChange={(e) => setStampCode(e.target.value)}
              required
            >
              <option value="">Select stamp…</option>
              {definitions.map((d) => (
                <option key={d.id} value={d.code}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Reason" className="md:col-span-2">
            <input
              className="admin-input w-full"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Why this stamp is being issued"
            />
          </FormField>
          <div className="md:col-span-2">
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? "Issuing…" : "Issue stamp"}
            </button>
          </div>
        </form>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm uppercase tracking-[0.14em] text-[var(--keepers-muted)]">
          Active stamp definitions
        </h2>
        <DataTable
          columns={columns}
          rows={definitions}
          loading={definitionsQuery.loading}
          refreshing={definitionsQuery.refreshing}
          error={definitionsQuery.error}
          emptyTitle="No stamp definitions"
          emptyDescription="Seed passport stamps via the community ecosystem migration."
        />
      </section>
    </div>
  );
}