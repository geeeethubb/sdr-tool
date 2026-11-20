/**
 * SDR Workbench mark (original one-colour logo, see docs/design/logo.md). Drawn in `currentColor`, so it takes the
 * surrounding text colour: charcoal on white, white on charcoal. Decorative by default (aria-hidden) because it
 * normally sits beside the visible product name; pass `title` when the mark stands alone.
 */
import { MARK_PATH, MARK_VIEWBOX } from "./mark";

export function Logo({ size = 24, title, className }: { size?: number; title?: string; className?: string }) {
  const titled = Boolean(title && title.trim());
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox={MARK_VIEWBOX}
      className={className}
      style={{ flex: "none", display: "block" }}
      focusable="false"
      role={titled ? "img" : undefined}
      aria-label={titled ? title : undefined}
      aria-hidden={titled ? undefined : true}
    >
      {titled ? <title>{title}</title> : null}
      <path fill="currentColor" d={MARK_PATH} />
    </svg>
  );
}
