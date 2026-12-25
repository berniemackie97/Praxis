import { useAtomValue } from "@effect/atom-react";
import {
  BOT_REACTION_LABEL,
  type BotLook,
  type BotLookPart,
  botLookRequest,
  botPartGroups,
  botPartPreview,
  botPartReaction,
  restoreBotPart,
  toggleBotPart,
} from "@t3tools/client-runtime/state/bot-appearance";
import type { BotReaction } from "@t3tools/contracts/botLooks";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";
import { SquarePenIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { agentProfileAtoms } from "../state/agentProfiles";
import { BotPortrait } from "./BotPicture";
import { useAgentProfiles } from "./useAgentProfiles";

const WISH_MAX_CHARS = 400;

/** Looks bots and people have added, offered beside the built-in ones. */
export function CustomLooks({
  environmentId,
  look,
  choose,
  change,
}: {
  readonly environmentId: EnvironmentId;
  readonly look: BotLook;
  readonly choose: (look: BotLook, reaction?: BotReaction) => void;
  readonly change: (edit: (look: BotLook) => BotLook) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const library = useAtomValue(agentProfileAtoms.library(environmentId));
  const removable = useAtomValue(agentProfileAtoms.setPartRemoved.permissionAtom(environmentId));
  const { setPartRemoved, error } = useAgentProfiles(environmentId);
  const isWorn = (part: BotLookPart) => look.custom?.some(({ id }) => id === part.id) === true;

  const remove = async (part: BotLookPart) => {
    if ((await setPartRemoved(part.id, true)) === undefined) return;
    if (isWorn(part)) change((latest) => toggleBotPart(latest, part));
    const toastId = toastManager.add({
      type: "success",
      title: gt`Removed ${{ name: part.name }}`,
      description: gt`Bots that wore it no longer do.`,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          toastManager.close(toastId);
          change((latest) => restoreBotPart(latest, look, part));
          void setPartRemoved(part.id, false);
        },
      },
    });
  };

  return (
    <>
      {botPartGroups(library, look).map(({ label, parts }) => (
        <fieldset key={m(label)} className="min-w-0">
          <legend className="mb-1.5 text-xs font-medium">{m(label)}</legend>
          <div className="grid max-h-52 grid-cols-3 gap-1 overflow-y-auto sm:grid-cols-4">
            {parts.map((part) => {
              const reaction = botPartReaction(part);
              return (
                <div key={part.id} className="group/part relative min-w-0">
                  <button
                    type="button"
                    aria-pressed={isWorn(part)}
                    className="grid size-full cursor-pointer content-center justify-items-center gap-1 rounded-xl bg-muted/40 p-2 text-xs transition-colors -outline-offset-2 hover:bg-accent aria-pressed:bg-accent aria-pressed:inset-ring-2 aria-pressed:inset-ring-primary"
                    onClick={() => choose(toggleBotPart(look, part), reaction ?? undefined)}
                  >
                    {reaction === null ? (
                      <BotPortrait look={botPartPreview(look, part)} className="size-12" />
                    ) : null}
                    <span className="max-w-full truncate">{part.name}</span>
                    {reaction === null ? null : (
                      <span className="max-w-full truncate text-2xs text-muted-foreground">
                        {m(BOT_REACTION_LABEL[reaction])}
                      </span>
                    )}
                  </button>
                  {removable ? (
                    <span className="absolute end-0 top-0 pointer-fine:opacity-0 pointer-fine:group-hover/part:opacity-100 has-focus-visible:opacity-100">
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt`Remove ${{ name: part.name }}`}
                        onClick={() => void remove(part)}
                      >
                        <XIcon />
                      </Button>
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
      {error === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </>
  );
}

/** Asks a bot, in the person's own words, to change how it looks. */
export function DesignRequest({
  name,
  ask,
}: {
  readonly name: string;
  readonly ask: (prompt: string) => void;
}) {
  const gt = useGT();
  const [wish, setWish] = useState("");
  return (
    <form
      className="grid gap-1.5 border-b pb-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (wish.trim() !== "") ask(botLookRequest(wish));
      }}
    >
      <Label htmlFor="bot-look-wish">{gt`What should ${{ name }} look like?`}</Label>
      <Textarea
        id="bot-look-wish"
        rows={2}
        maxLength={WISH_MAX_CHARS}
        placeholder={gt`A grandma with a red scarf`}
        value={wish}
        onChange={(event) => setWish(event.target.value)}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-40 flex-1 text-xs text-muted-foreground">
          {gt`${{ name }} draws it in a new thread.`}
        </p>
        <Button type="submit" size="sm" variant="outline" disabled={wish.trim() === ""}>
          <SquarePenIcon />
          {gt`Ask ${{ name }}`}
        </Button>
      </div>
    </form>
  );
}
