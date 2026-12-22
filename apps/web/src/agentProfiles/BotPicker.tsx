import { runtimeModeConfig } from "../components/chat/runtimeModeConfig";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import { botRole } from "@t3tools/client-runtime/state/bot-conversations";
import {
  BOT_CALL_IN_MAX,
  narrowRuntimeMode,
  type RuntimeMode,
  type AgentProfileSummary,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { AtSignIcon, BotIcon, PlusIcon, ScanSearchIcon, SquarePenIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import {
  botCallInProfileIds,
  matchComposerBotItems,
} from "@t3tools/client-runtime/state/bot-call-ins";
import { botRequestDraft } from "@t3tools/client-runtime/state/bot-reviews";
import { Badge } from "../components/ui/badge";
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
import { BotAvatar } from "./BotAvatar";
import { BotReviewDialog } from "./BotReviewDialog";
import { BotStage } from "./BotStage";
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
  const [open, setOpen] = useState<"bots" | AgentProfileSummary["id"] | null>(null);
  return (
    <>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={gt`Bots`}
        title={gt`Bots`}
        onClick={() => setOpen("bots")}
      >
        <BotIcon />
      </Button>
      {open === null ? null : open === "bots" ? (
        <PickerContent {...props} review={setOpen} close={() => setOpen(null)} />
      ) : (
        <BotReviewDialog
          profiles={props.profiles}
          reviewer={open}
          runtimeMode={props.runtimeMode}
          insert={props.insert}
          close={() => setOpen(null)}
        />
      )}
    </>
  );
}

const SEARCH_FROM = 5;

function PickerContent({
  profiles,
  environmentId,
  projectId,
  runtimeMode,
  prompt,
  insert,
  review,
  close,
}: Props & {
  readonly review: (reviewer: AgentProfileSummary["id"]) => void;
  readonly close: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const start = useNewThreadHandler();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<AgentProfileSummary["id"]>();
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const matches = matchComposerBotItems({ profiles, query, limit: profiles.length });
  const selectedId =
    matches.find((item) => item.profileId === selected)?.profileId ?? matches[0]?.profileId;
  const profile = selectedId === undefined ? undefined : byId.get(selectedId);
  const invited = botCallInProfileIds(prompt);
  const project = projectId === null ? null : scopeProjectRef(environmentId, projectId);
  const { role, about } = botRole(profile?.description);

  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const index = matches.findIndex((item) => item.profileId === selectedId);
    if (by === 0 || index === -1) return;
    event.preventDefault();
    const next = (index + by + matches.length) % matches.length;
    setSelected(matches[next]!.profileId);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };

  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-1 pe-8">
            <DialogTitle className="flex-1">
              <T>Bots</T>
            </DialogTitle>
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
                <T>Create bot</T>
              </Button>
            ) : null}
          </div>
        </DialogHeader>
        <DialogPanel>
          <div className="grid min-w-0 gap-4">
            {profiles.length >= SEARCH_FROM ? (
              <Input
                autoFocus
                aria-label={gt`Search bots`}
                placeholder={gt`Search names or responsibilities`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            ) : null}
            {profile ? (
              <>
                <BotStage look={botAppearance(profile)} name={profile.name} identity={profile.id} />
                {matches.length > 1 ? (
                  <div
                    role="radiogroup"
                    aria-label={gt`Choose a bot`}
                    className="-my-1 flex min-w-0 gap-1 overflow-x-auto py-1"
                    onKeyDown={step}
                  >
                    {matches.map((item) => {
                      const p = byId.get(item.profileId);
                      return p ? (
                        <button
                          key={p.id}
                          type="button"
                          role="radio"
                          aria-checked={p.id === selectedId}
                          tabIndex={p.id === selectedId ? 0 : -1}
                          className="flex w-18 shrink-0 cursor-pointer flex-col items-center gap-1 rounded-xl px-1 py-2 text-xs text-muted-foreground transition-colors -outline-offset-2 hover:bg-accent hover:text-foreground aria-checked:bg-accent aria-checked:text-foreground"
                          onClick={() => setSelected(p.id)}
                        >
                          <BotAvatar profile={p} size="xl" />
                          <span className="w-full truncate">{p.name}</span>
                        </button>
                      ) : null;
                    })}
                  </div>
                ) : null}
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <strong className="min-w-0 truncate text-base font-semibold">
                      {profile.name}
                    </strong>
                    {role === null ? null : (
                      <Badge variant="secondary" className="min-w-0 shrink">
                        <span className="truncate">{role}</span>
                      </Badge>
                    )}
                    <span className="ms-auto">
                      <BotStudio
                        profile={profile}
                        environmentId={environmentId}
                        projectId={projectId}
                        trigger="edit"
                        onLeave={close}
                      />
                    </span>
                  </div>
                  {about === "" ? null : (
                    <p className="mt-1 text-sm break-words text-foreground/80">{about}</p>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span>
                      {profile.modelPreference?.model ?? gt`Thread model`} ·{" "}
                      {m(
                        runtimeModeConfig[
                          narrowRuntimeMode(runtimeMode, profile.runtimeModeCeiling)
                        ].label,
                      )}
                    </span>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  <T>
                    Ask here shares this thread for one turn, and your current agent also runs. You
                    can edit before sending. New thread starts without this history.
                  </T>
                </p>
              </>
            ) : (
              <p className="py-10 text-center text-sm text-muted-foreground">
                <T>No matching bots</T>
              </p>
            )}
          </div>
        </DialogPanel>
        {profile ? (
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              className="sm:me-auto"
              onClick={() => review(profile.id)}
            >
              <ScanSearchIcon />
              <T>Review changes</T>
            </Button>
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
                if (insert(botRequestDraft(profile.id))) close();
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
