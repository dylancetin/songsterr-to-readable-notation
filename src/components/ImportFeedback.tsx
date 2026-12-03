import type { ImportIntent, LoadState } from "../hooks/useSongImport";
import { Toast, ToastRegion } from "./Toast";

type ImportFeedbackProps = {
  loadState: LoadState;
  /** A score is open. Without one, request errors are shown inline on the start screen instead. */
  hasDocument: boolean;
  /** Polite live-region text ("Opened God Only Knows, Lead Vocals, 83 bars."). */
  announcement: string;
  onRetry: (request: ImportIntent) => void;
  onCancel: () => void;
  onDismiss: () => void;
};

/**
 * Import feedback that never shifts the layout (V13/M18):
 *  - part switches show a fixed "Loading <part>…" toast,
 *  - request failures while a score is open show a fixed error toast,
 *  - song imports are announced in a polite live region.
 * Link validation errors are rendered by the field that owns them (AppHeader /
 * EmptyState); request errors with no score open are shown on the start screen.
 */
export function ImportFeedback({ loadState, hasDocument, announcement, onRetry, onCancel, onDismiss }: ImportFeedbackProps) {
  const partLoading = loadState.kind === "loading" && loadState.request.kind === "track" ? loadState.request : null;
  const showError = loadState.kind === "error" && loadState.source === "request" && hasDocument;

  return (
    <>
      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
      <ToastRegion>
        {partLoading && (
          <Toast
            tone="progress"
            actions={<button className="text-button" type="button" onClick={onCancel}>Cancel</button>}
          >
            Loading {partLoading.name}…
          </Toast>
        )}
        {showError && loadState.kind === "error" && (
          <Toast
            id="import-error"
            tone="error"
            detail={loadState.detail}
            onDismiss={onDismiss}
            dismissLabel="Dismiss error"
            actions={loadState.retry ? (
              <button
                className="text-button"
                type="button"
                onClick={() => {
                  if (loadState.retry) onRetry(loadState.retry);
                }}
              >
                Try again
              </button>
            ) : undefined}
          >
            {loadState.retry?.kind === "track" ? `${loadState.retry.name}: ${loadState.message}` : loadState.message}
          </Toast>
        )}
      </ToastRegion>
    </>
  );
}
