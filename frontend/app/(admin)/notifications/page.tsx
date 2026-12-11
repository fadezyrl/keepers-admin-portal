"use client";

import { FormEvent, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { PageHeader } from "@/components/ui/PageHeader";
import { FormField } from "@/components/ui/FormField";

export default function NotificationsAdminPage() {
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState("all");
  const [type, setType] = useState("admin");
  const [tripId, setTripId] = useState("");
  const [userIds, setUserIds] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastResult, setLastResult] = useState<string | null>(null);

  async function onSend(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setLastResult(null);
    try {
      const payload: Record<string, unknown> = {
        title: title.trim(),
        body: body.trim(),
        audience,
        type,
      };
      if (audience === "tripParticipants") {
        payload.tripId = tripId.trim();
      }
      if (audience === "userIds") {
        payload.userIds = userIds
          .split(/[\s,]+/)
          .map((v) => v.trim())
          .filter(Boolean);
      }
      const result = await api.post<{
        sent: number;
        audience: string;
        type: string;
      }>("/content/notifications/send", payload);
      setLastResult(`Sent to ${result.sent} recipients (${result.audience}).`);
      toast.success("Notifications sent");
      setTitle("");
      setBody("");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Send failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        subtitle="Send targeted in-app and push notifications. Delivery uses existing FCM prefs and idempotency keys."
      />

      <form
        onSubmit={onSend}
        className="max-w-2xl space-y-4 rounded-2xl border border-white/10 bg-white/[0.03] p-5"
      >
        <FormField label="Title">
          <input
            className="admin-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={120}
            required
          />
        </FormField>
        <FormField label="Body">
          <textarea
            className="admin-input min-h-28"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={2000}
            required
          />
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Audience">
            <select
              className="admin-input"
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
            >
              <option value="all">All approved members</option>
              <option value="members">All approved members</option>
              <option value="marshalls">Rangers & Pre-Rangers</option>
              <option value="tripParticipants">Trip participants</option>
              <option value="userIds">Specific user IDs</option>
            </select>
          </FormField>
          <FormField label="Type">
            <select
              className="admin-input"
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              <option value="admin">Admin</option>
              <option value="club">Club</option>
              <option value="announcement">Announcement</option>
              <option value="reminder">Reminder</option>
            </select>
          </FormField>
        </div>
        {audience === "tripParticipants" ? (
          <FormField label="Trip ID">
            <input
              className="admin-input"
              value={tripId}
              onChange={(e) => setTripId(e.target.value)}
              required
            />
          </FormField>
        ) : null}
        {audience === "userIds" ? (
          <FormField label="User IDs (comma or space separated)">
            <textarea
              className="admin-input min-h-20"
              value={userIds}
              onChange={(e) => setUserIds(e.target.value)}
              required
            />
          </FormField>
        ) : null}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Sending…" : "Send notification"}
        </button>
        {lastResult ? (
          <p className="text-sm text-keepers-stone">{lastResult}</p>
        ) : null}
      </form>
    </div>
  );
}
