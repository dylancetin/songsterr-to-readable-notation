import { NoteValueIcon } from "./notation/icons";
import type { NoteValue } from "./notation/icons";

/**
 * Small rhythm symbol for running text (tempo mark "♩ = 114", reading key).
 * Drawn with the same notehead/stem/flag primitives as the score.
 */
export function RhythmMark({ flagged = false, value, title }: { flagged?: boolean; value?: NoteValue; title?: string }) {
  return <NoteValueIcon value={value ?? (flagged ? "eighth" : "quarter")} title={title} className="rhythm-mark" />;
}
