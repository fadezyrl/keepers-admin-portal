"use client";

import Link from "next/link";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { ApiError, api } from "@/lib/api";

type Status = "loading" | "success" | "error" | "manual";

/**
 * Public verification landing for account-deletion magic links / OTP.
 * Path: /delete-account/verify
 */
export default function DeleteAccountVerifyPage() {
  const [status, setStatus] = useState<Status>("loading");
  const [message, setMessage] = useState("Confirming your deletion request…");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [submittingOtp, setSubmittingOtp] = useState(false);

  const title = useMemo(() => {
    if (status === "success") return "Account deleted";
    if (status === "error") return "Verification issue";
    if (status === "manual") return "Enter verification code";
    return "Verifying deletion";
  }, [status]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("token");

    if (!token) {
      setStatus("manual");
      setMessage(
        "Open the link from your email, or enter the one-time code from that email below.",
      );
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const data = await api.post<{ message?: string }>(
          "/auth/account-deletion-requests/confirm",
          { token },
          { auth: false },
        );
        if (cancelled) return;
        setStatus("success");
        setMessage(
          data?.message ||
            "Your Keepers Adventures account has been deleted. You will no longer be able to sign in.",
        );
      } catch (err) {
        if (cancelled) return;
        setStatus("error");
        setMessage(
          err instanceof ApiError
            ? err.message
            : "Unable to verify this link. Request a new deletion email from the account deletion page.",
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const onOtpSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmittingOtp(true);
    try {
      const data = await api.post<{ message?: string }>(
        "/auth/account-deletion-requests/confirm-otp",
        { email: email.trim(), otp: otp.trim() },
        { auth: false },
      );
      setStatus("success");
      setMessage(
        data?.message ||
          "Your Keepers Adventures account has been deleted. You will no longer be able to sign in.",
      );
    } catch (err) {
      setStatus("error");
      setMessage(
        err instanceof ApiError
          ? err.message
          : "Unable to verify that code. Request a new deletion email.",
      );
    } finally {
      setSubmittingOtp(false);
    }
  };

  return (
    <main
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: "2rem",
        background: "#111110",
        color: "#F3F0EA",
        fontFamily:
          "ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif",
      }}
    >
      <div style={{ maxWidth: 480, width: "100%" }}>
        <p
          style={{
            margin: 0,
            letterSpacing: "0.22em",
            textTransform: "uppercase",
            fontSize: 11,
            color: "#A9A49B",
          }}
        >
          Keepers Adventures
        </p>
        <h1
          style={{
            margin: "1rem 0 0.75rem",
            fontSize: "2rem",
            fontWeight: 500,
            lineHeight: 1.15,
            fontFamily: "var(--font-cormorant), Georgia, serif",
          }}
        >
          {title}
        </h1>
        <p style={{ margin: 0, color: "#D2CEC6", lineHeight: 1.6 }}>{message}</p>

        {status === "manual" || status === "error" ? (
          <form onSubmit={onOtpSubmit} style={{ marginTop: "1.5rem" }}>
            <label
              htmlFor="verify-email"
              style={{
                display: "block",
                letterSpacing: "0.14em",
                textTransform: "uppercase",
                fontSize: 11,
                color: "#A9A49B",
              }}
            >
              Registered email
            </label>
            <input
              id="verify-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={{
                display: "block",
                width: "100%",
                marginTop: "0.45rem",
                padding: "0.85rem 0.9rem",
                background: "rgba(243,240,234,0.04)",
                border: "1px solid rgba(243,240,234,0.18)",
                color: "#F3F0EA",
                fontSize: 16,
                boxSizing: "border-box",
              }}
            />
            <label
              htmlFor="verify-otp"
              style={{
                display: "block",
                marginTop: "1rem",
                letterSpacing: "0.14em",
                textTransform: "uppercase",
                fontSize: 11,
                color: "#A9A49B",
              }}
            >
              Verification code
            </label>
            <input
              id="verify-otp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              style={{
                display: "block",
                width: "100%",
                marginTop: "0.45rem",
                padding: "0.85rem 0.9rem",
                background: "rgba(243,240,234,0.04)",
                border: "1px solid rgba(243,240,234,0.18)",
                color: "#F3F0EA",
                fontSize: 16,
                boxSizing: "border-box",
              }}
            />
            <button
              type="submit"
              disabled={submittingOtp}
              style={{
                display: "inline-block",
                marginTop: "1.25rem",
                padding: "0.9rem 1.25rem",
                background: "#F3F0EA",
                color: "#111110",
                border: "none",
                cursor: submittingOtp ? "wait" : "pointer",
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                fontSize: 12,
                fontWeight: 600,
                opacity: submittingOtp ? 0.7 : 1,
              }}
            >
              {submittingOtp ? "Verifying…" : "Confirm deletion"}
            </button>
          </form>
        ) : null}

        <p style={{ margin: "1.75rem 0 0", color: "#A9A49B", fontSize: 13 }}>
          <Link
            href="/delete-account"
            style={{ color: "#F3F0EA", textUnderlineOffset: 3 }}
          >
            Back to account deletion
          </Link>
          {" · "}
          <Link
            href="/support"
            style={{ color: "#F3F0EA", textUnderlineOffset: 3 }}
          >
            Support
          </Link>
        </p>
      </div>
    </main>
  );
}
