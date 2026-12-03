import type { ReactNode } from "react";
import { CircleAlert, LoaderCircle, X } from "lucide-react";

export type ToastTone = "error" | "progress" | "info";

type ToastProps = {
  tone: ToastTone;
  /** The message. Keep it to one human sentence. */
  children: ReactNode;
  /** Inline actions (text buttons) shown after the message. */
  actions?: ReactNode;
  /** Technical detail for bug reports, behind a "Details" disclosure. */
  detail?: string | null;
  onDismiss?: () => void;
  dismissLabel?: string;
  id?: string;
};

/**
 * A fixed-position notice that never moves the layout and stays visible
 * wherever the reader is scrolled (V13/M18). Sits above the compact bottom
 * transport via --chrome-bottom. Render inside <ToastRegion>.
 */
export function Toast({ tone, children, actions, detail, onDismiss, dismissLabel = "Dismiss", id }: ToastProps) {
  return (
    <div id={id} className={`toast toast-${tone}`} role={tone === "error" ? "alert" : "status"}>
      <span className="toast-icon" aria-hidden="true">
        {tone === "progress" ? <LoaderCircle className="spin" size={16} strokeWidth={1.75} /> : tone === "error" ? <CircleAlert size={16} strokeWidth={1.75} /> : null}
      </span>
      <div className="toast-body">
        <p className="toast-message">{children}</p>
        {detail && (
          <details className="toast-detail">
            <summary>Details</summary>
            <code>{detail}</code>
          </details>
        )}
      </div>
      {actions && <div className="toast-actions">{actions}</div>}
      {onDismiss && (
        <button className="icon-button toast-dismiss" type="button" aria-label={dismissLabel} onClick={onDismiss}>
          <X size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * Fixed stack for toasts (bottom-right on wide screens, full-width above the
 * transport on phones). While the "Back to bar N" pill shows, the stack sits
 * above it (Toast.css), so the pill is never covered (RF4/RV19).
 */
export function ToastRegion({ children }: { children: ReactNode }) {
  return <div className="toast-region">{children}</div>;
}
