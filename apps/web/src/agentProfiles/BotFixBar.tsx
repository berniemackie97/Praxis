import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../components/ui/button";
import { useBotFix, type BotComposer } from "./useBotFix";

/** Says whose fix is in the composer, and keeps the message it took the place of one click away. */
export function BotFixBar(props: {
  readonly threadKey: string;
  readonly composer: BotComposer;
  readonly sentAt: number;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
}) {
  const gt = useGT();
  const { fix, phase, ...actions } = useBotFix(props);
  if (fix === undefined || phase === null) return null;
  const name = props.profiles.find((profile) => profile.id === fix.profileId)?.name ?? gt`a bot`;
  if (phase === "drafting") {
    return (
      <Bar
        action={
          <Button size="compact" variant="ghost" onClick={actions.shelve}>
            {fix.previous.trim() === "" ? <T>Save for later</T> : <T>Restore my earlier draft</T>}
          </Button>
        }
      >
        {gt`Fix for what ${{ name }} found · not sent`}
      </Bar>
    );
  }
  if (phase === "saved") {
    return (
      <Bar
        action={
          <Button size="compact" variant="ghost" onClick={() => actions.resume(Date.now())}>
            <T>Resume fix</T>
          </Button>
        }
        close={actions.discard}
        closeLabel={gt`Discard the saved fix`}
      >
        {gt`Saved fix for what ${{ name }} found`}
      </Bar>
    );
  }
  return fix.previous.trim() === "" ? null : (
    <Bar
      action={
        <Button size="compact" variant="ghost" onClick={actions.finish}>
          <T>Restore</T>
        </Button>
      }
      close={actions.discard}
      closeLabel={gt`Discard my earlier draft`}
    >
      <T>Your earlier draft is still here</T>
    </Bar>
  );
}

function Bar(props: {
  readonly children: ReactNode;
  readonly action: ReactNode;
  readonly close?: () => void;
  readonly closeLabel?: string;
}) {
  return (
    <div
      role="status"
      className="mb-2 flex min-w-0 items-center gap-1 rounded-lg border border-border bg-background py-1 ps-3 pe-1 text-xs"
    >
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{props.children}</span>
      {props.action}
      {props.close === undefined ? null : (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={props.closeLabel}
          onClick={props.close}
        >
          <XIcon />
        </Button>
      )}
    </div>
  );
}
