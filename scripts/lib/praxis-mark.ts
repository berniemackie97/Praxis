/**
 * The Praxis mark. It is drawn in the 128-unit box upstream's mark used, so every vector file that
 * holds upstream's path can take this one without other changes.
 */
export const PRAXIS_MARK_PATH =
  "M41 37H65A19 19 0 0 1 65 75H52.5V84.2L41 93.96V37ZM52.5 47.5V64.5H65A8.5 8.5 0 0 0 65 47.5H52.5Z";

export const PRAXIS_MARK_BOUNDS = { x: 41, y: 37, width: 43, height: 56.96 } as const;

/** Upstream's mark, as SVG ("33.4509 93V") and as Android path data ("33.4509,93V"). */
const UPSTREAM_MARK = /M33\.4509([ ,])93V47\.56[^"`]*?86\.7253[ ,]93\.96Z/g;

export function replaceUpstreamMark(source: string): string {
  return source.replace(UPSTREAM_MARK, PRAXIS_MARK_PATH);
}
