import { T } from "gt-react";
import { ChevronRightIcon } from "lucide-react";

import { CollapsibleTrigger } from "../components/ui/collapsible";

export function MoreTrigger() {
  return (
    <CollapsibleTrigger className="flex items-center gap-1 justify-self-start text-xs text-muted-foreground hover:text-foreground data-panel-open:[&_svg]:rotate-90 rtl:data-panel-open:[&_svg]:-rotate-90">
      <ChevronRightIcon className="size-3.5 transition-transform rtl:-scale-x-100" />
      <T>More</T>
    </CollapsibleTrigger>
  );
}
