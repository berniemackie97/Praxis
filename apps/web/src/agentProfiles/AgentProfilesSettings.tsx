import {
  AGENT_PROFILE_DESCRIPTION_MAX_LENGTH,
  AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH,
  AGENT_PROFILE_MAX_CHILD_DEPTH,
  AGENT_PROFILE_MAX_CHILDREN,
  AGENT_PROFILE_NAME_MAX_LENGTH,
  type AgentProfileSummary,
} from "@t3tools/contracts";
import { ArchiveIcon, ArchiveRestoreIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import { T, useGT, useMessages } from "gt-react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { runtimeModeConfig, runtimeModeOptions } from "../components/chat/runtimeModeConfig";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "../components/settings/settingsLayout";
import { usePrimaryEnvironmentId } from "../state/environments";
import {
  agentProfileDraftOf,
  agentProfileDraftSave,
  emptyAgentProfileDraft,
  type AgentProfileDraft,
} from "./agentProfileDraft";
import { agentProfileLineage } from "./agentProfileLineage";
import { useAgentProfiles } from "./useAgentProfiles";

export function AgentProfilesSettings() {
  const gt = useGT();
  const m = useMessages();
  const environmentId = usePrimaryEnvironmentId();
  const { profiles, error, get, create, update, setArchived } = useAgentProfiles(environmentId);
  const [draft, setDraft] = useState<AgentProfileDraft | null>(null);
  const [loadingProfileId, setLoadingProfileId] = useState<AgentProfileSummary["id"] | null>(null);
  const [saving, setSaving] = useState(false);
  const editRequestRef = useRef(0);

  const openCreate = () => {
    editRequestRef.current += 1;
    setLoadingProfileId(null);
    setDraft(emptyAgentProfileDraft());
  };

  const closeDraft = () => {
    editRequestRef.current += 1;
    setLoadingProfileId(null);
    setDraft(null);
  };

  const openEdit = async (profileId: AgentProfileSummary["id"]) => {
    const requestId = (editRequestRef.current += 1);
    setLoadingProfileId(profileId);
    const full = await get(profileId);
    if (requestId !== editRequestRef.current) return;
    setLoadingProfileId(null);
    if (full !== undefined) setDraft(agentProfileDraftOf(full));
  };

  const save = async () => {
    if (draft === null) return;
    const request = agentProfileDraftSave(draft);
    if (request.kind === "invalid") return;
    setSaving(true);
    const saved =
      request.kind === "create" ? await create(request.input) : await update(request.input);
    setSaving(false);
    // A refused save keeps the form open with the server's error above it.
    if (saved !== undefined) setDraft(null);
  };

  const updateDraft = (patch: Partial<AgentProfileDraft>) =>
    setDraft((current) => (current === null ? current : { ...current, ...patch }));

  return (
    <SettingsPageContainer>
      <SettingsSection
        title={<T>Agent profiles</T>}
        description={
          <T>
            Named agent identities: what an agent is told to do, and what it may start. A thread
            keeps the profile it started with, even after the profile changes.
          </T>
        }
        headerAction={
          <Button
            size="sm"
            variant="outline"
            disabled={environmentId === null}
            onClick={openCreate}
          >
            <PlusIcon />
            <T>New profile</T>
          </Button>
        }
      >
        {environmentId === null ? (
          <SettingsRow
            title={<T>No environment connected</T>}
            description={<T>Connect to an environment to manage its agent profiles.</T>}
          />
        ) : profiles.length === 0 ? (
          <SettingsRow
            title={<T>No agent profiles yet</T>}
            description={<T>Create one to give a thread a named role and spawn budget.</T>}
          />
        ) : (
          profiles.map((profile) => {
            const lineage = agentProfileLineage(profile, profiles);
            return (
              <SettingsRow
                key={profile.id}
                title={
                  <span className="flex items-center gap-2">
                    {profile.name}
                    {profile.archivedAt != null ? <T>· archived</T> : null}
                  </span>
                }
                description={
                  <span className="flex flex-col gap-0.5">
                    <span>
                      {profile.description ??
                        (profile.spawnPolicy.canCreateAgents
                          ? gt`Can create agents: ${{ maxChildren: profile.spawnPolicy.maxChildren }} children, ${{ maxChildDepth: profile.spawnPolicy.maxChildDepth }} levels deep.`
                          : gt`Cannot create agents.`)}
                    </span>
                    <span className="text-2xs text-muted-foreground">
                      {lineage.parentName === undefined
                        ? gt`Root bot · depth ${{ number: profile.depth }}`
                        : gt`Child of ${{ name: lineage.parentName }} · depth ${{ number: profile.depth }}`}
                      {lineage.children.length === 0
                        ? null
                        : gt` · children: ${{ names: lineage.children.map((child) => child.name).join(", ") }}`}
                    </span>
                    <span className="text-2xs text-muted-foreground">{profile.id}</span>
                  </span>
                }
                control={
                  profile.archivedAt != null ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void setArchived(profile.id, false)}
                    >
                      <ArchiveRestoreIcon />
                      <T>Unarchive</T>
                    </Button>
                  ) : (
                    <span className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={loadingProfileId === profile.id}
                        onClick={() => void openEdit(profile.id)}
                      >
                        <T>Edit</T>
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void setArchived(profile.id, true)}
                      >
                        <ArchiveIcon />
                        <T>Archive</T>
                      </Button>
                    </span>
                  )
                }
              />
            );
          })
        )}
      </SettingsSection>

      {error !== null ? (
        <SettingsSection title={<T>Server error</T>} variant="plain">
          <p className="px-3 text-sm text-destructive sm:px-4">{error}</p>
        </SettingsSection>
      ) : null}

      {draft !== null ? (
        <SettingsSection
          title={
            draft.profileId === undefined ? <T>New agent profile</T> : <T>Edit agent profile</T>
          }
          headerAction={
            <Button size="sm" variant="ghost" onClick={closeDraft}>
              <T>Cancel</T>
            </Button>
          }
        >
          <div className="flex flex-col gap-4 px-3 py-3 sm:px-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="agent-profile-name">
                <T>Name</T>
              </Label>
              <Input
                id="agent-profile-name"
                value={draft.name}
                maxLength={AGENT_PROFILE_NAME_MAX_LENGTH}
                onChange={(event) => updateDraft({ name: event.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="agent-profile-description">
                <T>Description</T>
              </Label>
              <Input
                id="agent-profile-description"
                value={draft.description}
                maxLength={AGENT_PROFILE_DESCRIPTION_MAX_LENGTH}
                onChange={(event) => updateDraft({ description: event.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="agent-profile-instructions">
                <T>Instructions</T>
              </Label>
              <Textarea
                id="agent-profile-instructions"
                value={draft.instructions}
                rows={6}
                maxLength={AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH}
                onChange={(event) => updateDraft({ instructions: event.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                <T>
                  Sent as configuration for the agent's role. It never overrides system or safety
                  instructions and grants no tools.
                </T>
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="agent-profile-ceiling">
                <T>Highest permission mode</T>
              </Label>
              <Select
                value={draft.runtimeModeCeiling}
                onValueChange={(value) => {
                  const mode = runtimeModeOptions.find((candidate) => candidate === value);
                  if (mode !== undefined) updateDraft({ runtimeModeCeiling: mode });
                }}
              >
                <SelectTrigger id="agent-profile-ceiling" size="sm" className="w-fit">
                  <SelectValue>{m(runtimeModeConfig[draft.runtimeModeCeiling].label)}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="start" alignItemWithTrigger={false}>
                  {runtimeModeOptions.map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {m(runtimeModeConfig[mode].label)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <p className="text-xs text-muted-foreground">
                <T>
                  New threads with this bot start at or below this mode. Only you can raise it; a
                  bot cannot.
                </T>
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-6">
              <div className="flex items-center gap-2">
                <Switch
                  checked={draft.spawnPolicy.canCreateAgents}
                  onCheckedChange={(checked) =>
                    updateDraft({
                      spawnPolicy: { ...draft.spawnPolicy, canCreateAgents: checked },
                    })
                  }
                />
                <Label>
                  <T>Can create agents</T>
                </Label>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="agent-profile-depth">
                  <T>Max child depth</T>
                </Label>
                <Input
                  id="agent-profile-depth"
                  type="number"
                  min={0}
                  max={AGENT_PROFILE_MAX_CHILD_DEPTH}
                  value={draft.spawnPolicy.maxChildDepth}
                  onChange={(event) =>
                    updateDraft({
                      spawnPolicy: {
                        ...draft.spawnPolicy,
                        maxChildDepth: Number(event.target.value),
                      },
                    })
                  }
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="agent-profile-children">
                  <T>Max children</T>
                </Label>
                <Input
                  id="agent-profile-children"
                  type="number"
                  min={0}
                  max={AGENT_PROFILE_MAX_CHILDREN}
                  value={draft.spawnPolicy.maxChildren}
                  onChange={(event) =>
                    updateDraft({
                      spawnPolicy: {
                        ...draft.spawnPolicy,
                        maxChildren: Number(event.target.value),
                      },
                    })
                  }
                />
              </div>
            </div>
            <div className="flex justify-end">
              <Button
                size="sm"
                disabled={saving || draft.name.trim() === ""}
                onClick={() => void save()}
              >
                <T>Save profile</T>
              </Button>
            </div>
          </div>
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}
