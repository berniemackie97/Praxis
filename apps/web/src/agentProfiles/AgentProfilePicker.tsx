import { RegistryContext } from "@effect/atom-react";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { AgentProfile, AgentProfileId, EnvironmentId } from "@t3tools/contracts";
import { BotIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useContext, useEffect, useState } from "react";

import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../components/ui/menu";
import { ComposerControl, ComposerControlIcon } from "../components/chat/ComposerControl";
import { agentProfilesListCommand } from "../state/agentProfiles";

/** Non-archived profiles of one environment, for pickers. Empty while disconnected. */
function useAgentProfileList(environmentId: EnvironmentId | null): ReadonlyArray<AgentProfile> {
  const registry = useContext(RegistryContext);
  const [profiles, setProfiles] = useState<ReadonlyArray<AgentProfile>>([]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads server state; there is no render-time source for it
  useEffect(() => {
    if (environmentId === null) return;
    let cancelled = false;
    void runAtomCommand(
      registry,
      agentProfilesListCommand,
      { environmentId, input: {} },
      { reportFailure: false, reportDefect: false },
    )
      .then((result) => {
        if (cancelled) return;
        setProfiles(result._tag === "Success" ? result.value.profiles : []);
        if (result._tag === "Failure") {
          // The picker stays empty rather than showing a stale list.
          void thrownErrorMessage(squashAtomCommandFailure(result));
        }
      })
      .catch(() => {
        if (!cancelled) setProfiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [environmentId, registry]);

  return environmentId === null ? [] : profiles.filter((profile) => profile.archivedAt == null);
}

/**
 * Picks an Argos profile for the next new thread. Hidden when the environment has none, so
 * the control never promises a choice that does not exist.
 */
export function ComposerAgentProfilePicker(props: {
  readonly environmentId: EnvironmentId;
  readonly value: AgentProfileId | null;
  readonly onChange: (profileId: AgentProfileId | null) => void;
  readonly size?: "sm" | "xs";
}) {
  const gt = useGT();
  const profiles = useAgentProfileList(props.environmentId);
  const size = props.size ?? "sm";
  const selected = profiles.find((profile) => profile.id === props.value);
  if (profiles.length === 0) return null;
  const label = selected?.name ?? gt`No agent profile`;
  return (
    <Menu>
      <MenuTrigger
        render={
          <ComposerControl size={size} aria-label={gt`Agent profile: ${{ name: label }}`}>
            <ComposerControlIcon icon={BotIcon} size={size} />
            <span data-composer-control-label>{label}</span>
          </ComposerControl>
        }
      />
      <MenuPopup align="start">
        <MenuRadioGroup
          value={props.value ?? ""}
          onValueChange={(value) => props.onChange(value === "" ? null : (value as AgentProfileId))}
        >
          <MenuRadioItem value="">
            <T>No agent profile</T>
          </MenuRadioItem>
          {profiles.map((profile) => (
            <MenuRadioItem key={profile.id} value={profile.id}>
              {profile.name}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
