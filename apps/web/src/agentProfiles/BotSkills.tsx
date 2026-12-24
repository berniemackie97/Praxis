import { botMindFailure } from "@t3tools/client-runtime/state/bot-mind";
import {
  botSkillDraft,
  type BotSkillDraft,
  botSkillFile,
  botSkillForgetQuestion,
  botSkillNote,
  botSkillSave,
  botSkillTaught,
  botSkillTooLong,
  isBotSkillReady,
  withSkillText,
} from "@t3tools/client-runtime/state/bot-skills";
import {
  type AgentProfileId,
  BOT_SKILL_NAME_MAX_LENGTH,
  BOT_SKILL_USE_MAX_LENGTH,
  type BotSkill,
  type BotSkillSaveInput,
  type EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { useId, useState } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { requestConfirmDialog } from "../confirmDialog";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { botMindAtoms } from "../state/botMind";
import { useAtomCommand } from "../state/use-atom-command";
import { textDirection } from "../textDirection";

interface Bot {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
  readonly name: string;
}

const quiet = { reportFailure: false } as const;

function useSkillCommands({ environmentId, profileId }: Bot) {
  const m = useMessages();
  const saveSkill = useAtomCommand(botMindAtoms.saveSkill, quiet);
  const undoSkill = useAtomCommand(botMindAtoms.undoSkill, quiet);
  const forgetSkill = useAtomCommand(botMindAtoms.forget, quiet);
  return {
    save: async (skill: BotSkill | null, draft: BotSkillDraft, state: BotSkillSaveInput["state"]) =>
      botSkillTooLong(draft, m) ??
      botMindFailure(
        m,
        await saveSkill({ environmentId, input: botSkillSave(profileId, skill, draft, state) }),
      ),
    undo: async ({ id: entryId }: BotSkill) =>
      botMindFailure(m, await undoSkill({ environmentId, input: { profileId, entryId } })),
    forget: async ({ id: entryId }: BotSkill) =>
      botMindFailure(m, await forgetSkill({ environmentId, input: { profileId, entryId } })),
  };
}

/** Under the last reply, until they answer. */
export function BotSkillOffer({ bot, skill }: { readonly bot: Bot; readonly skill: BotSkill }) {
  const { save } = useSkillCommands(bot);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const answer = async (state: BotSkillSaveInput["state"]) => {
    setBusy(true);
    const failure = await save(skill, botSkillDraft(skill), state);
    setBusy(false);
    if (failure !== null) toastManager.add({ type: "error", title: failure });
  };
  return (
    <div role="status" className="mt-2 flex flex-wrap items-center text-xs text-muted-foreground">
      <span className="min-w-0 py-1 pe-1 wrap-anywhere">
        <T>
          <Var>{bot.name}</Var> wrote down how to do this:{" "}
          <Var>
            <bdi>{skill.name}</bdi>
          </Var>
        </T>
      </span>
      <Button size="compact" variant="ghost-muted" onClick={() => setOpen(true)}>
        <T context="look at the steps a bot wrote down">See</T>
      </Button>
      <Button
        size="compact"
        variant="ghost-muted"
        disabled={busy}
        onClick={() => void answer("on")}
      >
        <T context="keep the steps a bot wrote down">Keep</T>
      </Button>
      <Button
        size="compact"
        variant="ghost-muted"
        disabled={busy}
        onClick={() => void answer("away")}
      >
        <T context="do not keep the steps a bot wrote down">No</T>
      </Button>
      {open ? <BotSkillDialog bot={bot} skill={skill} close={() => setOpen(false)} /> : null}
    </div>
  );
}

export function BotSkillList(props: {
  readonly bot: Bot;
  readonly skills: ReadonlyArray<BotSkill>;
}) {
  const m = useMessages();
  const [open, setOpen] = useState<BotSkill | "new" | null>(null);
  return (
    <section className="grid min-w-0 gap-1">
      {props.skills.length === 0 ? null : (
        <>
          <h3 className="text-xs font-medium text-muted-foreground">
            <T>Knows how to do</T>
          </h3>
          <ul className="grid min-w-0 divide-y divide-border">
            {props.skills.map((skill) => {
              const note = botSkillNote(skill, m);
              return (
                <li key={skill.id} className="flex min-w-0 items-start gap-1 py-1.5">
                  <span className="grid min-w-0 flex-1 py-1 wrap-anywhere">
                    <span dir={textDirection(skill.name)}>{skill.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {note === null ? skill.description : `${note} · ${skill.description}`}
                    </span>
                  </span>
                  <Button size="compact" variant="ghost-muted" onClick={() => setOpen(skill)}>
                    <T context="open the steps of a skill">Open</T>
                  </Button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <Button
        size="compact"
        variant="ghost-muted"
        className="justify-self-start"
        onClick={() => setOpen("new")}
      >
        <T>Add a skill</T>
      </Button>
      {open === null ? null : (
        <BotSkillDialog
          bot={props.bot}
          skill={open === "new" ? null : open}
          close={() => setOpen(null)}
        />
      )}
    </section>
  );
}

function BotSkillDialog(props: {
  readonly bot: Bot;
  readonly skill: BotSkill | null;
  readonly close: () => void;
}) {
  const { bot, skill, close } = props;
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const commands = useSkillCommands(bot);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [draft, setDraft] = useState(() => botSkillDraft(skill));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const edit = (change: Partial<BotSkillDraft>) => setDraft({ ...draft, ...change });
  const run = async (work: Promise<string | null>) => {
    setBusy(true);
    const failure = await work;
    setBusy(false);
    setError(failure);
    if (failure === null) close();
  };
  const ready = !busy && isBotSkillReady(draft);
  const taught = skill === null ? null : botSkillTaught(skill, m);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-lg" initialFocus={skill === null ? undefined : false}>
        <DialogHeader>
          <DialogTitle>
            {skill === null ? (
              <T>Add a skill</T>
            ) : (
              <T>
                How <Var>{bot.name}</Var> does this
              </T>
            )}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid min-w-0 gap-4">
            {skill === null ? (
              <p className="text-xs text-muted-foreground">
                <T>Have a SKILL.md? Paste all of it under Steps and the rest fills itself in.</T>
              </p>
            ) : null}
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-name`}>
                <T context="the name of a job a bot knows how to do">Job</T>
              </Label>
              <Input
                id={`${id}-name`}
                value={draft.name}
                maxLength={BOT_SKILL_NAME_MAX_LENGTH}
                placeholder={gt`Payments review`}
                onChange={(event) => edit({ name: event.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-use`}>
                <T>When to use it</T>
              </Label>
              <Input
                id={`${id}-use`}
                value={draft.description}
                maxLength={BOT_SKILL_USE_MAX_LENGTH}
                placeholder={gt`When I ask to go through the payments`}
                onChange={(event) => edit({ description: event.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-steps`}>
                <T>Steps</T>
              </Label>
              <Textarea
                id={`${id}-steps`}
                rows={8}
                value={draft.text}
                onChange={(event) => setDraft(withSkillText(draft, event.target.value))}
              />
              {taught === null ? null : (
                <p className="text-xs wrap-anywhere text-muted-foreground">{taught}</p>
              )}
            </div>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={`${id}-locked`}>
                <T>Only I change this</T>
              </Label>
              <Switch
                id={`${id}-locked`}
                checked={draft.locked}
                onCheckedChange={(locked) => edit({ locked })}
              />
            </div>
            {skill === null ? null : (
              <div className="flex flex-wrap gap-1">
                {skill.canUndo ? (
                  <Button
                    size="compact"
                    variant="ghost-muted"
                    disabled={busy}
                    onClick={() => void run(commands.undo(skill))}
                  >
                    <T>Undo last change</T>
                  </Button>
                ) : null}
                <Button
                  size="compact"
                  variant="ghost-muted"
                  onClick={() => copyToClipboard(botSkillFile(draft))}
                >
                  {isCopied ? <T>Copied</T> : <T>Copy as SKILL.md</T>}
                </Button>
                {skill.state === "on" ? (
                  <Button
                    size="compact"
                    variant="ghost-muted"
                    disabled={busy}
                    onClick={() => void run(commands.save(skill, botSkillDraft(skill), "away"))}
                  >
                    <T context="stop using a skill without deleting it">Put away</T>
                  </Button>
                ) : null}
                <Button
                  size="compact"
                  variant="ghost-muted"
                  disabled={busy}
                  onClick={async () => {
                    const question = botSkillForgetQuestion(skill, m);
                    if (await requestConfirmDialog(question, { variant: "destructive" })) {
                      void run(commands.forget(skill));
                    }
                  }}
                >
                  <T>Forget</T>
                </Button>
              </div>
            )}
            {error === null ? null : (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            <T>Cancel</T>
          </Button>
          <Button disabled={!ready} onClick={() => void run(commands.save(skill, draft, "on"))}>
            {skill?.state === "away" ? (
              <T>Use again</T>
            ) : skill?.state === "proposed" ? (
              <T context="keep the steps a bot wrote down">Keep</T>
            ) : (
              <T>Save</T>
            )}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
