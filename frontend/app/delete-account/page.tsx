import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import DeleteAccountForm from "./DeleteAccountForm";

export const metadata: Metadata = {
  title: "Request Account Deletion — Keepers Adventures",
  description:
    "How to delete your Keepers Adventures account from the mobile app or request deletion online with email verification.",
  robots: { index: true, follow: true },
};

const SUPPORT_EMAIL = "support@keepers.ae";
const PRIVACY_EMAIL = "hello@keepersadventures.ae";

/**
 * Public Account Deletion page for Google Play / App Store compliance (no auth).
 * Path: /delete-account
 */
export default function DeleteAccountPage() {
  return (
    <main
      style={{
        minHeight: "100vh",
        padding: "2.5rem 1.5rem 4rem",
        background: "#111110",
        color: "#F3F0EA",
        fontFamily:
          "ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif",
      }}
    >
      <article style={{ maxWidth: 640, margin: "0 auto" }}>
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
            margin: "1rem 0 0.5rem",
            fontSize: "2.25rem",
            fontWeight: 500,
            lineHeight: 1.15,
            fontFamily: "var(--font-cormorant), Georgia, serif",
          }}
        >
          Request Account Deletion
        </h1>
        <p style={{ margin: 0, color: "#A9A49B", fontSize: 14 }}>
          Last updated: 5 December 2026
        </p>

        <Section title="How to request deletion">
          The fastest way is inside the Keepers Adventures mobile app: open{" "}
          <strong style={{ fontWeight: 600, color: "#F3F0EA" }}>Settings</strong>{" "}
          →{" "}
          <strong style={{ fontWeight: 600, color: "#F3F0EA" }}>
            Delete Account
          </strong>
          , then confirm with your password. That uses the same permanent
          deletion process described below.
        </Section>

        <Section title="If you cannot access the app">
          Submit the form with your registered email. We send a verification
          link to that address using our existing authentication email system.
          Your account is deleted only after you open the link (or enter the
          one-time code) and ownership is confirmed. We never delete an account
          based only on an unverified public request.
        </Section>

        <section
          style={{
            marginTop: "1.75rem",
            padding: "1.25rem",
            border: "1px solid rgba(243,240,234,0.14)",
            background: "rgba(243,240,234,0.04)",
          }}
        >
          <h2
            style={{
              margin: 0,
              fontSize: "1.15rem",
              fontWeight: 600,
              letterSpacing: "0.02em",
            }}
          >
            Online deletion request
          </h2>
          <p style={{ margin: "0.65rem 0 0", color: "#D2CEC6", lineHeight: 1.65 }}>
            Enter the email on your Keepers membership. For privacy, the
            response is the same whether or not an account exists.
          </p>
          <DeleteAccountForm />
        </section>

        <Section title="What is deleted">
          When deletion completes we remove your login credentials, anonymize
          your profile (name, email, phone, avatar, and related personal
          fields), soft-delete your vehicles and personal media, cancel active
          trip registrations, withdraw pending membership upgrade requests,
          remove emergency contacts, social links, notification preferences,
          roles, push device tokens, and clear user-prefixed files from profile
          media storage where possible.
        </Section>

        <Section title="What may be retained">
          An anonymized membership record is kept so trip history, attendance,
          ratings, reviews, chat messages tied to trips, achievements, and
          related club operational records remain intact for safety and club
          continuity. Owned or organized trips are not automatically cancelled
          or reassigned by self-serve deletion. Chat media in shared trip
          conversations is generally retained as part of those conversations.
          There is no automatic time-based purge of that retained history in
          the current system.
        </Section>

        <Section title="Retention period">
          Direct personal identifiers are scrubbed at deletion time. Retained
          anonymized club history has no fixed expiry coded in the product
          today; it is kept while needed for expedition records, safety, and
          legitimate club operations, and may be held longer where law
          requires.
        </Section>

        <Section title="Confirmation">
          In the app, successful deletion ends your session immediately. For
          this web request, confirmation appears on the verification page after
          you complete the email step. We do not send a separate post-deletion
          email beyond the verification message used to prove ownership. After
          deletion you will no longer be able to sign in with that account.
        </Section>

        <Section title="Contact">
          Questions:{" "}
          <a
            href={`mailto:${PRIVACY_EMAIL}`}
            style={{ color: "#F3F0EA", textUnderlineOffset: 3 }}
          >
            {PRIVACY_EMAIL}
          </a>
          {" · "}
          Support:{" "}
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            style={{ color: "#F3F0EA", textUnderlineOffset: 3 }}
          >
            {SUPPORT_EMAIL}
          </a>
          .{" "}
          <Link
            href="/privacy-policy"
            style={{ color: "#F3F0EA", textUnderlineOffset: 3 }}
          >
            Privacy Policy
          </Link>
          {" · "}
          <Link
            href="/support"
            style={{ color: "#F3F0EA", textUnderlineOffset: 3 }}
          >
            Support
          </Link>
          .
        </Section>
      </article>
    </main>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section style={{ marginTop: "1.75rem" }}>
      <h2
        style={{
          margin: "0 0 0.5rem",
          fontSize: "1.15rem",
          fontWeight: 600,
          letterSpacing: "0.02em",
        }}
      >
        {title}
      </h2>
      <p style={{ margin: 0, color: "#D2CEC6", lineHeight: 1.65 }}>{children}</p>
    </section>
  );
}
