import { runtimeModeConfig } from "../components/chat/runtimeModeConfig";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import {
  BOT_CALL_IN_MAX,
  botMentionSource,
  narrowRuntimeMode,
  type RuntimeMode,
  type AgentProfileSummary,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { BotIcon, PlusIcon, SquarePenIcon, AtSignIcon } from "lucide-react";
import { useState } from "react";
import { botCallInProfileIds, matchComposerBotItems } from "../components/chat/composerBotMentions";
import { Checkbox } from "../components/ui/checkbox";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogFooter,
} from "../components/ui/dialog";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { BotAvatar, BotPortrait } from "./BotAvatar";
import { BotStudio } from "./BotStudio";

interface Props {
  readonly profiles: readonly AgentProfileSummary[];
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly runtimeMode: RuntimeMode;
  readonly prompt: string;
  readonly insert: (text: string) => boolean;
}

export function BotPicker(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={gt`Bots`}
        title={gt`Bots`}
        onClick={() => setOpen(true)}
      >
        <BotIcon />
      </Button>
      {open ? <PickerContent {...props} close={() => setOpen(false)} /> : null}
    </>
  );
}
function PickerContent({
  profiles,
  environmentId,
  projectId,
  runtimeMode,
  prompt,
  insert,
  close,
}: Props & { readonly close: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const start = useNewThreadHandler();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<AgentProfileSummary["id"]>();
  const [review, setReview] = useState(false);
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const matches = matchComposerBotItems({ profiles, query, limit: profiles.length });
  const selectedId =
    matches.find((item) => item.profileId === selected)?.profileId ?? matches[0]?.profileId;
  const profile = selectedId === undefined ? undefined : byId.get(selectedId);
  const invited = botCallInProfileIds(prompt);
  const project = projectId === null ? null : scopeProjectRef(environmentId, projectId);
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogPopup className="max-w-sm">
        <DialogHeader>
          <DialogTitle>
            <T>Bots</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid min-w-0 gap-3">
            {profiles.length > 4 ? (
              <Input
                autoFocus
                placeholder={gt`Search names or responsibilities`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            ) : null}
            {profile ? (
              <>
                <div className="flex min-w-0 gap-1 overflow-x-auto pb-1">
                  {matches.map((item) => {
                    const p = byId.get(item.profileId);
                    return p ? (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={p.id === selectedId}
                        className="flex w-18 shrink-0 flex-col items-center gap-1 rounded-xl px-1 py-2 text-xs hover:bg-accent aria-pressed:bg-accent aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-primary/40"
                        onClick={() => setSelected(p.id)}
                      >
                        <BotAvatar profile={p} size="xl" />
                        <span className="w-full truncate">{p.name}</span>
                      </button>
                    ) : null;
                  })}
                </div>
                <div className="min-w-0">
                  <BotPortrait key={profile.id} look={botAppearance(profile)} name={profile.name} />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <strong className="truncate">{profile.name}</strong>
                    <BotStudio profile={profile} environmentId={environmentId} />
                  </div>
                  {profile.description ? (
                    <p className="mt-1 text-sm break-words">{profile.description}</p>
                  ) : null}
                  <div className="mt-2 text-xs text-muted-foreground">
                    {profile.modelPreference?.model ?? gt`Thread model`} ·{" "}
                    {m(
                      runtimeModeConfig[narrowRuntimeMode(runtimeMode, profile.runtimeModeCeiling)]
                        .label,
                    )}
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  <T>
                    Ask here shares this thread for one turn. Your current agent also runs. You can
                    edit before sending.
                  </T>
                </p>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox
                    checked={review}
                    onCheckedChange={(value) => setReview(value === true)}
                  />
                  <T>Include a request to review changes</T>
                </label>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                <T>No matching bots</T>
              </p>
            )}
            {project ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  close();
                  void start(project, { bot: { newBot: true } });
                }}
              >
                <PlusIcon />
                <T>New bot</T>
              </Button>
            ) : null}
          </div>
        </DialogPanel>
        {profile ? (
          <DialogFooter>
            {project ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  close();
                  void start(project, {
                    bot: {
                      profileId: profile.id,
                      ...(profile.modelPreference
                        ? { modelSelection: profile.modelPreference }
                        : {}),
                    },
                  });
                }}
              >
                <SquarePenIcon />
                <T>New thread</T>
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={invited.includes(profile.id) || invited.length >= BOT_CALL_IN_MAX}
              onClick={() => {
                const request = review
                  ? gt`Review the current changes for edge cases. Cite the relevant lines and suggest a regression test. `
                  : "";
                if (insert(botMentionSource(profile.id) + " " + request)) close();
              }}
            >
              <AtSignIcon />
              {invited.includes(profile.id)
                ? gt`In draft`
                : invited.length
                  ? gt`Add another bot`
                  : gt`Ask here`}
            </Button>
          </DialogFooter>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
