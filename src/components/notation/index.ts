/**
 * Notation primitives — the single source of every mark on the score page.
 *
 * Use these (not hand-drawn SVG) for anything that shows notation: the reading
 * key, the empty-state sample, tempo marks, toolbar accidentals. Colours come
 * from `nt-*` classes in components/notation/notation.css (imported once from
 * styles/index.css), mapped to the score tokens (print + forced-colors safe).
 *
 * Standalone (render their own <svg>, use in HTML):
 *   <NotationSnippet kind="quarter" title="…" />  one notation idea, drawn exactly as in the score.
 *        kinds: note-name | contour | octave-ruler | chord | quarter | half | whole | eighths |
 *               sixteenths | dotted | tie | triplet | grace | rest-short | rest-long | multi-rest |
 *               time-signature | beats | lyric-hold | hyphen | playhead | drum-grid
 *   <NoteValueIcon value="quarter" />   rhythm symbol inline icon (whole|half|quarter|eighth|sixteenth|
 *                                       dotted-half|dotted-quarter|dotted-eighth|eighth-pair|sixteenth-group)
 *   <NoteLabelIcon name="C♯" octave={4} />  a letter-note name with drawn accidental (inline)
 *   <AccidentalIcon kind="sharp" />     ♯/♭ glyph, 1em, currentColor (toolbar, metadata)
 *   <GlyphSvg width height>…</GlyphSvg> wrapper to compose your own drawing from the SVG primitives
 *
 * SVG primitives (render inside an <svg>):
 *   NoteLabel, TextLabel, Notehead, Stem, Flags, Beam, AugmentationDots, Extender, GraceSlash,
 *   RestSymbol, LongRest, WholeRest, MultiRestBar, TimeSignature, TupletBracket, DrumHit,
 *   TempoMark, RehearsalMark, RhythmLine, RulerTick, LyricText, LyricExtender, LyricHyphen,
 *   AccidentalPath / SharpGlyph / FlatGlyph
 *
 * Full-score sample: render <Score track={…} variant="sample" … /> from components/Score.tsx with a
 * small fixture (see `sampleTrack` in ./sample.ts) for a real, non-interactive two-bar excerpt.
 *
 * Metrics: noteLabelMetrics, textWidth, TYPE, RHYTHM (shared with the layout engine).
 */
export * from "./glyphs";
export * from "./icons";
export * from "./snippets";
export * from "./metrics";
export { AccidentalIcon, AccidentalPath, SharpGlyph, FlatGlyph, ACCIDENTAL_PATHS } from "../Accidental";
export { sampleTrack } from "./sample";
