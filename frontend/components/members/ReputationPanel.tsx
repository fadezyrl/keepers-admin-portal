"use client";

type RatedCriterion = {
  code?: string;
  name?: string;
  average?: number | null;
  sampleSize?: number;
};

type RatedPillar = {
  label?: string;
  average?: number | null;
  sampleSize?: number;
  criteria?: RatedCriterion[];
};

type AttendancePillar = {
  label?: string;
  percentage?: number | null;
  sampleSize?: number;
  breakdown?: {
    early?: number;
    onTime?: number;
    late?: number;
    absent?: number;
    excused?: number;
  };
};

export type ReputationPayload = {
  drivingSkills?: RatedPillar | null;
  respectBehaviour?: RatedPillar | null;
  attendancePunctuality?: AttendancePillar | null;
} | null;

function formatAvg(value?: number | null): string {
  if (value == null || Number.isNaN(Number(value))) return "—";
  return Number(value).toFixed(1);
}

function RatedBlock({ pillar }: { pillar?: RatedPillar | null }) {
  if (!pillar) return null;
  return (
    <div>
      <p className="m-0 text-[0.68rem] tracking-[0.14em] uppercase text-[var(--keepers-muted)]">
        {pillar.label || "Rated dimension"}
      </p>
      <div className="mt-2 flex items-baseline justify-between gap-3">
        <p className="m-0 font-display text-3xl">{formatAvg(pillar.average)}</p>
        <p className="m-0 text-sm text-[var(--keepers-muted)]">
          {pillar.sampleSize ? `${pillar.sampleSize} rated` : "No ratings yet"}
        </p>
      </div>
      {(pillar.criteria || []).length > 0 ? (
        <ul className="mt-3 mb-0 list-none space-y-1.5 p-0">
          {pillar.criteria!.map((c) => (
            <li
              key={c.code || c.name}
              className="flex justify-between gap-3 text-sm"
            >
              <span>{c.name}</span>
              <span className="text-[var(--keepers-muted)]">
                {(c.sampleSize || 0) > 0 ? formatAvg(c.average) : "—"}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function AttendanceBlock({ pillar }: { pillar?: AttendancePillar | null }) {
  if (!pillar) return null;
  const b = pillar.breakdown || {};
  return (
    <div>
      <p className="m-0 text-[0.68rem] tracking-[0.14em] uppercase text-[var(--keepers-muted)]">
        {pillar.label || "Attendance & Punctuality"}
      </p>
      <div className="mt-2 flex items-baseline justify-between gap-3">
        <p className="m-0 font-display text-3xl">
          {pillar.percentage == null ? "—" : `${pillar.percentage}%`}
        </p>
        <p className="m-0 text-sm text-[var(--keepers-muted)]">
          {pillar.sampleSize ? `${pillar.sampleSize} marked` : "No marks yet"}
        </p>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {(
          [
            ["Early", b.early],
            ["On time", b.onTime],
            ["Late", b.late],
            ["Absent", b.absent],
            ["Excused", b.excused],
          ] as Array<[string, number | undefined]>
        ).map(([label, value]) => (
          <div key={label}>
            <p className="m-0 text-lg font-medium">{value ?? 0}</p>
            <p className="m-0 text-xs text-[var(--keepers-muted)]">{label}</p>
          </div>
        ))}
      </div>
      <p className="mt-3 mb-0 text-xs text-[var(--keepers-muted)]">
        Excused absences are excluded from punctuality % and completed-trip
        progression.
      </p>
    </div>
  );
}

export function ReputationPanel({
  reputation,
  title = "Performance & reputation",
  embedded = false,
}: {
  reputation?: ReputationPayload;
  title?: string;
  embedded?: boolean;
}) {
  const body = !reputation ? (
    <>
      <h3 className="font-display m-0 text-xl">{title}</h3>
      <p className="mt-3 mb-0 text-sm text-[var(--keepers-muted)]">
        Performance appears after Ranger ratings and attendance marks.
      </p>
    </>
  ) : (
    <>
      <h3 className="font-display m-0 text-xl">{title}</h3>
      <p className="mt-2 mb-0 text-sm text-[var(--keepers-muted)]">
        Driving and respect come from Ranger trip ratings. Punctuality is
        attendance-derived.
      </p>
      <div className="mt-6 space-y-6">
        <RatedBlock pillar={reputation.drivingSkills} />
        <RatedBlock pillar={reputation.respectBehaviour} />
        <AttendanceBlock pillar={reputation.attendancePunctuality} />
      </div>
    </>
  );

  if (embedded) return <div>{body}</div>;
  return <section className="glass-panel p-6">{body}</section>;
}
