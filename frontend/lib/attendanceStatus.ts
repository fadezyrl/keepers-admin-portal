export const ATTENDANCE_STATUSES = [
  "early",
  "on_time",
  "late",
  "absent",
  "excused",
] as const;

export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export function labelForAttendanceStatus(status?: string | null): string {
  switch (status) {
    case "early":
      return "Early";
    case "on_time":
      return "On Time";
    case "late":
      return "Late";
    case "absent":
      return "Absent";
    case "excused":
      return "Excused";
    default:
      return status || "—";
  }
}
