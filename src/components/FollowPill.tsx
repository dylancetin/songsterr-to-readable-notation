import { ArrowDown, ArrowUp } from "lucide-react";
import type { FollowPillState } from "../hooks/useFollowPlayback";

type FollowPillProps = {
  pill: FollowPillState;
  onReturn: () => void;
};

/**
 * "Back to bar N" (F1/M1): appears while playing after the reader scrolls
 * away from the playing bar. The arrow points to where the bar is. Clicking
 * scrolls back and turns auto-follow on again.
 */
export function FollowPill({ pill, onReturn }: FollowPillProps) {
  if (!pill) return null;
  const Arrow = pill.direction === "up" ? ArrowUp : ArrowDown;
  return (
    <div className="follow-pill-anchor">
      <button className="follow-pill" type="button" onClick={onReturn} title="Scroll to the playing bar and follow it again (F)">
        <Arrow size={16} aria-hidden="true" />
        <span>Back to bar {pill.measure}</span>
      </button>
    </div>
  );
}
