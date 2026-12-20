import type { SVGProps } from "react";

/** The Praxis mark. The name is upstream's, kept so merges apply cleanly. */
export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="41 37 43 56.96" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M41 37H65A19 19 0 0 1 65 75H52.5V84.2L41 93.96V37ZM52.5 47.5V64.5H65A8.5 8.5 0 0 0 65 47.5H52.5Z"
        fill="currentColor"
      />
    </svg>
  );
}
