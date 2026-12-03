import { Drum, Guitar, MicVocal, Music2, Piano, Wind } from "lucide-react";
import type { TrackSummary } from "../shared/model";
import { trackGroup } from "../shared/track-info";
import { ICON } from "./icons";

/** Instrument-family icon for a part (V19). Decorative; colour comes from context. */
export function TrackIcon({ track }: { track: Pick<TrackSummary, "name" | "instrument" | "isVocal" | "isPercussion"> }) {
  switch (trackGroup(track)) {
    case "voices": return <MicVocal {...ICON} />;
    case "drums": return <Drum {...ICON} />;
    case "guitars":
    case "bass": return <Guitar {...ICON} />;
    case "keys": return <Piano {...ICON} />;
    case "winds": return <Wind {...ICON} />;
    default: return <Music2 {...ICON} />;
  }
}
