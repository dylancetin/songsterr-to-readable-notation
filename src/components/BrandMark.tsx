/**
 * The Note/line mark: the initials N and L written in the product's own
 * notation — two letter-notes on stems joined by a beam, i.e. two beamed
 * eighth notes spelling "N L" (V15). The same drawing is the favicon.
 */
export function BrandMark({ className = "" }: { className?: string }) {
  return (
    <svg className={`brand-mark ${className}`.trim()} viewBox="0 0 36 32" aria-hidden="true" focusable="false">
      <path className="brand-mark-letter" d="M4.5 14.5V3.5l9 11v-11M23 3.5v11h8" />
      <path className="brand-mark-stem" d="M9 18v10M27 18v10" />
      <path className="brand-mark-beam" d="M8 25.5h20v4H8z" />
    </svg>
  );
}

/** "Note/line" wordmark; the slash is the highlighter's edge colour. */
export function BrandWordmark() {
  return (
    <span className="brand-wordmark">
      Note<span className="brand-slash" aria-hidden="true">/</span>line
    </span>
  );
}
