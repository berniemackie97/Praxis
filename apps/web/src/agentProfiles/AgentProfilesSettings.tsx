import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  botOrchestrationLabel,
  botProjectChoices,
  botDefaultProjectRef,
  groupBotsByProject,
  toggleBotProjectId,
} from "@t3tools/client-runtime/state/bot-conversations";
import {
  AGENT_ORCHESTRATION_HINTS,
  AGENT_PROFILE_BRIEF_MAX_LENGTH,
  AGENT_PROFILE_DESCRIPTION_MAX_LENGTH,
  AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH,
  AGENT_PROFILE_MAX_CHILD_DEPTH,
  AGENT_PROFILE_MAX_CHILDREN,
  AGENT_PROFILE_NAME_MAX_LENGTH,
  type AgentProfileSummary,
} from "@t3tools/contracts/agentProfile";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ArchiveIcon, ArchiveRestoreIcon } from "lucide-react";
import { useRef, useState } from "react";
import { T, useGT, useMessages } from "gt-react";

import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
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
import { useProjects } from "../state/entities";
import {
  agentProfileDraftOf,
  agentProfileDraftSave,
  type AgentProfileDraft,
} from "./agentProfileDraft";
import { agentProfileLineage } from "./agentProfileLineage";
import { openTeams } from "./BotDirectory";
import { BotAvatar } from "./BotAvatar";
import { BotMindButton } from "./BotMind";
import { BotSpendNotice } from "./BotSpendNotice";
import { BotStudio } from "./BotStudio";
import {
  useBotCompanionEnabled,
  useBotRoster,
  useBotsEnabled,
  useBotShortcuts,
} from "./botPreferences";
import { useAgentProfiles } from "./useAgentProfiles";
import { BotModelField } from "./BotModelField";
import { CreateBotButton } from "./CreateBotDialog";

export function AgentProfilesSettings() {
  const gt = useGT();
  const [bots, setBots] = useBotsEnabled();
  const [roster, setRoster] = useBotRoster();
  const [shortcuts, setShortcuts] = useBotShortcuts();
  const [companion, setCompanion] = useBotCompanionEnabled();
  const m = useMessages();
  const environmentId = usePrimaryEnvironmentId();
  const { profiles, error, get, update, setArchived } = useAgentProfiles(environmentId);
  const allProjects = useProjects();
  const projects = allProjects
    .filter((project) => project.environmentId === environmentId)
    .map((project) => ({ id: project.id, name: project.title }))
    .toSorted((left, right) => left.name.localeCompare(right.name));
  const projectNames = new Map(projects.map((project) => [project.id, project.name] as const));
  const projectTitle = (projectId: ProjectId) => projectNames.get(projectId) ?? projectId;
  const [draft, setDraft] = useState<AgentProfileDraft | null>(null);
  const [loadingProfileId, setLoadingProfileId] = useState<AgentProfileSummary["id"] | null>(null);
  const [saving, setSaving] = useState(false);
  const editRequestRef = useRef(0);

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
    setSaving(true);
    const saved = await update(agentProfileDraftSave(draft));
    setSaving(false);
    // A refused save keeps the form open with the server's error above it.
    if (saved !== undefined) setDraft(null);
  };

  const updateDraft = (patch: Partial<AgentProfileDraft>) =>
    setDraft((current) => (current === null ? current : { ...current, ...patch }));

  const toggleProject = (projectId: ProjectId, assigned: boolean) => {
    if (draft === null) return;
    updateDraft({ projectIds: toggleBotProjectId(draft.projectIds, projectId, assigned) });
  };

  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(12);
  const matching = profiles.filter((p) =>
    [p.name, p.description].some((value) =>
      value?.toLowerCase().includes(search.trim().toLowerCase()),
    ),
  );
  const groups = groupBotsByProject({ bots: matching.slice(0, limit), projects });
  const draftProjectChoices =
    draft === null ? [] : botProjectChoices({ assignedProjectIds: draft.projectIds, projects });

  return (
    <SettingsPageContainer>
      <SettingsSection title={<T>Bots</T>}>
        <SettingsRow
          title={<T>Use bots</T>}
          description={
            <T>
              Turning this off hides every bot, review and mention. Conversations, drafts and bot
              settings stay, and come back when you turn it on.
            </T>
          }
          control={
            <Switch aria-label={gt`Use bots`} checked={bots} onCheckedChange={(v) => setBots(v)} />
          }
        />
        {bots ? (
          <>
            <SettingsRow
              title={<T>Bot picker in chat</T>}
              description={
                <T>
                  Show the picker and bot suggestions when typing @. Existing drafts keep their
                  mentions.
                </T>
              }
              control={
                <Switch
                  aria-label={gt`Bot picker in chat`}
                  checked={shortcuts}
                  onCheckedChange={(v) => setShortcuts(v)}
                />
              }
            />
            <SettingsRow
              title={<T>Show bots in the sidebar</T>}
              description={
                <T>Keep conversations in their projects and add shortcuts above them.</T>
              }
              control={
                <Switch
                  aria-label={gt`Show bots in the sidebar`}
                  checked={roster}
                  onCheckedChange={(v) => setRoster(v)}
                />
              }
            />
            <SettingsRow
              title={<T>Bot companion</T>}
              description={
                <T>Keep a bot over the conversation. Drag it anywhere, and click it to play.</T>
              }
              control={
                <Switch
                  aria-label={gt`Bot companion`}
                  checked={companion}
                  onCheckedChange={(v) => setCompanion(v)}
                />
              }
            />
          </>
        ) : null}
      </SettingsSection>
      <SettingsSection
        title={<T>Your bots</T>}
        description={
          <T>
            What each bot is told to do, where it may work, and what it may start. A thread keeps
            the settings its bot had when it started, even after the bot changes.
          </T>
        }
        headerAction={
          bots && environmentId ? (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  openTeams({
                    environmentId,
                    defaultProjectId:
                      botDefaultProjectRef(environmentId, null, [], allProjects)?.projectId ?? null,
                  })
                }
              >{gt`Teams`}</Button>
              <CreateBotButton environmentId={environmentId} />
            </div>
          ) : null
        }
      >
        {environmentId === null ? (
          <SettingsRow
            title={<T>No environment connected</T>}
            description={<T>Connect to an environment to manage its bots.</T>}
          />
        ) : profiles.length === 0 ? (
          <SettingsRow
            title={<T>No bots yet</T>}
            description={<T>Create one to give a thread a name, a role and limits.</T>}
          />
        ) : (
          <>
            {profiles.length > 12 ? (
              <div className="px-3 py-2">
                <Input
                  type="search"
                  aria-label={gt`Search bots`}
                  placeholder={gt`Search bots`}
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setLimit(12);
                  }}
                />
              </div>
            ) : null}
            {groups.map((group) => (
              <div key={group.projectId ?? "unassigned"} className="contents">
                <div className="px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground sm:px-4">
                  {group.projectId === null ? <T>Unassigned</T> : projectTitle(group.projectId)}
                </div>
                {group.bots.map((profile) => {
                  const lineage = agentProfileLineage(profile, profiles);
                  return (
                    <SettingsRow
                      key={`${group.projectId ?? "unassigned"}:${profile.id}`}
                      title={
                        <span className="flex items-center gap-2">
                          <BotAvatar profile={profile} size="lg" />
                          <span>{profile.name}</span>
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
                            {profile.projectIds.length === 0
                              ? gt`Everywhere (unassigned)`
                              : gt`Projects: ${{ projects: profile.projectIds.map(projectTitle).join(", ") }}`}
                            {" · "}
                            {m(botOrchestrationLabel(profile.orchestration))}
                          </span>
                          <span className="text-2xs text-muted-foreground">
                            {lineage.parentName === undefined
                              ? gt`Root bot · depth ${{ number: profile.depth }}`
                              : gt`Child of ${{ name: lineage.parentName }} · depth ${{ number: profile.depth }}`}
                            {lineage.children.length === 0
                              ? null
                              : gt` · children: ${{ names: lineage.children.map((child) => child.name).join(", ") }}`}
                          </span>
                          <span className="text-2xs text-muted-foreground">
                            {profile.toolAccess === undefined
                              ? gt`All tools and skills`
                              : gt`Tools: ${{ tools: profile.toolAccess.tools.length }} · Skills: ${{ skills: profile.toolAccess.skills.length }}`}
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
                            <BotStudio
                              profile={profile}
                              environmentId={environmentId}
                              projectId={
                                botDefaultProjectRef(
                                  environmentId,
                                  null,
                                  profile.projectIds.map((id) =>
                                    scopeProjectRef(environmentId, id),
                                  ),
                                  allProjects,
                                )?.projectId ?? null
                              }
                            />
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
                })}
              </div>
            ))}
            {matching.length > limit ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setLimit(limit + 12)}
              >{gt`Show more`}</Button>
            ) : null}
          </>
        )}
      </SettingsSection>

      {error !== null ? (
        <SettingsSection title={<T>Server error</T>} variant="plain">
          <p className="px-3 text-sm text-destructive sm:px-4">{error}</p>
        </SettingsSection>
      ) : null}

      {draft !== null ? (
        <SettingsSection
          title={<T>Edit bot</T>}
          headerAction={
            <Button size="sm" variant="ghost" onClick={closeDraft}>
              <T>Cancel</T>
            </Button>
          }
        >
          <div className="flex flex-col gap-4 px-3 py-3 sm:px-4">
            {environmentId && <BotSpendNotice bot={draft} environmentId={environmentId} />}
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
            {environmentId && (
              <BotModelField
                environmentId={environmentId}
                projectId={draft.projectIds[0] ?? null}
                value={draft.modelPreference}
                onChange={(modelPreference) => updateDraft({ modelPreference })}
                disabled={saving}
              />
            )}
            {environmentId && (
              <BotMindButton
                environmentId={environmentId}
                profileId={draft.profileId}
                name={draft.name}
              />
            )}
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
              <Label htmlFor="agent-profile-brief">
                <T>Who they are</T>
              </Label>
              <Textarea
                id="agent-profile-brief"
                value={draft.brief}
                rows={2}
                maxLength={AGENT_PROFILE_BRIEF_MAX_LENGTH}
                placeholder={gt`Describe them in a sentence`}
                onChange={(event) => updateDraft({ brief: event.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="agent-profile-instructions">
                <T>Longer instructions</T>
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
                  Sent as configuration for the bot's role. It never overrides system or safety
                  instructions and grants no tools.
                </T>
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>
                <T>Projects</T>
              </Label>
              {draftProjectChoices.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  <T>No projects in this environment yet.</T>
                </p>
              ) : (
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {draftProjectChoices.map((project) => (
                    <label key={project.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={project.assigned}
                        onCheckedChange={(checked) => toggleProject(project.id, checked === true)}
                      />
                      {project.missing ? gt`${{ project: project.name }} (removed)` : project.name}
                    </label>
                  ))}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                <T>
                  Leave every project unchecked to make the bot global. Membership decides where a
                  bot may be picked; it never widens what it may do.
                </T>
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="agent-profile-orchestration">
                <T>Orchestration</T>
              </Label>
              <Select
                value={draft.orchestration}
                onValueChange={(value) => {
                  const hint = AGENT_ORCHESTRATION_HINTS.find((candidate) => candidate === value);
                  if (hint !== undefined) updateDraft({ orchestration: hint });
                }}
              >
                <SelectTrigger id="agent-profile-orchestration" size="sm" className="w-fit">
                  <SelectValue>{m(botOrchestrationLabel(draft.orchestration))}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="start" alignItemWithTrigger={false}>
                  {AGENT_ORCHESTRATION_HINTS.map((hint) => (
                    <SelectItem key={hint} value={hint}>
                      {m(botOrchestrationLabel(hint))}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <p className="text-xs text-muted-foreground">
                <T>
                  A hint for sorting and defaults only. Any bot can orchestrate a task; its spawn
                  policy is the real limit.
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
                <T>Save bot</T>
              </Button>
            </div>
          </div>
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}
