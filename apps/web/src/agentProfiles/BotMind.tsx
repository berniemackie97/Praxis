import { useAtomValue } from "@effect/atom-react";
import {
  botLearningPause,
  botLearningPromise,
  botLearningUse,
  botMindDraft,
  botMindFailure,
  botMindForgetAllQuestion,
  botMindForgetNote,
  botMindForgetQuestion,
  type BotMindItem,
  botMindItem,
  botMindSections,
} from "@t3tools/client-runtime/state/bot-mind";
import type { AgentProfileId, BotLearns } from "@t3tools/contracts/agentProfile";
import {
  BOT_MIND_TEXT_MAX_LENGTH,
  type BotMindEntry,
  type BotMindReviseInput,
  type BotMindSnapshot,
} from "@t3tools/contracts/botMind";
import type { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages, Var } from "gt-react";
import { BookmarkIcon, ChevronRightIcon } from "lucide-react";
import { type ReactElement, type ReactNode, useId, useState } from "react";

import { Button } from "../components/ui/button";
import { Collapsible, CollapsiblePanel } from "../components/ui/collapsible";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { requestConfirmDialog } from "../confirmDialog";
import { agentProfilesUpdateCommand } from "../state/agentProfiles";
import { botMindAtoms } from "../state/botMind";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { textDirection } from "../textDirection";
import { BotCheckInList, useBotCheckIns } from "./BotCheckIns";
import { useBotProviderName } from "./BotModelField";
import { BotSkillList } from "./BotSkills";
import { MoreTrigger } from "./MoreTrigger";
import { useAgentProfiles } from "./useAgentProfiles";

interface Bot {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
  readonly name: string;
}

const quiet = { reportFailure: false } as const;

function useMindCommands(bot: Bot) {
  const { environmentId, profileId } = bot;
  const m = useMessages();
  const reviseEntry = useAtomCommand(botMindAtoms.revise, quiet);
  const forgetEntry = useAtomCommand(botMindAtoms.forget, quiet);
  const forgetEntries = useAtomCommand(botMindAtoms.forgetAll, quiet);
  const tell = (failure: string | null) => {
    if (failure !== null) toastManager.add({ type: "error", title: failure });
  };
  return {
    revise: async (
      { id: entryId }: BotMindEntry,
      change: Pick<BotMindReviseInput, "text" | "line">,
    ) =>
      botMindFailure(
        m,
        await reviseEntry({ environmentId, input: { profileId, entryId, ...change } }),
      ),
    forget: async (item: Pick<BotMindItem, "entry">) => {
      const question = botMindForgetQuestion(item, bot, m);
      if (
        question !== null &&
        !(await requestConfirmDialog(question, { variant: "destructive" }))
      ) {
        return;
      }
      tell(
        botMindFailure(
          m,
          await forgetEntry({ environmentId, input: { profileId, entryId: item.entry.id } }),
        ),
      );
    },
    forgetAll: async () => {
      const question = botMindForgetAllQuestion(bot.name, m);
      if (await requestConfirmDialog(question, { variant: "destructive" })) {
        tell(botMindFailure(m, await forgetEntries({ environmentId, input: { profileId } })));
      }
    },
  };
}

function WordsEditor(props: {
  readonly trigger: ReactElement;
  readonly title: string;
  readonly text: string;
  readonly save: (text: string) => Promise<string | null>;
  readonly hint?: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(props.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = !busy && (props.hint !== undefined || text.trim() !== "");
  const save = async () => {
    setBusy(true);
    const failure = await props.save(botMindDraft(text));
    setBusy(false);
    setError(failure);
    if (failure === null) setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setText(props.text);
          setError(null);
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger render={props.trigger}>{props.children}</PopoverTrigger>
      <PopoverPopup align="end" width="md">
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <PopoverTitle>{props.title}</PopoverTitle>
          <Textarea
            autoFocus
            aria-label={props.title}
            value={text}
            maxLength={BOT_MIND_TEXT_MAX_LENGTH}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (ready) void save();
            }}
          />
          {props.hint === undefined ? null : (
            <p className="text-xs text-muted-foreground">{props.hint}</p>
          )}
          {error === null ? null : (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={!ready}>
              {gt`Save`}
            </Button>
          </div>
        </form>
      </PopoverPopup>
    </Popover>
  );
}

const linkButton = <Button size="compact" variant="ghost-muted" />;

function FixEntry({ bot, entry }: { readonly bot: Bot; readonly entry: BotMindEntry }) {
  const gt = useGT();
  const { revise } = useMindCommands(bot);
  return (
    <WordsEditor
      trigger={linkButton}
      title={gt`What should ${{ name: bot.name }} remember?`}
      text={entry.text}
      save={(text) => revise(entry, { text })}
    >
      <T context="correct what the bot will remember">Fix</T>
    </WordsEditor>
  );
}

export function BotMindNotes(props: {
  readonly bot: Bot;
  readonly rules: ReadonlyArray<BotMindEntry>;
  readonly learned: boolean;
  readonly openMind: () => void;
}) {
  const { bot } = props;
  const { forget } = useMindCommands(bot);
  return (
    <>
      {props.rules.map((entry) => (
        <div
          key={entry.id}
          role="status"
          className="mt-1 ms-auto flex max-w-[80%] flex-wrap items-center justify-end text-xs text-muted-foreground"
        >
          <span className="min-w-0 py-1 pe-1 text-end wrap-anywhere">
            <T>
              <Var>{bot.name}</Var> will remember:{" "}
              <Var>
                <bdi>{entry.text}</bdi>
              </Var>
            </T>
          </span>
          <FixEntry bot={bot} entry={entry} />
          <Button size="compact" variant="ghost-muted" onClick={() => void forget({ entry })}>
            <T>Undo</T>
          </Button>
        </div>
      ))}
      {props.learned ? (
        <div role="status" className="mt-1 flex justify-end">
          <Button size="compact" variant="ghost-muted" onClick={props.openMind}>
            <T>
              <Var>{bot.name}</Var> learned something
            </T>
          </Button>
        </div>
      ) : null}
    </>
  );
}

export function BotMindCue(props: {
  readonly bot: Bot;
  readonly entries: ReadonlyArray<BotMindEntry>;
  readonly openMind: () => void;
}) {
  const { bot } = props;
  const m = useMessages();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={linkButton}>
        <BookmarkIcon />
        <T context="the bot used something it remembered in this reply">From memory</T>
      </PopoverTrigger>
      <PopoverPopup align="start" width="lg">
        <div className="grid min-w-0 gap-2 text-sm">
          <PopoverTitle>
            <T>
              What <Var>{bot.name}</Var> remembered here
            </T>
          </PopoverTitle>
          <ul className="grid min-w-0 divide-y divide-border">
            {props.entries.map((entry) => (
              <MindItem key={entry.id} bot={bot} item={botMindItem(entry, bot.profileId, m)} />
            ))}
          </ul>
          <Button
            size="compact"
            variant="ghost-muted"
            className="justify-self-start"
            onClick={() => {
              setOpen(false);
              props.openMind();
            }}
          >
            <T>
              Everything <Var>{bot.name}</Var> knows
            </T>
          </Button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Names the skills a reply followed. */
export function BotSkillCue(props: { readonly names: string; readonly openMind: () => void }) {
  return (
    <Button size="compact" variant="ghost-muted" onClick={props.openMind}>
      <T>
        Used: <Var>{props.names}</Var>
      </T>
    </Button>
  );
}

export function RememberThis(
  props: Bot & {
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
    readonly text: string;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const remember = useAtomCommand(botMindAtoms.remember, quiet);
  return (
    <WordsEditor
      trigger={
        <Button
          size="xs"
          variant="ghost-muted"
          aria-label={gt`Remember this`}
          title={gt`Remember this`}
        />
      }
      title={gt`What should ${{ name: props.name }} remember?`}
      text={botMindDraft(props.text)}
      save={async (text) =>
        botMindFailure(
          m,
          await remember({
            environmentId: props.environmentId,
            input: { threadId: props.threadId, messageId: props.messageId, text },
          }),
        )
      }
    >
      <BookmarkIcon className="size-3" />
    </WordsEditor>
  );
}

function MindItem({ bot, item }: { readonly bot: Bot; readonly item: BotMindItem }) {
  const gt = useGT();
  const { revise, forget } = useMindCommands(bot);
  const { entry, notes, shared } = item;
  return (
    <li className="grid min-w-0 py-1.5">
      <div className="flex min-w-0 items-start gap-1">
        <span className="min-w-0 flex-1 py-1 wrap-anywhere" dir={textDirection(entry.text)}>
          {entry.text}
        </span>
        <FixEntry bot={bot} entry={entry} />
        <Button size="compact" variant="ghost-muted" onClick={() => void forget(item)}>
          <T>Forget</T>
        </Button>
      </div>
      {notes.length === 0 ? null : (
        <p className="text-xs wrap-anywhere text-muted-foreground">{notes.join(" · ")}</p>
      )}
      {shared === null ? null : (
        <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 wrap-anywhere">{shared.note}</span>
          <WordsEditor
            trigger={linkButton}
            title={gt`What may other bots hear?`}
            hint={gt`Say only what to do or avoid, without names or reasons. Leave it empty to tell them nothing.`}
            text={shared.line}
            save={(line) => revise(entry, { line: line === "" ? null : line })}
          >
            <T context="change the words other bots hear">Change</T>
          </WordsEditor>
        </div>
      )}
    </li>
  );
}

export function BotMindButton(props: Bot & { readonly onOpen?: () => void }) {
  const allowed = useAtomValue(botMindAtoms.forget.permissionAtom(props.environmentId));
  const [open, setOpen] = useState(false);
  if (!allowed) return null;
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="w-full"
        onClick={props.onOpen ?? (() => setOpen(true))}
      >
        <BookmarkIcon />
        <span className="min-w-0 flex-1 truncate text-start">
          <T>
            What <Var>{props.name}</Var> knows
          </T>
        </span>
        <ChevronRightIcon className="rtl:-scale-x-100" />
      </Button>
      {open ? <BotMindDialog bot={props} close={() => setOpen(false)} /> : null}
    </>
  );
}

export function BotMindDialog({ bot, close }: { readonly bot: Bot; readonly close: () => void }) {
  const m = useMessages();
  const { profiles } = useAgentProfiles(bot.environmentId);
  const profile = profiles.find(({ id }) => id === bot.profileId);
  const provider = useBotProviderName(
    bot.environmentId,
    profile?.projectIds[0] ?? null,
    profile?.modelPreference,
  );
  const [page, setPage] = useState(0);
  const {
    data: mind,
    error,
    refresh,
  } = useEnvironmentQuery(botMindAtoms.mind({ ...bot, momentPage: page }));
  const { forgetAll } = useMindCommands(bot);
  const sections = mind === null ? [] : botMindSections(mind, m);
  const checkIns = useBotCheckIns(bot);
  const nothing =
    sections.length === 0 && checkIns.length === 0 && (mind?.skills ?? []).length === 0;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-lg" initialFocus={false}>
        <DialogHeader>
          <DialogTitle>
            <T>
              What <Var>{bot.name}</Var> knows
            </T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid min-w-0 gap-5 text-sm">
            {mind === null && error !== null ? (
              <div className="grid justify-items-center gap-2 py-6">
                <p role="alert">
                  <T>Could not load this.</T>
                </p>
                <Button size="sm" variant="outline" onClick={refresh}>
                  <T>Try again</T>
                </Button>
              </div>
            ) : mind === null ? (
              <p className="py-6 text-center text-muted-foreground">
                <T>Loading…</T>
              </p>
            ) : (
              <>
                <Learning bot={bot} learning={mind.learning} provider={provider} />
                <BotCheckInList environmentId={bot.environmentId} checkIns={checkIns} />
                {nothing && page === 0 ? (
                  <p className="text-muted-foreground">
                    <T>Nothing yet. Say it in the chat, like “keep replies short”.</T>
                  </p>
                ) : (
                  sections.map(({ id, title, items }) => (
                    <section key={id} className="grid min-w-0 gap-1">
                      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
                      <ul className="grid min-w-0 divide-y divide-border">
                        {items.map((item) => (
                          <MindItem key={item.entry.id} bot={bot} item={item} />
                        ))}
                      </ul>
                    </section>
                  ))
                )}
                {page > 0 ? (
                  <Button variant="outline" onClick={() => setPage(page - 1)}>
                    <T>Newer moments</T>
                  </Button>
                ) : null}
                {mind.hasOlderMoments ? (
                  <Button variant="outline" onClick={() => setPage(page + 1)}>
                    <T>Older moments</T>
                  </Button>
                ) : null}
                {mind.skills === undefined ? null : <BotSkillList bot={bot} skills={mind.skills} />}
                {nothing ? null : (
                  <p className="text-xs text-muted-foreground">{botMindForgetNote(provider, m)}</p>
                )}
              </>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          {nothing ? null : (
            <Button variant="ghost" className="sm:me-auto" onClick={() => void forgetAll()}>
              <T>Forget everything</T>
            </Button>
          )}
          <Button onClick={close}>
            <T>Done</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function Learning({
  bot,
  learning,
  provider,
}: {
  readonly bot: Bot;
  readonly learning: BotMindSnapshot["learning"];
  readonly provider: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const allowed = useAtomValue(agentProfilesUpdateCommand.permissionAtom(bot.environmentId));
  const { update, error } = useAgentProfiles(bot.environmentId);
  const [busy, setBusy] = useState(false);
  const save = async (change: { learnsFromChats: boolean } | { learns: BotLearns }) => {
    setBusy(true);
    await update({ profileId: bot.profileId, ...change });
    setBusy(false);
  };
  const paused = botLearningPause(learning, m);
  const use = botLearningUse(learning, m);
  const reaches: ReadonlyArray<{ readonly value: BotLearns; readonly label: string }> = [
    { value: "everything", label: gt`Everything we talk about` },
    { value: "work", label: gt`Only how to work` },
  ];
  return (
    <section className="grid min-w-0 gap-2">
      <LearningSwitch
        checked={learning.on}
        disabled={busy || !allowed}
        onChange={(learnsFromChats) => void save({ learnsFromChats })}
        promise={botLearningPromise({ name: bot.name, provider, learns: learning.learns }, m)}
      />
      {paused === null ? null : (
        <p role="status" className="text-xs text-warning">
          {paused}
        </p>
      )}
      {error === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {learning.on ? (
        <Collapsible>
          <MoreTrigger />
          <CollapsiblePanel>
            <div className="grid gap-2 pt-2">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span id={id}>
                  <T>What it may learn</T>
                </span>
                <Select<BotLearns>
                  value={learning.learns}
                  disabled={busy || !allowed}
                  onValueChange={(learns) => {
                    if (learns !== null) void save({ learns });
                  }}
                  items={reaches}
                >
                  <SelectTrigger aria-labelledby={id} className="w-auto min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {reaches.map(({ value, label }) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
              {use === null ? null : <p className="text-xs text-muted-foreground">{use}</p>}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
    </section>
  );
}

export function LearningSwitch(props: {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (on: boolean) => void;
  readonly promise: string;
}) {
  const gt = useGT();
  const id = useId();
  return (
    <div className="flex min-w-0 items-start gap-3">
      <p id={id} className="min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground">
        {props.promise}
      </p>
      <Switch
        aria-label={gt`Learn from our chats`}
        aria-describedby={id}
        checked={props.checked}
        disabled={props.disabled}
        onCheckedChange={(checked) => props.onChange(checked)}
      />
    </div>
  );
}
