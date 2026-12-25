import { botRuleInput, type BotReview } from "@t3tools/client-runtime/state/bot-reviews";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MemoryRecord } from "@t3tools/contracts/logosMemory";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Textarea } from "../components/ui/textarea";
import { useLogosMemory } from "../logos/useLogosMemory";

export function RememberRule(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly sourceName: string;
  readonly threadId: ThreadId;
  readonly review: BotReview;
  readonly close: () => void;
}) {
  const gt = useGT();
  const { remember, forget, busy, error } = useLogosMemory(props.environmentId);
  const [text, setText] = useState(props.review.excerpt);
  const [saved, setSaved] = useState<MemoryRecord | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.close();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Remember a rule</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-3 text-sm">
            {saved === null ? (
              <Textarea
                autoFocus
                aria-label={gt`Rule`}
                placeholder={gt`Parser changes need a regression test`}
                value={text}
                maxLength={2000}
                onChange={(event) => setText(event.target.value)}
              />
            ) : (
              <p role="status" className="break-words">
                {saved.text}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {saved === null ? (
                <T>
                  Every agent in <Var>{props.projectTitle}</Var> can recall this. Edit or forget it
                  in Settings → Memory.
                </T>
              ) : (
                <T>
                  Saved for <Var>{props.projectTitle}</Var>.
                </T>
              )}
            </p>
            {props.review.excerpt ? (
              <p className="text-xs break-words text-muted-foreground">
                <T>
                  From <Var>{props.sourceName}</Var>:
                </T>{" "}
                {props.review.excerpt}
              </p>
            ) : null}
            {error === null ? null : (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          {saved === null ? (
            <Button
              disabled={busy || text.trim() === ""}
              onClick={async () => {
                const memory = await remember(
                  botRuleInput({
                    text,
                    projectId: props.projectId,
                    threadId: props.threadId,
                    review: props.review,
                  }),
                );
                if (memory !== undefined) setSaved(memory);
              }}
            >
              <T>Save rule</T>
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  if (await forget(saved.id)) setSaved(null);
                }}
              >
                <T>Undo</T>
              </Button>
              <Button onClick={props.close}>
                <T>Done</T>
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
