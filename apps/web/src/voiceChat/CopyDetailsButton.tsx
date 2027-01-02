import { useGT } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";

/** What went wrong in the app's own words, for a bug report. */
export function CopyDetailsButton({ detail }: { readonly detail: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <Button size="sm" variant="ghost" onClick={() => copyToClipboard(detail)}>
      {isCopied ? <CheckIcon /> : <CopyIcon />}
      {isCopied ? gt`Copied` : gt`Copy error`}
    </Button>
  );
}
