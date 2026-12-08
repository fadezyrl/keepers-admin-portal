"use client";

import { useMemo, useState } from "react";
import { api, buildQuery } from "@/lib/api";
import { useAdminQuery } from "@/lib/useAdminQuery";
import { queryKeys, stale } from "@/lib/queryKeys";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import type { MarshallSpecialization, Member, Paginated } from "@/lib/types";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { FilterBar, SearchInput } from "@/components/ui/FilterBar";
import { RowActions } from "@/components/ui/RowActions";
import { MemberDrawer } from "@/components/admin/MemberDrawer";
import { SpecializationBadges } from "@/components/members/SpecializationBadges";
import { roleDisplayName } from "@/lib/roleDisplay";

type MarshallRow = Member & { roleLabels: string[] };

async function loadMarshalls(signal: AbortSignal) {
  const [marshall, pre] = await Promise.all([
    api.get<Paginated<Member>>(
      `/members${buildQuery({ role: "marshall", limit: 100 })}`,
      { signal },
    ),
    api.get<Paginated<Member>>(
      `/members${buildQuery({ role: "pre_marshall", limit: 100 })}`,
      { signal },
    ),
  ]);

  const map = new Map<string, MarshallRow>();
  for (const m of marshall.items) {
    map.set(m.id, { ...m, roleLabels: ["marshall"] });
  }
  for (const m of pre.items) {
    const existing = map.get(m.id);
    if (existing) existing.roleLabels.push("pre_marshall");
    else map.set(m.id, { ...m, roleLabels: ["pre_marshall"] });
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export default function MarshallsPage() {
  const { data, error, loading, refreshing, setData } = useAdminQuery(
    queryKeys.members.marshalls(),
    loadMarshalls,
    { staleTime: stale.operational },
  );
  const catalogQuery = useAdminQuery(
    queryKeys.members.specializations(),
    (signal) =>
      api.get<{ items: MarshallSpecialization[] }>("/members/specializations", {
        signal,
      }),
    { staleTime: stale.settings },
  );
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 250);
  const [specFilter, setSpecFilter] = useState("");
  const [drawerId, setDrawerId] = useState<string | null>(null);

  const rows = useMemo(() => {
    const all = data || [];
    const term = debouncedQ.trim().toLowerCase();
    return all.filter((m) => {
      if (specFilter) {
        const codes = (m.marshallSpecializations || []).map((s) => s.code);
        if (!codes.includes(specFilter)) return false;
      }
      if (!term) return true;
      return (
        m.name.toLowerCase().includes(term) ||
        m.email.toLowerCase().includes(term) ||
        m.username.toLowerCase().includes(term)
      );
    });
  }, [data, debouncedQ, specFilter]);

  const columns: DataColumn<MarshallRow>[] = [
    {
      key: "name",
      header: "Name",
      cell: (m) => (
        <div>
          <div className="font-medium">{m.name}</div>
          <div className="text-sm text-[var(--keepers-muted)]">@{m.username}</div>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      cell: (m) => <StatusBadge status={m.status} />,
    },
    {
      key: "roles",
      header: "Club role",
      cell: (m) =>
        m.roleLabels.map((code) => roleDisplayName(code)).join(", "),
    },
    {
      key: "specializations",
      header: "Specializations",
      cell: (m) => (
        <SpecializationBadges
          items={m.marshallSpecializations}
          emptyLabel="—"
          dense
        />
      ),
    },
    {
      key: "membership",
      header: "Membership",
      cell: (m) => m.membership || "—",
    },
    {
      key: "actions",
      header: "Actions",
      cell: (m) => (
        <RowActions
          actions={[{ label: "View", onClick: () => setDrawerId(m.id) }]}
        />
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Rangers"
        subtitle="Club roles stay separate from expertise specializations. Open a profile to assign both."
      />

      <DataTable
        columns={columns}
        rows={rows}
        loading={loading}
        refreshing={refreshing}
        error={error}
        emptyTitle="No Rangers yet"
        emptyDescription="Assign Ranger or Pre-Ranger roles from a member profile."
        onRowClick={(m) => setDrawerId(m.id)}
        toolbar={
          <FilterBar>
            <SearchInput
              value={q}
              onChange={setQ}
              placeholder="Search Rangers…"
              className="max-w-sm min-w-[14rem] flex-1"
            />
            <select
              className="admin-input max-w-xs"
              value={specFilter}
              onChange={(e) => setSpecFilter(e.target.value)}
              aria-label="Filter by specialization"
            >
              <option value="">All specializations</option>
              {(catalogQuery.data?.items || []).map((spec) => (
                <option key={spec.code} value={spec.code}>
                  {spec.name}
                </option>
              ))}
            </select>
          </FilterBar>
        }
      />

      <MemberDrawer
        memberId={drawerId}
        open={Boolean(drawerId)}
        onClose={() => setDrawerId(null)}
        onUpdated={(member) => {
          setData((prev) =>
            (prev || []).map((row) =>
              row.id === member.id
                ? {
                    ...row,
                    ...member,
                    roleLabels: row.roleLabels,
                    marshallSpecializations:
                      member.marshallSpecializations ?? row.marshallSpecializations,
                  }
                : row,
            ),
          );
        }}
      />
    </div>
  );
}
