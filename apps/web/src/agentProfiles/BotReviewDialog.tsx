import {
  BOT_ALL_CHANGES,
  botReviewRequest,
  botReviewDraft,
  suggestedReviewers,
} from "@t3tools/client-runtime/state/bot-reviews";
import { narrowRuntimeMode, type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { AgentProfileId, AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { ScanSearchIcon } from "lucide-react";
import { useState } from "react";

import { runtimeModeConfig } from "../components/chat/runtimeModeConfig";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Label } from "../components/ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { BotCharacter } from "./BotCharacter";
import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import { BotAvatar } from "./BotAvatar";
import { useBotModelName } from "./BotModelField";

/** One reviewer, or two whose answers sit side by side. It drafts the request; it never sends. */
export function BotReviewDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly reviewer?: AgentProfileId;
  readonly runtimeMode: RuntimeMode;
  readonly fileCount?: number;
  readonly files?: readonly string[] | undefined;
  readonly insert: (text: string) => boolean;
  readonly close: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const modelName = useBotModelName(props.environmentId);
  const ranked = suggestedReviewers(props.profiles);
  const [firstId, setFirstId] = useState(props.reviewer);
  const [secondId, setSecondId] = useState<AgentProfileId>();
  const [compare, setCompare] = useState(false);
  const [focus, setFocus] = useState("");
  const file = props.files?.includes(focus) ? focus : "";
  const scope = file || m(BOT_ALL_CHANGES);
  const request = botReviewRequest(file, m);
  const first = ranked.find((profile) => profile.id === firstId) ?? ranked[0];
  if (first === undefined) return null;
  const others = ranked.filter((profile) => profile.id !== first.id);
  const second = others.find((profile) => profile.id === secondId) ?? others[0];
  const reviewers = compare && second !== undefined ? [first, second] : [first];
  const detail = (profile: AgentProfileSummary) =>
    `${profile.modelPreference ? modelName(profile.modelPreference) : gt`Thread model`} · ${m(
      runtimeModeConfig[narrowRuntimeMode(props.runtimeMode, profile.runtimeModeCeiling)].label,
    )}`;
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
            <T>Review changes</T>
          </DialogTitle>
          {props.fileCount === undefined ? null : (
            <p className="text-sm text-muted-foreground">
              {gt`${plural(
                { count: props.fileCount },
                {
                  one: part`${{ count: props.fileCount }} changed file`,
                  other: part`${{ count: props.fileCount }} changed files`,
                },
              )}`}
            </p>
          )}
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-3 text-sm">
            {props.files?.length ? (
              <Select value={file} onValueChange={(value) => setFocus(value ?? "")}>
                <SelectTrigger aria-label={scope}>
                  <span className="truncate">{scope}</span>
                </SelectTrigger>
                <SelectPopup align="start" alignItemWithTrigger={false}>
                  <SelectItem value="">{m(BOT_ALL_CHANGES)}</SelectItem>
                  {props.files.map((path) => (
                    <SelectItem key={path} value={path}>
                      <span className="truncate">{path}</span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : null}
            <ReviewerSelect
              label={gt`Reviewer`}
              value={first}
              options={ranked}
              detail={detail}
              onChange={(id) => {
                // Picking the other reviewer swaps the two.
                if (id === second?.id) setSecondId(first.id);
                setFirstId(id);
              }}
            />
            <div className="flex items-center gap-3 border-t pt-3">
              <Label htmlFor="bot-second-opinion" className="flex-1">
                <span className="grid gap-0.5">
                  <T>Second opinion</T>
                  <span className="text-xs font-normal text-muted-foreground">
                    {others.length === 0 ? (
                      <T>Create another bot to compare two reviews.</T>
                    ) : (
                      <T>Two bots answer separately. You decide what to fix.</T>
                    )}
                  </span>
                </span>
              </Label>
              <Switch
                id="bot-second-opinion"
                checked={compare && others.length > 0}
                disabled={others.length === 0}
                onCheckedChange={(value) => setCompare(value)}
              />
            </div>
            {compare && second !== undefined ? (
              <ReviewerSelect
                label={gt`Second reviewer`}
                value={second}
                options={others}
                detail={detail}
                onChange={setSecondId}
              />
            ) : null}
            <p className="text-xs text-muted-foreground">
              <T>
                This drafts a message you can edit. Sending it shares this thread for one turn, and
                your current agent also runs. Reviewers keep the permissions shown here.
              </T>
            </p>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button
            type="button"
            onClick={() => {
              const ids = reviewers.map((profile) => profile.id);
              if (props.insert(botReviewDraft(ids, request))) props.close();
            }}
          >
            <ScanSearchIcon />
            {reviewers.length > 1 ? gt`Compare two reviews` : gt`Ask ${{ name: first.name }}`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function ReviewerSelect(props: {
  readonly label: string;
  readonly value: AgentProfileSummary;
  readonly options: ReadonlyArray<AgentProfileSummary>;
  readonly detail: (profile: AgentProfileSummary) => string;
  readonly onChange: (id: AgentProfileId) => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <BotCharacter
        look={botAppearance(props.value)}
        name={props.value.name}
        identity={props.value.id}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{props.value.name}</p>
        <p className="truncate text-xs text-muted-foreground">{props.detail(props.value)}</p>
      </div>
      {props.options.length > 1 ? (
        <Select
          value={props.value.id}
          onValueChange={(value) => {
            const picked = props.options.find((option) => option.id === value);
            if (picked !== undefined) props.onChange(picked.id);
          }}
        >
          <SelectTrigger size="sm" className="w-fit" aria-label={props.label}>
            <T>Change</T>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {props.options.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                <span className="flex items-center gap-2">
                  <BotAvatar profile={option} size="sm" />
                  {option.name}
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null}
    </div>
  );
}
