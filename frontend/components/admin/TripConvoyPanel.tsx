"use client";

import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "@/components/ui/StateBlock";
import { moveConvoyItem } from "@/lib/convoyOrder";

export type ConvoyMember = {
  id: string;
  name: string;
  username?: string | null;
  avatar?: string | null;
  membershipLevel?: string | null;
  clubRoles?: string[];
};

export type ConvoyEntry = {
  position: number;
  role: "leader" | "support" | "driver";
  member: ConvoyMember;
};

export type TripConvoy = {
  tripId: string;
  leader: ConvoyEntry | null;
  support: ConvoyEntry | null;
  drivers: ConvoyEntry[];
  totalMembers: number;
  version: string | null;
  canManage: boolean;
  supportCandidates?: ConvoyMember[];
};

type Props = {
  tripId: string;
  onMessage?: (message: string) => void;
};

export function TripConvoyPanel({ tripId, onMessage }: Props) {
  const [data, setData] = useState<TripConvoy | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [driverIds, setDriverIds] = useState<string[]>([]);
  const [supportId, setSupportId] = useState<string | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const memberMap = useMemo(() => {
    const map = new Map<string, ConvoyMember>();
    (data?.drivers || []).forEach((d) => map.set(d.member.id, d.member));
    (data?.supportCandidates || []).forEach((c) => map.set(c.id, c));
    if (data?.support) map.set(data.support.member.id, data.support.member);
    if (data?.leader) map.set(data.leader.member.id, data.leader.member);
    return map;
  }, [data]);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const convoy = await api.get<TripConvoy>(`/trips/${tripId}/convoy`);
      setData(convoy);
      setDriverIds((convoy.drivers || []).map((d) => d.member.id));
      setSupportId(convoy.support?.member.id || null);
      setVersion(convoy.version);
      setDirty(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load convoy");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [tripId]);

  function setSupport(nextId: string | null) {
    const previous = supportId;
    setSupportId(nextId);
    setDriverIds((prev) => {
      let next = nextId ? prev.filter((id) => id !== nextId) : [...prev];
      if (previous && previous !== nextId && !next.includes(previous)) {
        next = [...next, previous];
      }
      return next;
    });
    setDirty(true);
  }

  async function save() {
    setBusy(true);
    try {
      const updated = await api.put<TripConvoy>(`/trips/${tripId}/convoy`, {
        supportUserId: supportId,
        driverUserIds: driverIds,
        expectedVersion: version,
      });
      setData(updated);
      setDriverIds((updated.drivers || []).map((d) => d.member.id));
      setSupportId(updated.support?.member.id || null);
      setVersion(updated.version);
      setDirty(false);
      onMessage?.("Convoy lineup saved");
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Failed to save convoy";
      onMessage?.(message);
      if (err instanceof ApiError && err.code === "CONVOY_VERSION_CONFLICT") {
        await load();
      }
    } finally {
      setBusy(false);
    }
  }

  function cancelEdits() {
    if (!data) return;
    setDriverIds((data.drivers || []).map((d) => d.member.id));
    setSupportId(data.support?.member.id || null);
    setVersion(data.version);
    setDirty(false);
  }

  if (loading && !data) return <LoadingBlock />;
  if (error && !data) return <ErrorBlock message={error} />;
  if (!data) {
    return (
      <EmptyBlock
        title="No convoy data"
        description="Convoy lineup will appear after the trip has an organizer or registrations."
      />
    );
  }

  return (
    <div className="space-y-5 px-5 py-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="m-0 text-[0.68rem] tracking-[0.14em] uppercase text-[var(--keepers-muted)]">
            Active members · {data.totalMembers}
          </p>
          <p className="mt-1 mb-0 text-sm text-[var(--keepers-muted)]">
            Leader stays synced to the trip organizer. Only registered members appear as drivers.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void load()}>
            Refresh
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy || !dirty}
            onClick={cancelEdits}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !dirty || !data.canManage}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Save convoy"}
          </button>
        </div>
      </div>

      {!data.canManage ? (
        <p className="m-0 text-sm text-[var(--keepers-muted)]">
          You can view this convoy. Editing requires trip management permission.
        </p>
      ) : null}

      <div className="glass-panel p-4">
        <p className="m-0 text-[0.65rem] tracking-[0.14em] uppercase text-[var(--keepers-muted)]">
          Leader
        </p>
        {data.leader ? (
          <div className="mt-2 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--keepers-black)] text-sm text-[var(--keepers-ivory)]">
              L
            </div>
            <div>
              <div className="font-medium">{data.leader.member.name}</div>
              <div className="text-sm text-[var(--keepers-muted)]">
                {data.leader.member.membershipLevel || "Organizer"}
              </div>
            </div>
          </div>
        ) : (
          <p className="mt-2 mb-0 text-sm text-[var(--keepers-muted)]">No organizer assigned</p>
        )}
      </div>

      <div className="glass-panel p-4">
        <div className="flex items-center justify-between gap-3">
          <p className="m-0 text-[0.65rem] tracking-[0.14em] uppercase text-[var(--keepers-muted)]">
            Support
          </p>
          {data.canManage ? (
            <select
              className="admin-input max-w-xs"
              value={supportId || ""}
              disabled={busy}
              onChange={(e) => setSupport(e.target.value || null)}
            >
              <option value="">No Support</option>
              {(data.supportCandidates || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.membershipLevel ? ` · ${c.membershipLevel}` : ""}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        {supportId && memberMap.get(supportId) ? (
          <div className="mt-3 font-medium">{memberMap.get(supportId)?.name}</div>
        ) : (
          <p className="mt-3 mb-0 text-sm text-[var(--keepers-muted)]">No Support assigned</p>
        )}
      </div>

      <div>
        <p className="m-0 text-[0.65rem] tracking-[0.14em] uppercase text-[var(--keepers-muted)]">
          Driver lineup
        </p>
        {driverIds.length === 0 ? (
          <EmptyBlock
            title="No drivers yet"
            description="Registered participants (except Leader and Support) appear here."
          />
        ) : (
          <ol className="mt-3 m-0 list-none space-y-2 p-0">
            {driverIds.map((id, index) => {
              const member = memberMap.get(id);
              if (!member) return null;
              return (
                <li
                  key={id}
                  draggable={data.canManage}
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={(e) => {
                    e.preventDefault();
                  }}
                  onDrop={() => {
                    if (dragIndex == null) return;
                    setDriverIds((prev) => moveConvoyItem(prev, dragIndex, index));
                    setDragIndex(null);
                    setDirty(true);
                  }}
                  onDragEnd={() => setDragIndex(null)}
                  className={`flex items-center gap-3 rounded-xl border border-[var(--keepers-line)] px-3 py-3 shadow-[var(--keepers-shadow-soft)] ${
                    dragIndex === index
                      ? "bg-[var(--keepers-elevated-soft)]"
                      : "bg-[var(--keepers-elevated)]"
                  } ${data.canManage ? "cursor-grab active:cursor-grabbing" : ""}`}
                >
                  <span className="w-6 text-center text-sm text-[var(--keepers-muted)]">
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{member.name}</div>
                    <div className="text-sm text-[var(--keepers-muted)]">
                      Driver {index + 1}
                      {member.membershipLevel ? ` · ${member.membershipLevel}` : ""}
                    </div>
                  </div>
                  {data.canManage ? (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={busy || index === 0}
                        onClick={() => {
                          setDriverIds((prev) => moveConvoyItem(prev, index, index - 1));
                          setDirty(true);
                        }}
                        aria-label="Move up"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={busy || index === driverIds.length - 1}
                        onClick={() => {
                          setDriverIds((prev) => moveConvoyItem(prev, index, index + 1));
                          setDirty(true);
                        }}
                        aria-label="Move down"
                      >
                        ↓
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
