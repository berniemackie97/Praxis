import { useAtomValue } from "@effect/atom-react";
import { sameBotModel } from "@t3tools/client-runtime/state/bot-conversations";
import { botProviderName } from "@t3tools/client-runtime/state/bot-mind";
import { formatModelSelectionEffort } from "@t3tools/client-runtime/state/thread-execution";
import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, Undo2Icon } from "lucide-react";
import { useState } from "react";
import { type StoreApi, useStore } from "zustand";

import { ComposerControl } from "../components/chat/ComposerControl";
import type { ComposerPickerTarget } from "../components/chat/ComposerControlsBar";
import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { TraitsPicker } from "../components/chat/TraitsPicker";
import { getDisplayModelName } from "../components/chat/providerIconUtils";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { Popover, PopoverTrigger, PopoverPopup, PopoverTitle } from "../components/ui/popover";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../modelSelection";
import {
  isProviderInstanceHealthy,
  NO_PROVIDER_MODEL_SELECTION,
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "../providerInstances";
import { agentProfilesUpdateCommand } from "../state/agentProfiles";
import { useEnvironmentProvidersIgnoringCheckedAt } from "../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../state/server";
import { useAgentProfiles } from "./useAgentProfiles";

export function BotModelField({
  environmentId,
  projectId,
  value,
  onChange,
  disabled,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  value: ModelSelection | null | undefined;
  onChange: (selection: ModelSelection | null) => void;
  disabled: boolean;
}) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useEnvironmentProvidersIgnoringCheckedAt().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  const active =
    value ??
    resolveProjectDefaultProviderModelSelection(providers, settings, projectId) ??
    NO_PROVIDER_MODEL_SELECTION;
  const entry = entries.find((item) => item.instanceId === active.instanceId);
  const options = getCustomModelOptionsByInstance(
    settings,
    providers,
    value?.instanceId,
    value?.model,
  );
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="text-sm font-medium">
          <T>Bot model</T>
        </span>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-0.5">
          <ProviderModelPicker
            environmentId={environmentId}
            activeInstanceId={active.instanceId}
            model={value?.model ?? ""}
            lockedProvider={null}
            instanceEntries={entries}
            modelOptionsByInstance={options}
            disabled={disabled || !entries.length}
            popupAlign="end"
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            triggerSuffix={<ChevronDownIcon data-composer-control-chevron />}
            {...(!value ? { triggerLabel: gt`Automatic` } : {})}
            onInstanceModelChange={(id, model) =>
              onChange(pickModelSelection(value ?? null, id, model))
            }
          />
          {value && entry?.enabled && !disabled ? (
            <TraitsPicker
              provider={entry.driverKind}
              models={entry.models}
              model={value.model}
              modelOptions={value.options ?? []}
              closeOnClick={false}
              allowPromptInjectedEffort={false}
              onModelOptionsChange={(next) =>
                onChange(createModelSelection(value.instanceId, value.model, next))
              }
            />
          ) : null}
          {value ? (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost-muted"
              disabled={disabled}
              title={gt`Reset to automatic`}
              aria-label={gt`Reset to automatic`}
              onClick={() => onChange(null)}
            >
              <Undo2Icon />
            </Button>
          ) : null}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {value
          ? gt`Used for new chats, tasks and mentions.`
          : gt`Uses the chat’s model or your default for new chats.`}
      </p>
    </div>
  );
}

export function useBotModelName(environmentId: EnvironmentId) {
  const providers = useEnvironmentProvidersIgnoringCheckedAt().get(environmentId);
  return (selection: ModelSelection, includeProvider = false) => {
    const provider = providers?.find((p) => p.instanceId === selection.instanceId);
    const model = provider?.models.find((m) => m.slug === selection.model);
    const name = model ? getDisplayModelName(model) : selection.model;
    const effort = formatModelSelectionEffort(selection, provider?.models);
    return [includeProvider ? (provider?.displayName ?? selection.instanceId) : null, name, effort]
      .filter(Boolean)
      .join(" · ");
  };
}

export function useBotProviderName(
  environmentId: EnvironmentId,
  projectId: ProjectId | null,
  preference: ModelSelection | null | undefined,
): string | null {
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useEnvironmentProvidersIgnoringCheckedAt().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const ready = providerInstanceEntriesFor(providers, settings, projectId)
    .filter(isProviderInstanceHealthy)
    .map(({ instanceId, displayName }) => ({ instanceId, name: displayName }));
  return botProviderName(ready, preference);
}

export function BotLaunchModel({
  environmentId,
  profile,
  projectId,
  openPicker,
  disabled,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  profile: AgentProfileSummary;
  openPicker: StoreApi<ComposerPickerTarget | null>;
  disabled: boolean;
}) {
  const gt = useGT();
  const allowed = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const display = useBotModelName(environmentId);
  const open = useStore(openPicker) === "bot";
  const setOpen = (next: boolean) => openPicker.setState(next ? "bot" : null);
  const model = profile.modelPreference;
  if (!model) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <ComposerControl disabled={disabled} className="min-w-0 shrink" title={gt`Bot model`} />
        }
      >
        <span className="shrink-0 text-muted-foreground">
          <T>Bot</T>
        </span>
        <span className="truncate">{display(model)}</span>
        <ChevronDownIcon />
      </PopoverTrigger>
      {open && (
        <PopoverPopup side="top" align="end">
          <PopoverTitle>{profile.name}</PopoverTitle>
          <LaunchModelEditor
            key={profile.id}
            profile={profile}
            environmentId={environmentId}
            projectId={projectId}
            allowed={allowed}
            close={() => setOpen(false)}
          />
        </PopoverPopup>
      )}
    </Popover>
  );
}

function LaunchModelEditor({
  environmentId,
  projectId,
  profile,
  allowed,
  close,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  profile: AgentProfileSummary;
  allowed: boolean;
  close: () => void;
}) {
  const { update, error } = useAgentProfiles(environmentId);
  const [value, change] = useState(profile.modelPreference ?? null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const updated = await update({ profileId: profile.id, modelPreference: value });
    setBusy(false);
    if (updated) close();
  };
  return (
    <div className="mt-2 grid min-w-0 gap-2">
      <BotModelField
        environmentId={environmentId}
        projectId={projectId}
        value={value}
        onChange={change}
        disabled={busy || !allowed}
      />
      <p className="text-xs text-muted-foreground">
        <T>After the first message, you can switch models just for this chat.</T>
      </p>
      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
      {allowed && (
        <Button
          size="sm"
          disabled={busy || sameBotModel(value, profile.modelPreference)}
          onClick={() => void save()}
        >
          <T>Save bot model</T>
        </Button>
      )}
    </div>
  );
}
