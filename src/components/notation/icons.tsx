/**
 * Standalone notation icons for HTML contexts (tempo mark, metadata, reading
 * key captions, toolbar). Each renders its own <svg>, coloured by the same
 * nt-* classes as the score (or `currentColor` where noted).
 */
import { GlyphSvg, AugmentationDots, Beam, Flags, NoteLabel, Notehead, Stem } from "./glyphs";
import { RHYTHM, noteLabelMetrics, stemX } from "./metrics";

export type NoteValue =
  | "whole" | "half" | "quarter" | "eighth" | "sixteenth"
  | "dotted-half" | "dotted-quarter" | "dotted-eighth"
  | "eighth-pair" | "sixteenth-group";

/** A single rhythm symbol (notehead + stem + flags/beams) as an inline icon, 1.6em tall. */
export function NoteValueIcon({ value, title, className }: { value: NoteValue; title?: string; className?: string }) {
  const headY = 30;
  const topY = 4;
  const base = value.replace("dotted-", "");
  const dotted = value.startsWith("dotted-");
  if (value === "eighth-pair" || value === "sixteenth-group") {
    const count = value === "eighth-pair" ? 2 : 4;
    const step = 14;
    const xs = Array.from({ length: count }, (_, index) => 8 + index * step);
    const width = 8 + (count - 1) * step + 12;
    return <GlyphSvg width={width} height={36} title={title} className={`note-value-icon${className ? ` ${className}` : ""}`}>
      {xs.map((x) => <g key={x}><Notehead x={x} y={headY} kind="filled" /><Stem x={x} headY={headY} topY={topY} /></g>)}
      <Beam x1={stemX(xs[0] ?? 0)} x2={stemX(xs[count - 1] ?? 0)} topY={topY} />
      {value === "sixteenth-group" && <Beam x1={stemX(xs[0] ?? 0)} x2={stemX(xs[count - 1] ?? 0)} topY={topY} level={1} />}
    </GlyphSvg>;
  }
  const kind = base === "whole" ? "whole" : base === "half" ? "hollow" : "filled";
  const flags = base === "eighth" ? 1 : base === "sixteenth" ? 2 : 0;
  const width = 8 + RHYTHM.headRx + (flags ? 10 : 2) + (dotted ? 10 : 0);
  return <GlyphSvg width={Math.round(width)} height={36} title={title} className={`note-value-icon${className ? ` ${className}` : ""}`}>
    <Notehead x={8} y={headY} kind={kind} />
    {kind !== "whole" && <Stem x={8} headY={headY} topY={topY} />}
    {flags > 0 && <Flags x={8} topY={topY} count={flags} />}
    {dotted && <AugmentationDots x={8} y={headY} count={1} />}
  </GlyphSvg>;
}

/** A letter-note name ("C♯4") as an inline icon, using the score's drawn accidentals. */
export function NoteLabelIcon({ name, octave, title, className }: { name: string; octave: number | null; title?: string; className?: string }) {
  const metrics = noteLabelMetrics(name, octave);
  const width = Math.ceil(metrics.width + 2);
  return <GlyphSvg width={width} height={26} viewBox={`-1 -19 ${width} 26`} title={title}
    className={`note-label-icon${className ? ` ${className}` : ""}`}>
    <NoteLabel name={name} octave={octave} x={0} y={0} align="start" />
  </GlyphSvg>;
}
