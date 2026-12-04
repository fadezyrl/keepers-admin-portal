"use client";

import {
  useEffect,
  useId,
  useRef,
  type ReactNode,
} from "react";

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  // Keep latest onClose without retriggering the open effect (inline
  // parent callbacks otherwise remount focus on every keystroke).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);

    // Focus the first field in the body — not the header Close button —
    // and only when the drawer opens, so typing does not steal focus.
    const t = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const preferred = panel.querySelector<HTMLElement>(
        ".drawer-body input:not([type='file']):not([disabled]), .drawer-body textarea:not([disabled]), .drawer-body select:not([disabled])",
      );
      (preferred ??
        panel.querySelector<HTMLElement>(
          "button, [href], input, select, textarea",
        ))?.focus();
    }, 20);

    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
      window.clearTimeout(t);
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="drawer-root" role="presentation">
      <button
        type="button"
        className="drawer-backdrop"
        aria-label="Close drawer"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        className={`drawer-panel ${wide ? "drawer-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="drawer-header">
          <div>
            <h2 id={titleId} className="font-display m-0 text-2xl leading-tight">
              {title}
            </h2>
            {subtitle ? (
              <p className="mt-1 mb-0 text-sm text-[var(--keepers-muted)]">{subtitle}</p>
            ) : null}
          </div>
          <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close">
            Close
          </button>
        </div>
        <div className="drawer-body">{children}</div>
        {footer ? <div className="drawer-footer">{footer}</div> : null}
      </div>
    </div>
  );
}
