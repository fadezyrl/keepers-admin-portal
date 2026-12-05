"use client";

import { FormEvent, useState } from "react";
import { ApiError, api } from "@/lib/api";

type FormState = "idle" | "submitting" | "submitted" | "error";

export default function DeleteAccountForm() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<FormState>("idle");
  const [message, setMessage] = useState("");

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes("@")) {
      setState("error");
      setMessage("Enter the email address registered with Keepers Adventures.");
      return;
    }

    setState("submitting");
    setMessage("");
    try {
      const data = await api.post<{ message?: string }>(
        "/auth/account-deletion-requests",
        { email: trimmed },
        { auth: false },
      );
      setState("submitted");
      setMessage(
        data?.message ||
          "If an account exists for that email, we sent a verification link. Check your inbox and spam folder.",
      );
    } catch (err) {
      setState("error");
      if (err instanceof ApiError) {
        setMessage(err.message);
      } else {
        setMessage("Unable to submit the request right now. Please try again shortly.");
      }
    }
  };

  if (state === "submitted") {
    return (
      <div
        role="status"
        style={{
          marginTop: "1.25rem",
          padding: "1.25rem",
          border: "1px solid rgba(243,240,234,0.14)",
          background: "rgba(243,240,234,0.04)",
        }}
      >
        <p
          style={{
            margin: 0,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            fontSize: 11,
            color: "#A9A49B",
          }}
        >
          Request received
        </p>
        <p style={{ margin: "0.75rem 0 0", color: "#D2CEC6", lineHeight: 1.65 }}>
          {message}
        </p>
        <p style={{ margin: "0.75rem 0 0", color: "#D2CEC6", lineHeight: 1.65 }}>
          Open the link in the email to verify ownership. Your account is not
          deleted until you complete that step. The link expires in 24 hours.
        </p>
        <button
          type="button"
          onClick={() => {
            setEmail("");
            setState("idle");
            setMessage("");
          }}
          style={{
            marginTop: "1.25rem",
            padding: "0.7rem 1rem",
            background: "transparent",
            color: "#F3F0EA",
            border: "1px solid rgba(243,240,234,0.28)",
            cursor: "pointer",
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          Submit another email
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} style={{ marginTop: "1.25rem" }} noValidate>
      <label
        htmlFor="deletion-email"
        style={{
          display: "block",
          letterSpacing: "0.14em",
          textTransform: "uppercase",
          fontSize: 11,
          color: "#A9A49B",
        }}
      >
        Registered email address
      </label>
      <input
        id="deletion-email"
        name="email"
        type="email"
        autoComplete="email"
        required
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        disabled={state === "submitting"}
        aria-describedby="deletion-email-help"
        style={{
          display: "block",
          width: "100%",
          marginTop: "0.5rem",
          padding: "0.85rem 0.9rem",
          background: "rgba(243,240,234,0.04)",
          border: "1px solid rgba(243,240,234,0.18)",
          color: "#F3F0EA",
          fontSize: 16,
          boxSizing: "border-box",
        }}
      />
      <p
        id="deletion-email-help"
        style={{ margin: "0.6rem 0 0", color: "#A9A49B", fontSize: 13, lineHeight: 1.5 }}
      >
        We email a verification link to confirm you own this address before any
        deletion runs. Entering someone else&apos;s email cannot delete their
        account.
      </p>

      {state === "error" ? (
        <p
          role="alert"
          style={{ margin: "0.9rem 0 0", color: "#E8B4A8", fontSize: 14, lineHeight: 1.5 }}
        >
          {message}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={state === "submitting"}
        style={{
          display: "inline-block",
          marginTop: "1.25rem",
          padding: "0.9rem 1.25rem",
          background: "#F3F0EA",
          color: "#111110",
          border: "none",
          cursor: state === "submitting" ? "wait" : "pointer",
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          fontSize: 12,
          fontWeight: 600,
          opacity: state === "submitting" ? 0.7 : 1,
        }}
      >
        {state === "submitting" ? "Submitting…" : "Submit deletion request"}
      </button>
    </form>
  );
}
